import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import test from 'node:test';
import { createAlipay, parseAlipay, queryAlipay, validateAlipay } from '../lib/sandbox/alipay';

const merchant = generateKeyPairSync('rsa', { modulusLength: 2048 });
const platform = generateKeyPairSync('rsa', { modulusLength: 2048 });
const config = {
  appId: '2027000000000001',
  sellerId: '2088000000000001',
  privateKey: merchant.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  alipayPublicKey: platform.publicKey.export({ format: 'pem', type: 'spki' }).toString(),
};
const order = { reference: 'a'.repeat(32), amount: 1990, pack: 20 };
const gateway = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do';
const transaction = {
  trade_status: 'TRADE_SUCCESS',
  trade_no: '2027010111001004330000121536',
  out_trade_no: order.reference,
  total_amount: '19.90',
};

function content(params: URLSearchParams) {
  const sorted = new URLSearchParams(params);
  sorted.sort();
  return Array.from(sorted, ([key, value]) => key + '=' + value).join('&');
}

function verifyRequest(params: URLSearchParams, method: string) {
  const signature = params.get('sign');
  assert.ok(signature);
  params.delete('sign');
  assert.equal(params.get('app_id'), config.appId);
  assert.equal(params.get('method'), method);
  assert.equal(params.get('sign_type'), 'RSA2');
  assert.equal(params.get('charset'), 'utf-8');
  assert.ok(
    verify(
      'RSA-SHA256',
      Buffer.from(content(params)),
      merchant.publicKey,
      Buffer.from(signature, 'base64'),
    ),
  );
  return JSON.parse(params.get('biz_content')!);
}

function signed(text: string) {
  return sign('RSA-SHA256', Buffer.from(text), platform.privateKey).toString('base64');
}

function response(change: Record<string, unknown> = {}, valid = true) {
  const result = { code: '10000', msg: 'Success', ...transaction, ...change };
  return Response.json({
    alipay_trade_query_response: result,
    sign: signed(JSON.stringify(valid ? result : { ...result, total_amount: '10.00' })),
  });
}

function notify(change: Record<string, string> = {}) {
  const params = new URLSearchParams({
    ...transaction,
    app_id: config.appId,
    seller_id: config.sellerId,
    subject: '报告 100% + 1',
    notify_type: 'trade_status_sync',
    ...change,
  });
  params.set('sign', signed(content(params)));
  params.set('sign_type', 'RSA2');
  return params.toString();
}

test('支付宝公钥模式支持 PEM、单行密钥、PKCS1 与 PKCS8，拒绝错填应用公钥', () => {
  validateAlipay(config);
  for (const type of ['pkcs1', 'pkcs8'] as const) {
    validateAlipay({
      ...config,
      privateKey: merchant.privateKey.export({ format: 'der', type }).toString('base64'),
      alipayPublicKey: platform.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    });
  }
  for (const bad of [
    { appId: 'wrong' },
    { sellerId: '' },
    { privateKey: 'not-a-key' },
    { alipayPublicKey: config.privateKey },
    { alipayPublicKey: merchant.publicKey.export({ format: 'pem', type: 'spki' }).toString() },
  ])
    assert.throws(() => validateAlipay({ ...config, ...bad }), /沙箱/);
});

test('支付宝电脑网站支付只签发官方沙箱链接，可省略异步通知和前端返回地址', async () => {
  const urls = { notifyUrl: 'https://example.com/alipay', returnUrl: 'http://127.0.0.1:3188/' };
  for (const opts of [config, { ...config, ...urls }]) {
    const { url } = await createAlipay(opts, order);
    const parsed = new URL(url);
    assert.equal(parsed.origin + parsed.pathname, gateway);
    const params = parsed.searchParams;
    assert.equal(params.get('notify_url'), 'notifyUrl' in opts ? urls.notifyUrl : null);
    assert.equal(params.get('return_url'), 'returnUrl' in opts ? urls.returnUrl : null);
    assert.deepEqual(verifyRequest(params, 'alipay.trade.page.pay'), {
      out_trade_no: order.reference,
      total_amount: '19.90',
      product_code: 'FAST_INSTANT_TRADE_PAY',
      seller_id: config.sellerId,
      subject: 'Briefly 报告 20 次包',
    });
  }
  for (const invalid of [{ reference: 'wrong' }, { amount: 1.1 }, { amount: 0 }, { pack: -1 }]) {
    await assert.rejects(createAlipay(config, { ...order, ...invalid }), /无效/);
  }
});

test('沙箱查单使用签名表单并核对平台原文签名，确认付款后只返回支付宝交易号', async (t) => {
  let captured: Request | undefined;
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    captured = new Request(input, init);
    return response();
  });
  assert.deepEqual(await queryAlipay(config, order), { transactionId: transaction.trade_no });
  assert.ok(captured);
  assert.equal(captured.url, gateway);
  assert.equal(captured.method, 'POST');
  assert.equal(captured.redirect, 'error');
  assert.deepEqual(verifyRequest(new URLSearchParams(await captured.text()), 'alipay.trade.query'), {
    out_trade_no: order.reference,
  });
});

test('验证查单状态、金额精度、币种、订单和商家身份，拒绝未签名或签名不符的查单', async (t) => {
  let reply = response({
    trade_status: 'TRADE_FINISHED',
    total_amount: '19.9',
    seller_id: config.sellerId,
  });
  t.mock.method(globalThis, 'fetch', async () => reply);
  assert.deepEqual(await queryAlipay(config, order), { transactionId: transaction.trade_no });
  for (const change of [
    { trade_status: 'WAIT_BUYER_PAY', trade_no: undefined },
    { trade_status: 'TRADE_CLOSED' },
    { code: '40004', sub_code: 'ACQ.TRADE_NOT_EXIST' },
    { additional_status: 'SELLER_NOT_RECEIVED' },
  ]) {
    reply = response(change);
    assert.equal(await queryAlipay(config, order), null);
  }
  for (const change of [
    { code: '40004', sub_code: 'ACQ.INVALID_PARAMETER' },
    { total_amount: '19.89' },
    { total_amount: '19.9001' },
    { trans_currency: 'USD' },
    { trade_no: '' },
    { seller_id: 'wrong' },
    { out_trade_no: 'wrong' },
    { app_id: 'wrong' },
  ]) {
    reply = response(change);
    await assert.rejects(queryAlipay(config, order), /订单|交易号|拒绝/);
  }
  for (const invalid of [
    response({}, false),
    Response.json({ alipay_trade_query_response: transaction }),
  ]) {
    reply = invalid;
    await assert.rejects(queryAlipay(config, order), /验签失败/);
  }
});

test('支付宝通知只返回已验签的订单线索，拒绝重复字段、错配账号和被篡改的通知', async () => {
  assert.equal(await parseAlipay(config, notify()), order.reference);
  assert.equal(await parseAlipay(config, notify({ trade_status: 'TRADE_CLOSED' })), null);
  for (const invalid of [
    notify({ app_id: 'wrong' }),
    notify({ seller_id: 'wrong' }),
    notify({ notify_type: 'wrong' }),
    notify() + '&seller_id=' + config.sellerId,
    notify().replace('19.90', '1.00'),
    notify().replace('RSA2', 'RSA'),
    notify({ out_trade_no: 'wrong' }),
    '',
  ])
    await assert.rejects(parseAlipay(config, invalid), /校验失败/);
});
