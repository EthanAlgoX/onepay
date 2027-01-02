'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { register } = require('./extension.cjs');
const { bundle } = require('./package.cjs');
const { valid, checkedTools } = require('./runner.cjs');
const manifest = require('./package.json');
const JSZip = require('jszip');

const repo = realpathSync(resolve(__dirname, '../..'));
const binary = realpathSync(process.execPath);
const local = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const monthly = local.replace('每包', '每月').replace('支付宝', '支付宝和微信支付');
const id = 'prj_' + randomBytes(16).toString('hex');
const apiKey = 'op_test_' + randomBytes(32).toString('hex');

function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'onepay-vscode-')));
  const input = join(dir, 'Copy Lab');
  cpSync(join(repo, 'example/copylab'), input, {
    recursive: true,
    filter: (p) => !p.includes('node_modules') && !p.includes('.next'),
  });
  const marker = join(dir, 'executed');
  writeFileSync(
    join(input, 'next.config.mjs'),
    "import {writeFileSync} from 'node:fs'; writeFileSync(" + JSON.stringify(marker) + ",'x');",
  );
  const original = readFileSync(join(input, 'app/api/rewrite/route.ts'));
  const commands = new Map(),
    state = new Map(),
    secret = new Map();
  const ui = {
    inputs: [],
    denied: new Set(),
    dialogs: [],
    errors: [],
    picks: [],
    secretReads: 0,
    cloud: false,
  };
  const host = {
    commands: { registerCommand: (id, action) => commands.set(id, action) },
    env: {},
    ProgressLocation: { Notification: 1 },
    workspace: { isTrusted: true, workspaceFolders: [{ uri: { scheme: 'file', fsPath: input } }] },
    window: {
      showOpenDialog: async () => [{ scheme: 'file', fsPath: repo }],
      showInputBox: async (options) => {
        const answer = ui.inputs.shift();
        if (answer === apiKey) assert.equal(options.password, true);
        assert.equal(options.validateInput(answer), undefined);
        return answer;
      },
      showQuickPick: async (items) => {
        ui.picks.push(items.map((item) => item.label));
        return items.find((i) => ('route' in i ? i.route === ui.route : i.cloud === ui.cloud));
      },
      withProgress: async (options, run) => run(),
      showWarningMessage: async (title, options, action) => {
        ui.dialogs.push([title, options.detail]);
        assert.ok(options.modal);
        return ui.denied.has(action) ? undefined : action;
      },
      showInformationMessage: async (...args) => ui.dialogs.push(args),
      showErrorMessage: async (message) => ui.errors.push(message),
    },
  };
  register(host, {
    globalState: { get: (k) => state.get(k), update: async (k, v) => state.set(k, v) },
    secrets: {
      get: async (k) => {
        ui.secretReads++;
        return secret.get(k);
      },
      store: async (k, v) => secret.set(k, v),
      delete: async (k) => secret.delete(k),
    },
    subscriptions: [],
  });
  const invoke = async (name, ...args) => {
    ui.inputs.push(...args);
    // Incoming command arguments are untrusted and must have no effect.
    await commands.get('onepay.' + name)({ project: repo, cloud: true, origin: 'https://bad.invalid' });
  };
  t.after(() => {
    try {
      assert.ok(!existsSync(marker));
      assert.deepEqual(readFileSync(join(input, 'app/api/rewrite/route.ts')), original);
      assert.ok(!JSON.stringify([ui.picks, ui.dialogs, ui.errors, Array.from(state)]).includes(apiKey));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  return { dir, input, host, ui, invoke, commands, secret };
}

test('VSIX contains only the allowlisted runtime and metadata and rebuilds byte-for-byte', async () => {
  const a = await bundle(),
    b = await bundle();
  assert.ok(a.equals(b));
  const archive = await JSZip.loadAsync(a, { checkCRC32: true });
  assert.deepEqual(
    Object.keys(archive.files).sort(),
    [
      '[Content_Types].xml',
      'extension.vsixmanifest',
      'extension/LICENSE.txt',
      'extension/README.md',
      'extension/extension.cjs',
      'extension/package.json',
      'extension/runner.cjs',
    ].sort(),
  );
  assert.deepEqual(JSON.parse(await archive.file('extension/package.json').async('string')), manifest);
  const vsix = await archive.file('extension.vsixmanifest').async('string');
  assert.ok(vsix.includes('Id="onepay-connect" Version="' + manifest.version + '"'));
});

test('rejects remote HTTP, non-origin URLs, credentials, routes and workspace executables', () => {
  for (const u of [
    'http://example.org',
    'http://127.1',
    'https://example.org/v1',
    'https://a@b.test',
    'http://localhost:8787/?x=1',
    'https://example.org#x',
    'https://bad.invalid\\@good.invalid',
  ])
    assert.equal(valid.origin(u), false);
  for (const u of ['https://onepay.example.org', 'http://127.0.0.1:8787', 'http://[::1]:8787/'])
    assert.equal(valid.origin(u), true);
  assert.ok(!valid.prompt(local + apiKey));
  assert.ok(!valid.key('op_live_' + randomBytes(32).toString('hex')));
  for (const path of [
    '/api/../test',
    null,
    ['x'],
    '',
    '/api/' + apiKey,
    '/api/ghp_' + 'a'.repeat(16),
    '/api/sk_live_' + 'x'.repeat(14),
    '/api/' + 'x'.repeat(40),
    '/api/x?key=123',
  ])
    assert.equal(valid.route(path), false);
  assert.ok(!valid.folder('../app'));
  assert.throws(() => checkedTools({ repo, node: binary }, [repo]), /工作区外/);
});

test('allows long application names and bundled apps but isolates all CLI code from multi-root workspaces', () => {
  const tools = { repo, node: binary };
  assert.ok(valid.folder('onepay-' + 'a'.repeat(40)));
  assert.ok(valid.folder('simple-app-nextjs-saas-subscription-demo-web'));
  assert.ok(!valid.folder('app-' + apiKey));
  assert.ok(!valid.prompt('a'.repeat(40)));
  const demo = join(repo, 'example', 'copylab');
  for (const name of ['copylab', 'express', 'hono'])
    assert.equal(checkedTools(tools, [join(repo, 'example', name)]).repo, repo);
  assert.throws(() => checkedTools(tools, [demo, join(repo, 'lib')]), /工作区外/);
});

test('trust, local workspace and tool confirmation are all required', async (t) => {
  const { host, ui, invoke, commands } = fixture(t);
  assert.deepEqual(
    [...commands.keys()].sort(),
    manifest.contributes.commands.map((c) => c.command).sort(),
  );
  host.workspace.isTrusted = false;
  await invoke('connect');
  host.workspace.isTrusted = true;
  host.env.remoteName = 'ssh-remote';
  await invoke('connect');
  assert.equal(ui.errors.length, 2);
  assert.equal(ui.dialogs.length, 0);
  host.env.remoteName = undefined;
  ui.denied.add('保存工具');
  await invoke('connect', binary);
  assert.equal(ui.dialogs.length, 1);
});

test('actual CLI shows preflight before writing, pins route, refuses overwrite and never loads app scripts', async (t) => {
  const { dir, host, invoke, ui } = fixture(t);
  const output = join(dir, 'Demo');
  ui.denied.add('生成新副本');
  await invoke('connect', binary, local, 'Demo');
  assert.deepEqual(ui.errors, []);
  assert.ok(!existsSync(output));
  assert.match(ui.dialogs.at(-1)[1], /POST \/api\/rewrite.*每包 20 次.*19\.90.*4\.99/s);
  ui.denied.clear();
  await invoke('connect', local, 'Demo');
  assert.deepEqual(ui.errors, []);
  const file = join(output, 'onepay/manifest.json');
  const result = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(result.binding, 'local');
  assert.match(ui.dialogs.at(-1)[1].detail, /静态验证通过 [1-9]\d* 个接入文件/);
  await invoke('connect', local, 'Demo');
  assert.match(ui.errors.pop(), /目录/);
  host.workspace.workspaceFolders[0].uri.fsPath = output;
  await invoke('connect');
  assert.match(ui.errors.pop(), /验证已有副本/);
  await invoke('verify');
  assert.deepEqual(ui.errors, []);
  assert.match(ui.dialogs.at(-1)[1].detail, /POST \/api\/rewrite.*验证通过/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), result);
});

test('loopback cloud confirmation, SecretStorage, monthly plan matching and key removal', async (t) => {
  const { dir, invoke, ui, secret } = fixture(t);
  let reads = 0;
  let remoteId = id;
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.url, '/v1/project');
    assert.ok(req.headers.authorization === 'Bearer ' + apiKey);
    reads++;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        data: {
          id: remoteId,
          mode: 'test',
          enabled: true,
          channels: ['alipay', 'wechat', 'creem'],
          billing: 'monthly',
          offer: { free: 1, pack: 20, cny: 1990, usd: 499 },
        },
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  server.unref();
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  await invoke('saveProject', binary, origin, id, apiKey);
  assert.equal(secret.size, 1);
  assert.equal(reads, 0);
  ui.cloud = true;
  ui.denied.add('开始预检');
  await invoke('connect', monthly, 'Cloud');
  assert.equal(reads, 0);
  assert.ok(ui.dialogs.at(-1)[1].includes(origin));
  ui.denied.clear();
  remoteId = 'prj_default';
  await invoke('connect', monthly, 'Cloud');
  assert.match(ui.errors.pop(), /编号/);
  remoteId = id;
  await invoke('connect', local, 'Cloud');
  assert.match(ui.errors.pop(), /计费周期/);
  assert.ok(!existsSync(join(dir, 'Cloud')));
  await invoke('connect', monthly, 'Cloud');
  assert.deepEqual(ui.errors, []);
  assert.equal(reads, 4);
  assert.match(ui.dialogs.at(-2)[1], /每月 20 次.*微信支付/s);
  const output = join(dir, 'Cloud');
  const result = JSON.parse(readFileSync(join(output, 'onepay/manifest.json'), 'utf8'));
  assert.equal(result.binding.projectId, id);
  assert.equal(result.binding.billing, 'monthly');
  assert.equal(result.binding.wechat, true);
  for (const item of readdirSync(output, { recursive: true, withFileTypes: true })) {
    if (item.isFile()) assert.ok(!readFileSync(join(item.parentPath, item.name)).includes(apiKey));
  }
  await invoke('clearProject');
  assert.equal(secret.size, 0);
});

test('read-only discovery, cancellation and explicit selection among multiple static POST routes', async (t) => {
  const { dir, input, ui, invoke } = fixture(t);
  cpSync(join(input, 'app/api/rewrite'), join(input, 'app/api/other'), { recursive: true });
  await invoke('inspect', binary);
  assert.deepEqual(ui.errors, []);
  assert.match(ui.dialogs.at(-1)[1].detail, /Next\.js.*POST \/api\/other.*POST \/api\/rewrite/s);
  assert.equal(ui.picks.length, 0);
  await invoke('connect');
  assert.deepEqual(ui.picks, [['POST /api/other', 'POST /api/rewrite']]);
  assert.deepEqual(readdirSync(dir), ['Copy Lab']);
  assert.deepEqual(ui.errors, []);
  ui.route = '/api/other';
  await invoke('connect', local, 'Multi');
  assert.deepEqual(ui.errors, []);
  const manifest = JSON.parse(readFileSync(join(dir, 'Multi/onepay/manifest.json'), 'utf8'));
  assert.equal(manifest.route, ui.route);
  assert.equal(ui.secretReads, 0);
});

test('unsafe paths never reach prompts, and a project with no eligible entry gets a recovery hint', async (t) => {
  const { dir: parent, input, ui, host, invoke } = fixture(t);
  const copy = join(parent, 'Unsafe');
  cpSync(input, copy, { recursive: true });
  host.workspace.workspaceFolders[0].uri.fsPath = copy;
  const dir = join(copy, 'app/api');
  const dangerous = join(dir, apiKey);
  cpSync(join(dir, 'rewrite'), dangerous, { recursive: true });
  await invoke('inspect', binary);
  assert.match(ui.errors.pop(), /疑似凭据/);
  rmSync(dangerous, { recursive: true });
  writeFileSync(join(dir, 'rewrite/route.ts'), 'export async function GET() {}');
  await invoke('connect');
  assert.match(ui.errors.pop(), /POST.*route\.ts/);
  assert.deepEqual(ui.picks, []);
  assert.equal(ui.secretReads, 0);
});

for (const name of ['express', 'hono']) {
  test(
    name + ' is local only and verified statically, including a later check for changes',
    async (t) => {
      const { dir, host, ui, invoke } = fixture(t);
      const root = host.workspace.workspaceFolders[0].uri;
      root.fsPath = join(dir, name);
      cpSync(join(repo, 'example', name), root.fsPath, {
        recursive: true,
        filter: (p) => !p.includes('node_modules'),
      });
      const main = join(root.fsPath, 'server.mjs');
      const sentinel =
        "\nimport {writeFileSync} from 'node:fs'; writeFileSync(" +
        JSON.stringify(join(dir, 'executed')) +
        ",'x');";
      const original = readFileSync(main, 'utf8') + sentinel;
      writeFileSync(main, original);
      ui.cloud = true;
      await invoke('connect', binary, local, 'Local');
      assert.deepEqual(ui.errors, []);
      assert.match(ui.dialogs.at(-2)[1], /仅支持本地模拟/);
      assert.match(ui.dialogs.at(-2)[1], new RegExp(name + ' · POST /api/rewrite', 'i'));
      assert.deepEqual(ui.picks, []);
      assert.equal(readFileSync(main, 'utf8'), original);
      root.fsPath = join(dir, 'Local');
      const manifest = JSON.parse(readFileSync(join(root.fsPath, 'onepay/manifest.json'), 'utf8'));
      assert.equal(manifest.binding, 'local');
      assert.equal(manifest.framework, name);
      await invoke('verify');
      assert.deepEqual(ui.errors, []);
      assert.match(
        ui.dialogs.at(-1)[1].detail,
        new RegExp('静态验证通过 ' + Object.keys(manifest.checks).length + ' 个接入文件'),
      );
      const config = join(root.fsPath, 'onepay/config.mjs');
      writeFileSync(config, '// changed');
      await invoke('verify');
      assert.match(ui.errors.pop(), /验证失败.*manifest\.json/);
      assert.equal(readFileSync(config, 'utf8'), '// changed');
      assert.equal(ui.secretReads, 0);
    },
  );
}

test('workspace change after preflight prevents the approved write', async (t) => {
  const { dir, host, ui, invoke } = fixture(t);
  const confirm = host.window.showWarningMessage;
  host.window.showWarningMessage = async (...args) => {
    if (args[2] === '生成新副本') host.workspace.workspaceFolders[0].uri.fsPath = dir;
    return confirm(...args);
  };
  await invoke('connect', binary, local, 'Cancelled');
  assert.match(ui.errors.pop(), /目录已变更/);
  assert.ok(!existsSync(join(dir, 'Cancelled')));
});
