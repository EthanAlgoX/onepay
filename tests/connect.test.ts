// Only work with synthetic CopyLab copies and an in-process, loopback-only provider.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkConnectProject, connectProject } from '../lib/connect';
import { verifyProject } from '../lib/integration';
import { readProject } from '../lib/integration/files';

const prompt =
  '给精简功能加收费，每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const offer = { free: 1, pack: 20, cny: 1990, usd: 499 };
const demo = {
  mode: 'test',
  id: 'prj_default',
  channels: ['creem', 'alipay'],
  offer,
  enabled: true,
};
const random = () => randomBytes(32).toString('hex');
const testKey = () => 'op_test_' + random();
function fixture(t: TestContext) {
  mkdirSync('build', { recursive: true });
  const dir = mkdtempSync(resolve('build', 'test-connect-'));
  const project = join(dir, 'input');
  const output = join(dir, 'output');
  cpSync('example/copylab', project, {
    recursive: true,
    filter: (p) => !p.includes('node_modules') && !p.includes('.next'),
  });
  const old = { ...process.env },
    oldFetch = globalThis.fetch;
  for (const name of Object.keys(process.env)) if (name.startsWith('ONEPAY_')) delete process.env[name];
  t.after(() => {
    globalThis.fetch = oldFetch;
    process.env = old;
    rmSync(dir, { recursive: true, force: true });
  });
  return { project, output, prompt };
}
function cli(project: string, output: string, env: Partial<NodeJS.ProcessEnv>, ...args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolveResult) => {
    const child = execFile(
      process.execPath,
      [
        '--import',
        'tsx',
        resolve('bin/onepay.ts'),
        'connect',
        '-',
        '--json',
        '--project',
        project,
        '--out',
        output,
        ...args,
      ],
      { env: { PATH: process.env.PATH, ...env, NODE_ENV: 'test' }, encoding: 'utf8' },
      (err, stdout, stderr) => resolveResult({ code: err ? 1 : 0, stdout, stderr }),
    );
    child.stdin!.end(prompt);
  });
}
const generated = (out: string) => import(pathToFileURL(join(out, 'onepay/cloud.ts')).href);
function checkCopy(out: string, ...secrets: string[]) {
  assert.ok(!existsSync(join(out, '.env.local')));
  for (const [name, bytes] of readProject(out).files)
    for (const secret of secrets)
      assert.ok(
        !name.includes(secret) && !bytes.includes(secret),
        'unexpected private value in generated copy',
      );
}

test('connect --check inspects a synthetic project without exposing input or creating any output', async (t) => {
  const { project, output } = fixture(t);
  const nested = join(output, 'not-created', 'copy');
  const marker = 'private-' + random();
  writeFileSync(join(project, 'next.config.mjs'), "throw Error('" + marker + "')");
  const before = readProject(project).files;
  const result = await cli(project, nested, {}, '--check');
  assert.equal(result.code, 0);
  const data = JSON.parse(result.stdout);
  assert.deepEqual(data.offer, offer);
  assert.equal(data.ready, true);
  assert.equal(data.route, '/api/rewrite');
  assert.equal(data.mode, 'local');
  assert.equal(data.identity, 'browser');
  assert.equal(data.bridge, true);
  assert.equal(data.verified, undefined);
  assert.equal(data.output, undefined);
  assert.equal(data.projectId, undefined);
  assert.ok(data.nextStep.includes('尚未写入'));
  for (const value of [marker, project, output, prompt])
    assert.ok(!(result.stdout + result.stderr).includes(value));
  assert.deepEqual(readProject(project).files, before);
  assert.ok(!existsSync(output));
  const blocked = await cli(project, join(project, 'copy'), {}, '--check');
  assert.equal(blocked.code, 1);
  assert.equal(blocked.stdout, '');
  assert.equal(JSON.parse(blocked.stderr).error.code, 'invalid_output');
  assert.ok(!blocked.stderr.includes(project));
  assert.ok(!existsSync(join(project, 'copy')));
});

test('preflight rejects invalid, unsafe or ambiguous inputs and does not contact the service', async (t) => {
  const input = { ...fixture(t), cloud: true };
  const env = { ONEPAY_CLOUD_URL: 'https://example.test', ONEPAY_CLOUD_KEY: testKey() };
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error('network forbidden');
  };
  const check = async (change: Partial<typeof input>, expected: string) => {
    const result = await checkConnectProject({ ...input, ...change }, env);
    assert.equal(result.error?.code, expected);
    assert.ok(!JSON.stringify(result).includes(input.project));
    assert.ok(!existsSync(input.output));
  };
  const secret = 'op_recovery_' + random();
  await check({ prompt: '每包 20 次' }, 'invalid_pricing');
  await check({ prompt: prompt + secret }, 'credentials_found');
  await check({ project: input.project + '-missing' }, 'invalid_source');
  const invalidParent = join(input.project, '..', 'file.txt');
  writeFileSync(invalidParent, 'not a directory');
  await check({ output: join(invalidParent, 'new') }, 'invalid_output');
  if (process.platform !== 'win32') {
    const alias = input.project + '-link';
    symlinkSync(input.project, alias, 'dir');
    await check({ output: join(alias, 'new') }, 'invalid_output');
  }
  const source = join(input.project, 'app/api/rewrite');
  cpSync(source, join(input.project, 'app/api/another'), { recursive: true });
  await check({}, 'incompatible_project');
  writeFileSync(join(input.project, 'accidental.ts'), 'export const x = "' + secret + '"');
  const issue = await checkConnectProject({ ...input, route: '/api/rewrite' }, env);
  assert.ok(issue.error);
  assert.ok(!JSON.stringify(issue).includes(secret));
  assert.equal(calls, 0);
});

test('cloud preflight and generation both require the configured project even when prices match', async (t) => {
  const input = { ...fixture(t), cloud: true };
  const env = {
    ONEPAY_CLOUD_URL: 'https://example.test',
    ONEPAY_CLOUD_KEY: testKey(),
    ONEPAY_CONNECT_PROJECT_ID: 'prj_' + random().slice(0, 32),
  };
  let current = { ...demo, id: env.ONEPAY_CONNECT_PROJECT_ID };
  let reads = 0;
  globalThis.fetch = async (url, init) => {
    reads++;
    assert.equal(String(url), env.ONEPAY_CLOUD_URL + '/v1/project');
    assert.equal(init?.method ?? 'GET', 'GET');
    return Response.json({ data: current });
  };
  for (const wrong of ['', 'invalid']) {
    const config = { ...env, ONEPAY_CONNECT_PROJECT_ID: wrong };
    assert.equal((await checkConnectProject(input, config)).error?.code, 'invalid_config');
    await assert.rejects(connectProject(input, config), /项目编号/);
  }
  await assert.rejects(connectProject({ ...input, cloud: false }, env), /云端模式/);
  assert.equal(reads, 0);
  const valid = await checkConnectProject(input, env);
  assert.ok('ready' in valid && valid.ready);
  assert.ok(!JSON.stringify(valid).includes(current.id));
  assert.equal(reads, 1);
  current = demo;
  const changed = { ...input, prompt: prompt + ' ONEPAY_CONNECT_PROJECT_ID=prj_default' };
  const issue = await checkConnectProject(changed, env);
  assert.equal(issue.error?.code, 'project_mismatch');
  assert.ok(!JSON.stringify(issue).includes(current.id));
  await assert.rejects(connectProject(changed, env), /项目编号/);
  assert.equal(reads, 3);
  assert.ok(!existsSync(input.output));
});

test('cloud pricing is pinned through preflight, generation and application startup, even at identical prices', async (t) => {
  const { project, output } = fixture(t);
  const env = { ONEPAY_CLOUD_URL: 'https://example.test', ONEPAY_CLOUD_KEY: testKey() };
  Object.assign(process.env, env);
  const plans = [false, true].flatMap((monthly) =>
    [false, true].flatMap((wechat) =>
      [false, true].map((stripe) => ({
        stripe,
        monthly,
        wechat,
        prompt: prompt
          .replace('每包', monthly ? '每月' : '每包')
          .replace('支付宝', wechat ? '支付宝和微信支付' : '支付宝')
          .replace('Creem', stripe ? 'Creem 和 Stripe' : 'Creem'),
        remote: {
          ...demo,
          channels: [...demo.channels, ...(wechat ? ['wechat'] : []), ...(stripe ? ['stripe'] : [])],
          ...(monthly && { billing: 'monthly' }),
        },
      })),
    ),
  );
  let current = plans[0].remote;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), env.ONEPAY_CLOUD_URL + '/v1/project');
    assert.equal(init?.method ?? 'GET', 'GET');
    return Response.json({ data: current });
  };
  for (const expected of plans) {
    const input = {
      project,
      output: output + plans.indexOf(expected),
      prompt: expected.prompt,
      cloud: true,
    };
    const others = plans.filter((p) => p !== expected);
    for (const other of others) {
      current = other.remote;
      assert.equal((await checkConnectProject(input, env)).error?.code, 'plan_mismatch');
      await assert.rejects(connectProject(input, env), /计费周期/);
      assert.ok(!existsSync(input.output));
    }
    current = expected.remote;
    const check = await checkConnectProject(input, env);
    assert.ok('ready' in check && check.ready);
    assert.ok(!existsSync(input.output));
    const copy = await connectProject(input, env);
    for (const result of [check, copy]) {
      assert.deepEqual(result.offer, offer);
      assert.equal(result.billing, expected.monthly ? 'monthly' : undefined);
      assert.equal(result.wechat, expected.wechat || undefined);
      assert.equal(result.stripe, expected.stripe || undefined);
    }
    const { connectCloud } = await generated(input.output);
    assert.deepEqual((await connectCloud('viewer')).project, expected.remote);
    for (const other of others) {
      current = other.remote;
      await assert.rejects(connectCloud('viewer'), /计费周期/);
    }
  }
});

test('connect CLI accepts one prompt over stdin, keeps scripts inert and locks the copy to local simulation', async (t) => {
  const { project, output } = fixture(t);
  const key = testKey();
  writeFileSync(join(project, '.env.local'), 'ONEPAY_CLOUD_KEY=' + key);
  const marker = join(project, 'ran.txt');
  writeFileSync(join(project, 'next.config.mjs'), "throw Error('must not import a project config')");
  const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
  pkg.scripts = { postinstall: 'touch ' + marker };
  writeFileSync(join(project, 'package.json'), JSON.stringify(pkg));
  const file = join(project, 'app/api/rewrite/route.ts');
  const before = readFileSync(file);
  const { code, stdout, stderr } = await cli(project, output, {
    ONEPAY_CLOUD_KEY: key,
    ONEPAY_ALLOW_SANDBOX: '1',
  });
  assert.ok(!(stdout + stderr).includes(key));
  assert.equal(code, 0);
  const result = JSON.parse(stdout);
  assert.equal(result.mode, 'local');
  assert.equal(result.projectId, null);
  assert.equal(result.identity, 'browser');
  assert.equal(result.output, output);
  assert.deepEqual(result.offer, offer);
  assert.equal(result.route, '/api/rewrite');
  assert.ok(result.verified && result.bridge && result.verifiedFiles > 0);
  assert.ok(result.warnings.some((w: string) => w.includes('安装脚本')));
  assert.ok(!existsSync(marker));
  assert.deepEqual(readFileSync(file), before);
  checkCopy(output, key);
  const { connectCloud } = await generated(output);
  assert.equal(await connectCloud('viewer'), undefined);
  process.env.ONEPAY_ALLOW_SANDBOX = '1';
  await assert.rejects(connectCloud('viewer'), /锁定本地模拟/);
  delete process.env.ONEPAY_ALLOW_SANDBOX;
  process.env.ONEPAY_CLOUD_KEY = key;
  await assert.rejects(connectCloud('viewer'), /锁定本地模拟/);
});

test('cloud CLI only reads the project, pins the origin and project, supports key rotation without writing credentials', async (t) => {
  const { project, output } = fixture(t);
  const userModule = 'auth.ts';
  writeFileSync(join(project, userModule), 'export function userFor(){ return null; }');
  let key = testKey(),
    record = { ...demo };
  const calls: string[] = [];
  const server = createServer((req, res) => {
    calls.push(req.method + ' ' + req.url);
    if (req.headers.authorization !== 'Bearer ' + key || req.url !== '/v1/project')
      return res.writeHead(401).end();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: { ...record, name: 'ignored ' + key } }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const baseUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const env = { ONEPAY_CLOUD_KEY: key, ONEPAY_CLOUD_URL: baseUrl + '/' };
  const { code, stdout, stderr } = await cli(
    project,
    output,
    env,
    '--cloud',
    '--user-module',
    userModule,
  );
  assert.ok(!(stdout + stderr).includes(key));
  assert.equal(code, 0);
  assert.deepEqual(calls, ['GET /v1/project']);
  const result = JSON.parse(stdout);
  assert.equal(result.mode, 'cloud');
  assert.equal(result.projectId, demo.id);
  assert.equal(result.identity, 'server');
  assert.deepEqual(result.offer, offer);
  assert.ok(result.verified);
  checkCopy(output, key, baseUrl);
  const { connectCloud } = await generated(output);
  await assert.rejects(connectCloud('viewer'), /地址和项目密钥/);
  process.env.ONEPAY_CLOUD_KEY = key;
  process.env.ONEPAY_CLOUD_URL = baseUrl.replace('127.0.0.1', 'localhost');
  await assert.rejects(connectCloud('viewer'), /地址不一致/);
  assert.equal(calls.length, 1);
  process.env.ONEPAY_CLOUD_URL = baseUrl;
  assert.equal((await connectCloud('viewer')).project.id, demo.id);
  record = { ...demo, id: 'prj_' + random().slice(0, 32) };
  await assert.rejects(connectCloud('viewer'), /项目编号/);
  record = { ...demo, channels: ['creem'] };
  await assert.rejects(connectCloud('viewer'), /双渠道/);
  record = demo;
  key = testKey();
  process.env.ONEPAY_CLOUD_KEY = key;
  assert.equal((await connectCloud('viewer')).project.id, demo.id);
  const manifest = join(output, 'onepay/manifest.json');
  const data = JSON.parse(readFileSync(manifest, 'utf8'));
  data.binding.projectId = 'prj_' + random().slice(0, 32);
  writeFileSync(manifest, JSON.stringify(data));
  assert.throws(() => verifyProject(output), /不一致/);
});

test('cloud project mode, status, identity, both prices and both channels must match before writing', async (t) => {
  const input = { ...fixture(t), cloud: true };
  const env = { ONEPAY_CLOUD_URL: 'https://example.test', ONEPAY_CLOUD_KEY: testKey() };
  for (const change of [
    { mode: 'live' },
    { enabled: false },
    { id: 'unsafe' },
    { channels: ['creem'] },
    { channels: ['alipay', 'alipay'] },
    { channels: ['alipay', 'creem', 'extra'] },
    { offer: null },
    ...Object.keys(offer).map((k) => ({ offer: { ...offer, [k]: 0 } })),
  ]) {
    globalThis.fetch = async () => Response.json({ data: { ...demo, ...change } });
    await assert.rejects(connectProject(input, env), /需要启用|不一致/);
    assert.ok(!existsSync(input.output));
  }
  const marker = 'do-not-echo-' + random();
  globalThis.fetch = async () => Response.json({ error: { message: marker } }, { status: 401 });
  await assert.rejects(
    connectProject(input, env),
    (e: Error) => !e.message.includes(marker) && e.message.includes('无法核对'),
  );
  assert.ok(!existsSync(input.output));
});

test('connect refuses ambiguous projects, keys, incompatible modes, directory links and overwrites', async (t) => {
  const input = fixture(t);
  const env = { ONEPAY_CLOUD_URL: 'https://example.test', ONEPAY_CLOUD_KEY: testKey() };
  const cloud = { ...input, cloud: true };
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    throw Error('unexpected fetch');
  };
  for (const bad of [
    { ONEPAY_CLOUD_KEY: 'op_direct_' + random() },
    { ONEPAY_CLOUD_KEY: 'op_service_' + random() },
    { ONEPAY_CLOUD_KEY: 'op_admin_' + random() },
    { ONEPAY_ALLOW_SANDBOX: '1' },
    { ONEPAY_LOCAL_KEY: 'conflict' },
    { ONEPAY_CLOUD_URL: 'http://example.test' },
  ])
    await assert.rejects(connectProject(cloud, { ...env, ...bad }), /无法核对|关闭本机同步/);
  await assert.rejects(
    connectProject({ ...cloud, output: input.output + env.ONEPAY_CLOUD_KEY }, env),
    /凭据/,
  );
  await assert.rejects(
    connectProject({ ...cloud, prompt: prompt + 'op_service_' + random() }, env),
    /凭据/,
  );
  const nested = join(input.project, 'copy');
  await assert.rejects(connectProject({ ...input, output: nested }), /原项目之外/);
  assert.ok(!existsSync(nested));
  if (process.platform !== 'win32') {
    const alias = input.project + '-link';
    symlinkSync(input.project, alias);
    await assert.rejects(connectProject({ ...input, output: join(alias, 'copy') }), /原项目之外/);
    assert.ok(!existsSync(nested));
  }
  cpSync(join(input.project, 'app/api/rewrite'), join(input.project, 'app/api/another'), {
    recursive: true,
  });
  await assert.rejects(connectProject(cloud, env), /多个可收费入口/);
  assert.ok(!existsSync(input.output));
  const done = await connectProject({ ...input, route: '/api/rewrite' });
  assert.ok(done.verified);
  const marker = join(input.output, 'original.txt');
  writeFileSync(marker, 'keep');
  await assert.rejects(connectProject(cloud, env), /已存在/);
  assert.equal(readFileSync(marker, 'utf8'), 'keep');
  assert.equal(calls, 0);
});
