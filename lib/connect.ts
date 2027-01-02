import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { OnePay, type Project } from '../packages/sdk/index.js';
import { prepareProject, verifyProject, type Binding } from './integration';
import { cloudPricing } from '../cloud/edge/pricing.mjs';
import { checkOutput } from './integration/files';
import { parsePrompt, type Offer } from './prompt';

type ConnectOptions = {
  project: string;
  prompt: string;
  output: string;
  route?: string;
  userModule?: string;
  cloud?: boolean;
};

const projectId = /^prj_(?:default|[a-f0-9]{32})$/;
class ConnectIssue extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.reason = reason;
  }
}

async function validateCloud(
  offer: Offer,
  env: Partial<NodeJS.ProcessEnv>,
  options: ReturnType<typeof cloudPricing>,
): Promise<Exclude<Binding, 'local'>> {
  const { ONEPAY_CLOUD_URL: baseUrl, ONEPAY_CLOUD_KEY: apiKey, ONEPAY_SITES_TOKEN } = env;
  if (!baseUrl || !apiKey || env.ONEPAY_LOCAL_KEY || env.ONEPAY_ALLOW_SANDBOX === '1')
    throw new ConnectIssue(
      'cloud_config',
      '请在服务端环境设置 ONEPAY_CLOUD_URL 和 ONEPAY_CLOUD_KEY，并关闭本机同步和官方沙箱。',
    );
  let project: Project;
  try {
    // Never accept a destination from agent input, project files or a redirect.
    // Server error messages may echo credentials and are deliberately discarded.
    const client = new OnePay({ baseUrl, apiKey, sitesToken: ONEPAY_SITES_TOKEN || undefined });
    project = await client.project();
  } catch {
    throw new ConnectIssue(
      'cloud_unavailable',
      '无法核对 OnePay 测试项目，请检查服务地址、项目测试密钥和访问权限。',
    );
  }
  if (
    project?.mode !== 'test' ||
    project.enabled !== true ||
    typeof project.id !== 'string' ||
    !projectId.test(project.id) ||
    !Array.isArray(project.channels) ||
    project.channels.length !==
      2 + Number(project.channels.includes('wechat')) + Number(project.channels.includes('stripe')) ||
    !project.channels.includes('alipay') ||
    !project.channels.includes('creem')
  )
    throw new ConnectIssue('project_unavailable', '需要启用支付宝与 Creem 的有效测试项目。');
  if (env.ONEPAY_CONNECT_PROJECT_ID !== undefined && project.id !== env.ONEPAY_CONNECT_PROJECT_ID)
    throw new ConnectIssue(
      'project_mismatch',
      '项目编号不一致，请核对 ONEPAY_CONNECT_PROJECT_ID 和该项目的测试密钥。',
    );
  if (
    project.billing !== (options.monthly ? 'monthly' : undefined) ||
    project.channels.includes('wechat') !== options.wechat ||
    project.channels.includes('stripe') !== options.stripe
  )
    throw new ConnectIssue(
      'plan_mismatch',
      '计费周期或支付渠道设置与项目不一致，请从目标项目重新复制接入指令。',
    );
  if (!project.offer || Object.entries(offer).some(([k, v]) => project.offer[k as keyof Offer] !== v))
    throw new ConnectIssue(
      'offer_mismatch',
      '免费次数、每包次数或两地价格与云端测试项目不一致，请核对定价。',
    );
  // Same origin normalization as the generated adapter. Keep private hostnames out of copies.
  const originHash = createHash('sha256')
    .update(JSON.stringify([new URL(baseUrl).origin]))
    .digest('hex');
  return {
    projectId: project.id,
    originHash,
    ...(options.monthly ? { billing: 'monthly' } : {}),
    ...(options.wechat ? { wechat: true } : {}),
    ...(options.stripe ? { stripe: true } : {}),
  };
}

async function planConnection(opts: ConnectOptions, env: Partial<NodeJS.ProcessEnv>) {
  if (!opts.output || !opts.project || opts.route === '' || opts.userModule === '')
    throw new ConnectIssue('invalid_config', '请指定原项目和新副本目录，路由及身份模块不能留空。');
  const expected = env.ONEPAY_CONNECT_PROJECT_ID;
  if (expected !== undefined && (!opts.cloud || !projectId.test(expected)))
    throw new ConnectIssue(
      'invalid_config',
      'ONEPAY_CONNECT_PROJECT_ID 需要有效的测试项目编号和云端模式。',
    );
  const output = resolve(opts.output);
  const source = {
    prompt: opts.prompt,
    project: resolve(opts.project),
    route: opts.route,
    userModule: opts.userModule,
  };
  const credential =
    /(?:op_(?:test|admin|direct|service|ops|recovery)_|oplocal_)[a-f0-9]{64}|(?:creem_(?:test|live|claim)_|(?:sk|rk)_(?:test|live)_|op_invite_)[\w-]{10,}/i;
  if ([output, ...Object.values(source)].some((value) => value && credential.test(value)))
    throw new ConnectIssue('credentials_found', '指令或路径疑似包含凭据，请移除后重试。');
  let root: string;
  try {
    root = realpathSync(source.project);
  } catch {
    throw new ConnectIssue('invalid_source', '请检查预设的原项目目录和读取权限。');
  }
  // saveProject rechecks this immediately before exclusive directory creation.
  try {
    checkOutput(root, output);
  } catch {
    throw new ConnectIssue(
      'invalid_output',
      '输出目录已存在或路径不可用，请在原项目之外指定可写的新目录。',
    );
  }
  const options = opts.cloud ? cloudPricing(opts.prompt) : undefined;
  if (options) source.prompt = options.pricing;
  const plan = prepareProject(source);
  if (credential.test(plan.route)) throw new ConnectIssue('credentials_found', '路由名称疑似包含凭据。');
  if (opts.cloud && plan.framework !== 'next')
    throw new ConnectIssue('local_only', 'Express 和 Hono 目前仅支持本机模拟，未连接云端项目。');
  const binding: Binding = options ? await validateCloud(plan.offer, env, options) : 'local';
  return { source, plan, binding, output };
}

// Return a deliberately narrow view. Paths, project identifiers, original
// requests, file contents and raw diagnostics stay inside the trusted CLI.
export async function checkConnectProject(
  opts: ConnectOptions,
  env: Partial<NodeJS.ProcessEnv> = process.env,
) {
  try {
    const { plan, binding } = await planConnection(opts, env);
    return {
      ready: true,
      mode: binding === 'local' ? 'local' : 'cloud',
      framework: plan.framework,
      route: plan.route,
      offer: plan.offer,
      ...(binding !== 'local' && binding.billing ? { billing: binding.billing } : {}),
      ...(binding !== 'local' && binding.wechat ? { wechat: true } : {}),
      ...(binding !== 'local' && binding.stripe ? { stripe: true } : {}),
      bridge: plan.bridge,
      identity: plan.userModule ? 'server' : 'browser',
      nextStep:
        '尚未写入文件。确认路由和定价后，可用相同指令生成副本。' +
        (plan.bridge ? '' : '生成后请按副本说明接入同源购买弹窗。') +
        (plan.userModule ? '' : '当前身份基于浏览器 Cookie，仅供演示。'),
    };
  } catch (err) {
    if (err instanceof ConnectIssue) return { error: { code: err.reason, message: err.message } };
    // A project scan and the pricing parser share one planning call. Separate
    // their failures without treating arbitrary project diagnostics as safe.
    try {
      parsePrompt(opts.cloud ? cloudPricing(opts.prompt).pricing : opts.prompt);
    } catch {
      return {
        error: {
          code: 'invalid_pricing',
          message: opts.cloud
            ? '请写明终身免费次数、每包或每月次数、支付宝人民币价格及 Creem 美元价格。可选微信支付与支付宝同价，Stripe 与 Creem 同价。'
            : '请写明终身免费次数、每包次数、支付宝人民币价格及 Creem 美元价格。',
        },
      };
    }
    return {
      error: {
        code: 'incompatible_project',
        message:
          '请用 inspect 检查 Next.js、Express 或 Hono 项目和静态 POST 接口。多个入口时请预选一个路由。',
      },
    };
  }
}

export async function connectProject(
  opts: ConnectOptions,
  env: Partial<NodeJS.ProcessEnv> = process.env,
) {
  const { source, plan, binding, output } = await planConnection(opts, env);
  const copy = prepareProject({ ...source, route: plan.route, output, binding });
  const checked = verifyProject(output);
  const nextSteps = [
    '先审阅副本的 package.json、业务代码和 onepay/README.md。在无密钥环境中安装依赖。',
    ...(copy.bridge ? [] : ['按副本说明接入同源购买弹窗，或前往 /onepay 测试购买。']),
    binding === 'local'
      ? '在副本目录清除云端、本机同步和沙箱配置，仅在本机启动开发服务器。'
      : '仅给已审阅的可信副本在服务端运行时注入相同的 ONEPAY_CLOUD_URL、ONEPAY_CLOUD_KEY 和所需站点令牌。仅在本机启动。',
    '在 /onepay 核对报价，试用后检查 402、各已启用渠道的模拟支付和原任务重试。本次仅静态验证，未执行应用或付款。',
  ];
  return {
    mode: binding === 'local' ? 'local' : 'cloud',
    framework: copy.framework,
    route: checked.route as string,
    offer: copy.offer,
    ...(binding !== 'local' && binding.billing ? { billing: binding.billing } : {}),
    ...(binding !== 'local' && binding.wechat ? { wechat: true } : {}),
    ...(binding !== 'local' && binding.stripe ? { stripe: true } : {}),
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
