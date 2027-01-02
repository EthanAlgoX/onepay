// Shared local workflow. MCP clients can submit one pricing sentence, never a
// directory. The portable CLI pins its own sibling output before entering here.
import { lstatSync, mkdirSync, realpathSync, rmdirSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { assess } from '../../bin/readiness-core.mjs';
import { runChannel } from '../../cloud/edge/diagnostics.mjs';
import { safeAgentPath, validRoute } from '../../lib/agent-route.mjs';
import { checkOutput, jsonFile, readProject } from '../../lib/integration/files.ts';
import { prepareLocalIntegration, verifyProject } from '../../lib/integration/index.ts';
import { parsePrompt } from '../../lib/prompt.ts';

const messages = {
  pricing_only: '请只提供定价，不要提供密钥、网址或其他参数。',
  invalid_pricing: '需要一次性免费次数、每包次数、支付宝人民币价格和 Creem 美元价格。',
  unsafe_path: '请核对预设目录。请勿使用链接、覆盖已有文件或让目录相互嵌套。',
  source_blocked: '请先解决原项目的诊断问题，检查框架、静态 POST 入口和凭据。',
  incompatible_project: '请检查预选路由、身份模块及项目结构。仅支持本机模拟。',
  wrong_copy: '副本与当前路由、定价、身份或本机配置不符。请核对预设目录和定价。',
  copy_diverged:
    '副本与本次读取的源码快照的预期生成结果不同。请保留原有文件，核对差异，并用新的输出路径重试。',
  unsafe_copy: '无法确认副本，或发现凭据及配置问题。请人工检查，不会改写旧目录。',
  missing_copy: '副本不存在。可用 onepay_apply 从原项目生成。',
  damaged_copy: '接入文件或清单有变动。可用 onepay_repair 在独立恢复目录重建。',
  recovery_required: '请预设 ONEPAY_CONNECT_RECOVERY_OUT 为未使用的独立目录，再重启服务。',
  verification_failed: '新副本验证未通过。请保留并检查它，不要启动。',
  rehearsal_failed: '离线双渠道演练未通过。请检查本地 OnePay 依赖和版本。',
  operation_failed: '操作未完成。请重新运行 onepay_plan，检查目录和预设配置。',
};
class Issue extends Error {
  constructor(code, checks = []) {
    super(messages[code]);
    this.code = code;
    this.checks = checks;
  }
}
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
const sensitive =
  /(?:op_(?:test|live|hook|direct|admin|invite|ops|service|recovery)_|oplocal_|whsec_|(?:sk|rk)_(?:test|live)_|creem_(?:live|test|claim)_|-----BEGIN|[A-Za-z0-9_-]{40,})/i;
function inside(base, path) {
  const rel = relative(base, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}
function directory(value) {
  if (!safeAgentPath(value) || !isAbsolute(value)) throw new Issue('unsafe_path');
  const path = resolve(value);
  const entry = stat(path);
  if (dirname(path) === path || (entry && !entry.isDirectory())) throw new Issue('unsafe_path');
  return entry ? realpathSync(path) : join(realpathSync(dirname(path)), basename(path));
}
function config(env) {
  const project = directory(env.ONEPAY_CONNECT_PROJECT);
  const primary = directory(env.ONEPAY_CONNECT_OUT);
  const recovery =
    env.ONEPAY_CONNECT_RECOVERY_OUT === undefined ? null : directory(env.ONEPAY_CONNECT_RECOVERY_OUT);
  const route = env.ONEPAY_CONNECT_ROUTE;
  const userModule = env.ONEPAY_CONNECT_USER_MODULE;
  if (
    !stat(project)?.isDirectory() ||
    (route !== undefined && (!validRoute(route) || sensitive.test(route))) ||
    (userModule !== undefined &&
      (!safeAgentPath(userModule) || !userModule || sensitive.test(userModule)))
  )
    throw new Issue('unsafe_path');
  const roots = [project, primary, ...(recovery ? [recovery] : [])];
  for (const [i, path] of roots.entries()) {
    if (roots.some((other, j) => i !== j && inside(path, other))) throw new Issue('unsafe_path');
  }
  if (
    (env.ONEPAY_CONNECT_CLOUD && env.ONEPAY_CONNECT_CLOUD !== '0') ||
    env.ONEPAY_CONNECT_PROJECT_ID ||
    env.ONEPAY_CLOUD_URL ||
    env.ONEPAY_CLOUD_KEY ||
    env.ONEPAY_LOCAL_KEY ||
    env.ONEPAY_SITES_TOKEN
  )
    throw new Issue('incompatible_project');
  return { roots, project, primary, recovery, route, userModule };
}
function recheck({ roots, project }) {
  if (!stat(project)?.isDirectory() || roots.some((path) => directory(path) !== path))
    throw new Issue('unsafe_path');
}
const failedChecks = (report) => report.checks.filter((c) => c.status === 'fail').map((c) => c.code);

function preflight(settings, prompt) {
  if (
    sensitive.test(prompt) ||
    !safeAgentPath(prompt.replaceAll('$', '')) ||
    /https?:\/\//i.test(prompt)
  )
    throw new Issue('pricing_only');
  try {
    parsePrompt(prompt);
  } catch {
    throw new Issue('invalid_pricing');
  }
  const { project, route, userModule } = settings;
  const report = assess({ project, route }, settings.env, settings.adapters);
  if (report.kind !== 'source' || !report.integrationReady)
    throw new Issue('source_blocked', failedChecks(report));
  try {
    const snapshot = prepareLocalIntegration({ project, route, userModule, prompt });
    const { plan } = snapshot;
    if (!validRoute(plan.route) || sensitive.test(plan.route)) throw Error();
    const review = [
      ...(report.checks.some((check) => check.code === 'scope') ? ['scope'] : []),
      ...(plan.bridge ? [] : ['bridge']),
      plan.userModule ? 'server_identity' : 'browser_identity',
    ];
    return { snapshot, plan, review };
  } catch {
    throw new Issue('incompatible_project');
  }
}

// A directory is never a write target once it exists. Only integrity failures
// qualify for rebuilding from the trusted original in a different directory.
function inspectCopy(path, plan, settings) {
  const prefix = join(path, 'onepay');
  if (!stat(path)?.isDirectory() || !stat(prefix)?.isDirectory()) throw new Issue('unsafe_copy');
  const report = assess({ project: path, route: plan.route }, settings.env, settings.adapters);
  const failures = failedChecks(report);
  if (report.kind === 'copy' && failures.length === 1 && failures[0] === 'integrity')
    return { state: 'damaged' };
  if (report.kind !== 'copy' || !report.integrationReady) throw new Issue('unsafe_copy', failures);
  const data = jsonFile(readProject(path).files, 'onepay/manifest.json');
  if (
    data.binding !== 'local' ||
    report.framework !== plan.framework ||
    data.route !== plan.route ||
    data.userModule !== plan.userModule ||
    data.bridge !== plan.bridge ||
    data.app !== plan.app ||
    Object.entries(plan.offer).some(([k, v]) => data.offer[k] !== v)
  )
    throw new Issue('wrong_copy');
  const { verifiedFiles } = verifyProject(path);
  return { state: 'verified', verifiedFiles };
}
function choose(settings, plan) {
  const { primary, recovery } = settings;
  const first = stat(primary) ? inspectCopy(primary, plan, settings) : { state: 'missing' };
  if (first.state === 'verified') return { ...first, copy: 'primary' };
  if (recovery && stat(recovery)) {
    const restored = inspectCopy(recovery, plan, settings);
    if (restored.state !== 'verified') throw new Issue('recovery_required');
    return { ...restored, copy: 'recovery' };
  }
  const copy = first.state === 'missing' ? 'primary' : 'recovery';
  if (settings[copy]) checkOutput(settings.project, settings[copy]);
  return { ...first, copy };
}
function exercise(offer) {
  const project = {
    id: 'local-workflow',
    name: 'OnePay',
    enabled: true,
    mode: 'test',
    feeBps: 100,
    channels: ['alipay', 'creem'],
    offer,
  };
  const channels = {};
  for (const channel of project.channels) {
    const result = runChannel(project, 'https://onepay.invalid', channel, false);
    if (result.status !== 'passed') throw new Issue('rehearsal_failed');
    channels[channel] = result.status;
  }
  return channels;
}
function failure(error, overrides = {}, writtenCopy) {
  const issue = error instanceof Issue ? error : new Issue('operation_failed');
  const message = overrides[issue.code] ?? issue.message;
  return {
    error: {
      code: issue.code,
      message: writtenCopy ? '已写入并保留新副本，验收未通过，请勿启动。' + message : message,
      checks: issue.checks,
    },
    ...(writtenCopy && {
      copy: writtenCopy,
      written: true,
      verified: false,
      executedApplication: false,
    }),
    productionReady: false,
  };
}

function workflow(settings, action, prompt) {
  recheck(settings);
  const { snapshot, plan, review } = preflight(settings, prompt);
  const { state, copy, verifiedFiles } = choose(settings, plan);
  const summary = {
    mode: 'local',
    framework: plan.framework,
    route: plan.route,
    offer: plan.offer,
    identity: plan.userModule ? 'server' : 'browser',
    bridge: plan.bridge,
    productionReady: false,
    executedApplication: false,
  };
  const target = settings[copy];
  if (action === 'plan') {
    if (settings.container) {
      if (state === 'damaged') throw new Issue('damaged_copy');
      if (state === 'verified' && !snapshot.compare(target)) throw new Issue('copy_diverged');
      return { ...summary, state, ready: true, written: false, copy, review };
    }
    const next =
      state === 'verified'
        ? 'onepay_verify'
        : state === 'missing'
          ? 'onepay_apply'
          : target
            ? 'onepay_repair'
            : null;
    return {
      ...summary,
      state,
      ready: !!next,
      written: false,
      copy,
      next,
      ...(!next && { message: messages.recovery_required }),
    };
  }
  if (state !== 'verified') {
    if (action === 'verify' || action === 'validate' || (state === 'damaged' && action !== 'repair'))
      throw new Issue(state === 'missing' ? 'missing_copy' : 'damaged_copy');
    if (!target) throw new Issue('recovery_required');
    recheck(settings);
    // Write exactly the inspected bytes. Never copy from or delete a damaged copy.
    if (settings.container) {
      mkdirSync(settings.container, { mode: 0o700 });
      try {
        recheck(settings);
        snapshot.write(target);
      } catch (error) {
        // Never recursively delete an output directory when creation races.
        try {
          rmdirSync(settings.container);
        } catch {
          /* Preserve nonempty output. */
        }
        throw error;
      }
    } else snapshot.write(target);
  }
  const written = state !== 'verified';
  try {
    const result = state === 'verified' ? { state, verifiedFiles } : inspectCopy(target, plan, settings);
    if (result.state !== 'verified') throw new Issue('verification_failed');
    let acceptance;
    if (action === 'integrate' || action === 'validate') {
      // The source is a per-invocation snapshot. Its directory is never locked.
      const files = snapshot.compare(target);
      if (!files) throw new Issue('copy_diverged');
      acceptance = { sourceMatched: true, source: 'snapshot', files, review };
    }
    return {
      ...summary,
      copy,
      written,
      verified: true,
      verifiedFiles: result.verifiedFiles,
      ...(acceptance && { acceptance }),
      simulations: exercise(plan.offer),
      nextStep: '请审阅副本、依赖和业务入口。已在内存中验证计费流程，未执行业务应用，禁止用于真实收费。',
    };
  } catch (error) {
    // The write completed before inspection. Never imply no copy was created,
    // and never remove a copy on a failed verification or rehearsal.
    if (!written) throw error;
    return failure(error, {}, copy);
  }
}

// No MCP server is started here. Pin the trusted adapter directory explicitly,
// because npx relocates the JS chunks separately from the template files.
export function portableIntegration({ project, folder, route, prompt, check, verify, adapters }) {
  try {
    const settings = config({
      ONEPAY_CONNECT_PROJECT: project,
      ONEPAY_CONNECT_OUT: folder,
      ONEPAY_CONNECT_ROUTE: route,
    });
    const container = settings.primary;
    const primary = join(container, 'paid');
    if (stat(container) && !stat(primary)) throw new Issue('unsafe_copy');
    return workflow(
      { ...settings, container, primary, adapters, env: {} },
      check ? 'plan' : verify ? 'validate' : 'integrate',
      prompt,
    );
  } catch (error) {
    return failure(error, {
      missing_copy: '副本不存在。请在原项目中去掉 --verify 后生成。',
      damaged_copy: '接入文件或清单有变动。请保留旧副本，加 --name second 生成独立副本。',
      source_blocked:
        '请用 onepay inspect --json 检查原项目和静态 POST 入口。多个入口需用 --route 指定。',
      operation_failed: '操作未完成。请检查目录、读写权限和安装包。',
    });
  }
}

const tools = {
  plan: '只读预检本机原项目和副本。返回框架、路由、定价、当前状态及下一步，不写入。',
  apply: '仅在用户要求生成时使用。在未使用的预设目录生成独立本机模拟副本，执行静态验证及内存演练。',
  verify: '只读复核副本、路由、定价和运行时。在隔离内存账本测试支付宝与 Creem，不运行应用。',
  repair:
    '仅在用户要求修复时使用。缺失副本可从原项目重建，损坏副本只向预设的新恢复目录重建并验证，保留旧副本。',
  integrate:
    '用户明确要求接入并验收时，只调用一次此工具。本机预检 Next.js、Express 或 Hono 项目，生成独立模拟收费副本，逐文件比对后演练支付宝和 Creem。已有副本仅复验，遇到差异即停止。不修复、不执行应用、不付款。',
};
export async function start() {
  const settings = config(process.env);
  const server = new McpServer(
    { name: 'onepay-workflow', version: '1.6.0' },
    {
      instructions:
        'For an explicit request to integrate and verify, call onepay_integrate once. For a preview use only onepay_plan. Keep the pricing sentence unchanged. Apply or repair only when explicitly requested. Never run untrusted code or ask for credentials. Static checks and in-memory simulations only.',
    },
  );
  for (const [action, description] of Object.entries(tools)) {
    const readOnly = action === 'plan' || action === 'verify';
    server.registerTool(
      'onepay_' + action,
      {
        description,
        // Do not repeat unexpected keys in validation errors.
        inputSchema: z.strictObject(
          { prompt: z.string().trim().min(1).max(1000) },
          { error: messages.pricing_only },
        ),
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      ({ prompt }) => {
        let result;
        try {
          result = workflow(settings, action, prompt);
        } catch (error) {
          result = failure(error);
        }
        return {
          structuredContent: result,
          content: [{ type: 'text', text: JSON.stringify(result) }],
          ...(result.error && { isError: true }),
        };
      },
    );
  }
  await server.connect(
    new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 1024 * 1024 }),
  );
}
