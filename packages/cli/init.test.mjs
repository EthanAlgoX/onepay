import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const mcp = createRequire(new URL('../mcp/package.json', import.meta.url));
const { Client } = mcp('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = mcp('@modelcontextprotocol/sdk/client/stdio.js');
const prompt = '每人终身免费 3 次，每包 50 次，国内支付宝 29.90 元，海外 Creem 6.99 美元。';
const sample = { free: 1, pack: 20, cny: 1990, usd: 499 };
const offer = { free: 3, pack: 50, cny: 2990, usd: 699 };
const read = (path) => readFileSync(path, 'utf8');
const manifest = (dir) => JSON.parse(read(join(dir, 'paid/onepay/manifest.json')));

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'onepay init ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cache = join(root, 'cache');
  cpSync(new URL('../../build/cli/', import.meta.url), cache, { recursive: true });
  const app = join(root, '我的 app');
  const target = app + '-onepay';
  mkdirSync(join(app, 'app/api/rewrite'), { recursive: true });
  writeFileSync(join(app, 'app/api/rewrite/route.ts'), 'export const POST = () => Response.json({});');
  writeFileSync(join(app, 'app/layout.tsx'), 'export default () => <html><body /></html>;');
  writeFileSync(join(app, 'tsconfig.json'), '{}');
  writeFileSync(join(app, '.env.local'), 'ONEPAY_CLOUD_KEY=ignored');
  const marker = join(root, 'app-ran');
  writeFileSync(
    join(app, 'next.config.mjs'),
    `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'ran');`,
  );
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({
      dependencies: { next: '16.5.3', typescript: '5.9.3' },
      scripts: { postinstall: 'node next.config.mjs' },
    }),
  );

  function run(args, { cwd = app, input = '', fail = false, command = 'init' } = {}) {
    const result = spawnSync(process.execPath, [join(cache, 'bin/onepay.mjs'), command, ...args], {
      cwd,
      input,
      encoding: 'utf8',
      timeout: 30000,
      env: {
        PATH: process.env.PATH,
        ONEPAY_CONNECT_CLOUD: '1',
        ONEPAY_CONNECT_PROJECT_ID: 'ignored',
        ONEPAY_ALLOW_SANDBOX: '1',
        ONEPAY_CLOUD_KEY: 'ignored',
      },
    });
    assert.ifError(result.error);
    const log = result.stdout + result.stderr;
    assert.equal(result.status, fail ? 1 : 0, log);
    assert.ok(!existsSync(marker), 'CLI must not run app code or installation scripts');
    return result;
  }
  function integrate(args, options = {}) {
    const result = run([...args, '--json'], { command: 'integrate', input: prompt + '\n', ...options });
    assert.equal(result.stderr, '');
    for (const redacted of [root, prompt, 'ignored', 'creem_live_', 'onepay.invalid'])
      assert.ok(!result.stdout.includes(redacted));
    return JSON.parse(result.stdout);
  }
  return { root, cache, app, target, run, integrate };
}

function assertReceipt(result, framework, pricing, written) {
  assert.equal(result.framework, framework);
  assert.equal(result.route, '/api/rewrite');
  assert.equal(result.mode, 'local');
  assert.deepEqual(result.offer, pricing);
  assert.equal(result.identity, 'browser');
  assert.equal(result.productionReady, false);
  assert.equal(result.executedApplication, false);
  assert.equal(result.written, written);
  assert.equal(result.verified, true);
  assert.ok(result.verifiedFiles > 0);
  assert.equal(result.acceptance.sourceMatched, true);
  assert.equal(result.acceptance.source, 'snapshot');
  assert.ok(result.acceptance.files.compared >= result.verifiedFiles);
  assert.deepEqual(result.simulations, { alipay: 'passed', creem: 'passed' });
}

test('integrate --demo supports read-only preview, fresh installation and repeatable acceptance', (t) => {
  const { root, run, integrate } = fixture(t);
  const cwd = join(root, 'blank');
  mkdirSync(cwd);
  const args = ['--demo'];
  const plan = integrate([...args, '--check'], { cwd });
  assert.equal(plan.state, 'missing');
  assert.equal(plan.ready, true);
  assert.equal(plan.written, false);
  assert.equal(plan.verified, undefined);
  assert.equal(integrate([...args, '--verify'], { cwd, fail: true }).error.code, 'missing_copy');
  assert.deepEqual(readdirSync(cwd), []);
  const created = integrate(args, { cwd });
  assertReceipt(created, 'next', sample, true);
  assert.equal(created.bridge, true);
  assert.deepEqual(manifest(join(cwd, 'copylab-onepay')).offer, sample);
  assertReceipt(integrate(args, { cwd }), 'next', sample, false);
  assertReceipt(integrate([...args, '--verify'], { cwd }), 'next', sample, false);
  const summary = run([...args, '--verify'], { cwd, command: 'integrate' }).stdout;
  assert.match(summary, /支付宝与 Creem 离线模拟均通过/);
  assert.match(summary, /本次读取的源码快照/);
  assert.match(summary, /\d+ 个文件/);
});

test('integrate compares current source, retains changed copies and accepts only explicit routes', (t) => {
  const { app, target, integrate } = fixture(t);
  mkdirSync(join(app, 'app/api/other'));
  writeFileSync(join(app, 'app/api/other/route.ts'), 'export const POST = () => Response.json({});');
  assert.equal(integrate(['--prompt', '-'], { fail: true }).error.code, 'source_blocked');
  assert.ok(!existsSync(target));
  const args = ['--prompt', '-', '--route', '/api/rewrite'];
  const before = readdirSync(app, { recursive: true });
  assertReceipt(integrate(args), 'next', offer, true);
  assert.deepEqual(readdirSync(app, { recursive: true }), before);
  assert.ok(!existsSync(join(target, 'paid/.env.local')));
  assert.equal(
    integrate(args, { input: prompt.replace('29.90', '35.00'), fail: true }).error.code,
    'wrong_copy',
  );
  const business = join(app, 'business.ts');
  writeFileSync(business, 'export const changed = true;');
  for (const extra of [[], ['--check'], ['--verify']])
    assert.equal(integrate([...args, ...extra], { fail: true }).error.code, 'copy_diverged');
  assert.ok(!existsSync(join(target, 'paid/business.ts')));
  const second = [...args, '--name', 'second'];
  assertReceipt(integrate(second), 'next', offer, true);
  const copied = join(target + '-second', 'paid/business.ts');
  assert.equal(read(copied), read(business));
  writeFileSync(copied, '// user edits');
  assert.equal(integrate(second, { fail: true }).error.code, 'copy_diverged');
  assert.equal(read(copied), '// user edits');
});

test('integrate rejects ambiguous flags, credentials and symlink destinations', (t) => {
  const { app, target, integrate } = fixture(t);
  for (const args of [
    [],
    ['--demo', '--client', 'cursor'],
    ['--demo', '--check', '--verify'],
    ['--prompt', prompt + ' creem_live_12345678901234567890'],
  ])
    assert.ok(integrate(args, { fail: true }).error);
  assert.ok(!existsSync(target));
  mkdirSync(target);
  const args = ['--prompt', prompt];
  assert.equal(integrate(args, { fail: true }).error.code, 'unsafe_copy');
  symlinkSync(app, join(target, 'paid'), 'dir');
  assert.equal(integrate(args, { fail: true }).error.code, 'unsafe_copy');
  assert.ok(!existsSync(join(app, 'onepay')));
});

test('integrate reports and preserves a copy that fails after writing', (t) => {
  const { app, cache, target, integrate } = fixture(t);
  // A public key reference in the bundled template is caught during copy
  // inspection only. No real credential or external payment system is involved.
  const template = join(cache, 'runtime/adapter/runtime.ts');
  writeFileSync(template, read(template) + '\n// NEXT_PUBLIC_ONEPAY_KEY\n');
  const result = integrate(['--prompt', '-'], { fail: true });
  assert.equal(result.error.code, 'unsafe_copy');
  assert.ok(result.error.checks.includes('source-secrets'));
  assert.match(result.error.message, /保留新副本/);
  assert.equal(result.copy, 'primary');
  assert.equal(result.written, true);
  assert.equal(result.verified, false);
  assert.equal(result.productionReady, false);
  assert.equal(result.executedApplication, false);
  assert.equal(result.acceptance, undefined);
  assert.equal(result.simulations, undefined);
  assert.ok(!existsSync(join(app, 'onepay')));
  assert.deepEqual(manifest(target).offer, offer);
  const retry = integrate(['--prompt', '-'], { fail: true });
  assert.notEqual(retry.written, true);
  assert.deepEqual(manifest(target).offer, offer);
});

test('stdin is bounded before trimming and credential-like routes stay private', (t) => {
  const { app, target, integrate, run } = fixture(t);
  for (const input of [
    ' '.repeat(4096) + prompt,
    Buffer.concat([Buffer.from(prompt), Buffer.from([0xff])]),
  ]) {
    assert.ok(integrate(['--prompt', '-'], { input, fail: true }).error);
  }
  const segments = ['whsec_', 'rk_live_', 'rk_test_', 'op_hook_'].map((p) => p + 'fakeexample');
  for (const segment of segments) {
    const path = join(app, 'app/api', segment);
    mkdirSync(path);
    writeFileSync(join(path, 'route.ts'), 'export const POST = () => Response.json({});');
    const rejected = integrate(['--route', '/api/' + segment, '--prompt', '-'], { fail: true });
    assert.ok(rejected.error);
    assert.ok(!JSON.stringify(rejected).includes(segment));
  }
  const { stdout } = run(['--json'], { command: 'inspect' });
  for (const segment of segments) assert.ok(!stdout.includes(segment));
  assert.deepEqual(JSON.parse(stdout).routes, ['/api/rewrite']);
  assert.ok(!existsSync(target));
});

test('a fresh demo needs no existing app or payment configuration', (t) => {
  const { root, run } = fixture(t);
  const cwd = join(root, 'blank');
  mkdirSync(cwd);
  run(['--demo'], { cwd });
  const data = manifest(join(cwd, 'copylab-onepay'));
  assert.equal(data.binding, 'local');
  assert.equal(data.route, '/api/rewrite');
  assert.equal(data.bridge, true);
  assert.deepEqual(data.offer, sample);
});

test('bare init allows cancelling and requires a second answer to accept the example price', (t) => {
  const { target, run } = fixture(t);
  for (const input of ['\n', '5\n']) {
    run([], { input, fail: true });
    assert.ok(!existsSync(target));
  }
  run([], { input: '5\n\n' });
  assert.deepEqual(manifest(target).offer, sample);
  assert.ok(!existsSync(join(target, 'workspace')));
});

test('one prompt makes an independent local copy without running or modifying the app', (t) => {
  const { app, target, run } = fixture(t);
  const before = readdirSync(app, { recursive: true });
  const route = 'app/api/rewrite/route.ts';
  const original = read(join(app, route));
  const args = ['--prompt', prompt, '--route', '/api/rewrite', '--name', 'demo2'];
  run(args);
  const dir = target + '-demo2';
  assert.deepEqual(manifest(dir).offer, offer);
  assert.equal(manifest(dir).binding, 'local');
  assert.match(read(join(dir, 'paid', route)), /onePayWithBilling/);
  assert.ok(!existsSync(join(dir, 'paid/.env.local')));
  assert.equal(read(join(app, route)), original);
  assert.deepEqual(readdirSync(app, { recursive: true }), before);
  writeFileSync(join(dir, 'paid', route), 'user edit');
  run(args, { fail: true });
  assert.equal(read(join(dir, 'paid', route)), 'user edit');
});

test('MCP preflight and generation survive removal of the entire temporary CLI installation', async (t) => {
  const { app, cache, target, run } = fixture(t);
  mkdirSync(join(app, 'app/api/translate'));
  writeFileSync(join(app, 'app/api/translate/route.ts'), 'export const POST = () => Response.json({});');
  run(['--client', 'cursor'], { input: '2\n' });
  rmSync(cache, { recursive: true });
  const cwd = join(target, 'workspace');
  const server = JSON.parse(read(join(cwd, '.cursor/mcp.json'))).mcpServers['onepay-connect'];
  assert.equal(server.command, process.execPath);
  assert.equal(server.env, undefined);
  const client = new Client({ name: 'onepay-cli-test', version: '0.9.0' });
  try {
    await client.connect(
      new StdioClientTransport({ ...server, cwd, env: { ONEPAY_CONNECT_CLOUD: '1' } }),
    );
    for (const name of ['onepay_check_connect', 'onepay_connect']) {
      const check = name === 'onepay_check_connect';
      const { structuredContent: data } = await client.callTool({ name, arguments: { prompt } });
      assert.equal(data.mode, 'local');
      assert.equal(data.route, '/api/translate');
      assert.equal(check ? data.ready : data.verified, true);
      assert.equal(existsSync(join(target, 'paid')), !check);
    }
  } finally {
    await client.close();
  }
  assert.deepEqual(manifest(target).offer, offer);
  assert.equal(
    read(join(target, 'paid/app/api/rewrite/route.ts')),
    read(join(app, 'app/api/rewrite/route.ts')),
  );
});

test('bad input leaves no output and a pre-existing link cannot redirect a workspace', (t) => {
  const { root, target, run } = fixture(t);
  for (const args of [
    ['--prompt', '免费一次'],
    ['--client', 'cursor', '--route', '/api/missing'],
    ['--prompt', prompt, '--name', '../bad'],
  ]) {
    run(args, { fail: true });
    assert.ok(!existsSync(target));
  }
  const other = join(root, 'other');
  mkdirSync(other);
  symlinkSync(other, target, 'dir');
  run(['--client', 'cursor'], { fail: true });
  assert.deepEqual(readdirSync(other), []);
});

for (const framework of ['express', 'hono']) {
  test(
    framework +
      ' portable CLI supports discovery, read-only quotes, creation and verification from JSON',
    (t) => {
      const { root, cache, integrate } = fixture(t);
      const project = join(root, framework);
      const target = project + '-onepay';
      cpSync(new URL('../../example/' + framework + '/', import.meta.url), project, {
        recursive: true,
        filter: (p) => !/node_modules|\.data/.test(p),
      });
      const call = (args, cwd = project, fail = false) => {
        const result = spawnSync(process.execPath, [join(cache, 'bin/onepay.mjs'), ...args, '--json'], {
          cwd,
          input: prompt + '\n',
          encoding: 'utf8',
          timeout: 20000,
          env: { ONEPAY_CONNECT_CLOUD: '1', ONEPAY_ALLOW_SANDBOX: '1' },
        });
        assert.equal(result.status, fail ? 1 : 0, result.stderr + result.stdout);
        assert.equal(result.stderr, '');
        assert.ok(!result.stdout.includes(root) && !result.stdout.includes(prompt));
        return JSON.parse(result.stdout);
      };
      const info = call(['inspect']);
      assert.equal(info.framework, framework);
      assert.deepEqual(info.routes, ['/api/rewrite']);
      const args = ['init', '--prompt', '-'];
      const preflight = call([...args, '--check']);
      assert.ok(preflight.ready);
      assert.equal(preflight.framework, framework);
      assert.deepEqual(preflight.offer, offer);
      assert.ok(!existsSync(target));
      const created = call(args);
      const paid = join(target, 'paid');
      assert.ok(created.verified);
      assert.equal(created.bridge, framework === 'express');
      assert.equal(created.mode, 'local');
      assert.deepEqual(created.offer, preflight.offer);
      assert.equal(call(['verify'], paid).verifiedFiles, created.verifiedFiles);
      const integration = ['--prompt', '-'];
      assertReceipt(integrate(integration, { cwd: project }), framework, offer, false);
      const fresh = integrate([...integration, '--name', 'second'], { cwd: project });
      assertReceipt(fresh, framework, offer, true);
      assert.equal(fresh.bridge, framework === 'express');
      assert.match(read(join(paid, 'server.mjs')), /onePayGuard\(/);
      assert.ok(!read(join(project, 'server.mjs')).includes('onePayGuard'));
      assert.ok(!existsSync(join(paid, 'onepay/lib/sandbox')));
      if (created.bridge)
        assert.match(read(join(paid, 'public/index.html')), /bridge\.js" data-route="\/api\/rewrite"/);
      writeFileSync(join(paid, 'onepay/runtime.mjs'), '// changed');
      assert.ok(integrate(integration, { cwd: project, fail: true }).error);
      assert.equal(read(join(paid, 'onepay/runtime.mjs')), '// changed');
      assert.ok(call(['verify'], paid, true).error);
      assert.ok(call(args, project, true).error);
    },
  );
}

test('demo with a client pins a persistent example and preflight never guesses between routes', (t) => {
  const { root, cache, app, target, run } = fixture(t);
  mkdirSync(join(app, 'app/api/other'));
  writeFileSync(join(app, 'app/api/other/route.ts'), 'export const POST = () => Response.json({});');
  for (const args of [['--json'], ['--check', '--prompt', prompt], ['--prompt', '-', '--json']]) {
    run(args, { fail: true, input: prompt + '\n' });
    assert.ok(!existsSync(target));
  }
  run(['--demo', '--client', 'claude'], { cwd: root });
  rmSync(cache, { recursive: true });
  const folder = join(root, 'copylab-onepay');
  const server = JSON.parse(read(join(folder, 'workspace/.mcp.json'))).mcpServers['onepay-connect'];
  assert.equal(server.args[1], join(folder, 'sample'));
  assert.ok(existsSync(join(server.args[1], 'app/api/rewrite/route.ts')));
  assert.ok(!existsSync(join(folder, 'paid')));
});

test('portable diagnostics use bundled templates, reject altered copies and keep production blocked', (t) => {
  const { cache, app, target, run } = fixture(t);
  const exec = (cwd, ...args) =>
    spawnSync(process.execPath, [join(cache, 'bin/onepay.mjs'), ...args], {
      cwd,
      encoding: 'utf8',
      timeout: 15000,
      env: { PATH: process.env.PATH },
    });
  const report = (dir, status, ...extra) => {
    const out = exec(dir, 'readiness', '--json', ...extra);
    assert.equal(out.status, status, out.stdout + out.stderr);
    assert.ok(!out.stdout.includes(dir));
    return JSON.parse(out.stdout);
  };
  assert.equal(report(app, 0).kind, 'source');
  run(['--prompt', prompt]);
  const copy = join(target, 'paid');
  assert.equal(report(copy, 0).kind, 'copy');
  assert.equal(report(app, 1, '--production', '--project', copy).productionReady, false);
  writeFileSync(join(copy, 'onepay/runtime.ts'), '// altered');
  assert.equal(report(copy, 1).integrationReady, false);
  const hook = exec(app, 'webhook', '--help');
  assert.equal(hook.status, 0);
  assert.match(hook.stdout, /ONEPAY_WEBHOOK_URL/);
  assert.equal(exec(app, 'webhook', '--once').status, 1);
});
