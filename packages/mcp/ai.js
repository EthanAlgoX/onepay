// Workspace-scoped MCP setup. Never edit the original app or a global profile.
import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import {
  clients,
  SetupError,
  requireThat as assertSetup,
  selectRoute,
  encode,
  check,
  showInstructions,
} from './setup.js';
import { safeAgentPath, validRoute } from '../../lib/agent-route.mjs';

const usage =
  'npm run ai -- cursor|claude|codex|gemini [--project 路径 | --ask] [--route /api/rewrite] [--name short-name] [--remove]';
const sample = fileURLToPath(new URL('../../example/copylab', import.meta.url));
const entry = fileURLToPath(new URL('./local.js', import.meta.url));
const requireThat = (condition, message = usage) => assertSetup(condition, message);
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
const checkDir = (path) =>
  requireThat(stat(path)?.isDirectory(), '请选择实际目录。工作区和项目目录不能使用符号链接。');
function inside(parent, path) {
  const rel = relative(parent, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}
function parse([tool, ...args]) {
  requireThat(Object.hasOwn(clients, tool));
  const opts = Object.create(null);
  while (args.length) {
    const key = args.shift();
    requireThat(['--project', '--route', '--name', '--ask', '--remove'].includes(key) && !(key in opts));
    const flag = key === '--ask' || key === '--remove';
    if (!flag) requireThat(args[0] && !args[0].startsWith('--'));
    opts[key] = flag ? true : args.shift();
  }
  const {
    '--project': project,
    '--name': name,
    '--route': route,
    '--ask': ask,
    '--remove': remove,
  } = opts;
  requireThat(!(project && ask) && !(remove && (project || route || ask)));
  requireThat(!name || /^[a-z0-9][a-z0-9-]{0,31}$/.test(name));
  requireThat(!route || validRoute(route));
  return { tool, project, route, ask, remove, suffix: tool + (name ? '-' + name : '') };
}
async function chooseRoute(project, question) {
  let info;
  try {
    const { tsImport } = await import('tsx/esm/api');
    const { inspectProject } = await tsImport('../../lib/integration/index.ts', {
      parentURL: import.meta.url,
      tsconfig: false,
    });
    info = inspectProject({ project });
  } catch {
    throw new SetupError('读取项目失败。请检查 OnePay 依赖、项目目录和源码中的敏感信息。');
  }
  return selectRoute(info, question);
}
async function projectSettings({ ask, project, route }, build, workspace, out) {
  // Keep a single iterator across both questions so piped lines survive inspection.
  const rl = ask && createInterface({ input: process.stdin, output: process.stdout });
  const lines = rl && rl[Symbol.asyncIterator]();
  async function question(message) {
    process.stdout.write(message + '\n> ');
    const { done, value } = await lines.next();
    requireThat(!done, '输入已结束，未写入配置。');
    return value.trim();
  }
  try {
    const path = ask
      ? await question('输入可信的 Next.js、Express 或 Hono 项目目录（直接粘贴路径，无需引号）')
      : project || sample;
    requireThat(path, '项目路径不能为空。');
    const input = resolve(path);
    checkDir(input);
    const source = realpathSync(input);
    requireThat(safeAgentPath(source), '路径中含有变量、疑似凭据或不支持的字符。');
    requireThat(
      !inside(source, build) && !inside(workspace, source) && !inside(out, source),
      '请将 OnePay 目录和目标项目分开存放。',
    );
    if (ask && !route) route = await chooseRoute(source, question);
    return { source, route };
  } finally {
    if (rl) rl.close();
  }
}
const fingerprint = (text) => 'onepay-ai-v1 ' + createHash('sha256').update(text).digest('hex') + '\n';
const conflict = '工作区已有内容、配置不同或文件已改动，未覆盖。可用 --name demo2 另建工作区。';
function readOwned(path) {
  const info = stat(path);
  requireThat(info?.isFile() && info.nlink === 1 && info.size < 64 * 1024, conflict);
  return readFileSync(path);
}
function removeEmpty(dir) {
  try {
    rmdirSync(dir);
  } catch (error) {
    if (!['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
  }
}
function verify(workspace, file, marker) {
  checkDir(workspace);
  checkDir(dirname(file));
  const content = readOwned(file);
  requireThat(readOwned(marker).equals(Buffer.from(fingerprint(content))), conflict);
  return content;
}
async function setup(options) {
  const { tool, suffix, remove } = options;
  const base = realpathSync('.');
  const build = join(base, 'build');
  const workspace = join(build, 'onepay-' + suffix);
  const out = join(build, 'paid-' + suffix);
  const file = join(workspace, clients[tool]);
  const marker = join(workspace, '.onepay-mcp');
  if (stat(build)) checkDir(build);
  if (remove) {
    verify(workspace, file, marker);
    unlinkSync(file);
    unlinkSync(marker);
    if (dirname(file) !== workspace) removeEmpty(dirname(file));
    removeEmpty(workspace);
    console.log('已移除本工具生成的 MCP 配置。原项目、已生成的应用副本和其他文件保留。');
    return;
  }
  requireThat(!stat(out), '副本目录已存在，未覆盖。请用 --name demo2 换一个新名称。');
  const { source, route } = await projectSettings(options, build, workspace, out);
  const server = { command: process.execPath, args: [entry, source, out, ...(route ? [route] : [])] };
  requireThat(
    [server.command, ...server.args].every(safeAgentPath),
    '路径中含有变量、疑似凭据或不支持的字符。',
  );
  const content = encode(tool, server);
  const exists = !!stat(workspace);
  if (exists) requireThat(verify(workspace, file, marker).equals(Buffer.from(content)), conflict);
  if (!stat(build)) mkdirSync(build, { mode: 0o700 });
  const endpoint = await check(server);
  // A second setup racing us cannot take over an existing workspace.
  checkDir(build);
  requireThat(!stat(out), conflict);
  if (exists) requireThat(verify(workspace, file, marker).equals(Buffer.from(content)), conflict);
  else {
    mkdirSync(workspace, { mode: 0o700 });
    if (dirname(file) !== workspace) mkdirSync(dirname(file), { mode: 0o700 });
    const exclusive = { flag: 'wx', mode: 0o600 };
    writeFileSync(file, content, exclusive);
    writeFileSync(marker, fingerprint(content), exclusive);
  }
  console.log('模拟模式 · MCP 预检通过 · ' + endpoint);
  console.log((exists ? '已核对配置 ' : '已创建配置 ') + relative(base, file));
  console.log('在开发工具中打开并核对工作区 ' + relative(base, workspace));
  showInstructions(tool);
  console.log('副本将写入 ' + relative(base, out) + '，请先审阅再运行。');
}

const args = process.argv.slice(2);
try {
  if (args.length === 1 && args[0] === '--help') console.log(usage);
  else await setup(parse(args));
} catch (e) {
  console.error(
    e instanceof SetupError ? e.message : '无法安全操作工作区。请检查依赖、目录和文件权限。',
  );
  process.exitCode = 1;
}
