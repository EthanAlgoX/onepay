import test from 'node:test';
import assert from 'node:assert/strict';
import {
  confirmPayment,
  consumeAlipay,
  localCreemNotification,
  openCheckout,
  verifyCreemNotification,
} from '../lib/gateways';

const usd = { id: 'ord_demo', user: 'member_1', pack: 20, amount: 499 };
const cny = { ...usd, id: 'pay_demo', amount: 1990 };

test('Creem SDK 通过本地传输下单，重发保留订单号但更换事件号', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('禁止出网');
  });
  await openCheckout('creem', usd);
  await confirmPayment('creem', usd);
  const first = localCreemNotification(usd);
  const second = localCreemNotification(usd);
  for (const notification of [first, second]) {
    await verifyCreemNotification(usd, notification);
    assert.equal(JSON.parse(notification.raw).object.order.id, usd.id);
  }
  assert.notEqual(JSON.parse(first.raw).id, JSON.parse(second.raw).id);
  assert.equal(network.mock.callCount(), 0);
});

test('Creem SDK 拒绝被改写的原文，已签名事件也不能错配用户、订单或定价', async () => {
  const original = localCreemNotification(usd);
  await assert.rejects(
    verifyCreemNotification(usd, {
      ...original,
      raw: original.raw.replace('"amount":499', '"amount":1'),
    }),
    /signature/i,
  );
  for (const changed of [{ user: 'member_2' }, { id: 'different' }, { amount: 599 }, { pack: 50 }]) {
    await assert.rejects(verifyCreemNotification({ ...usd, ...changed }, original), /不匹配/);
  }
});

test('即刻收在本机完成验签、查档、购链、查额度和最后一次扣减', async () => {
  await openCheckout('alipay', cny);
  await confirmPayment('alipay', cny);
  await consumeAlipay(cny, 'report_1', 1);
  await assert.rejects(consumeAlipay(cny, 'report_2', 0), /剩余次数/);
  await assert.rejects(consumeAlipay(cny, 'report_3', 21), /剩余次数/);
});

test('即刻收已核销但响应超时，回查沿用原请求号且不重复扣减', async () => {
  const trace: { action: string; fields: Record<string, unknown> }[] = [];
  await consumeAlipay(cny, 'report_timeout', 20, {
    fault: 'timeout',
    observed: (action, fields) => trace.push({ action, fields }),
  });
  assert.deepEqual(
    trace.map((t) => t.action),
    ['quota.verify', 'quota.refresh'],
  );
  const { out_request_no, out_product_id, external_buyer_id, amount } = trace[0].fields;
  assert.equal(amount, 1);
  assert.ok(out_request_no && out_product_id && external_buyer_id);
  assert.notEqual(external_buyer_id, cny.user);
  assert.deepEqual(trace[1].fields, { out_request_no, out_product_id, external_buyer_id });
});

test('同一任务恢复时请求号稳定，不同用户或任务互相隔离', async () => {
  const ids: unknown[] = [];
  for (const [user, task] of [
    ['alice', 'r1'],
    ['alice', 'r1'],
    ['bob', 'r1'],
    ['alice', 'r2'],
  ]) {
    await consumeAlipay({ ...cny, user }, task, 20, {
      observed: (_, fields) => ids.push(fields.out_request_no),
    });
  }
  assert.equal(ids[0], ids[1]);
  assert.equal(new Set(ids).size, 3);
});

test('即刻收回查未找到原记录时保留待确认，禁止交付', async () => {
  await assert.rejects(consumeAlipay(cny, 'r1', 20, { fault: 'unknown' }), /尚未确认/);
});

test('即刻收双向验签拒绝被修改的请求和响应', async () => {
  const seen: string[] = [];
  await assert.rejects(
    consumeAlipay(cny, 'r1', 20, {
      fault: 'bad-request',
      observed: (method) => seen.push(method),
    }),
    /403/,
  );
  assert.deepEqual(seen, []);
  await assert.rejects(consumeAlipay(cny, 'r2', 20, { fault: 'bad-response' }), /验签失败/);
});

test('禁止空用户、空任务及非正整数的定价和次数', async () => {
  for (const change of [{ user: '' }, { id: '' }, { amount: 0 }, { amount: 1.5 }, { pack: -1 }]) {
    await assert.rejects(openCheckout('alipay', { ...cny, ...change }), /订单/);
    await assert.rejects(confirmPayment('creem', { ...usd, ...change }), /订单/);
  }
  await assert.rejects(consumeAlipay(cny, '', 20), /任务/);
});
