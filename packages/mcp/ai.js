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

const clients = {
  cursor: '.cursor/mcp.json',
  claude: '.mcp.json',
  codex: '.codex/config.toml',
  gemini: '.gemini/settings.json',
};
const usage =
  'npm run ai -- cursor|claude|codex|gemini [--project 路径 | --ask] [--route /api/rewrite] [--name short-name] [--remove]';
const sample = fileURLToPath(new URL('../../example/copylab', import.meta.url));
const entry = fileURLToPath(new URL('./local.js', import.meta.url));
const prompt = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';

class SetupError extends Error {}
function requireThat(condition, message = usage) {
  if (!condition) throw new SetupError(message);
}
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
  requireThat(
    !route || (route.length <= 250 && /^\/api\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(route)),
  );
  return { tool, project, route, ask, remove, suffix: tool + (name ? '-' + name : '') };
}
async function askPath() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const path = (
      await rl.question('输入可信的 TypeScript Next.js 项目目录（直接粘贴路径，无需引号）\n> ')
    ).trim();
    requireThat(path, '项目路径不能为空。');
    return path;
  } finally {
    rl.close();
  }
}
function encode(tool, { command, args }) {
  if (tool === 'codex')
    return (
      '[mcp_servers.onepay-connect]\ncommand = ' +
      JSON.stringify(command) +
      '\nargs = ' +
      JSON.stringify(args) +
      '\n'
    );
  const server = tool === 'gemini' ? { command, args } : { type: 'stdio', command, args };
  return JSON.stringify({ mcpServers: { 'onepay-connect': server } }, null, 2) + '\n';
}
// Reject client variable substitutions and plausible credentials before
// persisting any local path or asking another program to interpret it.
function safePath(value) {
  return !/[\x00-\x1f\x7f$]|(?:op_(?:test|admin|direct|live|recovery|service|ops|invite)_|creem_(?:test|live|claim)_|ghp_|sk-)[a-z0-9_-]{10,}/i.test(
    value,
  );
}

async function check(server) {
  let client;
  try {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    client = new Client({ name: 'onepay-ai-setup', version: '0.8.0' });
    await client.connect(new StdioClientTransport({ ...server, stderr: 'ignore' }));
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    requireThat(
      names.join(',') === 'onepay_check_connect,onepay_connect' &&
        tools.every((t) => t.annotations?.openWorldHint === false),
      '请核对本地 MCP 服务和依赖版本。',
    );
    const { structuredContent: data } = await client.callTool({
      name: 'onepay_check_connect',
      arguments: { prompt },
    });
    requireThat(
      data?.ready && data.mode === 'local',
      '项目预检未通过。请检查依赖、Next.js App Router 和静态 POST 接口。存在多个接口时，请加 --route /api/rewrite 指定实际接口。',
    );
    return data.route;
  } catch (error) {
    if (error instanceof SetupError) throw error;
    throw new SetupError(
      'MCP 预检无法启动。请在 OnePay 根目录执行 npm ci 和 npm --prefix packages/mcp ci --ignore-scripts。',
    );
  } finally {
    await client?.close();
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
  const { tool, suffix, project, ask, route, remove } = options;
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
  const input = resolve(ask ? await askPath() : project || sample);
  checkDir(input);
  const source = realpathSync(input);
  requireThat(
    !inside(source, build) && !inside(workspace, source) && !inside(out, source),
    '请将 OnePay 目录和目标项目分开存放。',
  );
  requireThat(!stat(out), '副本目录已存在，未覆盖。请用 --name demo2 换一个新名称。');
  const server = { command: process.execPath, args: [entry, source, out, ...(route ? [route] : [])] };
  requireThat(
    [server.command, ...server.args].every(safePath),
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
  if (tool === 'codex')
    console.log(
      '从上述目录启动 Codex，审查父级仓库及工作区配置。仅信任经核对的项目。用 codex mcp list 检查服务。',
    );
  console.log(
    '审阅并允许 onepay-connect 后，可以发送以下指令。\n请先调用 onepay_check_connect，预检通过后调用 onepay_connect，为原项目生成独立的模拟收费副本。' +
      prompt,
  );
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
