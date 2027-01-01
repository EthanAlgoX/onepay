import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { inspect } from 'node:util';
import { OnePay, OnePayError } from '@onepay-dev/sdk';

const apiKey = 'op_test_' + randomBytes(32).toString('hex');
const baseUrl = 'https://billing.example.invalid';
const options = { baseUrl, apiKey };

test('ten API methods bind paths, headers and request bodies and unwrap data', async () => {
  const calls = [];
  const client = new OnePay({
    ...options,
    fetch: async (url, init) => {
      assert.ok(url.startsWith(baseUrl + '/v1/'));
      assert.equal(init.headers.Authorization, 'Bearer ' + apiKey);
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.credentials, 'omit');
      assert.ok(init.signal instanceof AbortSignal);
      assert.ok(!url.includes(apiKey));
      assert.ok(!init.body?.includes(apiKey));
      const method = init.method;
      assert.equal(method, init.body ? 'POST' : 'GET');
      if (init.body) assert.equal(init.headers['Content-Type'], 'application/json');
      calls.push([
        url.slice(baseUrl.length + 3),
        init.body && JSON.parse(init.body),
        init.headers['Idempotency-Key'],
      ]);
      return Response.json({ data: { ok: true } }, { status: method === 'POST' ? 201 : 200 });
    },
  });

  const customerId = 'acct:12.34';
  const channel = 'creem';
  const taskId = 'run_1';
  assert.deepEqual(await client.project(), { ok: true });
  await client.balance(customerId);
  await client.createCheckout({ customerId, channel, amount: 7, idempotencyKey: 'buy-1' });
  await client.getOrder('ord_1');
  await client.listOrders();
  await client.listOrders({ customerId, limit: 2, cursor: 'a+/=&' });
  await client.refund('ord_1');
  await client.reserve({ customerId, taskId, amount: 7 });
  await client.getReservation('res_1');
  await client.commit('res_1');
  await client.release('res_1');

  assert.deepEqual(calls, [
    ['/project', undefined, undefined],
    ['/customers/acct:12.34/balance', undefined, undefined],
    ['/checkouts', { customerId, channel }, 'buy-1'],
    ['/orders/ord_1', undefined, undefined],
    ['/orders', undefined, undefined],
    ['/orders?customerId=acct%3A12.34&limit=2&cursor=a%2B%2F%3D%26', undefined, undefined],
    ['/orders/ord_1/refund', {}, undefined],
    ['/reservations', { customerId, taskId }, undefined],
    ['/reservations/res_1', undefined, undefined],
    ['/reservations/res_1/commit', {}, undefined],
    ['/reservations/res_1/release', {}, undefined],
  ]);
});

test('rejects non-origin URLs, insecure remote hosts and invalid configuration', () => {
  for (const value of [
    'http://example.com',
    'http://localhost.example.com',
    'https://example.com/v1',
    'https://u:p@example.com/',
    'https://example.com?key=x',
    'https://example.com#x',
    'ftp://localhost',
    'https://example.com\\foo',
    'bad-value',
  ]) {
    assert.throws(() => new OnePay({ apiKey, baseUrl: value }), TypeError);
  }
  for (const value of [baseUrl, 'http://127.0.0.1:3010/', 'http://localhost', 'http://[::1]']) {
    assert.doesNotThrow(() => new OnePay({ apiKey, baseUrl: value }));
  }
  for (const invalid of [{ timeoutMs: -1 }, { timeoutMs: 0 }, { apiKey: 'op_live_x' }, { fetch: 3 }]) {
    assert.throws(() => new OnePay({ ...options, ...invalid }), TypeError);
  }
});

test('invalid identifiers and inputs never reach fetch', async () => {
  let calls = 0;
  const client = new OnePay({
    ...options,
    fetch: async () => {
      calls++;
    },
  });
  for (const bad of ['..', 'x/y', 'a?query', 'a%2fb', '', 'a'.repeat(129), 1, undefined, 'a\r\nb']) {
    await assert.rejects(client.getOrder(bad), TypeError);
    await assert.rejects(client.balance(bad), TypeError);
    await assert.rejects(client.reserve({ customerId: 'alice', taskId: bad }), TypeError);
    await assert.rejects(
      client.createCheckout({ customerId: 'alice', channel: 'alipay', idempotencyKey: bad }),
      TypeError,
    );
  }
  await assert.rejects(client.listOrders({ limit: 0 }), TypeError);
  await assert.rejects(client.listOrders({ limit: 101 }), TypeError);
  await assert.rejects(client.listOrders({ cursor: 1 }), TypeError);
  await assert.rejects(client.createCheckout({ channel: 'live' }), TypeError);
  assert.equal(calls, 0);
});

test('returns typed 402 errors with request IDs', async () => {
  const client = new OnePay({
    ...options,
    fetch: async () =>
      Response.json(
        {
          error: { code: 'insufficient_credits', message: 'No remaining credits.' },
          requestId: 'req_123',
        },
        { status: 402 },
      ),
  });
  await assert.rejects(client.reserve({ customerId: 'alice', taskId: 't1' }), (e) => {
    assert.ok(e instanceof OnePayError);
    assert.equal(e.status, 402);
    assert.equal(e.code, 'insufficient_credits');
    assert.equal(e.message, 'No remaining credits.');
    assert.equal(e.requestId, 'req_123');
    return true;
  });
});

test('credentials are absent from client inspection, malformed responses and error output', async () => {
  const client = new OnePay(options);
  assert.ok(![JSON.stringify(client), inspect(client)].some((value) => value.includes(apiKey)));
  for (const response of [
    () => new Response(apiKey, { status: 502 }),
    () => Response.json({ success: false }),
    () =>
      Response.json(
        { error: { code: apiKey, message: apiKey } },
        {
          status: 401,
          headers: { 'x-request-id': apiKey },
        },
      ),
    () => {
      throw Error('upstream echoed ' + apiKey);
    },
  ]) {
    let calls = 0;
    const onepay = new OnePay({
      ...options,
      fetch: async () => {
        calls++;
        return response();
      },
    });
    await assert.rejects(onepay.commit('res_1'), (e) => {
      assert.ok(e instanceof OnePayError);
      assert.ok(![inspect(e), JSON.stringify(e), String(e)].some((value) => value.includes(apiKey)));
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('native fetch rejects a redirect and times out without replaying the request', async (t) => {
  const paths = [];
  const server = createServer((req, res) => {
    paths.push(req.url);
    if (req.url === '/v1/project') {
      res.writeHead(307, { Location: '/redirected' });
      res.end();
    }
    // Balance deliberately stalls until the SDK aborts the request.
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const local = { apiKey, baseUrl: 'http://127.0.0.1:' + server.address().port };
  await assert.rejects(new OnePay(local).project(), { status: 0, code: 'network_error' });
  const limited = new OnePay({ ...local, timeoutMs: 150 });
  await assert.rejects(limited.balance('alice'), { status: 0, code: 'timeout' });
  assert.deepEqual(paths, ['/v1/project', '/v1/customers/alice/balance']);
});
