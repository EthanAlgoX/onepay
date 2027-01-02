// Offline only. Never import code or load environment files from the target.
// Keep output independent of filenames, user text, account IDs and raw errors.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { inspectProject, verifyProject } from '../lib/integration/index.ts';
import { readProject, jsonFile } from '../lib/integration/files.ts';
import { validateUserModule } from '../lib/integration/syntax.ts';
import { validRoute } from '../lib/agent-route.mjs';
import { OnePay } from '../packages/sdk/index.js';
import { settings as relaySettings } from './webhook-relay.mjs';

const manifest = 'onepay/manifest.json';
const publicSecret =
  /(?:NEXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_)(?:ONEPAY|CREEM|ALIPAY)_[A-Z0-9_]*(?:KEY|SECRET|TOKEN)/i;
const literal = /(?:op_live_|op_hook_|whsec_)[\w-]{10,}/i;
const help = 'onepay readiness [--project <应用目录>] [--route /api/rewrite] [--production] [--json]';

// This checks URL shape only. No DNS lookup, transport or credential validation.
function webAddress(value, originOnly = false) {
  if (!value || value.length > 2048 || /[\s\\?#@]/.test(value)) return;
  const url = URL.parse(value);
  if (!url || !/^https?:\/\//.test(value)) return;
  if (originOnly && url.origin !== value.replace(/\/$/, '')) return;
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return 'loopback';
  if (url.protocol !== 'https:') return;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(url.hostname) &&
    !/\.(?:localhost|local|internal|test|invalid|example)$/i.test(url.hostname)
    ? 'https'
    : 'private';
}

function checkSettings(add, env, binding, kind) {
  const flags = ['ONEPAY_ENABLE_LIVE', 'ONEPAY_DIRECT_ENABLE_LIVE', 'ONEPAY_ALLOW_SANDBOX'];
  const safe =
    flags.every((name) => !env[name] || env[name] === '0') &&
    (env.ONEPAY_PAYMENT_ENV ?? 'test') === 'test' &&
    !env.ONEPAY_CREEM_API_KEY &&
    !env.CREEM_LIVE_API_KEY &&
    (!env.ONEPAY_PLAN_MODE || env.ONEPAY_PLAN_MODE === 'mock');
  add(
    'simulation',
    safe ? 'pass' : 'fail',
    safe
      ? '进程环境中未启用支付网关或正式模式。'
      : '请使用 test 环境，关闭正式、直连和沙箱开关，移除网关密钥并使用模拟套餐。',
  );
  const exposed = Object.keys(env).some((key) => publicSecret.test(key) && env[key]);
  add(
    'client-env',
    exposed ? 'fail' : 'pass',
    exposed
      ? '发现可能暴露给浏览器的支付凭据。请从公开变量移除并检查历史发布。'
      : '未发现采用常见公开前缀的支付密钥环境变量。',
  );

  const {
    ONEPAY_CLOUD_URL: baseUrl,
    ONEPAY_CLOUD_KEY: apiKey,
    ONEPAY_SITES_TOKEN: sitesToken,
    ONEPAY_LOCAL_KEY: local,
    ONEPAY_CONNECT_PROJECT_ID: projectId,
  } = env;
  const cloud = !!(baseUrl || apiKey || sitesToken);
  const pinned = binding && binding !== 'local';
  let valid = !local || /^oplocal_[a-f0-9]{64}$/.test(local);
  if ((binding === 'local' && (cloud || local)) || (pinned && !cloud) || (cloud && local)) valid = false;
  if (cloud && valid) {
    try {
      // Reuse the SDK's existing argument checks, with no transport available.
      new OnePay({
        baseUrl,
        apiKey,
        sitesToken: sitesToken || undefined,
        fetch() {
          throw Error();
        },
      });
      const hash = createHash('sha256')
        .update(JSON.stringify([new URL(baseUrl).origin]))
        .digest('hex');
      if (pinned && (binding.originHash !== hash || (projectId && projectId !== binding.projectId)))
        valid = false;
    } catch {
      valid = false;
    }
  }
  add(
    'binding',
    !valid ? 'fail' : kind === 'copy' && !binding ? 'review' : 'pass',
    !valid
      ? binding === 'local'
        ? '本地模拟副本不能使用云端、站点或同步配置。'
        : '核对测试地址、测试密钥、站点令牌、绑定来源和项目编号。云端与本机同步不能混用。'
      : kind === 'copy' && !binding
        ? '副本未锁定计费来源，建议用 connect 重新生成。'
        : cloud
          ? '云端参数格式和适用的来源约束通过。未验证密钥归属或网络可用性。'
          : '未检测到云端参数冲突。',
  );

  const host = webAddress(env.ONEPAY_PUBLIC_URL, true);
  add(
    'public-origin',
    host === 'https' ? 'pass' : 'blocked',
    host === 'https' ? '公开服务地址符合 HTTPS 域名格式。' : '上线前需核对公开服务的 HTTPS 源站和证书。',
    'production',
  );
  let receiver;
  if (['URL', 'TOKEN', 'SECRET', 'SOURCE'].some((key) => env['ONEPAY_WEBHOOK_' + key])) {
    try {
      const relay = relaySettings(env);
      const originHash = createHash('sha256')
        .update(JSON.stringify([new URL(relay.source).origin]))
        .digest('hex');
      if (pinned && (binding.projectId !== relay.projectId || binding.originHash !== originHash))
        throw Error();
      receiver = webAddress(relay.target);
      add('webhook', 'pass', '转发器配置格式和适用的项目约束通过，未投递事件。');
    } catch {
      add(
        'webhook',
        'fail',
        '请核对通知令牌、签名密钥、目标地址及项目来源。地址不可包含身份信息、查询或片段。',
      );
    }
  } else {
    add('webhook', 'review', '本进程未配置 Webhook。转发器可独立运行，请在其环境中核对。');
  }
  add(
    'webhook-delivery',
    receiver === 'https' ? 'review' : 'blocked',
    receiver === 'https'
      ? '请验证收件端签名、时间窗、重复事件、重试和退款处理。'
      : '尚未确认公开 HTTPS 收件端。使用独立转发器时需另行验收。',
    'production',
  );
}

function inspectSource(project, route, add) {
  const source = inspectProject({ project });
  const routes = source.routes.filter(validRoute);
  const supported = !source.issues.length;
  add(
    'framework',
    supported ? 'pass' : 'fail',
    supported
      ? '框架和项目结构符合生成条件。'
      : '请核对框架、已有支付逻辑和项目结构，可用 inspect 查看接入限制。',
  );
  const chosen = route ? routes.includes(route) : routes.length === 1;
  add(
    'route',
    chosen ? 'pass' : 'fail',
    chosen
      ? '已定位可接入的静态 POST 路由。'
      : routes.length > 1
        ? '发现多个入口，请用 --route 指定一个静态 POST 路由。'
        : '请核对 --route 和静态 POST 处理函数，动态或流式入口需手动适配。',
  );
  if (source.warnings.length || source.skippedRoutes.length)
    add('scope', 'review', '核对安装脚本、中间件和其他可能触发同一任务的入口。');
  add('identity', 'review', '生成副本时需单独指定可信的服务端身份模块，现有登录依赖不能证明用户绑定。');
  return source.framework;
}

function inspectCopy(project, route, files, data, add, adapters) {
  const next = ['0.3', '0.4', '0.8'].includes(data.version);
  const framework = next ? 'next' : data.framework;
  if (
    (!next && !['hono', 'express'].includes(framework)) ||
    (next && data.framework && data.framework !== 'next') ||
    typeof data.bridge !== 'boolean' ||
    !validRoute(data.route) ||
    !['cny', 'usd', 'pack', 'free'].every(
      (key) =>
        Number.isSafeInteger(data.offer?.[key]) &&
        data.offer[key] >= (key === 'free' ? 0 : 1) &&
        data.offer[key] <= (['pack', 'free'].includes(key) ? 100000 : 99999999),
    ) ||
    (next && data.version !== '0.8' && data.binding != null)
  )
    throw Error();
  const result = verifyProject(project);
  if (data.userModule) validateUserModule(data.userModule, files.get(data.userModule).toString());
  const templates = next
    ? ['runtime.ts', ...(data.version === '0.3' ? [] : ['cloud.ts'])]
    : ['runtime.mjs'];
  const same = templates.every((name) =>
    files.get('onepay/' + name)?.equals(readFileSync(join(adapters, next ? '' : 'node', name))),
  );
  add(
    'integrity',
    same ? 'pass' : 'fail',
    same
      ? '受保护路由、清单校验值和当前运行时模板一致。'
      : '运行时模板与当前仓库版本不同，请核对生成器版本和改动。',
  );
  add(
    'route',
    !route || result.route === route ? 'pass' : 'fail',
    !route || result.route === route ? '已核对受保护的静态 POST 入口。' : '指定入口与受保护路由不同。',
  );
  add(
    'bridge',
    result.bridge ? 'pass' : 'review',
    result.bridge ? '清单记录了自动插入的收银台组件。' : '请手动处理 402，检查付款后以原任务号重试。',
  );
  if (data.userModule) {
    add('identity', 'review', '已找到服务端 userFor 接口，需人工确认未登录拒绝和跨账号隔离。');
  } else {
    add(
      'identity',
      'blocked',
      '浏览器演示身份不能用于生产权益发放。请接入可信的服务端用户身份。',
      'production',
    );
  }
  return framework;
}

export function assess(
  { project, route, production = false },
  env = process.env,
  adapters = fileURLToPath(new URL('../adapter/', import.meta.url)),
) {
  const checks = [];
  const add = (code, status, message, scope = 'integration') =>
    checks.push({ code, status, scope, message });
  let framework,
    binding,
    kind = 'unknown';
  try {
    const { files, root } = readProject(project);
    const publicCode = [...files].some(([file, bytes]) => {
      if (!/\.(?:[cm]?[jt]sx?|jsonc?|html|mdx?|ya?ml|toml)$/i.test(file)) return false;
      const text = bytes.toString();
      return publicSecret.test(text) || literal.test(text);
    });
    add(
      'source-secrets',
      publicCode ? 'fail' : 'pass',
      publicCode
        ? '发现公开凭据引用或疑似硬编码的密钥，请移除并检查是否需要轮换。'
        : '已扫描可接入文件中的常见凭据格式，未读取隐藏配置文件。',
    );
    if (files.has(manifest) || lstatSync(join(root, 'onepay'), { throwIfNoEntry: false })) {
      kind = 'copy';
      const data = jsonFile(files, manifest);
      framework = inspectCopy(project, route, files, data, add, adapters);
      binding = data.binding;
    } else {
      kind = 'source';
      framework = inspectSource(project, route, add);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('发现疑似硬编码'))
      add('source-secrets', 'fail', '发现疑似硬编码凭据或数据库，请移至源码之外并核对历史提交。');
    else if (kind === 'copy')
      add(
        'integrity',
        'fail',
        '接入文件、身份模块、路由或报价与清单不一致，请检查改动或从原项目生成新副本。',
      );
    else add('project', 'fail', '无法安全读取项目。请指定真实应用根目录，检查文件规模和 package.json。');
  }
  checkSettings(add, env, binding, kind);
  add(
    'payment-mode',
    'blocked',
    kind === 'copy'
      ? '生成副本仅用于本机或云端测试，禁止真实收费或交付。'
      : '未验证可投产的收款实现。原项目检查只评估是否适合生成模拟副本。',
    'production',
  );
  add('operations', 'review', '请独立验收订单核验、退款对账、告警、备份恢复和故障回滚。', 'production');
  const integrationReady = checks.every((c) => c.status !== 'fail');
  const productionReady = integrationReady && checks.every((c) => c.status === 'pass');
  return {
    schema: 'onepay.readiness/v1',
    kind,
    framework,
    target: production ? 'production' : 'integration',
    integrationReady,
    productionReady,
    ok: production ? productionReady : integrationReady,
    checks,
  };
}

export function runReadiness(args, adapters) {
  let options;
  try {
    const { values, tokens } = parseArgs({
      args,
      tokens: true,
      options: {
        project: { type: 'string' },
        route: { type: 'string' },
        production: { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
    if (values.help) return console.log(help);
    if (adapters) values.project ??= '.';
    if (
      !values.project?.trim() ||
      (values.route !== undefined && !validRoute(values.route)) ||
      tokens.length !== new Set(tokens.map((t) => t.name)).size
    )
      throw Error();
    options = values;
  } catch {
    console.error(
      args.includes('--json') ? JSON.stringify({ ok: false, error: 'invalid_arguments' }) : help,
    );
    process.exitCode = 2;
    return;
  }
  const report = assess(options, process.env, adapters);
  if (options.json) console.log(JSON.stringify(report));
  else {
    const kind = { source: '原项目', copy: '生成副本', unknown: '未识别项目' };
    console.log(
      'OnePay · 离线接入诊断 · ' +
        kind[report.kind] +
        (report.framework ? ' · ' + report.framework : ''),
    );
    const labels = { pass: '通过', fail: '失败', review: '需复核', blocked: '阻止上线' };
    for (const item of report.checks) console.log('[' + labels[item.status] + '] ' + item.message);
    console.log('静态接入检查' + (report.integrationReady ? '通过' : '失败') + '，未获准生产收款。');
  }
  if (!report.ok) process.exitCode = 1;
}
