import assert from 'node:assert/strict';
// This test process uses isolated fixtures and intercepts all provider traffic.
process.env.ONEPAY_ALLOW_SANDBOX='1';
import { createHmac } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { checkCreem, createCreem, parseCreem, queryCreem } from '../lib/sandbox/creem';

const config = {
  apiKey: 'creem_test_offline_fixture',
  productId: 'prod_1',
  webhookSecret: 'offline-only',
  returnUrl: 'http://127.0.0.1:3188/',
};
const order = {
  reference: 'A1'.repeat(16),
  amount: 499,
  pack: 20,
  checkoutId: 'ch_local',
};
const times = {
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};
const product = {
  id: config.productId,
  object: 'product',
  mode: 'test',
  name: 'Test',
  description: '20 reports',
  price: 499,
  currency: 'USD',
  billing_type: 'onetime',
  billing_period: 'once',
  status: 'active',
  tax_mode: 'inclusive',
  tax_category: 'saas',
  external_id: null,
  metadata: null,
  ...times,
};
const url = 'https://creem.io/test/checkout/prod_1/ch_local';
const pending = {
  id: order.checkoutId,
  object: 'checkout',
  mode: 'test',
  request_id: order.reference,
  status: 'pending',
  units: 1,
  product: config.productId,
  checkout_url: url,
};
const receipt = {
  id: 'ord_local',
  object: 'order',
  mode: 'test',
  product: config.productId,
  status: 'paid',
  type: 'onetime',
  amount: 499,
  amount_paid: 499,
  amount_due: 499,
  currency: 'USD',
  transaction: 'tran_local',
  ...times,
};
const completed = { ...pending, status: 'completed', order: receipt, product };

// Keep SDK request encoding, parsing and validation active, intercept only network I/O.
function offline(t: TestContext, responses: unknown[]) {
  const requests: Request[] = [];
  t.mock.method(globalThis, 'fetch', async (request: Request, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(new URL(request.url).origin, 'https://test-api.creem.io');
    assert.equal(request.headers.get('x-api-key'), config.apiKey);
    requests.push(request.clone());
    const data = responses.shift();
    return data instanceof Response ? data : Response.json(data);
  });
  return requests;
}

test('Creem 先读取测试商品，再发送单份一次性购买请求，查单绑定同一 checkout', async (t) => {
  const calls = offline(t, [product, pending, pending, { ...pending, status: 'processing' }, completed]);
  assert.deepEqual(await createCreem(config, order), { url, checkoutId: order.checkoutId });
  assert.equal(calls[0].url, 'https://test-api.creem.io/v1/products/prod_1');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[1].url, 'https://test-api.creem.io/v1/checkouts');
  assert.equal(calls[1].method, 'POST');
  assert.deepEqual(await calls[1].json(), {
    request_id: order.reference,
    product_id: config.productId,
    units: 1,
    success_url: config.returnUrl,
  });
  assert.equal(await queryCreem(config, order), null);
  assert.equal(await queryCreem(config, order), null);
  assert.deepEqual(await queryCreem(config, order), { transactionId: 'tran_local' });
  assert.equal(calls.length, 5);
  for (const call of calls.slice(2)) {
    assert.equal(call.method, 'GET');
    assert.equal(call.url, 'https://test-api.creem.io/v1/checkouts?checkout_id=ch_local');
  }
});

test('Creem 禁止将正式密钥或无效来源带到网络请求中', async (t) => {
  const calls = offline(t, []);
  await assert.rejects(createCreem({ ...config, apiKey: 'creem_live_x' }, order), /密钥/);
  await assert.rejects(checkCreem({ ...config, productId: '../other' }, 499), /测试商品/);
  await assert.rejects(createCreem(config, { ...order, reference: '' }), /编号/);
  await assert.rejects(queryCreem(config, { ...order, checkoutId: '' }), /订单/);
  await assert.rejects(checkCreem(config, 0), /金额/);
  assert.equal(calls.length, 0);
});

test('Creem 商品价格、模式、状态、类型、币种和固定金额检查未通过时不创建 checkout', async (t) => {
  const invalid = [
    { price: 500 },
    { mode: 'prod' },
    { id: 'prod_other' },
    { status: 'archived' },
    { billing_type: 'recurring' },
    { currency: 'EUR' },
    { pay_what_you_want: true },
  ];
  const calls = offline(
    t,
    invalid.map((v) => ({ ...product, ...v })),
  );
  for (const _ of invalid) await assert.rejects(createCreem(config, order), /测试商品|一次性/);
  assert.equal(calls.length, invalid.length);
  assert.ok(calls.every((r) => r.method === 'GET'));
});

test('Creem 拒绝非官方链接、非 HTTPS、凭据、错单和非测试环境', async (t) => {
  const invalid = [
    { checkout_url: 'http://creem.io/test/checkout/prod_1/ch_local' },
    { checkout_url: 'https://creem.io.evil.test/ch_local' },
    { checkout_url: 'https://user@creem.io/ch_local' },
    { checkout_url: url + '_other' },
    { checkout_url: url.replace('/test/', '/') },
    { checkout_url: url.replace('prod_1', 'prod_2') },
    { checkout_url: undefined },
    { mode: 'prod' },
    { request_id: 'other' },
    { status: 'completed' },
    { units: 2 },
    { product: 'prod_other' },
  ];
  offline(
    t,
    invalid.flatMap((v) => [product, { ...pending, ...v }]),
  );
  for (const _ of invalid) await assert.rejects(createCreem(config, order), /收银台/);
});

test('Creem 拒绝身份不符、订阅、未付全款、异常税费或使用优惠码的结果', async (t) => {
  const badReceipts = [
    { id: '' },
    { currency: 'EUR' },
    { product: 'prod_x' },
    { status: 'pending' },
    { mode: 'prod' },
    { type: 'recurring' },
    { amount: 498 },
    { amount_paid: undefined },
    { amount_paid: 498 },
    { amount_due: 501, amount_paid: 501, tax_amount: 1 },
    { discount_amount: 1 },
    { amount_due: 496, amount_paid: 496, tax_amount: -3 },
  ];
  const invalid = [
    ...badReceipts.map((v) => ({ ...completed, order: { ...receipt, ...v } })),
    { ...completed, id: 'ch_other' },
    { ...completed, request_id: 'B'.repeat(32) },
    { ...completed, order: undefined },
    { ...completed, status: 'expired' },
    { ...completed, mode: 'prod' },
    { ...completed, units: 3 },
    { ...completed, subscription: 'sub_other' },
    { ...completed, product: { ...product, mode: 'prod' } },
    { ...completed, custom_price: 1 },
  ];
  offline(t, [...invalid]);
  for (const _ of invalid) await assert.rejects(queryCreem(config, order), /Creem/);
});

test('Creem 收银台支持按标价含税或另收税费，缺少交易 ID 时使用稳定订单 ID', async (t) => {
  offline(t, [
    { ...completed, order: { ...receipt, transaction: null, tax_amount: 45 } },
    {
      ...completed,
      product: { ...product, tax_mode: 'exclusive' },
      order: { ...receipt, tax_amount: 70, amount_paid: 569, amount_due: 569 },
    },
  ]);
  assert.deepEqual(await queryCreem(config, order), { transactionId: receipt.id });
  assert.deepEqual(await queryCreem(config, order), { transactionId: receipt.transaction });
});

test('Creem API 禁止将原始错误和无效响应中的敏感信息回显', async (t) => {
  offline(t, [Response.json({ secret: config.apiKey }, { status: 403 }), { secret: config.apiKey }]);
  await assert.rejects(checkCreem(config, order.amount), /权限/);
  await assert.rejects(
    checkCreem(config, order.amount),
    (e: Error) => !e.message.includes(config.apiKey) && /读取测试商品/.test(e.message) && !e.cause,
  );
});

test('Creem webhook 原文验签仅触发服务端查单，忽略非支付事件，拒绝篡改和正式通知', async () => {
  const notify = (object: unknown, eventType = 'checkout.completed') =>
    JSON.stringify({ id: 'evt_1', eventType, object });
  const signature = (s: string) => createHmac('sha256', config.webhookSecret).update(s).digest('hex');
  const raw = notify(completed);
  assert.equal(await parseCreem(config, raw, signature(raw)), order.reference);
  const unrelated = notify({}, 'subscription.created');
  assert.equal(await parseCreem(config, unrelated, signature(unrelated)), null);
  await assert.rejects(parseCreem(config, raw + ' ', signature(raw)), /签名/);
  await assert.rejects(parseCreem({ ...config, webhookSecret: '' }, raw, signature(raw)), /密钥/);
  for (const change of [{ mode: 'prod' }, { status: 'pending' }, { request_id: 'other' }, { id: '' }]) {
    const wrong = notify({ ...completed, ...change });
    await assert.rejects(parseCreem(config, wrong, signature(wrong)), /内容/);
  }
});

test('短暂失败只重试读取，创建 checkout 的 POST 不会重发', async (t) => {
  const calls = offline(t, [
    new Response(null, { status: 502 }),
    pending,
    product,
    new Response(null, { status: 503 }),
  ]);
  assert.equal(await queryCreem(config, order), null);
  await assert.rejects(createCreem(config, order));
  assert.deepEqual(
    calls.map((r) => r.method),
    ['GET', 'GET', 'GET', 'POST'],
  );
});

test('Creem 沙箱回调只触发服务端查单，回调与轮询并发仅到账一次', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'onepay-creem-'));
  const cwd = process.cwd();
  const old = { ...process.env };
  t.after(() => {
    process.chdir(cwd);
    process.env = old;
    rmSync(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  Object.assign(process.env, {
    DEMO_DB: ':memory:',
    CREEM_TEST_API_KEY: config.apiKey,
    CREEM_TEST_PRODUCT_ID: config.productId,
    CREEM_TEST_WEBHOOK_SECRET: config.webhookSecret,
    CREEM_TEST_PACK: '20',
  });
  const { run } = await import('../lib/ledger');
  const { POST } = await import('../app/api/webhooks/[provider]/route');
  type Body = Record<string, unknown>;
  const post = (action: string, body: Body = {}) => run('test-session', action, body, 'sandbox');
  let current: Body = {};
  let calls = 0,
    paid = false;
  t.mock.method(globalThis, 'fetch', async (req: Request) => {
    if (req.url.endsWith('/products/prod_1')) return Response.json(product);
    if (req.method === 'POST') {
      current = { ...pending, request_id: (await req.json()).request_id };
      return Response.json(current);
    }
    calls++;
    return Response.json(paid ? { ...current, status: 'completed', order: receipt } : current);
  });
  const starter = await post('apply', { offer: { free: 0, pack: 20, usd: 499, cny: 1990 } });
  assert.equal(starter.sandbox?.creem.ready, true);
  assert.equal(JSON.stringify(starter).includes(config.apiKey), false);
  const job = { topic: '定价', id: 'task' };
  assert.equal((await post('generate', job)).blocked, true);
  const intent = { id: 'order', channel: 'creem', taskId: 'task', amount: 1, pack: 100 };
  const order = (await post('checkout', intent)).orders[0];
  assert.equal(order.amount, 499);
  assert.equal(order.reference, current.request_id);
  assert.equal((await post('checkout', intent)).orders[0].reference, order.reference);
  assert.equal(order.checkoutUrl, url);
  const raw = JSON.stringify({
    id: 'evt_1',
    eventType: 'checkout.completed',
    object: { ...current, status: 'completed' },
  });
  const signature = createHmac('sha256', config.webhookSecret).update(raw).digest('hex');
  const callback = (sig = signature) =>
    POST(
      new Request('http://localhost/api/webhooks/creem', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'creem-signature': sig },
        body: raw,
      }),
      { params: Promise.resolve({ provider: 'creem' }) },
    );
  assert.equal((await callback('invalid')).ok, false);
  assert.equal(calls, 0);
  assert.equal((await callback()).ok, false);
  assert.equal((await post('state')).creem, 0);
  paid = true;
  const [response, state] = await Promise.all([callback(), post('sync', { id: 'order' })]);
  assert.equal(response.status, 200);
  assert.equal(state.creem, 20);
  assert.equal(state.orders[0].checkoutUrl, undefined);
  assert.equal(state.orders[0].transactionId, receipt.transaction);
  assert.equal((await post('generate', job)).creem, 19);
  assert.ok((await callback()).ok);
  assert.equal((await post('sync', intent)).creem, 19);
  assert.equal(calls, 2);
});
