// Manage the local workflow in its own workspace, never in the application,
// an existing client profile or a global config. No command is read from disk.
import { spawnSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clients, prompt } from './setup.js';
import { safeAgentPath, validRoute } from '../../lib/agent-route.mjs';

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const entry = join(root, 'packages/mcp/workflow.js');
const base = realpathSync('.');
const build = join(base, 'build');
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
const messages = {
  usage:
    'npm run ai:install -- cursor|claude|codex|gemini [--project 路径] [--route /api/rewrite] [--name demo] [--deps] [--doctor | --repair | --undo] [--json]',
  path: '路径不安全。请使用独立的实际项目目录，避免链接、嵌套、凭据及共享文件。',
  dependencies:
    '请检查 OnePay 依赖。全新源码可加 --deps；已有依赖请在 OnePay 根目录核对 npm ci 和 npm --prefix packages/mcp ci --ignore-scripts。',
  not_installed: '尚未安装。请使用相同的助手和工作区名称完成首次安装。',
  unowned: '无法确认工作区归属或绑定的项目不同。保留原目录，使用 --name demo2 新建工作区。',
  conflict: '检测到自定义设置或无法识别的内容。请人工核对，或用 --name demo2 新建工作区。',
  missing: '助手配置缺失。加 --repair 从已记录的项目设置恢复。',
  drift: '助手配置不完整或已停用。加 --repair 备份并恢复。',
  stale: '配置已变化。请先重新执行 --doctor 核对。',
  backup: '没有可安全回退的修复记录。已保留现有设置。',
  occupied: '输出路径已被占用。请用 --name demo2 预留独立副本目录。',
  source: '原项目预检未通过。请检查框架、依赖声明、静态 POST 接口与硬编码凭据。',
  route: '未能确定唯一收费入口。请用 --route /api/rewrite 指定实际静态 POST 接口。',
  service: '无法验证五个本机工具。请核对 Node.js 版本和 OnePay 依赖，勿启用云端或真实支付。',
  io: '无法完成工作区操作。请检查文件权限和剩余空间，再执行 --doctor。',
};
class Problem extends Error {}
function assert(ok, code = 'usage') {
  if (!ok) throw new Problem(code);
}
function parse([client, ...args]) {
  assert(Object.hasOwn(clients, client));
  const opts = Object.create(null);
  while (args.length) {
    const key = args.shift();
    assert(!Object.hasOwn(opts, key));
    if (['--project', '--route', '--name'].includes(key)) {
      assert(args[0] && !args[0].startsWith('--'));
      opts[key] = args.shift();
    } else {
      assert(['--doctor', '--repair', '--undo', '--deps', '--json'].includes(key));
      opts[key] = true;
    }
  }
  const modes = ['--doctor', '--repair', '--undo'].filter((key) => opts[key]);
  assert(modes.length <= 1);
  const action = modes.length ? modes[0].slice(2) : 'install';
  const name = opts['--name'] || '';
  const project = opts['--project'],
    route = opts['--route'];
  const deps = !!opts['--deps'];
  assert(!name || (/^[a-z0-9][a-z0-9-]{0,31}$/.test(name) && safeAgentPath(name)));
  assert(action === 'install' || (!project && !route));
  assert(!deps || ['install', 'repair'].includes(action));
  assert(!route || validRoute(route));
  return { client, project, route, action, deps, name };
}
const fingerprint = (value) => createHash('sha256').update(value).digest('hex');
function inside(dir, path) {
  const rel = relative(dir, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
}
function sourceDir(value) {
  const path = resolve(value);
  assert(stat(path)?.isDirectory(), 'path');
  const source = realpathSync(path);
  assert(
    [source, entry, base, process.execPath].every(safeAgentPath) &&
      !inside(source, build) &&
      !inside(build, source) &&
      !inside(source, root),
    'path',
  );
  return source;
}
function directories(...paths) {
  for (const path of paths) {
    const found = stat(path);
    assert(!found || (found.isDirectory() && realpathSync(path) === path), 'path');
  }
}
function read(path) {
  const info = stat(path);
  if (!info) return null;
  assert(info.isFile() && info.nlink === 1 && info.size <= 65536, 'path');
  const raw = readFileSync(path),
    s = raw.toString('utf8');
  assert(Buffer.from(s).equals(raw), 'conflict');
  return s;
}
function unpack(text, code) {
  try {
    const { data, digest } = JSON.parse(text);
    if (data && digest === fingerprint(JSON.stringify(data))) return data;
  } catch {}
  throw new Problem(code);
}
function pack(data) {
  return JSON.stringify({ data, digest: fingerprint(JSON.stringify(data)) }) + '\n';
}
const exclusive = { mode: 0o600, flag: 'wx' };
function replace(path, old, value) {
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, value, exclusive);
  try {
    assert(read(path) === old, 'stale');
    renameSync(temp, path);
  } catch (e) {
    unlinkSync(temp);
    throw e;
  }
}

// Dependency setup is explicit and restricted to this trusted checkout. Never
// run install scripts or replace an existing node_modules, even during repair.
function dependencies(allow) {
  for (const [dir, check] of [
    [root, 'tsx'],
    [join(root, 'packages/mcp'), '@modelcontextprotocol/sdk'],
  ]) {
    const deps = join(dir, 'node_modules');
    if (!stat(deps) && allow) {
      const npm = process.env.npm_execpath;
      assert(
        base === root &&
          npm &&
          isAbsolute(npm) &&
          basename(npm) === 'npm-cli.js' &&
          stat(join(dir, 'package-lock.json'))?.isFile(),
        'dependencies',
      );
      const run = spawnSync(
        process.execPath,
        [npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund', '--include=dev'],
        {
          cwd: dir,
          timeout: 180000,
          stdio: 'ignore',
          shell: false,
        },
      );
      assert(run.status === 0, 'dependencies');
    }
    assert(
      stat(deps)?.isDirectory() && stat(join(deps, check, 'package.json'))?.isFile(),
      'dependencies',
    );
  }
}
function config(client, server) {
  if (client === 'codex') {
    return [
      '[mcp_servers.onepay-workflow]',
      'command = ' + JSON.stringify(server.command),
      'args = ' + JSON.stringify(server.args),
      '[mcp_servers.onepay-workflow.env]',
      ...Object.entries(server.env).map(([k, v]) => k + ' = ' + JSON.stringify(v)),
      '',
    ].join('\n');
  }
  return (
    JSON.stringify(
      {
        mcpServers: {
          'onepay-workflow': { ...(client === 'claude' ? { type: 'stdio' } : {}), ...server },
        },
      },
      null,
      2,
    ) + '\n'
  );
}

// Only repair a missing, reset, truncated or disabled generated profile.
// Unknown keys and alternate commands are never executed, copied or replaced.
function repairable(current, expected, client) {
  if (current === null || expected.startsWith(current) || !current.trim()) return true;
  if (client === 'codex') {
    const lines = expected.split('\n');
    let i = 0;
    for (const line of current.split(/\r?\n/)) {
      if (!line.trim() || (i > 0 && i <= 3 && line === 'enabled = false')) continue;
      const match = lines.indexOf(line, i);
      if (match < 0) return false;
      i = match + 1;
    }
    return true;
  }
  function subset(value, original) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return JSON.stringify(value) === JSON.stringify(original);
    if (!original || typeof original !== 'object' || Array.isArray(original)) return false;
    return Object.entries(value).every(
      ([key, v]) => Object.hasOwn(original, key) && subset(v, original[key]),
    );
  }
  try {
    const allowed = JSON.parse(expected);
    Object.assign(allowed.mcpServers['onepay-workflow'], { disabled: true, enabled: false });
    const parsed = JSON.parse(current);
    // Decline noncanonical JSON edits with duplicate or escaped property names.
    const tokens = (s) => s.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (t) => (t.startsWith('"') ? t : ''));
    return tokens(current) === JSON.stringify(parsed) && subset(parsed, allowed);
  } catch {
    return false;
  }
}

async function probe(server) {
  let client;
  try {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    client = new Client({ name: 'onepay-installer', version: '2.0.0' });
    const options = { timeout: 15000 };
    await client.connect(new StdioClientTransport({ ...server, cwd: root, stderr: 'ignore' }), options);
    const { tools } = await client.listTools({}, options);
    assert(
      tools
        .map((t) => t.name)
        .sort()
        .join(',') === 'onepay_apply,onepay_integrate,onepay_plan,onepay_repair,onepay_verify' &&
        tools.every((t) => t.annotations?.openWorldHint === false) &&
        tools.find((t) => t.name === 'onepay_plan').annotations.readOnlyHint === true,
      'service',
    );
    const { structuredContent: data } = await client.callTool(
      { name: 'onepay_plan', arguments: { prompt } },
      undefined,
      options,
    );
    if (data?.error?.checks?.includes('route')) throw new Problem('route');
    assert(
      data?.ready &&
        data.mode === 'local' &&
        data.written === false &&
        data.executedApplication === false &&
        data.productionReady === false &&
        validRoute(data.route),
      'source',
    );
    return data.framework;
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem('service');
  } finally {
    await client?.close();
  }
}

async function install({ client, project, route, action, name, deps }) {
  const suffix = client + (name ? '-' + name : '');
  const workspace = join(build, 'onepay-workflow-' + suffix);
  const file = join(workspace, clients[client]);
  const dir = dirname(file);
  const ownership = join(workspace, '.onepay-install.json');
  const backup = join(workspace, '.onepay-undo.json');
  const primary = join(build, 'paid-workflow-' + suffix),
    recovery = join(build, 'recovery-workflow-' + suffix);
  const checkDirs = () => directories(build, workspace, dir, primary, recovery);
  checkDirs();
  const exists = !!stat(workspace);
  const marker = read(ownership);
  const output = { client, action, workspace: 'build/onepay-workflow-' + suffix };
  let source;
  if (exists) {
    assert(marker, 'unowned');
    const record = unpack(marker, 'unowned');
    assert(
      record.version === 1 &&
        record.suffix === suffix &&
        record.base === base &&
        isAbsolute(record.source) &&
        (!record.route || validRoute(record.route)),
      'unowned',
    );
    source = sourceDir(record.source);
    assert(source === record.source, 'path');
    if (action === 'install')
      assert(
        source === sourceDir(project || join(root, 'example/copylab')) &&
          (route || null) === record.route,
        'unowned',
      );
    route = record.route;
  } else {
    assert(action === 'install', 'not_installed');
    source = sourceDir(project || join(root, 'example/copylab'));
    assert(!stat(primary) && !stat(recovery), 'occupied');
  }
  const server = {
    command: process.execPath,
    args: [entry],
    env: {
      ONEPAY_CONNECT_PROJECT: source,
      ONEPAY_CONNECT_OUT: primary,
      ONEPAY_CONNECT_RECOVERY_OUT: recovery,
      ...(route ? { ONEPAY_CONNECT_ROUTE: route } : {}),
    },
  };
  const expected = config(client, server);
  const before = read(file);
  const changed = before !== expected;
  const checkSnapshot = () => {
    checkDirs();
    assert(!!stat(workspace) === exists && read(ownership) === marker && read(file) === before, 'stale');
  };
  if (action === 'undo') {
    assert(!changed, 'stale');
    const history = unpack(read(backup), 'backup');
    assert(
      history.binding === fingerprint(marker + expected) &&
        (history.before === null || typeof history.before === 'string') &&
        repairable(history.before, expected, client),
      'backup',
    );
    checkSnapshot();
    if (history.before === null) unlinkSync(file);
    else replace(file, before, history.before);
    unlinkSync(backup);
    return { ...output, state: 'undone', written: true };
  }
  if (exists && changed) {
    assert(repairable(before, expected, client), 'conflict');
    assert(action === 'repair', before === null ? 'missing' : 'drift');
  }
  dependencies(deps);
  if (!stat(build)) mkdirSync(build, { mode: 0o700 });
  // A previous copy may use completely different pricing. Probe only the
  // original with a fresh nonexistent output, never read or alter that copy.
  const copy = !!(stat(primary) || stat(recovery));
  const dry = copy
    ? {
        ...server,
        env: {
          ...server.env,
          ONEPAY_CONNECT_OUT: join(build, '.probe-' + randomUUID()),
          ONEPAY_CONNECT_RECOVERY_OUT: join(build, '.probe-' + randomUUID()),
        },
      }
    : server;
  const framework = await probe(dry);
  checkSnapshot();
  const report = { ...output, framework, tools: 5, sourceChecked: true, existingCopy: copy };
  if (!changed) return { ...report, state: 'healthy', written: false };
  if (!exists) {
    assert(!stat(primary) && !stat(recovery), 'occupied');
    mkdirSync(workspace, { mode: 0o700 });
    writeFileSync(
      ownership,
      pack({ version: 1, base, suffix, source, route: route || null }),
      exclusive,
    );
  } else {
    const previous = read(backup);
    if (previous !== null)
      assert(unpack(previous, 'backup').binding === fingerprint(marker + expected), 'backup');
    replace(backup, previous, pack({ binding: fingerprint(marker + expected), before }));
  }
  if (!stat(dir)) mkdirSync(dir, { mode: 0o700 });
  checkDirs();
  if (before === null) writeFileSync(file, expected, exclusive);
  else replace(file, before, expected);
  return { ...report, state: exists ? 'repaired' : 'installed', written: true };
}

const argv = process.argv.slice(2);
const json = argv.includes('--json');
try {
  if (argv.length === 1 && argv[0] === '--help') console.log(messages.usage);
  else {
    const result = await install(parse(argv));
    if (json) console.log(JSON.stringify({ ok: true, ...result }));
    else {
      const label = {
        installed: '安装完成',
        healthy: '配置正常',
        repaired: '已备份并修复',
        undone: '已回退上次配置修复',
      };
      console.log(label[result.state] + ' · ' + result.workspace);
      if (result.state === 'undone')
        console.log('已恢复修复前的配置状态。请先执行 --doctor，再决定是否打开助手。');
      else {
        console.log(
          '本机模拟 · 5 个 MCP 工具 · 原项目预检通过。请审阅配置，使用所选助手打开上述工作区。',
        );
        if (result.existingCopy)
          console.log('发现已有副本。请按原报价调用 onepay_plan 和 onepay_verify 核对副本。');
        console.log(
          '请先调用 onepay_plan，预检通过后调用 onepay_integrate，为原项目生成并验收独立的模拟收费副本。' +
            prompt,
        );
      }
    }
  }
} catch (e) {
  const code = e instanceof Problem ? e.message : 'io';
  if (json) console.log(JSON.stringify({ ok: false, code, message: messages[code] }));
  else console.error(messages[code]);
  process.exitCode = 1;
}
