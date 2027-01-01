import test from 'node:test';
import assert from 'node:assert/strict';
import { checkoutPage } from '../pages.mjs';
import { createBook } from './book.mjs';

const origin = 'https://onepay.example.test';
const start = Date.parse('2028-01-31T16:20:30.123Z');
const end = Date.parse('2028-02-29T16:20:30.123Z');
const iso = (time) => new Date(time).toISOString();
const project = {
  id: 'prj_period',
  name: 'CopyLab <test>',
  enabled: true,
  mode: 'test',
  channels: ['alipay', 'wechat', 'creem'],
  feeBps: 100,
  billing: 'monthly',
  offer: { free: 0, pack: 2, cny: 1990, usd: 499 },
};
const customerId = 'buyer';
const input = { customerId, channel: 'wechat' };
const job = (taskId) => ({ customerId, taskId });
const token = (order) => new URL(order.checkoutUrl).pathname.split('/').pop();
const receipt = (book, order) => checkoutPage(book.page(token(order)));
const pay = (book, order) => book.page(token(order), 'pay', book.page(token(order)).nonce).order;
const purchase = (book) => pay(book, book.checkout(input, 'buy'));
function fixture(config = project) {
  let state = {};
  return (now = start, options = {}) => {
    // Rehydrate a JSON snapshot like D1 between requests.
    state = JSON.parse(JSON.stringify(state));
    return createBook({ ...config, ...options }, state, origin, now);
  };
}

test('WeChat is opt-in and retains the original one-time checkout and balance shapes', () => {
  const pack = { ...project, billing: undefined };
  const old = fixture({ ...pack, channels: ['alipay', 'creem'] })();
  assert.deepEqual(old.balance(customerId), {
    customerId,
    free: 0,
    alipay: 0,
    creem: 0,
    available: 0,
    reserved: 0,
  });
  assert.throws(() => old.checkout(input, 'buy'), { status: 403, code: 'channel_disabled' });
  const read = fixture(pack);
  let book = read();
  const order = purchase(book);
  assert.equal(order.amount, 1990);
  assert.equal(order.currency, 'CNY');
  assert.equal(order.fee, 20);
  assert.ok(!('billing' in order));
  assert.match(receipt(book, order), /微信支付 · CNY/);
  assert.match(receipt(book, order), /一次性购买/);
  book = read(end + 1);
  assert.deepEqual(book.balance(customerId), {
    customerId,
    free: 0,
    alipay: 0,
    wechat: 2,
    creem: 0,
    available: 2,
    reserved: 0,
  });
  assert.equal(book.reserve(job('one')).source, 'wechat');
  assert.equal(book.balance(customerId).wechat, 1);
  assert.throws(() => book.cancelSubscription(customerId, order.id), { status: 404 });
});

test('a UTC calendar month begins at confirmation and clamps to the target month length', () => {
  for (const [from, to] of [
    ['2028-01-31', '2028-02-29'],
    ['2027-01-31', '2027-02-28'],
    ['2027-03-31', '2027-04-30'],
    ['2028-02-29', '2028-03-29'],
    ['2027-12-12', '2028-01-12'],
    ['2027-10-31', '2027-11-30'],
  ]) {
    const startTime = from + 'T23:59:59.999Z';
    const endTime = to + 'T23:59:59.999Z';
    const read = fixture();
    const pending = read(Date.parse(startTime) - 86400000).checkout(input, 'pending');
    assert.equal(pending.billing, 'monthly');
    assert.equal(pending.periodStart, null);
    assert.equal(pending.periodEnd, null);
    const paid = pay(read(Date.parse(startTime)), pending);
    assert.equal(paid.periodStart, startTime);
    assert.equal(paid.periodEnd, endTime);
    assert.deepEqual(read(Date.parse(endTime) - 1).balance(customerId).subscription, {
      status: 'active',
      periodStart: startTime,
      periodEnd: endTime,
      orderId: paid.id,
      channel: 'wechat',
      remaining: 2,
    });
    assert.equal(read(Date.parse(endTime)).subscription(customerId).status, 'expired');
  }
});

test('one successful monthly payment closes competing checkouts for this customer only', () => {
  const read = fixture();
  let book = read();
  const first = book.checkout(input, 'first');
  const second = book.checkout({ ...input, channel: 'creem' }, 'second');
  const other = book.checkout({ ...input, customerId: 'other' }, 'other');
  const paid = pay(book, second);
  assert.equal(paid.currency, 'USD');
  assert.equal(paid.amount, 499);
  book = read(start + 100);
  assert.equal(pay(book, first).status, 'cancelled');
  assert.equal(book.order(other.id).status, 'pending');
  assert.equal(pay(book, other).status, 'paid');
  assert.deepEqual(pay(book, second), paid);
  assert.equal(book.balance(customerId).available, 2);
  assert.equal(book.balance('other').available, 2);
  assert.deepEqual(book.checkout({ ...input, channel: 'creem' }, 'second'), paid);
  assert.throws(() => book.checkout(input, 'new'), { status: 409, code: 'subscription_active' });
  assert.throws(() => book.checkout(input, 'second'), { status: 409, code: 'idempotency_conflict' });
  assert.match(receipt(book, first), /本单已关闭/);
  assert.equal(pay(read(end), first).status, 'cancelled');
  assert.equal(read(end).subscription(customerId).status, 'expired');
});

test('period-end cancellation survives pauses and retries and cannot target other customers', () => {
  const read = fixture();
  let book = read();
  const pending = book.checkout(input, 'pending');
  assert.throws(() => book.cancelSubscription(customerId, pending.id), {
    status: 409,
    code: 'subscription_inactive',
  });
  const paid = pay(book, pending);
  assert.throws(() => book.cancelSubscription('other', paid.id), { status: 404 });
  book = read(start + 50, { enabled: false });
  const cancelled = book.cancelSubscription(customerId, paid.id);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.remaining, 2);
  book = read(start + 100);
  assert.deepEqual(book.cancelSubscription(customerId, paid.id), cancelled);
  assert.throws(() => book.checkout(input, 'again'), { code: 'subscription_active' });
  book.settle(book.reserve(job('task')).id, 'commit');
  assert.equal(book.subscription(customerId).remaining, 1);
  assert.equal(read(end - 1).subscription(customerId).status, 'cancelled');
  book = read(end);
  assert.equal(book.subscription(customerId).status, 'expired');
  assert.equal(book.balance(customerId).available, 0);
  assert.throws(() => book.cancelSubscription(customerId, paid.id), { code: 'subscription_inactive' });
  assert.equal(book.listOrders().items.length, 1);
  assert.equal(book.totals().CNY.count, 1);
});

test('free trial is once per customer and exhausted subscriptions cannot be stacked', () => {
  const read = fixture({ ...project, offer: { ...project.offer, free: 1, pack: 1 } });
  let book = read();
  const free = book.reserve(job('trial'));
  assert.equal(free.source, 'free');
  book.settle(free.id, 'commit');
  const order = purchase(book);
  const one = book.reserve(job('once'));
  assert.equal(one.source, 'wechat');
  book.settle(one.id, 'commit');
  book = read(end - 1);
  assert.equal(book.reserve(job('once')).status, 'committed');
  assert.throws(() => book.reserve(job('new')), {
    status: 402,
    code: 'insufficient_credits',
    message: /本期/,
  });
  assert.throws(() => book.checkout({ ...input, channel: 'creem' }, 'new'), {
    status: 409,
    code: 'subscription_active',
  });
  book = read(end);
  assert.equal(book.balance(customerId).free, 0);
  assert.throws(() => book.reserve(job('new')), { status: 402, code: 'insufficient_credits' });
  assert.equal(pay(book, order).remaining, 0);
  const renewal = pay(book, book.checkout({ ...input, channel: 'alipay' }, 'new'));
  assert.equal(renewal.periodStart, iso(end));
  assert.equal(renewal.periodEnd, '2028-03-29T16:20:30.123Z');
  assert.equal(book.balance(customerId).available, 1);
  assert.equal(book.balance(customerId).alipay, 1);
  assert.equal(book.subscription(customerId).orderId, renewal.id);
  assert.throws(() => book.cancelSubscription(customerId, order.id), { code: 'subscription_inactive' });
  assert.equal(book.reserve(job('new')).source, 'alipay');
});

test('a reservation can expire before or exactly at its subscription boundary', () => {
  const read = fixture();
  let book = read();
  const order = purchase(book);
  const regular = book.reserve(job('regular'));
  assert.equal(regular.expiresAt, iso(start + 300000));
  book = read(start + 300000);
  assert.equal(book.settle(regular.id).status, 'expired');
  assert.equal(book.balance(customerId).available, 2);
  book = read(end - 1000);
  const last = book.reserve(job('last'));
  const released = book.reserve(job('back'));
  assert.equal(last.expiresAt, iso(end));
  book.settle(released.id, 'release');
  assert.equal(book.balance(customerId).available, 1);
  book = read(end);
  assert.equal(book.settle(last.id).status, 'expired');
  assert.equal(book.order(order.id).remaining, 0);
  assert.equal(book.balance(customerId).reserved, 0);
  assert.equal(book.balance(customerId).available, 0);
  const renewal = pay(book, book.checkout(input, 'new'));
  assert.equal(book.reserve(job('last')).status, 'expired');
  for (const action of ['commit', 'release'])
    assert.throws(() => book.settle(last.id, action), { status: 409, code: 'reservation_closed' });
  assert.equal(book.order(renewal.id).remaining, 2);
});

test('partial consumption, cancellation, refund and commission reversal stay in CNY', () => {
  const read = fixture();
  let book = read();
  const order = purchase(book);
  const sale = book.closeStatement();
  const original = book.csv(sale.id);
  assert.match(original, /,sale,CNY,1990,20,1970/);
  assert.equal(book.fees().buckets.CNY.due, 20);
  assert.equal(book.fees().buckets.USD.due, 0);
  const reservation = book.reserve(job('active'));
  assert.throws(() => book.refund(order.id), { code: 'active_reservation' });
  book.settle(reservation.id, 'commit');
  book.cancelSubscription(customerId, order.id);
  book = read(start + 100);
  assert.equal(book.refund(order.id).remaining, 0);
  assert.deepEqual(book.subscription(customerId), {
    status: 'none',
    periodStart: null,
    periodEnd: null,
    remaining: 0,
    orderId: null,
    channel: null,
  });
  assert.equal(book.balance(customerId).available, 0);
  assert.equal(book.refund(order.id).status, 'refunded');
  const refund = book.closeStatement();
  assert.match(book.csv(refund.id), /,refund,CNY,-1990,-20,-1970/);
  assert.equal(book.csv(sale.id), original);
  assert.equal(book.fees().buckets.CNY.due, 0);
  assert.equal(book.totals().CNY.count, 0);
  assert.equal(pay(book, book.checkout(input, 'fresh')).remaining, 2);
});

test('monthly checkout renders test-only terms and the exact UTC period without auto-renewal', () => {
  const read = fixture();
  const book = read();
  const order = book.checkout(input, 'new');
  const page = receipt(book, order);
  assert.match(page, /模拟月订阅/);
  assert.match(page, /不会真实扣款/);
  assert.match(page, /不自动续费/);
  assert.match(page, /微信支付 · CNY/);
  assert.doesNotMatch(page, /一次性购买|<test>|本期结束<\/dt>/);
  pay(book, order);
  assert.match(receipt(book, order), /2028-02-29 16:20:30 UTC/);
  assert.doesNotMatch(receipt(book, order), /<form/);
  book.cancelSubscription(customerId, order.id);
  assert.match(receipt(book, order), /已取消订阅/);
  assert.match(receipt(read(end), order), /本期已结束/);
});
