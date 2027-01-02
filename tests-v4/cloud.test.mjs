import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createCloud, serviceOrigin } from '../cloud/server.mjs';
import { OnePay } from '../packages/sdk/index.js';

const key = (type) => 'op_' + type + '_' + randomBytes(32).toString('hex');
const origin = 'https://billing.example.test';
const customerId = 'customer-1';
const config = {
  name: 'My project',
  offer: { free: 0, cny: 990, usd: 299, pack: 5 },
  channels: ['creem'],
  feeBps: 250,
};
async function fixture(t, options = {}) {
  const apiKey = key('test'),
    adminKey = key('admin');
  const dir = mkdtempSync(join(tmpdir(), 'onepay-api-'));
  const file = join(dir, 'db.sqlite');
  let time = Date.now(),
    server,
    url,
    client;
  async function start() {
    server = createCloud({ file, origin, apiKey, adminKey, now: () => time, ...options });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port;
    client = new OnePay({ baseUrl: url, apiKey });
  }
  const stop = () =>
    new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  await start();
  const request = (path, body, bearer = adminKey, headers = {}) =>
    fetch(url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
  const admin = async (path, data) => {
    const res = await request('/v1/admin/projects' + path, data);
    assert.equal(res.status, 200);
    return (await res.json()).data;
  };
  async function submit(order, action = 'pay', expected = 303, source = origin, override) {
    const path = new URL(order.checkoutUrl).pathname;
    const checkout = await fetch(url + path);
    assert.equal(checkout.status, 200);
    const html = await checkout.text();
    assert.ok(!html.includes(customerId));
    const nonce = override ?? html.match(/name="nonce" value="(\w+)"/)?.[1] ?? 'again';
    const res = await fetch(url + path, {
      method: 'POST',
      headers: { Origin: source },
      redirect: 'manual',
      body: new URLSearchParams({ nonce, action }),
    });
    assert.equal(res.status, expected);
    if (res.status === 303) assert.equal(res.headers.get('location'), path);
  }
  return {
    get client() {
      return client;
    },
    apiKey,
    url,
    admin,
    submit,
    request,
    advance: (ms) => (time += ms),
    restart: async () => {
      await stop();
      await start();
    },
  };
}
const checkout = (client, channel = 'creem', idempotencyKey = 'same') =>
  client.createCheckout({ customerId, channel, idempotencyKey });
const reserve = (client, taskId) => client.reserve({ customerId, taskId });

test('server credentials, invalid fields, trusted origin and rate limits', async (t) => {
  assert.throws(() => serviceOrigin('http://public.example'));
  assert.throws(() => serviceOrigin('https://billing.example.com/path'));
  const { apiKey, request, url } = await fixture(t, { requestsPerMinute: 8 });
  const checked = await fetch(url + '/healthz', { headers: { 'X-OnePay-Environment': 'test' } });
  assert.equal(checked.headers.get('x-onepay-environment'), 'test');
  const health = await checked.json();
  for (const path of ['/healthz', '/v1/checkouts', '/v1/direct/checkouts', '/portal/upgrade']) {
    const reply = await fetch(url + path, { headers: { 'X-OnePay-Environment': 'live' } });
    assert.equal(reply.status, 409);
    assert.equal((await reply.json()).error.code, 'environment_mismatch');
  }
  const spec = await fetch(url + '/openapi.json').then((r) => r.json());
  assert.deepEqual(health, { ok: true, version: '0.8.0', mode: 'test', planMode: 'mock' });
  assert.equal(spec.info.version, health.version);
  assert.equal(
    spec.paths['/healthz'].get.responses['200'].content['application/json'].schema.properties.version
      .const,
    health.version,
  );
  const unauthorized = await fetch(url + '/v1/project');
  assert.equal(unauthorized.status, 401);
  const error = await unauthorized.json();
  assert.equal(error.requestId, unauthorized.headers.get('x-request-id'));
  assert.equal((await request('/v1/admin/projects', config, apiKey)).status, 401);
  assert.equal((await request('/v1/project', undefined, apiKey, { Origin: origin })).status, 403);
  assert.equal(
    (
      await request('/v1/checkouts', { customerId, channel: 'creem', amount: 1 }, apiKey, {
        'Idempotency-Key': 'test',
      })
    ).status,
    400,
  );
  assert.equal((await request('/v1/checkouts', { customerId, channel: 'creem' }, apiKey)).status, 400);
  assert.equal((await request('/v1/orders?limit=101', undefined, apiKey)).status, 400);
  assert.equal((await request('/v1/project', undefined, apiKey)).status, 200);
  assert.equal((await request('/v1/project', undefined, apiKey)).status, 429);
});
for (const channel of ['alipay', 'creem'])
  test(channel + ' checkout, conflicts, concurrent spend, refund and replay', async (t) => {
    const { client, submit } = await fixture(t);
    const trial = await reserve(client, 'free');
    await client.commit(trial.id);
    await assert.rejects(reserve(client, 'next'), { status: 402, code: 'insufficient_credits' });
    const [a, b] = await Promise.all([checkout(client, channel), checkout(client, channel)]);
    assert.equal(a.id, b.id);
    assert.equal(a.amount, channel === 'alipay' ? 1990 : 499);
    await assert.rejects(checkout(client, channel === 'alipay' ? 'creem' : 'alipay'), { status: 409 });
    await submit(a, 'pay', 403, 'https://other.example');
    await submit(a, 'pay', 403, origin, 'tampered');
    assert.equal((await client.balance(customerId)).available, 0);
    await Promise.all([submit(a), submit(a)]);
    const paid = await client.getOrder(a.id);
    assert.equal(paid.remaining, 20);
    assert.equal(paid.fee, channel === 'alipay' ? 20 : 5);
    const holds = await Promise.all(Array.from({ length: 5 }, () => reserve(client, 'next')));
    assert.equal(new Set(holds.map((h) => h.id)).size, 1);
    await assert.rejects(client.refund(a.id), { status: 409, code: 'active_reservation' });
    await Promise.all(holds.map((h) => client.commit(h.id)));
    await assert.rejects(client.release(holds[0].id), { status: 409 });
    assert.equal((await client.balance(customerId)).available, 19);
    const refunded = await client.refund(a.id);
    assert.equal(refunded.fee, 0);
    assert.equal((await client.refund(a.id)).net, 0);
    await submit(a, 'pay', 403);
    assert.equal((await client.getOrder(a.id)).status, 'refunded');
    assert.equal((await client.balance(customerId)).available, 0);
  });
test('same task is idempotent, concurrent tasks cannot overspend, expiry survives restart', async (t) => {
  const f = await fixture(t, { holdSeconds: 4 });
  const results = await Promise.allSettled(['one', 'two', 'three'].map((x) => reserve(f.client, x)));
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(results.filter((x) => x.reason?.status === 402).length, 2);
  const { id } = results.find((x) => x.status === 'fulfilled').value;
  await f.restart();
  assert.equal((await f.client.balance(customerId)).reserved, 1);
  f.advance(4001);
  await assert.rejects(f.client.commit(id), { status: 409 });
  assert.equal((await f.client.getReservation(id)).status, 'expired');
  const second = await reserve(f.client, 'retry');
  assert.equal((await f.client.release(second.id)).status, 'released');
  await f.client.release(second.id);
  assert.equal((await f.client.balance(customerId)).free, 1);
});
test('project separation, disabled channel, paused checkout, rotation, cancellation and pagination', async (t) => {
  const { url, client, admin, submit } = await fixture(t);
  const { project, apiKey } = await admin('', config);
  const a = new OnePay({ baseUrl: url, apiKey });
  const o1 = await checkout(a);
  const o2 = await checkout(a, 'creem', 'other');
  assert.equal(o1.amount, 299);
  assert.equal((await a.project()).offer.free, 0);
  await assert.rejects(checkout(a, 'alipay', 'wrong'), { status: 403 });
  await assert.rejects(client.getOrder(o1.id), { status: 404 });
  await assert.rejects(client.refund(o1.id), { status: 404 });
  await assert.rejects(a.getReservation((await reserve(client, 'own')).id), { status: 404 });
  const first = await a.listOrders({ customerId, limit: 1 });
  assert.equal(first.items[0].id, o2.id);
  assert.equal((await a.listOrders({ cursor: first.nextCursor })).items[0].id, o1.id);
  await assert.rejects(client.listOrders({ cursor: first.nextCursor }), { status: 400 });
  await admin('/' + project.id + '/status', { enabled: false });
  await submit(o2, 'pay', 403);
  await assert.rejects(checkout(a, 'creem', 'another'), { status: 403 });
  await submit(o2, 'cancel');
  assert.equal((await a.getOrder(o2.id)).status, 'cancelled');
  await admin('/' + project.id + '/status', { enabled: true });
  const replacement = await admin('/' + project.id + '/rotate', {});
  await assert.rejects(a.project(), { status: 401 });
  const renewed = new OnePay({ baseUrl: url, apiKey: replacement.apiKey });
  await submit(o1);
  assert.equal((await renewed.balance(customerId)).available, 5);
  assert.equal((await client.balance(customerId)).available, 0);
});

test('a browser receipt restores expired credits without an intervening API call', async (t) => {
  const f = await fixture(t, { holdSeconds: 1 });
  await f.client.commit((await reserve(f.client, 'trial')).id);
  const order = await checkout(f.client);
  await f.submit(order);
  await reserve(f.client, 'interrupted');
  const receipt = async () => (await fetch(f.url + new URL(order.checkoutUrl).pathname)).text();
  assert.match(await receipt(), /本单剩余<\/dt><dd>19 次/);
  f.advance(1001);
  assert.match(await receipt(), /本单剩余<\/dt><dd>20 次/);
  assert.equal((await f.client.getOrder(order.id)).remaining, 20);
});
