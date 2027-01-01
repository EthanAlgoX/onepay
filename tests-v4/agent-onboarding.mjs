// Run against your disposable public-beta preview. Leaves one synthetic email
// account and a paused test project in local D1. Never runs the generated app.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentPrompt } from '../cloud/edge/onboarding.ts';

const requireMcp = createRequire(new URL('../packages/mcp/package.json', import.meta.url));
const { Client } = requireMcp('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = requireMcp('@modelcontextprotocol/sdk/client/stdio.js');
const entry = fileURLToPath(new URL('../packages/mcp/connect.js', import.meta.url));
const source = fileURLToPath(new URL('../example/copylab/', import.meta.url));
const route = 'app/api/rewrite/route.ts';
const offer = { free: 1, pack: 20, cny: 1990, usd: 499 };
const monthly = process.argv[3] === '--monthly';
const plan = monthly ? { billing: 'monthly', channels: ['alipay', 'wechat', 'creem'] } : undefined;
const prompt = agentPrompt(offer, plan);
const base = process.argv[2];
const email = 'agent-qa-' + randomBytes(14).toString('hex') + '@example.test';
const password = randomBytes(24).toString('hex');
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
let stage = 'expected http://127.0.0.1:PORT [--monthly]';
let cookie, projectId;

async function request(path, body) {
  const res = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(cookie && { cookie }),
      ...(body !== undefined && { origin: base, 'content-type': 'application/json' }),
    },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  assert.ok(res.ok);
  if (path === '/account/signup') {
    cookie = res.headers.get('set-cookie')?.split(';')[0];
    assert.match(cookie, /^onepay-merchant-dev=[a-f0-9]{64}$/);
  }
  const json = await res.json();
  return path === '/healthz' ? json : json.data;
}

async function onboard({ project, apiKey }, expectedId = project.id) {
  const original = readFileSync(join(source, route));
  const dir = mkdtempSync(join(tmpdir(), 'onepay-agent-'));
  const out = join(dir, 'paid');
  const privateValues = [apiKey, password, email, cookie.split('=')[1], base, dir, source];
  function checkPublic(value) {
    assert.ok(privateValues.every((secret) => !value.includes(secret)));
  }
  function inspectCopy() {
    const hashes = new Map();
    for (const file of readdirSync(out, { recursive: true, withFileTypes: true })) {
      assert.ok(file.isDirectory() || file.isFile());
      const path = join(file.parentPath, file.name);
      checkPublic(path.slice(out.length));
      if (file.isDirectory()) continue;
      assert.ok(!file.name.startsWith('.env'));
      const contents = readFileSync(path);
      checkPublic(contents);
      hashes.set(path, sha256(contents));
    }
    return hashes;
  }
  const client = new Client({ name: 'onepay-local-onboarding', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: {
      ONEPAY_CONNECT_PROJECT: source,
      ONEPAY_CONNECT_OUT: out,
      ONEPAY_CONNECT_CLOUD: '1',
      ONEPAY_CONNECT_PROJECT_ID: expectedId,
      ONEPAY_CLOUD_URL: base,
      ONEPAY_CLOUD_KEY: apiKey,
    },
    stderr: 'pipe',
  });
  let diagnostics = false;
  transport.stderr.on('data', () => {
    diagnostics = true;
  });
  async function call(name, pricing = prompt) {
    const reply = await client.callTool({ name, arguments: { prompt: pricing } });
    checkPublic(JSON.stringify(reply));
    return reply;
  }
  try {
    stage = 'MCP tool discovery';
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.find((t) => t.name === 'onepay_check_connect')?.annotations.readOnlyHint, true);
    if (expectedId !== project.id) {
      stage = 'project mismatch despite matching prices';
      const mismatch = await call('onepay_check_connect');
      assert.ok(mismatch.isError);
      assert.equal(mismatch.structuredContent.error.code, 'project_mismatch');
      assert.deepEqual(readdirSync(dir), []);
      return;
    }
    stage = 'quote mismatch';
    const mismatch = await call('onepay_check_connect', agentPrompt({ ...offer, usd: 599 }, plan));
    assert.ok(mismatch.isError);
    assert.equal(mismatch.structuredContent.error.code, 'offer_mismatch');
    assert.deepEqual(readdirSync(dir), []);
    if (monthly) {
      stage = 'same prices with a different plan';
      for (const changed of [undefined, { billing: 'monthly' }, { channels: plan.channels }]) {
        const different = await call('onepay_check_connect', agentPrompt(offer, changed));
        assert.ok(different.isError);
        assert.equal(different.structuredContent.error.code, 'plan_mismatch');
        assert.deepEqual(readdirSync(dir), []);
      }
    }
    stage = 'read-only preflight';
    const check = await call('onepay_check_connect');
    assert.ok(!check.isError && check.structuredContent.ready);
    assert.equal(check.structuredContent.mode, 'cloud');
    assert.equal(check.structuredContent.route, '/api/rewrite');
    assert.deepEqual(check.structuredContent.offer, project.offer);
    assert.deepEqual(readdirSync(dir), []);
    assert.deepEqual(readFileSync(join(source, route)), original);
    stage = 'generate bound CopyLab copy';
    const done = await call('onepay_connect');
    assert.ok(!done.isError && done.structuredContent.verified);
    assert.equal(done.structuredContent.mode, 'cloud');
    assert.equal(done.structuredContent.route, check.structuredContent.route);
    assert.deepEqual(done.structuredContent.offer, check.structuredContent.offer);
    if (monthly) {
      for (const result of [check, done]) {
        assert.equal(result.structuredContent.billing, 'monthly');
        assert.equal(result.structuredContent.wechat, true);
      }
    }
    const manifest = JSON.parse(readFileSync(join(out, 'onepay/manifest.json'), 'utf8'));
    assert.deepEqual(manifest.binding, {
      projectId: project.id,
      ...(monthly ? { billing: 'monthly', wechat: true } : {}),
      originHash: sha256(JSON.stringify([base])),
    });
    assert.notDeepEqual(readFileSync(join(out, route)), original);
    stage = 'credential check and overwrite refusal';
    const before = inspectCopy();
    assert.ok((await call('onepay_connect')).isError);
    assert.deepEqual(inspectCopy(), before);
    assert.deepEqual(readFileSync(join(source, route)), original);
  } finally {
    try {
      await client.close();
      assert.ok(!diagnostics);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

try {
  assert.ok(
    process.argv.length === (monthly ? 4 : 3) && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base),
  );
  assert.ok(new URL(base).origin === base && Number(new URL(base).port) >= 1024);
  stage = 'local test-mode health check';
  const health = await request('/healthz');
  assert.ok(
    health.ok && health.storage === 'd1' && health.mode === 'test' && health.planMode === 'mock',
  );
  stage = 'synthetic signup';
  try {
    await request('/account/signup', { email, password });
    stage = 'create test project';
    const created = await request('/console/projects', { name: 'Agent QA', prompt });
    assert.match(created.project.id, /^prj_[a-f0-9]{32}$/);
    projectId = created.project.id;
    assert.match(created.apiKey, /^op_test_[a-f0-9]{64}$/);
    assert.equal(created.project.mode, 'test');
    assert.deepEqual(created.project.offer, offer);
    const before = await request('/console/projects/' + projectId);
    await onboard(created, 'prj_' + randomBytes(16).toString('hex'));
    await onboard(created);
    stage = 'unchanged merchant ledger';
    assert.deepEqual(await request('/console/projects/' + projectId), before);
    stage = 'test cleanup';
  } finally {
    try {
      if (projectId) await request('/console/projects/' + projectId + '/status', { enabled: false });
    } finally {
      if (cookie) await request('/account/logout', {});
    }
  }
  console.log('PASS local merchant, MCP preflight, bound CopyLab copy, no overwrite or ledger changes');
} catch {
  // Assertion errors may contain credentials, paths or complete provider replies.
  console.error('Agent onboarding failed at', stage);
  process.exitCode = 1;
}
