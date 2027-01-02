import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { tsImport } from 'tsx/esm/api';
import { assess } from '../bin/readiness.mjs';

const { prepareProject } = await tsImport('../lib/integration/index.ts', {
  parentURL: import.meta.url,
  tsconfig: false,
});
const prompt = '免费 1 次，每包 20 次，国内 19.90 元，海外 4.99 美元';
const route = '/api/rewrite';
const hex = () => randomBytes(32).toString('hex');
const digest = (source) => createHash('sha256').update(source).digest('hex');
const check = (report, code) => report.checks.find((x) => x.code === code)?.status;

function fixture(t, framework = 'next') {
  const root = mkdtempSync(join(tmpdir(), 'onepay-diagnose-'));
  const project = join(root, 'private-target');
  const output = join(root, 'paid');
  const marker = join(root, 'marker');
  const put = (file, text) => {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), text);
  };
  const dependencies =
    framework === 'next'
      ? { next: '16', typescript: '5' }
      : framework === 'express'
        ? { express: '5' }
        : { hono: '4' };
  put(
    'package.json',
    JSON.stringify({
      type: 'module',
      dependencies,
      scripts: { postinstall: 'node next.config.mjs' },
    }),
  );
  if (framework === 'next') {
    put('app/layout.tsx', 'export default () => <html><body /></html>');
    put('app/api/rewrite/route.ts', 'export function POST(){ return Response.json({}) }');
    put('tsconfig.json', '{}');
    put(
      'next.config.mjs',
      "import {writeFileSync} from 'node:fs';writeFileSync(" + JSON.stringify(marker) + ",'ran');",
    );
  } else {
    put(
      'server.mjs',
      framework === 'express'
        ? "import express from 'express';const app=express();app.post('/api/rewrite',(req,res)=>res.json({}));"
        : "import {Hono} from 'hono';const app=new Hono();app.post('/api/rewrite', c => c.json({}));",
    );
  }
  function generate(extra = {}) {
    prepareProject({ project, output, route, prompt, binding: 'local', ...extra });
    return { project: output };
  }
  t.after(() => {
    const ran = existsSync(marker);
    rmSync(root, { recursive: true, force: true });
    assert.equal(ran, false);
  });
  return { root, project, put, output, generate, marker };
}

test('an original app and isolated copies use different checks, never run app code or load .env', (t) => {
  const { project, put, generate, marker } = fixture(t);
  put('.env.local', 'ONEPAY_ALLOW_SANDBOX=1\nONEPAY_ENABLE_LIVE=1\n');
  const files = readdirSync(project, { recursive: true });
  const report = assess({ project }, {});
  assert.equal(report.kind, 'source');
  assert.equal(report.ok, true);
  assert.equal(check(report, 'scope'), 'review');
  assert.deepEqual(readdirSync(project, { recursive: true }), files);
  put('app/api/other/route.ts', 'export function POST(){ return Response.json({}) }');
  assert.equal(check(assess({ project }, {}), 'route'), 'fail');
  assert.equal(assess({ project, route }, {}).ok, true);
  const copy = generate();
  const after = assess(copy, {});
  assert.equal(after.kind, 'copy');
  assert.equal(after.ok, true);
  assert.equal(check(after, 'identity'), 'blocked');
  assert.equal(check(after, 'integrity'), 'pass');
  assert.equal(check(assess({ ...copy, route: '/api/other' }, {}), 'route'), 'fail');
  assert.equal(existsSync(marker), false);
});

for (const framework of ['express', 'hono']) {
  test(framework + ' local runtime is checked independently of manifest hashes', (t) => {
    const { project, generate, output } = fixture(t, framework);
    assert.equal(assess({ project }, {}).ok, true);
    const copy = generate();
    const report = assess(copy, {});
    assert.equal(report.ok, true);
    assert.equal(report.framework, framework);
    const path = join(output, 'onepay/runtime.mjs');
    const manifest = join(output, 'onepay/manifest.json');
    const data = JSON.parse(readFileSync(manifest, 'utf8'));
    const edited = readFileSync(path, 'utf8') + '\n// edited\n';
    writeFileSync(path, edited);
    data.checks['onepay/runtime.mjs'] = digest(edited);
    writeFileSync(manifest, JSON.stringify(data));
    assert.equal(check(assess(copy, {}), 'integrity'), 'fail');
  });
}

test('tampered or missing route and untrusted manifest fields are not trusted or echoed', (t) => {
  const { output, generate } = fixture(t);
  const copy = generate();
  const marker = hex();
  const file = join(output, 'onepay/manifest.json');
  const original = readFileSync(file, 'utf8');
  writeFileSync(
    file,
    JSON.stringify({ ...JSON.parse(original), route: '../' + marker, framework: marker }),
  );
  const invalid = assess(copy, {});
  assert.equal(invalid.ok, false);
  assert.ok(!JSON.stringify(invalid).includes(marker));
  writeFileSync(file, original);
  rmSync(join(output, 'app/api/rewrite/route.ts'));
  assert.equal(check(assess(copy, {}), 'integrity'), 'fail');
});

test('reject links, large inputs and hard-coded keys, including secrets in client variables', (t) => {
  const { project, root, put } = fixture(t);
  const link = join(root, 'link');
  symlinkSync(project, link, 'dir');
  assert.equal(assess({ project: link }, {}).ok, false);
  const key = 'op_test_' + hex();
  put('app/data.ts', 'export const site = "' + key + '"');
  const report = assess({ project }, {});
  assert.equal(check(report, 'source-secrets'), 'fail');
  assert.ok(!JSON.stringify(report).includes(key));
  put('app/data.ts', 'export const site = process.env.NEXT_PUBLIC_ONEPAY_WEBHOOK_SECRET');
  assert.equal(check(assess({ project }, {}), 'source-secrets'), 'fail');
  put('app/data.ts', 'export const site = "whsec_' + hex() + '"');
  assert.equal(check(assess({ project }, {}), 'source-secrets'), 'fail');
  put('app/data.ts', '');
  truncateSync(join(project, 'app/data.ts'), 17 * 1024 * 1024);
  assert.equal(check(assess({ project }, {}), 'project'), 'fail');
});

test('cloud binding and identity use local checks without issuing a network request', (t) => {
  const { generate, put } = fixture(t);
  const origin = 'https://example.invalid';
  const projectId = 'prj_' + hex().slice(0, 32);
  put('server/user.ts', 'export const userFor = (req: Request) => null');
  const copy = generate({
    userModule: 'server/user.ts',
    binding: {
      originHash: digest(JSON.stringify([origin])),
      projectId,
    },
  });
  const env = {
    ONEPAY_CLOUD_URL: origin + '/',
    ONEPAY_CLOUD_KEY: 'op_test_' + hex(),
    ONEPAY_CONNECT_PROJECT_ID: projectId,
  };
  const ok = assess(copy, env);
  assert.equal(ok.ok, true);
  assert.equal(check(ok, 'identity'), 'review');
  const relay = {
    ...env,
    ONEPAY_WEBHOOK_SOURCE: origin,
    ONEPAY_WEBHOOK_URL: 'http://127.0.0.1:4000/webhook',
    ONEPAY_WEBHOOK_TOKEN: 'op_hook_' + projectId.slice(4) + '_' + hex(),
    ONEPAY_WEBHOOK_SECRET: 'whsec_' + hex(),
  };
  assert.equal(check(assess(copy, relay), 'webhook'), 'pass');
  for (const patch of [
    { ONEPAY_WEBHOOK_TOKEN: 'op_hook_' + hex().slice(0, 32) + '_' + hex() },
    { ONEPAY_WEBHOOK_SOURCE: 'https://other.invalid' },
  ])
    assert.equal(check(assess(copy, { ...relay, ...patch }), 'webhook'), 'fail');
  for (const patch of [
    { ONEPAY_CLOUD_URL: 'https://other.invalid' },
    { ONEPAY_CLOUD_KEY: 'op_direct_' + hex() },
    { ONEPAY_LOCAL_KEY: 'oplocal_' + hex() },
    { ONEPAY_CONNECT_PROJECT_ID: 'prj_default' },
    { ONEPAY_SITES_TOKEN: 'no' },
  ])
    assert.equal(check(assess(copy, { ...env, ...patch }), 'binding'), 'fail');
  assert.equal(assess(copy, {}).ok, false);
  const output = JSON.stringify(ok);
  for (const value of Object.values(env)) assert.ok(!output.includes(value));
});

test('local mode rejects mixed credentials, sandbox and live settings', (t) => {
  const copy = fixture(t).generate();
  for (const env of [
    { ONEPAY_PAYMENT_ENV: 'live' },
    { ONEPAY_PAYMENT_ENV: 'production' },
    { ONEPAY_ENABLE_LIVE: '1' },
    { ONEPAY_DIRECT_ENABLE_LIVE: '1' },
    { ONEPAY_ALLOW_SANDBOX: '1' },
    { ONEPAY_PLAN_MODE: 'live' },
    { ONEPAY_LOCAL_KEY: 'oplocal_' + hex() },
    { NEXT_PUBLIC_ONEPAY_CLOUD_KEY: 'op_test_' + hex() },
    { ONEPAY_CLOUD_URL: 'https://example.invalid', ONEPAY_CLOUD_KEY: 'op_test_' + hex() },
  ])
    assert.equal(assess(copy, env).ok, false);
});

test('HTTPS and complete relay parameters never grant production approval', (t) => {
  const copy = fixture(t).generate();
  const env = {
    ONEPAY_PUBLIC_URL: 'https://merchant.example.com',
    ONEPAY_WEBHOOK_URL: 'https://merchant.example.com/hooks/onepay',
    ONEPAY_WEBHOOK_TOKEN: 'op_hook_' + hex().slice(0, 32) + '_' + hex(),
    ONEPAY_WEBHOOK_SECRET: 'whsec_' + hex(),
  };
  const report = assess({ ...copy, production: true }, env);
  assert.equal(report.integrationReady, true);
  assert.equal(report.productionReady, false);
  assert.equal(report.ok, false);
  assert.equal(check(report, 'payment-mode'), 'blocked');
  assert.equal(check(report, 'public-origin'), 'pass');
  assert.equal(check(report, 'webhook-delivery'), 'review');
  for (const value of Object.values(env)) assert.ok(!JSON.stringify(report).includes(value));
  for (const value of [
    'https://a:b@receiver.test/hook',
    'http://receiver.test/x',
    'https://receiver.test/x?secret=abcd',
    'https://receiver.test/hook#anchor',
    '',
    'invalid',
  ])
    assert.equal(check(assess(copy, { ...env, ONEPAY_WEBHOOK_URL: value }), 'webhook'), 'fail');
  const loopback = assess(copy, { ...env, ONEPAY_WEBHOOK_URL: 'http://127.0.0.1:3000/hook' });
  assert.equal(check(loopback, 'webhook'), 'pass');
  assert.equal(check(loopback, 'webhook-delivery'), 'blocked');
  assert.equal(check(assess(copy, { ...env, ONEPAY_WEBHOOK_SECRET: 'no' }), 'webhook'), 'fail');
  assert.equal(
    check(assess(copy, { ...env, ONEPAY_PUBLIC_URL: 'http://localhost' }), 'public-origin'),
    'blocked',
  );
});

test('CLI emits one JSON document and exit codes 0, 1, 2 without exposing paths or secrets', (t) => {
  const { project, marker } = fixture(t);
  const run = (args) =>
    spawnSync(process.execPath, [resolve('bin/readiness.mjs'), '--json', ...args], {
      encoding: 'utf8',
      cwd: project,
      env: { PATH: process.env.PATH },
      timeout: 20000,
    });
  const args = ['--project', project];
  const source = run(args);
  assert.equal(source.status, 0, source.stderr);
  assert.equal(JSON.parse(source.stdout).ok, true);
  assert.ok(!source.stdout.includes(project));
  const production = run([...args, '--production']);
  assert.equal(production.status, 1);
  assert.equal(JSON.parse(production.stdout).productionReady, false);
  const credential = 'op_test_' + hex();
  const bad = run([...args, '--route', '/api/' + credential]);
  assert.equal(bad.status, 2);
  assert.equal(JSON.parse(bad.stderr).error, 'invalid_arguments');
  assert.ok(!(bad.stderr + bad.stdout).includes(credential));
  assert.equal(existsSync(marker), false);
});
