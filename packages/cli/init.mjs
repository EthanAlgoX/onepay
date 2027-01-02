#!/usr/bin/env node
import { cpSync, lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkConnectProject, connectProject } from '../../lib/connect.ts';
import { inspectProject } from '../../lib/integration/index.ts';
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

const root = fileURLToPath(new URL('../', import.meta.url));
const runtime = join(root, 'runtime');
const usage = `OnePay ${version} · 仅本地模拟 · 不会扣款
onepay init                         在可信的 Next.js 项目根目录选择接入方式
onepay init --client codex          为 cursor / claude / codex / gemini 创建工作区
onepay init --prompt '${prompt}'    直接生成副本
onepay init --demo                  在当前目录生成 copylab-onepay/paid
可加 --route /api/rewrite 选定接口，--name demo2 为输出目录加后缀。
已有项目的输出位于项目同级的 <项目名>-onepay 目录。不会运行原项目脚本。`;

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
  requireThat(positionals.length === 1 && positionals[0] === 'init', usage);
  requireThat(flags.client === undefined || Object.hasOwn(clients, flags.client), usage);
  requireThat(
    flags.name === undefined || /^[a-z0-9][a-z0-9-]{0,31}$/.test(flags.name),
    '名称限 1–32 个小写字母、数字和连字符，不能以连字符开头。',
  );
  requireThat(
    flags.route === undefined || validRoute(flags.route),
    '请指定静态 POST 接口，例如 --route /api/rewrite。',
  );
  requireThat(flags.prompt === undefined || flags.prompt.trim().length > 0, usage);
  requireThat(!flags.client || (!flags.demo && !flags.prompt), usage);
  return flags;
}

async function plan(flags, project, output) {
  let info;
  try {
    info = inspectProject({ project });
  } catch {
    throw new SetupError('无法读取项目。请检查项目根目录、权限及源码中是否有敏感数据。');
  }
  requireThat(!info.issues.length, info.issues.join('\n'));
  requireThat(
    info.routes.length,
    '找不到合适的 /api/.../route.ts。请选择包含静态 POST 接口的 TypeScript Next.js 项目。',
  );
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
    const route = flags.route || (await selectRoute(info, ask)) || info.routes[0];
    requireThat(
      validRoute(route) && info.routes.includes(route),
      '没有找到可用的指定 POST 接口。请核对 --route。',
    );
    requireThat(
      pricing.length <= 1000 &&
        safeAgentPath(pricing.replaceAll('$', '')) &&
        !/-----BEGIN/.test(pricing),
      '请只输入定价，勿提供密钥。',
    );
    return { tool, request: { project, output, route, prompt: pricing } };
  } finally {
    input?.close();
  }
}

async function configure(tool, folder, { project, output, route }) {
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

async function main() {
  const flags = options();
  if (flags.help || flags.version) return console.log(flags.version ? version : usage);
  const [major, minor] = process.versions.node.split('.').map(Number);
  requireThat(major > 22 || (major === 22 && minor >= 13), '请使用 Node.js 22.13 或更高版本。');
  const cwd = realpathSync('.');
  const project = flags.demo ? join(root, 'example/copylab') : cwd;
  const folder =
    (flags.demo ? join(cwd, 'copylab-onepay') : cwd + '-onepay') + (flags.name ? '-' + flags.name : '');
  requireThat(
    basename(cwd) && [project, folder, process.execPath].every(safeAgentPath),
    '请选择不含变量或疑似凭据的项目目录。',
  );
  requireThat(
    !lstatSync(folder, { throwIfNoEntry: false }),
    '输出目录已存在，未覆盖。请用 --name demo2 指定新名称。',
  );
  console.log('OnePay ' + version + ' · 本地模拟 · 不登录支付平台，不执行应用脚本');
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
  mkdirSync(folder, { mode: 0o700 });
  try {
    if (tool) return await configure(tool, folder, request);
    const result = await connectProject(request, {});
    const { free, pack, cny, usd } = result.offer;
    console.log('已验证独立副本 · POST ' + result.route + '\n' + output);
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
  console.error(
    error instanceof SetupError
      ? error.message
      : '无法完成接入。请检查目录、写入权限与安装包。已有目录不会覆盖。',
  );
  process.exitCode = 1;
});
