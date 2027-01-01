import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { OnePay, type Project } from '../packages/sdk/index.js';
import { prepareProject, verifyProject, type Binding } from './integration';
import type { Offer } from './prompt';

type ConnectOptions = {
  project: string;
  prompt: string;
  output: string;
  route?: string;
  userModule?: string;
  cloud?: boolean;
};

async function validateCloud(offer: Offer, env: Partial<NodeJS.ProcessEnv>) {
  const { ONEPAY_CLOUD_URL: baseUrl, ONEPAY_CLOUD_KEY: apiKey, ONEPAY_SITES_TOKEN } = env;
  if (!baseUrl || !apiKey || env.ONEPAY_LOCAL_KEY || env.ONEPAY_ALLOW_SANDBOX === '1')
    throw Error('请在服务端环境设置 ONEPAY_CLOUD_URL 和 ONEPAY_CLOUD_KEY，并关闭本机同步和官方沙箱。');
  let project: Project;
  try {
    // Never accept a destination from agent input, project files or a redirect.
    // Server error messages may echo credentials and are deliberately discarded.
    const client = new OnePay({ baseUrl, apiKey, sitesToken: ONEPAY_SITES_TOKEN || undefined });
    project = await client.project();
  } catch {
    throw Error('无法核对 OnePay 测试项目，请检查服务地址、项目测试密钥和访问权限。');
  }
  if (
    project.mode !== 'test' ||
    project.enabled !== true ||
    typeof project.id !== 'string' ||
    !/^prj_(?:default|[a-f0-9]{32})$/.test(project.id) ||
    !Array.isArray(project.channels) ||
    project.channels.length !== 2 ||
    !project.channels.includes('alipay') ||
    !project.channels.includes('creem')
  )
    throw Error('需要启用支付宝与 Creem 的有效测试项目。');
  if (!project.offer || Object.entries(offer).some(([k, v]) => project.offer[k as keyof Offer] !== v))
    throw Error('免费次数、每包次数或两地价格与云端测试项目不一致，请核对定价。');
  // Same origin normalization as the generated adapter. Keep private hostnames out of copies.
  const originHash = createHash('sha256')
    .update(JSON.stringify([new URL(baseUrl).origin]))
    .digest('hex');
  return { projectId: project.id, originHash };
}

export async function connectProject(
  opts: ConnectOptions,
  env: Partial<NodeJS.ProcessEnv> = process.env,
) {
  if (!opts.output || !opts.project || opts.route === '' || opts.userModule === '')
    throw Error('请指定原项目和新副本目录，路由及身份模块不能留空。');
  const output = resolve(opts.output);
  const source = {
    prompt: opts.prompt,
    project: resolve(opts.project),
    route: opts.route,
    userModule: opts.userModule,
  };
  const credential =
    /(?:op_(?:test|admin|direct|service|ops|recovery)_|oplocal_)[a-f0-9]{64}|(?:creem_(?:test|live|claim)_|op_invite_)[\w-]{10,}/i;
  if ([output, ...Object.values(source)].some((value) => value && credential.test(value)))
    throw Error('指令或路径疑似包含凭据，请移除后重试。');
  // saveProject rechecks this immediately before exclusive directory creation.
  if (lstatSync(output, { throwIfNoEntry: false }))
    throw Error('输出目录已存在，请指定一个新目录，原文件未覆盖。');
  const plan = prepareProject(source);
  if (credential.test(plan.route)) throw Error('路由名称疑似包含凭据。');
  const binding: Binding = opts.cloud ? await validateCloud(plan.offer, env) : 'local';
  const copy = prepareProject({ ...source, route: plan.route, output, binding });
  const checked = verifyProject(output);
  const nextSteps = [
    '先审阅副本的 package.json、业务代码和 onepay/README.md。在无密钥环境中安装依赖。',
    ...(copy.bridge ? [] : ['按副本说明手动接入 OnePayBridge，或前往 /onepay 测试购买。']),
    binding === 'local'
      ? '在副本目录清除云端、本机同步和沙箱配置，仅在本机启动开发服务器。'
      : '仅给已审阅的可信副本在服务端运行时注入相同的 ONEPAY_CLOUD_URL、ONEPAY_CLOUD_KEY 和所需站点令牌。仅在本机启动。',
    '在 /onepay 核对报价，试用后检查 402、双渠道模拟支付和原任务重试。本次仅静态验证，未执行应用或付款。',
  ];
  return {
    mode: binding === 'local' ? 'local' : 'cloud',
    route: checked.route as string,
    offer: copy.offer,
    output,
    bridge: checked.bridge,
    identity: copy.userModule ? 'server' : 'browser',
    verified: checked.verified,
    verifiedFiles: checked.verifiedFiles,
    projectId: binding === 'local' ? null : binding.projectId,
    warnings: copy.warnings,
    nextSteps,
  };
}
