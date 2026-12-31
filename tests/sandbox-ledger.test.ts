import assert from 'node:assert/strict';
// This test process uses isolated fixtures and intercepts all provider traffic.
process.env.ONEPAY_ALLOW_SANDBOX='1';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { POST } from '../app/api/webhooks/[provider]/route';
import { notifyProvider, run } from '../lib/ledger';

// This file runs in its own Node test process. Never resolve .data in the user's project.
const directory = mkdtempSync(join(tmpdir(), 'onepay-sandbox-test-'));
const original = process.cwd();
process.chdir(directory);
after(() => {
  process.chdir(original);
  rmSync(directory, { recursive: true, force: true });
});
process.env.DEMO_DB = ':memory:';
delete process.env.CREEM_TEST_API_KEY;
delete process.env.CREEM_TEST_PRODUCT_ID;
delete process.env.CREEM_TEST_WEBHOOK_SECRET;

const merchant = generateKeyPairSync('rsa', { modulusLength: 2048 });
const platform = generateKeyPairSync('rsa', { modulusLength: 2048 });
const appId = '2027000000000001';
const sellerId = '2088000000000001';
const offer = { free: 0, pack: 20, cny: 1990, usd: 499 };
const checkout = { id: 'order', channel: 'alipay' };
const gateway = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do';
const signText = (text: string) =>
  sign('RSA-SHA256', Buffer.from(text), platform.privateKey).toString('base64');

let status: string;
let trade: string;
let queries: string[];
let sequence = 0;
afterEach(() => mock.restoreAll());
beforeEach(() => {
  process.env.ALIPAY_SANDBOX_APP_ID = appId;
  process.env.ALIPAY_SANDBOX_SELLER_ID = sellerId;
  process.env.ALIPAY_SANDBOX_PRIVATE_KEY = merchant.privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString();
  process.env.ALIPAY_SANDBOX_PUBLIC_KEY = platform.publicKey
    .export({ type: 'spki', format: 'pem' })
    .toString();
  process.env.ONEPAY_WEBHOOK_ORIGIN = 'https://example.com';
  status = 'WAIT_BUYER_PAY';
  trade = '202701010000000000000000000' + ++sequence;
  queries = [];
  mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    assert.equal(input, gateway);
    assert.equal(init.method, 'POST');
    const form = new URLSearchParams(String(init.body));
    assert.equal(form.get('method'), 'alipay.trade.query');
    assert.equal(form.get('app_id'), appId);
    const { out_trade_no } = JSON.parse(form.get('biz_content')!);
    queries.push(out_trade_no);
    const result =
      status === 'PROBE'
        ? { code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' }
        : {
            code: '10000',
            trade_no: trade,
            out_trade_no,
            trade_status: status,
            total_amount: '19.90',
          };
    return Response.json({
      alipay_trade_query_response: result,
      sign: signText(JSON.stringify(result)),
    });
  });
});

const sandbox = (user: string, action: string, data = {}) => run(user, action, data, 'sandbox');
async function start() {
  const user = randomUUID();
  await sandbox(user, 'apply', { offer });
  return user;
}

function notification(reference: string) {
  const fields = new URLSearchParams({
    app_id: appId,
    seller_id: sellerId,
    notify_type: 'trade_status_sync',
    trade_status: 'TRADE_SUCCESS',
    trade_no: trade,
    out_trade_no: reference,
    total_amount: '19.90',
  });
  fields.sort();
  const text = Array.from(fields, ([key, value]) => key + '=' + value).join('&');
  fields.set('sign', signText(text));
  fields.set('sign_type', 'RSA2');
  return fields.toString();
}

function webhook(
  body: string,
  provider = 'alipay',
  type = 'application/x-www-form-urlencoded;charset=UTF-8',
) {
  const request = new Request('https://example.com/api/webhooks/' + provider, {
    method: 'POST',
    body,
    headers: { 'Content-Type': type },
  });
  return POST(request, { params: Promise.resolve({ provider }) });
}

test('沙箱缺少凭证时禁止下单和入账，已创建订单仍保留待支付状态', async () => {
  const user = await start();
  const order = (await sandbox(user, 'checkout', checkout)).orders[0];
  delete process.env.ALIPAY_SANDBOX_PRIVATE_KEY;
  for (const channel of ['alipay', 'creem']) {
    await assert.rejects(sandbox(user, 'checkout', { channel, id: 'new' }), /配置/);
  }
  await assert.rejects(sandbox(user, 'sync', checkout), /配置/);
  assert.equal((await webhook(notification(order.reference!))).status, 400);
  const state = await sandbox(user, 'state');
  assert.equal(state.sandbox?.alipay.ready, false);
  assert.equal(state.sandbox?.creem.ready, false);
  assert.equal(state.alipay, 0);
  assert.deepEqual(state.orders, [order]);
  assert.deepEqual(queries, []);
});

test('沙箱按服务器价格、订单号、渠道和应用查单，不接受浏览器传入的金额、交易号或绑定', async () => {
  const user = await start();
  const fake = {
    ...checkout,
    amount: 1,
    pack: 999,
    reference: 'x'.repeat(32),
    binding: 'other-app',
    transactionId: '123',
    checkoutUrl: 'https://example.org/',
    status: 'paid',
  };
  const order = (await sandbox(user, 'checkout', fake)).orders[0];
  assert.notEqual(order.reference, fake.reference);
  assert.match(order.reference!, /^[a-zA-Z0-9]{32}$/);
  assert.equal(order.status, 'pending');
  assert.equal(order.transactionId, undefined);
  assert.equal(order.amount, offer.cny);
  assert.equal(order.pack, offer.pack);
  const payment = new URL(order.checkoutUrl!);
  assert.equal(payment.origin + payment.pathname, gateway);
  assert.equal(payment.searchParams.get('notify_url'), 'https://example.com/api/webhooks/alipay');
  assert.equal(JSON.parse(payment.searchParams.get('biz_content')!).out_trade_no, order.reference);
  await assert.rejects(sandbox(user, 'checkout', { ...fake, channel: 'creem' }), /更换渠道/);
  await assert.rejects(sandbox(await start(), 'sync', fake), /未找到/);
  process.env.ALIPAY_SANDBOX_SELLER_ID = '2088000000000002';
  await assert.rejects(sandbox(user, 'sync', fake), /绑定/);
  assert.deepEqual(queries, []);
  process.env.ALIPAY_SANDBOX_SELLER_ID = sellerId;
  assert.equal((await sandbox(user, 'sync', fake)).alipay, 0);
  status = 'TRADE_SUCCESS';
  const paid = await sandbox(user, 'sync', { ...fake, channel: 'creem' });
  assert.deepEqual(queries, [order.reference, order.reference]);
  assert.equal(paid.orders[0].transactionId, trade);
  assert.equal(paid.orders[0].checkoutUrl, undefined);
  assert.equal(paid.alipay, offer.pack);
  assert.equal(paid.creem, 0);
});

test('沙箱通知必须经查单确认，并发重放、手动同步和原任务重试只入账与扣次一次', async () => {
  const user = await start();
  const job = { id: 'report', topic: '独立开发者的收费方案' };
  assert.equal((await sandbox(user, 'generate', job)).blocked, true);
  const order = (await sandbox(user, 'checkout', { ...checkout, taskId: job.id })).orders[0];
  const form = notification(order.reference!);
  assert.equal((await webhook(form)).status, 400);
  assert.equal((await sandbox(user, 'state')).alipay, 0);
  status = 'TRADE_SUCCESS';
  const [first, replay] = await Promise.all([
    webhook(form),
    webhook(form),
    notifyProvider('alipay', form, ''),
  ]);
  for (const response of [first, replay]) {
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'success');
  }
  const paid = await sandbox(user, 'sync', checkout);
  assert.equal(paid.alipay, offer.pack);
  assert.equal(paid.orders[0].taskId, job.id);
  assert.equal(paid.orders[0].transactionId, trade);
  assert.equal(paid.events.filter((e) => e.text.includes('到账')).length, 1);
  const [a, b] = await Promise.all([sandbox(user, 'generate', job), sandbox(user, 'generate', job)]);
  assert.equal(a.result?.source, 'alipay');
  assert.deepEqual(a.result, b.result);
  await notifyProvider('alipay', form, '');
  assert.equal((await sandbox(user, 'state')).alipay, offer.pack - 1);
  assert.deepEqual(queries, [order.reference, order.reference]);
});

test('相同支付宝交易号不能跨账号给两张不同沙箱订单入账', async () => {
  const a = await start(),
    b = await start();
  const first = (await sandbox(a, 'checkout', checkout)).orders[0];
  const second = (await sandbox(b, 'checkout', checkout)).orders[0];
  assert.notEqual(first.reference, second.reference);
  status = 'TRADE_SUCCESS';
  assert.equal((await sandbox(a, 'sync', checkout)).alipay, offer.pack);
  await assert.rejects(sandbox(b, 'sync', checkout), /交易号已经入账/);
  assert.equal((await webhook(notification(second.reference!))).status, 400);
  const state = await sandbox(b, 'state');
  assert.equal(state.alipay, 0);
  assert.deepEqual(state.orders, [second]);
  assert.equal((await sandbox(a, 'state')).alipay, offer.pack);
});

test('同一会话和订单号在模拟与沙箱环境独立，模拟支付不能增加沙箱权益', async () => {
  const user = await start();
  await sandbox(user, 'checkout', checkout);
  for (const action of ['pay', 'replay', 'cancel', 'refund', 'reset']) {
    await assert.rejects(sandbox(user, action, checkout), /禁止/);
  }
  assert.equal((await run(user, 'state')).offer, null);
  await run(user, 'apply', { offer });
  await run(user, 'checkout', { ...checkout, channel: 'creem' });
  assert.equal((await run(user, 'pay', checkout)).creem, offer.pack);
  const state = await sandbox(user, 'state');
  assert.equal(state.orders[0].status, 'pending');
  assert.equal(state.alipay + state.creem, 0);
  status = 'TRADE_SUCCESS';
  assert.equal((await sandbox(user, 'sync', checkout)).alipay, offer.pack);
  assert.equal((await run(user, 'state')).alipay, 0);
});

test('Webhook 拒绝错渠道、错格式、超长和篡改通知，其他应用的订单不会触发查单', async () => {
  const user = await start();
  const order = (await sandbox(user, 'checkout', checkout)).orders[0];
  const form = notification(order.reference!);
  status = 'TRADE_SUCCESS';
  assert.equal((await webhook(form, 'other')).status, 404);
  assert.equal((await webhook(form, 'alipay', 'application/json')).status, 415);
  assert.equal((await webhook(form, 'creem')).status, 415);
  for (const bad of ['x'.repeat(256 * 1024 + 1), form.replace('19.90', '0.01')]) {
    const failure = await webhook(bad);
    assert.equal(failure.status, 400);
    assert.equal(await failure.text(), 'failure');
  }
  assert.equal((await webhook(notification('z'.repeat(32)))).status, 200);
  assert.deepEqual(queries, []);
  assert.equal((await sandbox(user, 'state')).alipay, 0);
});

test('支付宝连接检查只查询未使用订单号，接受平台验签后的交易不存在，未建单或发放次数', async () => {
  status = 'PROBE';
  const session = randomUUID();
  const state = await sandbox(session, 'check', { channel: 'alipay' });
  assert.equal(queries.length, 1);
  assert.match(queries[0], /^[a-z0-9]{32}$/);
  assert.equal(state.orders.length, 0);
  assert.equal(state.alipay, 0);
  assert.equal(state.offer, null);
});
