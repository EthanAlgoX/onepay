import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = fileURLToPath(new URL('../index.js', import.meta.url));
const apiKey = 'op_test_' + randomBytes(32).toString('hex');
const serviceKey = 'op_service_' + randomBytes(32).toString('hex');
const customerId = 'test.customer';
const siteEnv = {
  ONEPAY_API_KEY: apiKey,
  ONEPAY_BASE_URL: 'https://demo-pay.id-123.chatgpt.site',
  ONEPAY_SITES_TOKEN: 'synthetic_credential_only_123',
};
const orderId = 'ord_' + 'a'.repeat(32);
const reservationId = 'rsv_' + 'b'.repeat(32);
const createdAt = '2027-01-01T04:30:00.000Z';
const project = {
  id: 'example',
  name: 'Demo',
  mode: 'test',
  enabled: true,
  feeBps: 100,
  offer: { free: 1, pack: 20, cny: 1990, usd: 499 },
  channels: ['creem', 'alipay'],
};
const balance = { customerId, available: 1, reserved: 0, free: 1, alipay: 0, creem: 0 };

const sale = { sales: 1, refunds: 0, gross: 499, reversed: 0, fee: 5, net: 494 };
const reversed = { sales: 0, refunds: 1, gross: 0, reversed: 499, fee: -5, net: -494 };
const empty = { sales: 0, refunds: 0, gross: 0, reversed: 0, fee: 0, net: 0 };
const batch = { id: 'stl_' + 'b'.repeat(32), createdAt, totals: { CNY: empty, USD: sale } };
const report = { pending: { CNY: empty, USD: reversed }, batches: [batch] };

async function fixture(
  t,
  writes = false,
  reportResponse = report,
  projectResponse = project,
  meterResponse,
) {
  const calls = [];
  const http = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    function ok(data) {
      res.end(JSON.stringify({ data }));
    }
    function error(status, code) {
      res.writeHead(status);
      res.end(
        JSON.stringify({
          error: { code, message: 'sensitive diagnostic ' + apiKey },
          requestId: 'req_1',
        }),
      );
    }
    if (req.headers.authorization !== 'Bearer ' + apiKey) return error(401, 'unauthorized');
    const url = new URL(req.url, baseUrl);
    let raw = '';
    for await (const data of req) raw += data;
    const body = raw ? JSON.parse(raw) : {};
    const route = req.method + ' ' + url.pathname;
    calls.push({
      route,
      body,
      query: Object.fromEntries(url.searchParams),
      key: req.headers['idempotency-key'],
    });
    const stripe = projectResponse.channels?.includes('stripe');
    const order = {
      id: orderId,
      customerId,
      channel: stripe ? 'stripe' : 'creem',
      amount: 499,
      currency: 'USD',
      pack: 20,
      remaining: 0,
      status: 'pending',
      checkoutUrl: baseUrl + '/checkout/private-link',
      createdAt,
      fee: 0,
      net: 0,
    };
    const hold = {
      id: reservationId,
      customerId,
      taskId: 'rewrite-1',
      source: stripe ? 'stripe' : 'free',
      status: 'reserved',
      createdAt,
      expiresAt: '2027-01-01T04:35:00.000Z',
    };
    switch (route) {
      case 'GET /v1/project':
        return ok({ ...projectResponse, apiKey });
      case 'GET /v1/meter':
        return ok(meterResponse);
      case 'GET /v1/customers/' + customerId + '/balance':
        return ok(stripe ? { ...balance, free: 0, stripe: 1 } : balance);
      case 'GET /v1/customers/bad-reply/balance':
        return ok({ invalid: apiKey });
      case 'GET /v1/customers/reflection/balance':
        return ok({ ...balance, customerId: 'account-' + serviceKey });
      case 'GET /v1/orders/' + orderId:
        return ok(order);
      case 'GET /v1/settlements':
        return ok(reportResponse);
      case 'GET /v1/orders':
        return ok({ items: [order], nextCursor: orderId });
      case 'GET /v1/reservations/' + reservationId:
        return ok(hold);
      case 'POST /v1/checkouts':
        return ok(order);
      case 'POST /v1/reservations':
        if (body.taskId === 'no-credit') return error(402, 'insufficient_credits');
        if (body.taskId === 'at-cap') return error(429, 'api_quota_exceeded');
        return ok(hold);
      case 'POST /v1/reservations/' + reservationId + '/commit':
        return ok({ ...hold, status: 'committed' });
      case 'POST /v1/reservations/' + reservationId + '/release':
        return ok({ ...hold, status: 'released' });
      default:
        return error(404, 'not_found');
    }
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const baseUrl = 'http://127.0.0.1:' + http.address().port;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    stderr: 'pipe',
    env: {
      ONEPAY_API_KEY: apiKey,
      ONEPAY_BASE_URL: baseUrl,
      ...(writes && { ONEPAY_MCP_ALLOW_WRITES: '1' }),
    },
  });
  const client = new Client({ name: 'onepay-mcp-test', version: '0.4.0' });
  let stderr = '';
  transport.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  t.after(async () => {
    await client.close();
    http.close();
    http.closeAllConnections();
    assert.equal(stderr.includes(apiKey), false);
    assert.equal(stderr.includes(serviceKey), false);
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  const call = async (name, args = {}) => {
    const response = await client.callTool({ name: 'onepay_' + name, arguments: args });
    assert.equal(JSON.stringify(response).includes(apiKey), false);
    assert.equal(JSON.stringify(response).includes(serviceKey), false);
    if (response.structuredContent) {
      assert.deepEqual(JSON.parse(response.content[0].text), response.structuredContent);
    }
    return response;
  };
  return { tools, call, calls, baseUrl };
}

test('read-only stdio advertises eight tools, strips private URLs, and fetches through the SDK', async (t) => {
  const { tools, call, calls } = await fixture(t);
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'onepay_api_meter',
    'onepay_balance',
    'onepay_get_order',
    'onepay_get_reservation',
    'onepay_list_orders',
    'onepay_project',
    'onepay_select_channel',
    'onepay_settlements',
  ]);
  assert.ok(tools.every((t) => t.annotations.readOnlyHint));
  assert.deepEqual((await call('project')).structuredContent, project);
  assert.deepEqual((await call('balance', { customerId })).structuredContent, balance);
  const order = (await call('get_order', { orderId })).structuredContent;
  assert.equal(order.id, orderId);
  assert.equal('checkoutUrl' in order, false);
  const listing = await call('list_orders', { customerId, cursor: orderId, limit: 1 });
  assert.equal(JSON.stringify(listing).includes('private-link'), false);
  assert.deepEqual(listing.structuredContent, { items: [order], nextCursor: orderId });
  assert.deepEqual(calls.at(-1).query, { customerId, cursor: orderId, limit: '1' });
  assert.equal((await call('get_reservation', { reservationId })).structuredContent.status, 'reserved');
  assert.equal((await call('reserve', { customerId, taskId: 'rewrite-1' })).isError, true);
  assert.equal((await call('list_orders', { limit: 101 })).isError, true);
  assert.equal(
    (await call('balance', { customerId, baseUrl: 'https://example.invalid' })).isError,
    true,
  );
  assert.deepEqual((await call('settlements')).structuredContent, report);
  assert.equal((await call('settlements', { projectId: project.id })).isError, true);
  assert.equal(calls.length, 6);
  assert.deepEqual(calls.at(-1), { route: 'GET /v1/settlements', body: {}, query: {}, key: undefined });
  assert.equal((await call('balance', { customerId: 'bad-reply' })).isError, true);
});

test('Sites API meter is a read-only aggregate with a strict argument and response boundary', async (t) => {
  const month = '2027-01';
  const current = { month, checkouts: 20, reservations: 82, units: 102, overage: 2, estimate: 2 };
  const previous = { ...current, month: '2026-12' };
  const summary = {
    mode: 'test',
    revision: 1,
    month,
    resetsAt: '2027-02-01T00:00:00.000Z',
    limit: 120,
    remaining: 18,
    included: 100,
    unitPrice: 1,
    currency: 'CNY',
    current,
    history: [previous],
  };
  const response = {
    ...summary,
    apiKey,
    current: { ...current, customerId },
    history: [{ ...previous, orderId, apiKey }],
  };
  const { call, calls } = await fixture(t, false, report, project, response);
  assert.equal((await call('api_meter', { limit: 10 })).isError, true);
  assert.equal((await call('api_meter', { projectId: project.id })).isError, true);
  assert.equal(calls.length, 0);
  assert.deepEqual((await call('api_meter')).structuredContent, summary);
  assert.deepEqual(calls, [{ route: 'GET /v1/meter', body: {}, query: {}, key: undefined }]);
  Object.assign(response, { limit: null, remaining: null });
  assert.deepEqual((await call('api_meter')).structuredContent, {
    ...summary,
    limit: null,
    remaining: null,
  });
  for (const invalid of [
    { mode: 'live' },
    { month: '2027-13' },
    { currency: 'USD' },
    { resetsAt: 'private' },
    { current: { ...current, estimate: -1 } },
    { history: Array(13).fill(previous) },
  ]) {
    Object.assign(response, summary, invalid);
    const result = await call('api_meter');
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.code, 'invalid_response');
  }
});

test('channel preview fetches the current project only and never substitutes a preference', async (t) => {
  const config = {
    ...project,
    channels: ['wechat', 'creem', 'alipay'],
    name: 'private-name',
    checkoutUrl: 'private-link',
  };
  const { call, calls } = await fixture(t, false, report, config);
  const preview = (args) => call('select_channel', args);
  for (const args of [
    {},
    { currency: 'EUR' },
    { currency: 'CNY', auto: 'true' },
    { currency: 'CNY', preferred: 'other' },
    { currency: 'USD', amount: 1 },
    { currency: 'USD', customerId },
    { currency: 'USD', idempotencyKey: 'intent' },
    { currency: 'CNY', channels: ['wechat'] },
  ]) {
    assert.equal((await preview(args)).isError, true);
  }
  assert.equal(calls.length, 0);

  const request = { currency: 'CNY' };
  const choice = {
    status: 'choose',
    channel: null,
    candidates: ['wechat', 'alipay'],
    currency: 'CNY',
    amount: 1990,
    reason: 'choose_channel',
  };
  assert.deepEqual((await preview(request)).structuredContent, choice);
  assert.deepEqual((await preview({ ...request, auto: true })).structuredContent, {
    ...choice,
    status: 'selected',
    channel: 'wechat',
    reason: 'project_order',
  });
  const explicit = { ...request, auto: true, preferred: 'alipay' };
  assert.equal((await preview(explicit)).structuredContent.channel, 'alipay');
  const mismatch = await preview({ ...explicit, currency: 'USD' });
  assert.deepEqual(mismatch.structuredContent, {
    status: 'unavailable',
    channel: null,
    candidates: ['creem'],
    currency: 'USD',
    amount: null,
    reason: 'currency_mismatch',
  });
  config.channels = ['wechat'];
  assert.equal((await preview(explicit)).structuredContent.reason, 'preference_unavailable');
  config.enabled = false;
  assert.equal((await preview(request)).structuredContent.reason, 'project_paused');
  config.mode = 'live';
  const invalid = await preview(request);
  assert.equal(invalid.isError, true);
  assert.equal(invalid.structuredContent.error.code, 'invalid_response');
  assert.doesNotMatch(JSON.stringify(invalid), /private-link|private-name/);
  assert.equal(calls.length, 7);
  for (const call of calls)
    assert.deepEqual(call, { route: 'GET /v1/project', body: {}, query: {}, key: undefined });
});

test('MCP chooses USD only on request, then permits simulated Stripe checkout and credit inspection', async (t) => {
  const channels = ['alipay', 'wechat', 'creem', 'stripe'];
  const { call, calls } = await fixture(t, true, report, { ...project, channels });
  assert.deepEqual((await call('project')).structuredContent.channels, channels);
  const choice = (await call('select_channel', { currency: 'USD' })).structuredContent;
  assert.deepEqual(choice.candidates, ['creem', 'stripe']);
  assert.equal(choice.status, 'choose');
  const selected = (await call('select_channel', { currency: 'USD', preferred: 'stripe' }))
    .structuredContent;
  assert.equal(selected.channel, 'stripe');
  assert.equal(selected.amount, 499);
  assert.equal(
    (await call('select_channel', { currency: 'CNY', preferred: 'stripe', auto: true }))
      .structuredContent.reason,
    'currency_mismatch',
  );
  assert.ok(calls.every((r) => r.route === 'GET /v1/project'));
  const order = (
    await call('create_checkout', { customerId, channel: 'stripe', idempotencyKey: 'intent-2' })
  ).structuredContent;
  assert.equal(order.channel, 'stripe');
  assert.equal(order.currency, 'USD');
  assert.equal(order.status, 'pending');
  assert.deepEqual(calls.at(-1).body, { customerId, channel: 'stripe' });
  assert.equal((await call('balance', { customerId })).structuredContent.stripe, 1);
  assert.equal((await call('get_reservation', { reservationId })).structuredContent.source, 'stripe');
  const receipt = (await call('get_order', { orderId })).structuredContent;
  assert.equal(receipt.channel, 'stripe');
  assert.equal('checkoutUrl' in receipt, false);
});

test('service credentials stay out of MCP requests and both result representations', async (t) => {
  const { call, calls } = await fixture(t);
  assert.equal((await call('balance', { customerId: serviceKey })).isError, true);
  assert.equal(calls.length, 0);
  const reflected = await call('balance', { customerId: 'reflection' });
  assert.equal(reflected.isError, true);
  assert.equal(reflected.structuredContent.error.code, 'invalid_response');
  assert.equal(calls.length, 1);
});

test('settlements allow only typed totals and never expose nested order data or credentials', async (t) => {
  const extra = {
    pending: { CNY: empty, USD: { ...reversed, apiKey }, ignored: 'bad field' },
    batches: [
      {
        ...batch,
        order: { checkoutUrl: 'private-link' },
        totals: { ...batch.totals, extra: 'bad field' },
      },
    ],
    checkoutUrl: 'private-link',
  };
  const { call } = await fixture(t, false, extra);
  const ok = await call('settlements');
  assert.deepEqual(ok.structuredContent, report);
  assert.doesNotMatch(JSON.stringify(ok), /private-link|bad field/);
  for (const update of [
    { batches: Array(21).fill(batch) },
    { batches: [{ ...batch, createdAt: 'private-link' }] },
    { batches: [{ ...batch, id: 'invalid' }] },
    { pending: { CNY: { ...sale, refunds: -1 }, USD: empty } },
    { pending: { CNY: { ...sale, net: 0.01 }, USD: empty } },
  ]) {
    Object.assign(extra, report, update);
    const invalid = await call('settlements');
    assert.equal(invalid.isError, true);
    assert.equal(invalid.structuredContent.error.code, 'invalid_response');
  }
});

test('write opt-in enables checkout, reservation and resolution without payment or refund tools', async (t) => {
  const { tools, call, calls, baseUrl } = await fixture(t, true);
  assert.equal(tools.length, 12);
  assert.deepEqual(
    tools
      .filter((t) => !t.annotations.readOnlyHint)
      .map((t) => t.name)
      .sort(),
    ['onepay_commit', 'onepay_create_checkout', 'onepay_release', 'onepay_reserve'],
  );
  const input = { customerId, channel: 'creem', idempotencyKey: 'intent-1' };
  assert.equal((await call('create_checkout', { ...input, amount: 1 })).isError, true);
  assert.equal((await call('create_checkout', { ...input, idempotencyKey: '' })).isError, true);
  assert.equal((await call('reserve', { customerId: '../other', taskId: 'task' })).isError, true);
  assert.equal((await call('commit', { reservationId: 'not-an-id' })).isError, true);
  assert.equal(calls.length, 0);
  const order = (await call('create_checkout', input)).structuredContent;
  assert.equal(order.checkoutUrl, baseUrl + '/checkout/private-link');
  assert.deepEqual(calls[0].body, { customerId, channel: 'creem' });
  assert.equal(calls[0].key, 'intent-1');
  const task = { customerId, taskId: 'rewrite-1' };
  assert.equal((await call('reserve', task)).structuredContent.id, reservationId);
  assert.deepEqual(calls.at(-1).body, task);
  assert.equal((await call('commit', { reservationId })).structuredContent.status, 'committed');
  assert.equal((await call('release', { reservationId })).structuredContent.status, 'released');
  const failure = await call('reserve', { customerId, taskId: 'no-credit' });
  assert.equal(failure.isError, true);
  assert.equal(failure.structuredContent.error.code, 'insufficient_credits');
  assert.equal(failure.structuredContent.error.status, 402);
  assert.equal(JSON.stringify(failure).includes('sensitive diagnostic'), false);
  const capped = await call('reserve', { customerId, taskId: 'at-cap' });
  assert.equal(capped.isError, true);
  assert.equal(capped.structuredContent.error.status, 429);
  assert.equal(capped.structuredContent.error.code, 'api_quota_exceeded');
  assert.match(capped.structuredContent.error.message, /onepay_api_meter/);
});

test('invalid startup settings fail closed and never print credentials or corrupt stdout', () => {
  for (const env of [
    {},
    { ONEPAY_API_KEY: 'op_direct_' + '2'.repeat(64) },
    { ONEPAY_API_KEY: serviceKey },
    { ...siteEnv, ONEPAY_SITES_TOKEN: serviceKey },
    { ONEPAY_API_KEY: apiKey, ONEPAY_BASE_URL: 'http://untrusted.invalid' },
    { ...siteEnv, ONEPAY_BASE_URL: 'https://billing.example.invalid' },
    { ...siteEnv, ONEPAY_BASE_URL: siteEnv.ONEPAY_BASE_URL + ':443' },
    { ...siteEnv, ONEPAY_SITES_TOKEN: '' },
    { ...siteEnv, ONEPAY_SITES_TOKEN: 'Bearer ' + siteEnv.ONEPAY_SITES_TOKEN },
  ]) {
    const r = spawnSync(process.execPath, [entry], { env, timeout: 8000, encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr.includes(apiKey), false);
    assert.equal(r.stderr.includes('op_direct_'), false);
    assert.equal(r.stderr.includes(serviceKey), false);
    assert.equal(r.stderr.includes(siteEnv.ONEPAY_SITES_TOKEN), false);
    assert.match(r.stderr, /OnePay MCP startup failed/);
  }
});

test('Sites authentication stays in the stdio server environment on success and failure', async (t) => {
  // Replace fetch before loading the server. No DNS or external requests.
  const mock = `
    globalThis.fetch = async (url, init) => {
      const site = process.env.ONEPAY_SITES_TOKEN;
      const base = process.env.ONEPAY_BASE_URL + '/v1';
      if (init.redirect !== 'error' ||
          init.headers.Authorization !== 'Bearer ' + process.env.ONEPAY_API_KEY ||
          init.headers['OAI-Sites-Authorization'] !== 'Bearer ' + site) {
        throw new Error('unexpected request');
      }
      if (url === base + '/project') return Response.json({ data: ${JSON.stringify(project)} });
      if (url === base + '/customers/echo/balance') {
        return Response.json({ data: { ...${JSON.stringify(balance)}, customerId: site } });
      }
      return Response.json({ error: { code: site, message: site } }, { status: 403 });
    };
  `;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'data:text/javascript,' + encodeURIComponent(mock), entry],
    stderr: 'pipe',
    env: siteEnv,
  });
  const client = new Client({ name: 'onepay-mcp-test', version: '0.4.0' });
  let stderr = '';
  transport.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const check = (value) => {
    const text = JSON.stringify(value);
    assert.ok(!text.includes(siteEnv.ONEPAY_SITES_TOKEN));
    assert.ok(!text.includes(apiKey));
  };
  t.after(async () => {
    await client.close();
    check(stderr);
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  check(tools);
  assert.doesNotMatch(JSON.stringify(tools), /sitesToken|ONEPAY_SITES_TOKEN/i);
  const success = await client.callTool({ name: 'onepay_project', arguments: {} });
  check(success);
  assert.deepEqual(success.structuredContent, project);
  for (const input of [
    { name: 'onepay_balance', arguments: { customerId: 'echo' } },
    { name: 'onepay_balance', arguments: { customerId: 'denied' } },
    { name: 'onepay_project', arguments: { sitesToken: 'override' } },
  ]) {
    const failure = await client.callTool(input);
    check(failure);
    assert.equal(failure.isError, true);
  }
});
