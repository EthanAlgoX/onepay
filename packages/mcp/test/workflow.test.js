import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = fileURLToPath(new URL('../workflow.js', import.meta.url));
const prompt = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const secret = 'op_test_' + randomBytes(32).toString('hex');
const digest = (value) => createHash('sha256').update(value).digest('hex');

function sample(t, framework = 'next') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'onepay flow ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'source'),
    out = join(root, 'paid'),
    recovery = join(root, 'recovery'),
    marker = join(root, 'unsafe');
  const write = (file, content) => {
    const path = join(project, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const script =
    "import {writeFileSync} from 'node:fs';writeFileSync(" + JSON.stringify(marker) + ",'ran');";
  const dependencies =
    framework === 'next'
      ? { next: '16', typescript: '5' }
      : framework === 'hono'
        ? { hono: '4' }
        : { express: '5' };
  write(
    'package.json',
    JSON.stringify({ type: 'module', dependencies, scripts: { postinstall: 'node install.mjs' } }),
  );
  write('install.mjs', script);
  write('.env.local', 'ONEPAY_CLOUD_KEY=' + secret);
  if (framework === 'next') {
    write('next.config.mjs', script);
    write('tsconfig.json', '{}');
    write('app/layout.tsx', 'export default () => <html><body></body></html>');
    write('app/api/rewrite/route.ts', script + 'export function POST(){return Response.json({})}');
  } else {
    write(
      'server.mjs',
      framework === 'hono'
        ? "import {Hono} from 'hono';const app=new Hono();app.post('/api/rewrite', c => c.json({}));"
        : "import express from 'express';const app=express();app.post('/api/rewrite',(req,res)=>res.json({}));",
    );
  }
  const env = {
    ONEPAY_CONNECT_PROJECT: project,
    ONEPAY_CONNECT_OUT: out,
    ONEPAY_CONNECT_RECOVERY_OUT: recovery,
  };
  async function connect(config = env) {
    const client = new Client({ name: 'workflow-test', version: '1' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entry],
      env: config,
      stderr: 'pipe',
      cwd: project,
    });
    let log = '';
    transport.stderr.on('data', (s) => (log += s));
    t.after(async () => {
      await client.close();
      assert.equal(log, '');
      assert.equal(existsSync(marker), false);
    });
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name),
      ['onepay_plan', 'onepay_apply', 'onepay_verify', 'onepay_repair'],
    );
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, ['onepay_plan', 'onepay_verify'].includes(tool.name));
      assert.equal(tool.annotations.destructiveHint, false);
      assert.equal(tool.annotations.openWorldHint, false);
      assert.deepEqual(Object.keys(tool.inputSchema.properties), ['prompt']);
    }
    return async (action, expected, params = { prompt }) => {
      const response = await client.callTool({ name: 'onepay_' + action, arguments: params });
      for (const word of [root, prompt, secret, 'install.mjs', 'unsafe-file-name']) {
        assert.equal(JSON.stringify(response).includes(word), false);
      }
      assert.equal(!!response.isError, !!expected, JSON.stringify(response));
      const result = response.structuredContent;
      if (expected === 'schema') return;
      assert.equal(result.productionReady, false);
      if (expected) assert.equal(result.error.code, expected, action);
      else assert.equal(result.executedApplication, false);
      return result;
    };
  }
  return { root, project, out, recovery, write, connect, env };
}

for (const framework of ['next', 'express', 'hono']) {
  test(
    'workflow ' +
      framework +
      ' checks read-only, generates once, rehearses both channels, repairs into an exclusive copy',
    async (t) => {
      const { project, out, recovery, connect } = sample(t, framework);
      const call = await connect();
      const before = readdirSync(project);
      const files = () => readdirSync(dirname(project));
      const plan = await call('plan');
      assert.equal(plan.route, '/api/rewrite');
      assert.equal(plan.framework, framework);
      assert.equal(plan.state, 'missing');
      assert.equal(plan.next, 'onepay_apply');
      assert.equal(plan.written, false);
      assert.deepEqual(plan.offer, { free: 1, pack: 20, cny: 1990, usd: 499 });
      await call('verify', 'missing_copy');
      assert.deepEqual(files(), ['source']);
      const pair = await Promise.all([call('apply'), call('apply')]);
      assert.equal(pair.filter((d) => d.written).length, 1);
      assert.equal(existsSync(join(out, '.env.local')), false);
      for (const result of [...pair, await call('verify')]) {
        assert.equal(result.copy, 'primary');
        assert.equal(result.verified, true);
        assert.ok(result.verifiedFiles > 10);
        assert.deepEqual(result.simulations, { alipay: 'passed', creem: 'passed' });
      }
      await call('repair', 'wrong_copy', { prompt: prompt.replace('4.99', '6.99') });
      const changed = join(out, 'onepay/README.md');
      writeFileSync(changed, 'human edits');
      const plan2 = await call('plan');
      assert.equal(plan2.next, 'onepay_repair');
      assert.equal(plan2.state, 'damaged');
      await call('verify', 'damaged_copy');
      await call('apply', 'damaged_copy');
      assert.equal(existsSync(recovery), false);
      const restored = await call('repair');
      assert.deepEqual([restored.copy, restored.written, restored.verified], ['recovery', true, true]);
      assert.equal((await call('repair')).written, false);
      assert.equal(readFileSync(changed, 'utf8'), 'human edits');
      assert.notEqual(readFileSync(join(recovery, 'onepay/README.md'), 'utf8'), 'human edits');
      assert.deepEqual(readdirSync(project), before);
      const restarted = await connect();
      assert.equal((await restarted('verify')).copy, 'recovery');
      unlinkSync(join(recovery, 'onepay/manifest.json'));
      await restarted('repair', 'recovery_required');
      assert.equal(existsSync(join(recovery, 'onepay/manifest.json')), false);
    },
  );
}

test('workflow repairs a missing directory and detects a changed runtime even with a rewritten manifest', async (t) => {
  const { out, connect, env } = sample(t);
  const { ONEPAY_CONNECT_RECOVERY_OUT, ...noRecovery } = env;
  const call = await connect(noRecovery);
  assert.equal((await call('repair')).written, true);
  const manifestPath = join(out, 'onepay/manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const edited = 'throw Error("unsafe-file-name");';
  writeFileSync(join(out, 'onepay/runtime.ts'), edited);
  manifest.checks['onepay/runtime.ts'] = digest(edited);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.equal((await call('plan')).ready, false);
  await call('verify', 'damaged_copy');
  await call('repair', 'recovery_required');
  assert.equal(readFileSync(join(out, 'onepay/runtime.ts'), 'utf8'), edited);
  assert.equal(existsSync(ONEPAY_CONNECT_RECOVERY_OUT), false);
});

test('workflow denies agent paths, credentials, ambiguous projects, multiple routes and production flags', async (t) => {
  const { connect, write, env, out } = sample(t);
  const call = await connect();
  await call('apply', 'schema', { prompt, path: 'arbitrary' });
  await call('apply', 'schema', { prompt, [secret]: 'value' });
  await call('apply', 'pricing_only', { prompt: prompt + secret });
  await call('apply', 'invalid_pricing', { prompt: '每人免费一次' });
  const bad = await connect({ ...env, ONEPAY_ENABLE_LIVE: '1' });
  assert.ok((await bad('repair', 'source_blocked')).error.checks.includes('simulation'));
  write('app/api/other/route.ts', 'export function POST(){return Response.json({})}');
  assert.ok((await call('apply', 'source_blocked')).error.checks.includes('route'));
  const selected = await connect({ ...env, ONEPAY_CONNECT_ROUTE: '/api/rewrite' });
  assert.equal((await selected('plan')).ready, true);
  write('unsafe-file-name.ts', 'export default ' + JSON.stringify(secret));
  assert.ok((await selected('apply', 'source_blocked')).error.checks.includes('source-secrets'));
  assert.equal(existsSync(out), false);
});

test('workflow refuses conflicting or swapped directories and never uses an existing folder as a write target', async (t) => {
  const { connect, env, project, out, recovery } = sample(t);
  for (const changes of [
    { ONEPAY_CONNECT_OUT: project },
    { ONEPAY_CONNECT_RECOVERY_OUT: out },
    { ONEPAY_CONNECT_CLOUD: '1' },
  ]) {
    const r = spawnSync(process.execPath, [entry], {
      env: { ...env, ...changes },
      encoding: 'utf8',
      timeout: 10000,
    });
    assert.equal(r.status, 1);
    assert.ok(!r.stderr.includes(project));
    assert.match(r.stderr, /failed to start/);
  }
  const call = await connect();
  symlinkSync(project, out, 'dir');
  await call('apply', 'unsafe_path');
  unlinkSync(out);
  mkdirSync(out);
  writeFileSync(join(out, 'mine.txt'), 'preserve');
  await call('repair', 'unsafe_copy');
  assert.deepEqual(readdirSync(out), ['mine.txt']);
  assert.equal(existsSync(recovery), false);
});
