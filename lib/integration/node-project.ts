import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { validRoute } from '../agent-route.mjs';
import type { Offer } from '../prompt';
import type { Files } from './files';
import type { NodeFramework } from './node-routes';

const templates = ['runtime.mjs', 'checkout.html', 'bridge.js'];
export const nodeAssets = templates.map((name) => 'adapter/node/' + name);
const modules = ['ledger', 'gateways', 'report'];
const config = (framework: NodeFramework, route: string, offer: Offer) =>
  'export const framework = ' +
  JSON.stringify(framework) +
  ';\nexport const route = ' +
  JSON.stringify(route) +
  ';\nexport const offer = ' +
  JSON.stringify(offer) +
  ';\n';

// Only transpile trusted templates. The original project's tsconfig, imports
// and application code are never loaded by the generator.
function esm(name: string) {
  const source = readFileSync('lib/' + name + '.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return outputText.replace(/from '(\.\/[^']+)';/g, (_whole, specifier: string) => {
    const target = specifier === './sandbox/config' ? 'disabled' : specifier.slice(2);
    if (!['gateways', 'report', 'disabled'].includes(target)) throw Error('需核对本地账本的依赖。');
    return "from './" + target + ".mjs';";
  });
}
function declaration(framework: NodeFramework) {
  const type = framework === 'express' ? 'RequestHandler' : 'Handler';
  return `import type { ${type} } from '${framework}';
export function mount(app: unknown): void;
export function guard(handler: ${type}): ${type};
`;
}
const bridgeTag = (route: string) => `<script src="/onepay/bridge.js" data-route="${route}"></script>`;

function guide(framework: string, route: string, bridge: boolean) {
  return [
    '# OnePay · ' + framework + ' 本地模拟副本',
    '',
    '仅保护 POST `' + route + '`，请审阅修改的入口、业务脚本和依赖。保留原项目，勿用于真实交易。',
    '',
    '1. 使用 Node.js 22.13+，在副本根目录按原项目方式重新安装依赖。移除支付、同步和云端配置。TypeScript 工程可在源文件上使用原有的 tsx 启动方式，编译到 dist 时需保留 onepay 目录的相对位置。',
    '2. 单进程启动，仅监听 127.0.0.1。在同源的 `/onepay` 查看次数、模拟购买和退款。开发数据与成功任务结果存入本机 `.data`，勿上传。Cookie 仅用于演示，清除后会获得新身份。',
    '3. ' +
      (bridge
        ? '已在 public/index.html 引入购买弹窗，请核对该页面由业务服务同源提供。'
        : '若页面用同源 fetch，在业务脚本之前引入下方标签以启用付款弹窗。'),
    '',
    '```html',
    bridgeTag(route),
    '```',
    '',
    '接口仅支持短任务。请使用 JSON 请求，响应为 JSON 或 Hono 纯文本。额度用完时会返回 HTTP 402。手动重试时保留 Cookie、原请求和 Idempotency-Key，成功任务按任务号去重。GET /api/onepay 可查看剩余次数。原业务可能调用外部服务，请只使用测试数据。',
    '',
  ].join('\n');
}

export function addNodeFiles(
  files: Files,
  framework: NodeFramework,
  match: { file: string; rewrite: () => string },
  route: string,
  offer: Offer,
  put: (path: string, content: string, modify?: boolean) => void,
) {
  if (!validRoute(route)) throw Error('请选择有效的静态 POST 接口。');
  const source = files.get(match.file)!.toString();
  put(match.file, match.rewrite(), true);
  for (const name of templates) put('onepay/' + name, readFileSync('adapter/node/' + name, 'utf8'));
  put('onepay/config.mjs', config(framework, route, offer));
  put('onepay/runtime.d.mts', declaration(framework));
  for (const name of modules) put('onepay/lib/' + name + '.mjs', esm(name));
  // Never ship the sandbox connector or load credentials in a Node copy.
  put(
    'onepay/lib/disabled.mjs',
    `function disabled() { throw Error('仅支持本地模拟。'); }
export { disabled as startCheckout, disabled as lookup, disabled as checkSandbox, disabled as status, disabled as verifiedReference };
`,
  );
  const html = files.get('public/index.html')?.toString();
  const bridge =
    !!html &&
    /(?:\.static\(\s*|serveStatic\(\s*\{\s*root:\s*)['"](?:\.\/)?public\/?['"]/.test(source) &&
    (html.match(/<head\s*>/gi) || []).length === 1 &&
    !/onepay|content-security-policy|<base\b/i.test(html) &&
    /^\s*(?:<!doctype html>\s*)?<html[^>]*>\s*<head\s*>/i.test(html);
  if (bridge)
    put(
      'public/index.html',
      html!.replace(/<head\s*>/i, (tag) => tag + '\n    ' + bridgeTag(route)),
      true,
    );
  put('onepay/README.md', guide(framework, route, bridge));
  return bridge;
}

export function verifyNodeFiles(files: Files, data: Record<string, any>) {
  const { framework, app, route, offer, binding, checks, bridge, userModule } = data;
  const required = [
    'package.json',
    '.gitignore',
    app,
    'onepay/config.mjs',
    'onepay/README.md',
    'onepay/runtime.d.mts',
    ...templates.map((name) => 'onepay/' + name),
    ...[...modules, 'disabled'].map((name) => 'onepay/lib/' + name + '.mjs'),
    ...(bridge ? ['public/index.html'] : []),
  ];
  if (
    !['express', 'hono'].includes(framework) ||
    binding !== 'local' ||
    userModule !== null ||
    !validRoute(route) ||
    typeof bridge !== 'boolean' ||
    typeof app !== 'string' ||
    !/^(?:src\/)?[\w-]+\.m?[jt]s$/.test(app) ||
    !offer ||
    !['cny', 'usd', 'pack', 'free'].every(
      (key) => Number.isSafeInteger(offer[key]) && offer[key] >= (key === 'free' ? 0 : 1),
    ) ||
    !checks ||
    required.length !== Object.keys(checks).length ||
    required.some(
      (file) =>
        !files.has(file) || createHash('sha256').update(files.get(file)!).digest('hex') !== checks[file],
    ) ||
    files.get('onepay/config.mjs')?.toString() !== config(framework, route, offer) ||
    !files.get(app)?.toString().includes('onePayGuard(') ||
    (bridge && !files.get('public/index.html')?.toString().includes(bridgeTag(route)))
  )
    throw Error('Node 接入清单、路由或文件与生成时不一致。');
  return {
    verified: true,
    route: route as string,
    verifiedFiles: required.length,
    bridge,
    note: '已静态核对本地模拟副本，未执行业务代码。',
  };
}
