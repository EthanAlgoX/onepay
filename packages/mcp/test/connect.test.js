import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createCloud } from '../../../cloud/server.mjs';

const entry = fileURLToPath(new URL('../connect.js', import.meta.url));
const project = fileURLToPath(new URL('../../../example/copylab/', import.meta.url));
const pricing =
  '请调用已配置的 onepay_connect，给现有 Next.js 项目的新副本接入模拟收费，保留原项目，每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
function setup(t) {
  const folder = mkdtempSync(join(tmpdir(), 'onepay-connect-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return { ONEPAY_CONNECT_PROJECT: project, ONEPAY_CONNECT_OUT: join(folder, 'paid') };
}
async function connect(t, env) {
  const client = new Client({ name: 'agent-test', version: '0.8.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env,
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr.on('data', (c) => {
    stderr += c;
  });
  t.after(async () => {
    await client.close();
    assert.equal(stderr, '');
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((t) => t.name),
    ['onepay_connect'],
  );
  assert.equal(tools[0].annotations.readOnlyHint, false);
  assert.deepEqual(Object.keys(tools[0].inputSchema.properties), ['prompt']);
  return (input) => client.callTool({ name: 'onepay_connect', arguments: input });
}
test('MCP accepts one pricing sentence only and leaves existing code alone', async (t) => {
  const env = setup(t);
  const out = env.ONEPAY_CONNECT_OUT;
  const route = 'app/api/rewrite/route.ts';
  const before = readFileSync(join(project, route));
  const call = await connect(t, env);
  assert.ok((await call({ prompt: pricing, output: '/tmp/other' })).isError);
  assert.ok((await call({ prompt: 'creem_live_badvalue' })).isError);
  assert.equal(existsSync(out), false);
  const pair = await Promise.all([call({ prompt: pricing }), call({ prompt: pricing })]);
  const ok = pair.filter((r) => !r.isError);
  assert.equal(ok.length, 1);
  const summary = ok[0].structuredContent;
  assert.equal(summary.mode, 'local');
  assert.equal(summary.verified, true);
  assert.equal(summary.bridge, true);
  assert.equal(summary.route, '/api/rewrite');
  assert.deepEqual(summary.offer, { free: 1, pack: 20, cny: 1990, usd: 499 });
  assert.ok(!JSON.stringify(pair).includes(out));
  assert.deepEqual(readFileSync(join(project, route)), before);
  assert.notDeepEqual(readFileSync(join(out, route)), before);
  assert.ok((await call({ prompt: pricing })).isError);
});
test('MCP limits the cloud credential to a verified test project', async (t) => {
  const env = setup(t);
  const apiKey = 'op_test_' + randomBytes(32).toString('hex');
  const origin = 'https://billing.example.test';
  const server = createCloud({ origin, file: ':memory:', apiKey });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = await connect(t, {
    ...env,
    ONEPAY_CONNECT_CLOUD: '1',
    ONEPAY_CLOUD_KEY: apiKey,
    ONEPAY_CLOUD_URL: base,
  });
  const wrong = await call({ prompt: pricing.replace('4.99', '6.99') });
  assert.ok(wrong.isError);
  assert.equal(existsSync(env.ONEPAY_CONNECT_OUT), false);
  const reply = await call({ prompt: pricing });
  assert.equal(reply.structuredContent.mode, 'cloud');
  const source = readFileSync(join(env.ONEPAY_CONNECT_OUT, 'onepay/config.ts'), 'utf8');
  for (const value of [apiKey, base, env.ONEPAY_CONNECT_OUT])
    assert.ok(!(source + JSON.stringify([wrong, reply])).includes(value));
  assert.equal(existsSync(join(env.ONEPAY_CONNECT_OUT, '.env.local')), false);
});
test('MCP refuses an occupied destination, links, and incomplete configuration on startup', (t) => {
  const env = setup(t);
  const out = env.ONEPAY_CONNECT_OUT;
  const refuse = (config) => {
    const r = spawnSync(process.execPath, [entry], { env: config, encoding: 'utf8', timeout: 5000 });
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes('startup failed') && !r.stderr.includes(out));
  };
  refuse({});
  refuse({ ...env, ONEPAY_CONNECT_CLOUD: '1' });
  refuse({ ...env, ONEPAY_CONNECT_OUT: join(project, 'unexpected') });
  symlinkSync(out + '-missing', out, 'dir');
  refuse(env);
  unlinkSync(out);
  mkdirSync(out);
  refuse(env);
});
