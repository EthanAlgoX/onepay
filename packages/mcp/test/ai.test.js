import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const cli = fileURLToPath(new URL('../ai.js', import.meta.url));
const sample = fileURLToPath(new URL('../../../example/copylab/', import.meta.url));
const clients = {
  cursor: '.cursor/mcp.json',
  claude: '.mcp.json',
  codex: '.codex/config.toml',
  gemini: '.gemini/settings.json',
};
function setup(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'onepay tools ')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (args, ok = true, input = '') => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd,
      encoding: 'utf8',
      input,
      timeout: 20000,
    });
    assert.equal(result.status, ok ? 0 : 1, result.stderr);
    return result.stdout + result.stderr;
  };
  return { cwd, run };
}
const config = (tool, file) => {
  const text = readFileSync(file, 'utf8');
  if (tool !== 'codex') return JSON.parse(text).mcpServers['onepay-connect'];
  const [table, cmd, args] = text.trim().split('\n');
  assert.equal(table, '[mcp_servers.onepay-connect]');
  assert.ok(cmd.startsWith('command = ') && args.startsWith('args = '));
  return {
    command: JSON.parse(cmd.slice('command = '.length)),
    args: JSON.parse(args.slice('args = '.length)),
  };
};
for (const [tool, location] of Object.entries(clients)) {
  test(
    tool + ' setup and generated stdio configuration complete local preflight, copy and cleanup',
    async (t) => {
      const { cwd, run } = setup(t);
      const workspace = join(cwd, 'build', 'onepay-' + tool);
      const output = join(cwd, 'build', 'paid-' + tool);
      const file = join(workspace, location);
      const log = run([tool]);
      assert.match(log, /MCP 预检通过/);
      assert.ok(!existsSync(output));
      assert.ok(existsSync(file));
      const server = config(tool, file);
      assert.equal(server.command, process.execPath);
      assert.equal(server.args[1], realpathSync(sample));
      assert.equal(server.args[2], output);
      assert.equal(server.env, undefined);
      assert.ok(!readFileSync(file, 'utf8').includes('ONEPAY_CLOUD'));
      const client = new Client({ name: 'onepay-demo', version: '0.8.0' });
      try {
        await client.connect(
          new StdioClientTransport({
            ...server,
            cwd: workspace,
            env: {
              ONEPAY_CONNECT_CLOUD: '1',
              ONEPAY_CONNECT_PROJECT_ID: 'ignored',
              ONEPAY_CONNECT_ROUTE: 'invalid',
              ONEPAY_CONNECT_PROJECT: cwd,
              ONEPAY_CONNECT_OUT: cwd,
            },
          }),
        );
        const tools = (await client.listTools()).tools;
        assert.deepEqual(tools.map((t) => t.name).sort(), ['onepay_check_connect', 'onepay_connect']);
        assert.ok(tools.every((t) => t.annotations.openWorldHint === false));
        const prompt = log.split('\n').find((line) => line.startsWith('请先调用'));
        assert.ok(prompt);
        for (const name of ['onepay_check_connect', 'onepay_connect']) {
          const { structuredContent: data } = await client.callTool({ name, arguments: { prompt } });
          assert.equal(data.mode, 'local');
          assert.equal(data.route, '/api/rewrite');
          assert.equal(name === 'onepay_connect' ? data.verified : data.ready, true);
          assert.equal(existsSync(output), name === 'onepay_connect');
        }
      } finally {
        await client.close();
      }
      assert.match(run([tool], false), /副本目录已存在/);
      run([tool, '--remove']);
      assert.ok(!existsSync(workspace));
      assert.ok(existsSync(join(output, 'onepay', 'README.md')));
    },
  );
}
function copyExample(cwd) {
  const project = join(cwd, '你的 app');
  cpSync(sample, project, {
    recursive: true,
    filter: (p) => !p.includes('node_modules') && !p.includes('.next'),
  });
  return project;
}
function addRoute(project, name, code = 'export async function POST() { return Response.json({}); }') {
  const dir = join(project, 'app', 'api', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'route.ts'), code);
}
test('interactive existing project, explicit API and workspace names work without writing the source', (t) => {
  const { cwd, run } = setup(t);
  const project = copyExample(cwd);
  addRoute(project, 'summarize');
  const before = readdirSync(project, { recursive: true });
  const flags = ['cursor', '--route', '/api/rewrite', '--name', 'sandbox'];
  run([...flags, '--ask'], true, project + '\n');
  const file = join(cwd, 'build', 'onepay-cursor-sandbox', '.cursor', 'mcp.json');
  const server = config('cursor', file);
  assert.equal(server.args[1], project);
  assert.equal(server.args[3], '/api/rewrite');
  assert.match(run([...flags, '--project', project]), /已核对配置/);
  assert.match(run(flags, false), /未覆盖/);
  assert.deepEqual(readdirSync(project, { recursive: true }), before);
  run(['cursor', '--name', 'sandbox', '--remove']);
  assert.ok(!existsSync(file));
});
test('interactive setup needs only the path when there is a single eligible POST', (t) => {
  const { cwd, run } = setup(t);
  const project = copyExample(cwd);
  addRoute(project, 'read', 'export const GET = () => Response.json({});');
  const log = run(['claude', '--ask'], true, project + '\n');
  assert.match(log, /MCP 预检通过 · \/api\/rewrite/);
  assert.doesNotMatch(log, /接口序号|\/api\/read/);
  assert.match(run(['claude', '--project', project]), /已核对配置/);
});
test('interactive setup lists only eligible static POSTs and pins the chosen route without running app code', (t) => {
  const { cwd, run } = setup(t);
  const project = copyExample(cwd);
  addRoute(
    project,
    'v2/task-generate-summary',
    'throw new Error("must not execute"); export const POST = () => Response.json({});',
  );
  addRoute(project, '[id]');
  addRoute(project, 'get-only', 'export const GET = () => Response.json({});');
  addRoute(project, 'stream', 'export const POST = () => new ReadableStream();');
  const secretPath = 'ghp_' + 'x'.repeat(20);
  addRoute(project, secretPath);
  addRoute(project, 'z'.repeat(43));
  const before = readdirSync(project, { recursive: true });
  const log = run(['codex', '--ask'], true, project + '\r\n2\r\n');
  assert.match(log, /1\. \/api\/rewrite\n +2\. \/api\/v2\/task-generate-summary/);
  assert.match(log, /MCP 预检通过 · \/api\/v2\/task-generate-summary/);
  assert.doesNotMatch(log, /\[id\]|get-only|stream|ghp_|zzz|must not execute/);
  const file = join(cwd, 'build', 'onepay-codex', clients.codex);
  assert.deepEqual(config('codex', file).args.slice(3), ['/api/v2/task-generate-summary']);
  assert.ok(!existsSync(join(cwd, 'build', 'paid-codex')));
  assert.deepEqual(readdirSync(project, { recursive: true }), before);
});
test('missing, cancelled or invalid interactive selections never pick a route or create a workspace', (t) => {
  const { cwd, run } = setup(t);
  const project = copyExample(cwd);
  addRoute(project, 'summarize');
  const flags = ['gemini', '--ask'];
  assert.match(run(flags, false), /输入已结束/);
  assert.match(run(flags, false, '\n'), /项目路径不能为空/);
  for (const choice of ['', '\n', '0\n', '3\n', '1e0\n', '1;whoami\n']) {
    const log = run(flags, false, project + '\n' + choice);
    assert.match(log, /未写入配置/);
    assert.doesNotMatch(log, /whoami/);
    assert.ok(!existsSync(join(cwd, 'build')));
  }
  const log = run(['gemini', '--project', project], false, '2\n');
  assert.match(log, /--route/);
  assert.doesNotMatch(log, /接口序号/);
  assert.deepEqual(readdirSync(join(cwd, 'build')), []);
});
test('changed configurations and unrelated files are retained on setup and removal', (t) => {
  const { cwd, run } = setup(t);
  run(['claude']);
  const folder = join(cwd, 'build', 'onepay-claude');
  const file = join(folder, '.mcp.json');
  const original = readFileSync(file);
  writeFileSync(file, 'user changes');
  for (const args of [['claude'], ['claude', '--remove']]) assert.match(run(args, false), /未覆盖/);
  assert.equal(readFileSync(file, 'utf8'), 'user changes');
  writeFileSync(file, original);
  writeFileSync(join(folder, 'mine'), 'other');
  run(['claude', '--remove']);
  assert.equal(readFileSync(join(folder, 'mine'), 'utf8'), 'other');
  assert.ok(!existsSync(file));
});
test('links, unowned workspaces, interpolation, unsupported routes and invalid options fail closed', (t) => {
  const { cwd, run } = setup(t);
  const outside = join(cwd, 'other');
  const build = join(cwd, 'build');
  mkdirSync(outside);
  symlinkSync(outside, build, 'dir');
  run(['codex'], false);
  assert.deepEqual(readdirSync(outside), []);
  unlinkSync(build);
  for (const path of ['dollar-$HOME', 'creem_test_' + 'a'.repeat(30)]) {
    mkdirSync(join(cwd, path));
    const warning = run(['gemini', '--project', path], false);
    assert.ok(!warning.includes(path));
  }
  for (const args of [
    ['__proto__'],
    ['codex', '--name', '../oops'],
    ['gemini', '--route', 'not-api'],
    ['claude', '--project', '.'],
    ['cursor', '--ask', '--remove'],
    ['cursor', '--project', 'a', '--project', 'b'],
  ])
    run(args, false);
  assert.ok(!existsSync(build));
  assert.match(run(['cursor', '--route', '/api/unknown'], false), /预检未通过/);
  assert.ok(!existsSync(join(build, 'onepay-cursor')));
  mkdirSync(join(build, 'onepay-codex'));
  symlinkSync(outside, join(build, 'onepay-codex', '.codex'), 'dir');
  run(['codex'], false);
  run(['codex', '--remove'], false);
  assert.deepEqual(readdirSync(outside), []);
});
