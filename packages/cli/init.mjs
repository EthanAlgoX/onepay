#!/usr/bin/env node
import { cpSync, lstatSync, mkdirSync, readSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkConnectProject, connectProject } from '../../lib/connect.ts';
import { inspectProject, verifyProject } from '../../lib/integration/index.ts';
import { safeAgentPath, validRoute } from '../../lib/agent-route.mjs';
import {
  check,
  clients,
  encode,
  prompt,
  requireThat,
  selectRoute,
  SetupError,
  showInstructions,
} from '../mcp/setup.js';
import { version } from './package.json';
import { runReadiness } from '../../bin/readiness-core.mjs';
import { runRelay } from '../../bin/webhook-relay.mjs';
import { portableIntegration } from '../mcp/workflow-core.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = join(root, 'runtime');
const jsonMode = process.argv.slice(2).includes('--json');
const outputJSON = (data) => console.log(JSON.stringify(data));
const usage = `OnePay ${version} · 仅本地模拟 · 不会扣款
onepay integrate --demo             生成 CopyLab 副本、比对源码并演练双渠道
onepay integrate --prompt '${prompt}'    在原项目运行，一步生成并验收
onepay integrate --prompt - --json  从标准输入读取报价。加 --check 只预检，--verify 仅复验
onepay init                         在 Next.js、Express 或 Hono 项目根目录选择接入方式
onepay init --client codex          为 cursor / claude / codex / gemini 创建工作区
onepay init --prompt '${prompt}'    直接生成副本
onepay init --demo                  在当前目录生成 copylab-onepay/paid
onepay inspect --json               列出可用的静态 POST 接口
onepay init --prompt - --check --json   从标准输入读取报价，只预检。去掉 --check 生成副本
onepay verify --json                在生成的副本目录核对清单
onepay readiness [--production] [--json]  只读检查原项目或副本
onepay webhook [--demo] [--once]   运行商户 Webhook 转发器
可加 --route /api/rewrite 选定接口，--name demo2 为输出目录加后缀。
已有项目的输出位于项目同级的 <项目名>-onepay 目录。不会运行原项目脚本。`;

function readQuote() {
  // Bound stdin before decoding, including leading whitespace and trailing newlines.
  const bytes = Buffer.alloc(4097);
  let length = 0;
  while (length < bytes.length) {
    const count = readSync(0, bytes, length, bytes.length - length, null);
    if (!count) break;
    length += count;
  }
  const hint = '请通过标准输入提供一条 1000 字符以内的 UTF-8 定价指令。';
  requireThat(length < bytes.length, hint);
  let raw;
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)).trim();
  } catch {
    throw new SetupError(hint);
  }
  requireThat(raw && raw.length <= 1000, hint);
  return raw;
}

function options() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      tokens: true,
      options: {
        client: { type: 'string' },
        route: { type: 'string' },
        name: { type: 'string' },
        prompt: { type: 'string' },
        demo: { type: 'boolean' },
        check: { type: 'boolean' },
        verify: { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch {
    throw new SetupError(usage);
  }
  const { values: flags, positionals, tokens } = parsed;
  const keys = tokens.filter((t) => t.kind === 'option').map((t) => t.name);
  requireThat(keys.length === new Set(keys).size, usage);
  if (flags.help || flags.version) return flags;
  const [command = 'init'] = positionals;
  requireThat(
    positionals.length <= 1 && ['init', 'integrate', 'inspect', 'verify'].includes(command),
    usage,
  );
  flags.command = command;
  if (command !== 'init' && command !== 'integrate') {
    requireThat(
      keys.every((k) => k === 'json'),
      usage,
    );
    return flags;
  }
  requireThat(
    command === 'integrate' ? !flags.client && !(flags.check && flags.verify) : !flags.verify,
    usage,
  );
  requireThat(flags.client === undefined || Object.hasOwn(clients, flags.client), usage);
  requireThat(
    flags.name === undefined || /^[a-z0-9][a-z0-9-]{0,31}$/.test(flags.name),
    '名称限 1–32 个小写字母、数字和连字符，不能以连字符开头。',
  );
  requireThat(
    flags.route === undefined || validRoute(flags.route),
    '请指定静态 POST 接口，例如 --route /api/rewrite。',
  );
  requireThat(
    flags.prompt === undefined || (flags.prompt.trim().length > 0 && flags.prompt.length <= 1000),
    usage,
  );
  requireThat(!flags.client || !(flags.prompt || flags.check || flags.json), usage);
  requireThat(
    !(flags.check || flags.json || command === 'integrate') || flags.prompt || flags.demo,
    '请明确提供 --prompt 或 --demo，智能体可用 --prompt - 从标准输入读取。',
  );
  if (flags.prompt === '-') {
    flags.prompt = readQuote();
    flags.stdin = true;
  }
  return flags;
}

function inspect(project) {
  let info;
  try {
    info = inspectProject({ project });
  } catch {
    throw new SetupError('无法读取项目。请检查项目根目录、权限及源码中是否有敏感数据。');
  }
  return info;
}

async function plan(flags, project, output) {
  const info = inspect(project);
  requireThat(!info.issues.length, info.issues.join('\n'));
  requireThat(info.routes.length, '未找到可接入的静态 /api/... POST 接口。请检查框架、路由和处理函数。');
  let input, lines;
  async function ask(message) {
    input ??= createInterface({ input: process.stdin, output: process.stdout });
    lines ??= input[Symbol.asyncIterator]();
    process.stdout.write(message + '\n> ');
    const { done, value } = await lines.next();
    requireThat(!done, '输入结束，未写入文件。可用 --client 或 --prompt 指定接入方式。');
    return value.trim();
  }
  let tool = flags.client;
  let pricing = flags.prompt || prompt;
  try {
    if (!flags.demo && !tool && !flags.prompt) {
      const answer = await ask(
        '选择接入方式（输入序号，回车取消）\n  1. Cursor   2. Claude Code   3. Codex CLI   4. Gemini CLI   5. 直接生成副本',
      );
      requireThat(/^[1-5]$/.test(answer), '未选择有效方式，未写入文件。');
      tool = ['cursor', 'claude', 'codex', 'gemini'][Number(answer) - 1];
      if (!tool) pricing = (await ask('输入一句定价指令，回车使用示例报价。\n' + prompt)) || prompt;
    }
    if (flags.json || flags.check || flags.stdin)
      requireThat(
        flags.route || info.routes.length === 1,
        '请先用 inspect --json 查看接口，再用 --route 指定其中一个。',
      );
    const route = flags.route || (await selectRoute(info, ask)) || info.routes[0];
    requireThat(
      validRoute(route) && info.routes.includes(route),
      '没有找到可用的指定 POST 接口。请核对 --route。',
    );
    requireThat(
      pricing.length <= 1000 &&
        safeAgentPath(pricing.replace(/[\r\n$]/g, '')) &&
        !/-----BEGIN/.test(pricing),
      '请只输入定价，勿提供密钥。',
    );
    return { tool, request: { project, output, route, prompt: pricing } };
  } finally {
    input?.close();
  }
}

async function configure(tool, folder, { project, output, route }, demo) {
  // npx may evict its cache at any time. Only the private runtime travels with
  // the workspace. The original app remains the read-only MCP input.
  const local = join(folder, 'runtime');
  cpSync(runtime, local, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter(path) {
      const stat = lstatSync(path);
      requireThat(stat.isDirectory() || stat.isFile(), '运行包存在不支持的文件。');
      return true;
    },
  });
  if (demo) {
    const sample = join(folder, 'sample');
    cpSync(project, sample, { recursive: true, force: false, errorOnExist: true });
    project = sample;
  }
  const server = {
    command: process.execPath,
    args: [join(local, 'packages/mcp/local.js'), project, output, route],
  };
  const endpoint = await check(server, '本地 MCP 预检无法启动。请检查 Node.js 版本和下载包的完整性。');
  requireThat(endpoint === route, '预检返回的接口与选择不一致。');
  const workspace = join(folder, 'workspace');
  const file = join(workspace, clients[tool]);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, encode(tool, server), { flag: 'wx', mode: 0o600 });
  console.log('MCP 预检通过 · POST ' + endpoint + '\n用所选工具打开工作区 ' + workspace);
  showInstructions(tool);
  console.log('确认生成后请审阅副本 ' + output);
}

function integrate(flags, project, folder) {
  process.chdir(runtime);
  const result = portableIntegration({
    project,
    folder,
    route: flags.route,
    prompt: flags.prompt || prompt,
    check: flags.check,
    verify: flags.verify,
    adapters: join(runtime, 'adapter'),
  });
  if (result.error) {
    process.exitCode = 1;
    if (flags.json) return outputJSON(result);
    return console.error(result.error.message);
  }
  if (flags.json) return outputJSON(result);
  const { free, pack, cny, usd } = result.offer;
  console.log('OnePay ' + version + ' · 本地模拟 · ' + result.framework + ' · POST ' + result.route);
  console.log(
    `免费 ${free} 次 · 每包 ${pack} 次 · 支付宝 ¥${(cny / 100).toFixed(2)} · Creem US$${(usd / 100).toFixed(2)}`,
  );
  if (!result.bridge) console.log('请手动接入前端付费入口。');
  console.log('副本路径 · ' + join(folder, 'paid'));
  if (flags.check) return console.log('预检通过，未写入。去掉 --check 运行完整验收。');
  console.log(
    (result.written ? '已生成副本' : '已复验已有副本，未写入') +
      ' · 与本次读取的源码快照比对通过（' +
      result.acceptance.files.compared +
      ' 个文件）',
  );
  console.log('支付宝与 Creem 离线模拟均通过。请先阅读副本中的 onepay/README.md。');
  console.log(result.nextStep);
}

async function main() {
  if (process.argv[2] === 'readiness')
    return runReadiness(process.argv.slice(3), join(runtime, 'adapter'));
  if (process.argv[2] === 'webhook') {
    try {
      return await runRelay(process.argv.slice(3));
    } catch {
      throw new SetupError('转发器未完成。请核对通知开关、令牌、地址、签名密钥和连接。');
    }
  }
  const flags = options();
  if (flags.help || flags.version) return console.log(flags.version ? version : usage);
  const [major, minor] = process.versions.node.split('.').map(Number);
  requireThat(major > 22 || (major === 22 && minor >= 13), '请使用 Node.js 22.13 或更高版本。');
  const cwd = realpathSync('.');
  if (flags.command === 'inspect') {
    const { framework, routes, issues, warnings } = inspect(cwd);
    const eligible = routes.filter(validRoute).sort();
    const ready = !issues.length && eligible.length > 0;
    outputJSON({ framework, ready, routes: eligible, issues, warnings });
    if (!ready) process.exitCode = 1;
    return;
  }
  if (flags.command === 'verify') {
    const data = verifyProject(cwd);
    requireThat(validRoute(data.route), '无法核验接口。');
    outputJSON({
      verified: data.verified,
      route: data.route,
      bridge: data.bridge,
      verifiedFiles: data.verifiedFiles,
    });
    return;
  }
  const project = flags.demo ? join(root, 'example/copylab') : cwd;
  const folder =
    (flags.demo ? join(cwd, 'copylab-onepay') : cwd + '-onepay') + (flags.name ? '-' + flags.name : '');
  requireThat(
    basename(cwd) && [project, folder, process.execPath].every(safeAgentPath),
    '请选择不含变量或疑似凭据的项目目录。',
  );
  if (flags.command === 'integrate') return integrate(flags, project, folder);
  requireThat(
    !lstatSync(folder, { throwIfNoEntry: false }),
    '输出目录已存在，未覆盖。请用 --name demo2 指定新名称。',
  );
  if (!flags.json) console.log('OnePay ' + version + ' · 本地模拟 · 不登录支付平台，不执行应用脚本');
  const output = join(folder, 'paid');
  const { tool, request } = await plan(flags, project, output);
  process.chdir(runtime);
  // Do not inherit project IDs or payment credentials from the calling shell.
  const preview = await checkConnectProject(request, {});
  if (preview.error) throw new SetupError(preview.error.message);
  requireThat(
    preview.ready && preview.mode === 'local' && preview.route === request.route,
    '项目预检未通过。',
  );
  if (flags.check) return outputJSON(preview);
  mkdirSync(folder, { mode: 0o700 });
  try {
    if (tool) return await configure(tool, folder, request, flags.demo);
    const result = await connectProject(request, {});
    if (flags.json) {
      const { mode, framework, route, offer, verified, verifiedFiles, identity, bridge } = result;
      return outputJSON({ mode, framework, route, offer, verified, verifiedFiles, identity, bridge });
    }
    const { free, pack, cny, usd } = result.offer;
    console.log('已验证独立副本 · ' + result.framework + ' · POST ' + result.route + '\n' + output);
    console.log(
      `免费 ${free} 次 · 每包 ${pack} 次 · 支付宝 ¥${(cny / 100).toFixed(2)} · Creem US$${(usd / 100).toFixed(2)}`,
    );
    for (const warning of result.warnings) console.log('提示 · ' + warning);
    console.log('请先审阅副本的 onepay/README.md、代码和安装脚本。原项目保持不变。');
    if (flags.demo)
      console.log('审阅后进入副本目录，运行 npm install 和 npm run dev，打开 http://127.0.0.1:3192/');
  } catch (error) {
    // Only this invocation's exclusively created directory is eligible.
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}
main().catch((error) => {
  const message =
    error instanceof SetupError
      ? error.message
      : '无法完成接入。请检查目录、写入权限与安装包。已有目录不会覆盖。';
  if (jsonMode)
    outputJSON({
      error: { code: 'onepay_failed', message: message === usage ? '请检查命令和参数。' : message },
    });
  else console.error(message);
  process.exitCode = 1;
});
