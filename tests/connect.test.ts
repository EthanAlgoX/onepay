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
import { connectProject } from '../lib/connect';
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
