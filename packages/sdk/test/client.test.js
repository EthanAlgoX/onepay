import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { inspect } from 'node:util';
import { OnePay, OnePayError } from '@onepay-dev/sdk';

const apiKey = 'op_test_' + randomBytes(32).toString('hex');
const recoveryKey = 'op_recovery_' + randomBytes(32).toString('hex');
const operatorKey = 'op_ops_' + randomBytes(32).toString('hex');
const serviceKey = 'op_service_' + randomBytes(32).toString('hex');
const baseUrl = 'https://billing.example.invalid';
const options = { baseUrl, apiKey };
const siteUrl = 'https://demo-pay.id-123.chatgpt.site';
const sitesToken = 'synthetic_credential_only_123';

test('test project API methods bind paths, headers and request bodies and unwrap data', async () => {
  const calls = [];
  const client = new OnePay({
    ...options,
    fetch: async (url, init) => {
      assert.ok(url.startsWith(baseUrl + '/v1/'));
      assert.equal(init.headers.Authorization, 'Bearer ' + apiKey);
      assert.ok(!('OAI-Sites-Authorization' in init.headers));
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
  assert.deepEqual(await client.apiMeter(), { ok: true });
  await client.createCheckout({ customerId, channel: 'stripe', idempotencyKey: 'stripe-1' });
  await client.createCheckout({ customerId, channel, amount: 7, idempotencyKey: 'buy-1' });
  await client.getOrder('ord_1');
  await client.listOrders();
  await client.listOrders({ customerId, limit: 2, cursor: 'a+/=&' });
  await client.settlements();
  await client.refund('ord_1');
  await client.reserve({ customerId, taskId, amount: 7 });
  await client.getReservation('res_1');
  await client.commit('res_1');
  await client.release('res_1');

  assert.deepEqual(calls, [
    ['/project', undefined, undefined],
    ['/customers/acct:12.34/balance', undefined, undefined],
    ['/meter', undefined, undefined],
    ['/checkouts', { customerId, channel: 'stripe' }, 'stripe-1'],
    ['/checkouts', { customerId, channel }, 'buy-1'],
    ['/orders/ord_1', undefined, undefined],
    ['/orders', undefined, undefined],
    ['/orders?customerId=acct%3A12.34&limit=2&cursor=a%2B%2F%3D%26', undefined, undefined],
    ['/settlements', undefined, undefined],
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
  for (const bad of [
    '..',
    'x/y',
    'a?query',
    'a%2fb',
    '',
    'a'.repeat(129),
    1,
    undefined,
    'a\r\nb',
    serviceKey,
    'task:' + serviceKey,
    operatorKey,
    'task:' + operatorKey,
    recoveryKey,
    'task:' + recoveryKey,
  ]) {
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

test('service credentials are redacted from HTTP error codes, diagnostics and request IDs', async () => {
  const client = new OnePay({
    ...options,
    fetch: async () =>
      Response.json(
        {
          error: {
            code: serviceKey,
            message: 'received ' + serviceKey + ' and ' + operatorKey + ' and ' + recoveryKey,
          },
        },
        { status: 403, headers: { 'x-request-id': 'request-' + serviceKey } },
      ),
  });
  await assert.rejects(client.project(), {
    status: 403,
    code: '[REDACTED]',
    message: 'received [REDACTED] and [REDACTED] and [REDACTED]',
    requestId: 'request-[REDACTED]',
  });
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

test('private Sites keep server access separate from project authentication', async () => {
  const calls = [];
  const client = new OnePay({
    baseUrl: siteUrl + '/',
    apiKey,
    sitesToken,
    fetch: async (url, init) => {
      calls.push(init.method);
      assert.ok(url.startsWith(siteUrl + '/v1/'));
      assert.ok(!url.includes(sitesToken) && !init.body?.includes(sitesToken));
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.headers.Authorization, 'Bearer ' + apiKey);
      assert.equal(init.headers['OAI-Sites-Authorization'], 'Bearer ' + sitesToken);
      return Response.json({ data: { ok: true } });
    },
  });
  assert.ok(![inspect(client), JSON.stringify(client)].some((s) => s.includes(sitesToken)));
  await client.project();
  await client.reserve({ customerId: 'alice', taskId: 't1' });
  assert.deepEqual(calls, ['GET', 'POST']);
});

test('Sites credentials require an exact portless two-label HTTPS origin and a raw token', () => {
  for (const url of [
    undefined,
    baseUrl,
    'http://localhost',
    'http://demo.id.chatgpt.site',
    'https://chatgpt.site',
    'https://demo.chatgpt.site',
    'https://nested.demo.id.chatgpt.site',
    'https://demo.id.chatgpt.site.example.invalid',
    'https://-demo.id.chatgpt.site',
    'https://demo.id-.chatgpt.site',
    'https://demo.id_.chatgpt.site',
    'https://%64emo.id.chatgpt.site',
    'https://' + 'a'.repeat(64) + '.id.chatgpt.site',
    siteUrl + ':443/',
    siteUrl + ':9999',
    siteUrl + '.',
    siteUrl + '/v1',
    siteUrl + '?key=x',
    siteUrl + '#fragment',
    siteUrl + '@evil.example.invalid',
  ]) {
    assert.throws(() => new OnePay({ baseUrl: url, apiKey, sitesToken }), TypeError);
  }
  for (const bad of [
    null,
    1,
    '',
    '  ',
    'Bearer ' + sitesToken,
    'x\ny',
    'a=b',
    'x'.repeat(8193),
    apiKey,
    serviceKey,
    operatorKey,
    recoveryKey,
  ]) {
    assert.throws(() => new OnePay({ baseUrl: siteUrl, apiKey, sitesToken: bad }), TypeError);
  }
  assert.throws(() => new OnePay({ baseUrl: siteUrl, sitesToken }), TypeError);
});

test('Sites reject redirects and never relay reflected credentials or transport failures', async () => {
  for (const fetch of [
    async () => Response.json({ data: { nested: [sitesToken] } }),
    async () => Response.json({ error: { code: sitesToken, message: sitesToken } }, { status: 403 }),
    async () => Response.json({ error: {} }, { status: 403, headers: { 'x-request-id': sitesToken } }),
    async () => Response.json({ data: {} }, { status: 307, headers: { Location: baseUrl } }),
    async () => Object.defineProperty(Response.json({ data: {} }), 'redirected', { value: true }),
    async () => {
      throw new Error(sitesToken);
    },
  ]) {
    const client = new OnePay({ baseUrl: siteUrl, apiKey, sitesToken, fetch });
    await assert.rejects(client.project(), (error) => {
      assert.ok(error instanceof OnePayError);
      assert.ok(['invalid_response', 'network_error'].includes(error.code));
      assert.ok(
        ![inspect(error), JSON.stringify(error), String(error)].some((s) => s.includes(sitesToken)),
      );
      return true;
    });
  }
});
