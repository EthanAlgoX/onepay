import { safeAgentPath, validRoute } from '../../lib/agent-route.mjs';
export { validRoute };

export type Project = {
  id: string;
  name: string;
  enabled: boolean;
  billing?: 'monthly';
  channels?: string[];
  offer: { free: number; pack: number; cny: number; usd: number };
};
// Render only the four bounded numbers from the parsed offer. Project names,
// original prompts, application text and credentials must never reach the agent.
export function offerText(
  { free, pack, cny, usd }: Project['offer'],
  plan?: Pick<Project, 'billing' | 'channels'>,
) {
  if (
    ![free, pack, cny, usd].every(Number.isSafeInteger) ||
    free < 0 ||
    free > 100000 ||
    pack < 1 ||
    pack > 100000 ||
    cny < 1 ||
    cny > 99999999 ||
    usd < 1 ||
    usd > 99999999
  )
    return '';
  return `每人终身免费 ${free} 次，${plan?.billing === 'monthly' ? '每月' : '每包'} ${pack} 次，国内支付宝${plan?.channels?.includes('wechat') ? '和微信支付' : ''} ${(cny / 100).toFixed(2)} 元，海外 Creem${plan?.channels?.includes('stripe') ? ' 和 Stripe' : ''} ${(usd / 100).toFixed(2)} 美元。`;
}

export function agentPrompt(offer: Project['offer'], plan?: Pick<Project, 'billing' | 'channels'>) {
  const pricing = offerText(offer, plan);
  return (
    pricing &&
    '请先调用 onepay_check_connect，仅在检查通过后调用 onepay_connect，给现有 Next.js 项目的新副本接入模拟收费，保留原项目。按以下报价接入，' +
      pricing
  );
}

export const projectId = /^prj_[a-f0-9]{32}$/;
export const hasCredential =
  /(?:op_(?:test|admin|live|direct|service|ops|invite|recovery|hook)|whsec|creem_(?:test|live|claim)|(?:sk|rk)_(?:test|live)|oplocal)_[a-z0-9_-]{10,}|prj_[a-f0-9]{32}\.[a-f0-9-]{36}/i;
export const validBuyer = (value: string) =>
  /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value) && !hasCredential.test(value);
export const initialPaths = {
  repository: '/path/to/onepay',
  project: '/path/to/app',
  output: '/path/to/app-paid',
  variables: '/path/to/private/onepay.env',
};

const clients = ['cursor', 'claude', 'codex', 'gemini'] as const;
export type McpClient = (typeof clients)[number];
const looksSensitive = (value: string) => hasCredential.test(value) || !safeAgentPath(value);

export function mcpConfig(
  origin: string,
  id: string,
  paths: typeof initialPaths,
  client: McpClient = 'cursor',
  route = '',
) {
  if (!clients.includes(client) || (route !== '' && !validRoute(route))) return '';
  if (!projectId.test(id) || !URL.canParse(origin) || looksSensitive(origin)) return '';
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/.test(url.hostname) ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
  )
    return '';
  const { repository, project, output, variables } = paths;
  // Keep paths as single arguments and reject client-side substitutions.
  if (
    [repository, project, output, variables].some(
      (p) =>
        typeof p !== 'string' ||
        p !== p.trim() ||
        looksSensitive(p) ||
        p.length > 500 ||
        /[\\/]{2}|^\\/.test(p) ||
        !/^(?:[A-Za-z]:)?[\\/][\p{L}\p{M}\p{N} _./\\()-]+$/u.test(p) ||
        /(?:^|[\\/])\.{1,2}(?:[\\/]|$)|[\\/]$/.test(p),
    )
  )
    return '';
  const compare = (p: string) => p.replaceAll('\\', '/').toLowerCase() + '/';
  const [src, dest, secret] = [project, output, variables].map(compare);
  if (
    src.startsWith(dest) ||
    dest.startsWith(src) ||
    secret.startsWith(src) ||
    secret.startsWith(dest) ||
    secret.startsWith(compare(repository))
  )
    return '';
  const args = ['--env-file=' + variables, repository + '/packages/mcp/connect.js'];
  const env = {
    ONEPAY_CONNECT_PROJECT: project,
    ONEPAY_CONNECT_OUT: output,
    ONEPAY_CONNECT_CLOUD: '1',
    ONEPAY_CLOUD_URL: origin,
    ONEPAY_CONNECT_PROJECT_ID: id,
    ...(route ? { ONEPAY_CONNECT_ROUTE: route } : {}),
  };
  if (client === 'codex') {
    // For the validated strings above, JSON quoting also produces TOML basic strings.
    return [
      '[mcp_servers.onepay-connect]',
      'command = "node"',
      'args = ' + JSON.stringify(args),
      '',
      '[mcp_servers.onepay-connect.env]',
      ...Object.entries(env).map(([name, value]) => name + ' = ' + JSON.stringify(value)),
    ].join('\n');
  }
  const server = { ...(client === 'claude' ? { type: 'stdio' } : {}), command: 'node', args, env };
  return JSON.stringify({ mcpServers: { 'onepay-connect': server } }, null, 2);
}

export function pythonSample(id: string) {
  if (!projectId.test(id)) return '';
  return `import os
from onepay import OnePay

client = OnePay(
    base_url=os.environ["ONEPAY_CLOUD_URL"],
    api_key=os.environ["ONEPAY_CLOUD_KEY"],
)
project = client.project()
if (project["id"] != "${id}"
        or project["mode"] != "test"
        or not project["enabled"]):
    raise RuntimeError("请核对项目和测试环境")

balance = client.balance("demo-buyer")
print("可用次数", balance["available"])
print("近 7 天完成", client.usage()["totals"]["7"]["committed"])`;
}

export function sdkSample(id: string) {
  if (!projectId.test(id)) return '';
  return `import { OnePay } from '@onepay-dev/sdk';

const client = new OnePay({
  baseUrl: process.env.ONEPAY_CLOUD_URL,
  apiKey: process.env.ONEPAY_CLOUD_KEY,
});
const project = await client.project();
if (project.id !== '${id}' ||
    project.mode !== 'test' || !project.enabled) {
  throw Error('请核对项目和测试环境');
}
const balance = await client.balance('demo-buyer');
console.log(balance.available);`;
}
