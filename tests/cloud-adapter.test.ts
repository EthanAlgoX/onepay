import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NextRequest } from 'next/server';
import { prepareProject, verifyProject } from '../lib/integration';

test('生成副本使用云端预留、托管模拟购买和查单，响应丢失后复用结果', async (t) => {
  const before = { ...process.env };
  const nativeFetch = globalThis.fetch;
  const key = 'op_test_' + randomBytes(32).toString('hex');
  const origin = 'https://billing.example.test';
  const { createCloud } = await import(pathToFileURL(resolve('cloud/server.mjs')).href);
  const server = createCloud({ file: ':memory:', apiKey: key, origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const local = 'http://127.0.0.1:' + server.address().port;
  mkdirSync('build', { recursive: true });
  const tmp = mkdtempSync(resolve('build', 'test-cloud-'));
  t.after(() => {
    globalThis.fetch = nativeFetch;
    process.env = before;
    server.close();
    server.closeAllConnections();
    rmSync(tmp, { recursive: true, force: true });
  });

  process.env.DEMO_DB = ':memory:';
  process.env.ONEPAY_ALLOW_SANDBOX = '0';
  delete process.env.ONEPAY_LOCAL_KEY;
  process.env.ONEPAY_CLOUD_KEY = key;
  delete process.env.ONEPAY_CLOUD_URL;
  let loseCommit = false;
  globalThis.fetch = async (input, init) => {
    // Never send traffic to the simulated public origin.
    const url = new URL(String(input));
    assert.equal(url.origin, origin);
    const res = await nativeFetch(local + url.pathname + url.search, init);
    if (loseCommit && url.pathname.endsWith('/commit')) {
      loseCommit = false;
      await res.text();
      throw Error('Lost response');
    }
    return res;
  };

  const output = join(tmp, 'app');
  const plan = prepareProject({
    project: resolve('example/copylab'),
    output,
    prompt: '每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  });
  assert.equal(plan.version, '0.4');
  assert.equal(verifyProject(output).verified, true);
  const { billing, withBilling } = await import(pathToFileURL(join(output, 'onepay/runtime.ts')).href);
  let executions = 0;
  const rewrite = withBilling(async (req: Request) => {
    executions++;
    const { text } = await req.json();
    return text ? Response.json({ text }) : Response.json({ error: 'bad input' }, { status: 422 });
  });
  let cookie = '';
  const invoke = async (id: string, body?: object, expected = 200) => {
    const host = '127.0.0.1:3193';
    const req = new NextRequest('http://' + host + (id ? '/api/rewrite' : '/api/onepay'), {
      method: body ? 'POST' : 'GET',
      headers: { host, cookie, 'Content-Type': 'application/json', 'Idempotency-Key': id },
      body: body && JSON.stringify(body),
    });
    const res: Response = await (id ? rewrite(req) : billing(req));
    assert.equal(res.status, expected);
    const raw = await res.text();
    assert.ok(!raw.includes(key));
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return JSON.parse(raw);
  };

  await invoke('', undefined, 503);
  process.env.ONEPAY_CLOUD_URL = origin;
  process.env.ONEPAY_ALLOW_SANDBOX = '1';
  await invoke('', undefined, 503);
  process.env.ONEPAY_ALLOW_SANDBOX = '0';
  process.env.ONEPAY_LOCAL_KEY = 'conflict';
  await invoke('', undefined, 503);
  delete process.env.ONEPAY_LOCAL_KEY;
  assert.equal((await invoke('')).cloud, true);
  await invoke('bad', { text: '' }, 422);
  assert.equal((await invoke('')).free, 1);
  cookie = '';
  loseCommit = true;
  const data = { text: 'private content' };
  await invoke('first', data, 503);
  assert.ok(cookie, 'a first-time visitor retains their identity for the retry');
  const retries = await Promise.all([invoke('first', data), invoke('first', data)]);
  assert.deepEqual(retries, [data, data]);
  assert.equal(executions, 2);
  await invoke('first', { text: 'changed' }, 409);
  assert.equal((await invoke('next', data, 402)).code, 'ONEPAY_REQUIRED');
  const checkout = { action: 'checkout', id: 'intent', channel: 'creem' };
  const pending = await invoke('', checkout);
  const order = pending.orders[0];
  assert.equal(pending.selectedId, order.id);
  assert.equal((await invoke('', checkout)).orders.length, 1);
  await invoke('', { action: 'pay', id: order.id }, 400);
  const url = new URL(order.checkoutUrl);
  assert.equal(url.origin, origin);
  const html = await (await nativeFetch(local + url.pathname)).text();
  const nonce = html.match(/name="nonce" value="(\w+)"/)?.[1];
  assert.ok(nonce);
  const paid = await nativeFetch(local + url.pathname, {
    method: 'POST',
    headers: { origin },
    redirect: 'manual',
    body: new URLSearchParams({ action: 'pay', nonce }),
  });
  assert.equal(paid.status, 303);
  const sync = { action: 'sync', id: order.id };
  assert.equal((await invoke('', sync)).creem, 20);
  await Promise.all([invoke('next', data), invoke('next', data)]);
  assert.equal(executions, 3);
  const current = await invoke('');
  assert.equal(current.creem, 19);
  assert.ok(!JSON.stringify(current).includes(data.text));
  cookie = '';
  assert.equal((await invoke('')).free, 1);
  await invoke('', sync, 404);
});
