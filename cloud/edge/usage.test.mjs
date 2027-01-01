import { test } from 'node:test';
import assert from 'node:assert/strict';
import { usageReport, usageCSV } from './usage.mjs';
import { createBook } from './book.mjs';

const today = Date.UTC(2028, 2, 1);
const now = today + 12345;
const ms = 86400000;
const hold = (created, customerId, source = 'free', status = 'committed') => ({
  created,
  customerId,
  source,
  status,
  expires: created + 300000,
});

test('usage fills both UTC windows, handles leap days and excludes future or old tasks', () => {
  const empty = usageReport({}, now);
  assert.equal(empty.days.length, 30);
  assert.equal(empty.days.at(-1).date, '2028-03-01');
  assert.equal(empty.days.at(-2).date, '2028-02-29');
  assert.equal(empty.days[0].date, '2028-02-01');
  assert.ok(Object.values(empty.totals[30]).every((n) => n === 0));
  const report = usageReport(
    {
      holds: [
        hold(today - 29 * ms - 1, 'old'),
        hold(today - 29 * ms, 'a'),
        hold(today - 6 * ms - 1, 'b'),
        hold(today - 6 * ms, 'c'),
        hold(today - 1, 'c'),
        hold(now, 'a'),
        hold(now + 1, 'future'),
      ],
    },
    now,
  );
  assert.equal(report.totals[7].committed, 3);
  assert.equal(report.totals[7].customers, 2);
  assert.equal(report.totals[30].committed, 5);
  assert.equal(report.totals[30].customers, 3);
  assert.equal(report.days.at(-2).committed, 1);
  assert.equal(report.days.at(-1).committed, 1);
  assert.equal(report.days[0].committed, 1);
});

test('pending, released and expired holds never add usage or active customers', () => {
  const state = {
    holds: [
      hold(now - 300000, 'at-deadline', 'free', 'reserved'),
      hold(now - 299999, 'unsettled', 'alipay', 'reserved'),
      hold(now, 'expired', 'creem', 'expired'),
      hold(now, 'released', 'wechat', 'released'),
    ],
  };
  const before = structuredClone(state);
  const { totals } = usageReport(state, now);
  assert.equal(totals[7].expired, 2);
  assert.equal(totals[7].released, 1);
  assert.equal(totals[7].reserved, 1);
  assert.equal(totals[7].committed, 0);
  assert.equal(totals[7].customers, 0);
  assert.deepEqual(state, before);
});

test('a real ledger retry counts once and a refund preserves past usage, without exposing raw data', () => {
  const state = {};
  const book = createBook(
    {
      id: 'prj_private',
      name: 'Secret project title',
      mode: 'test',
      enabled: true,
      channels: ['alipay', 'creem'],
      feeBps: 100,
      offer: { free: 1, pack: 20, cny: 990, usd: 299 },
    },
    state,
    'https://onepay.example.test',
    now,
  );
  const data = { customerId: 'secret-client', taskId: 'secret-task' };
  book.settle(book.reserve(data).id, 'commit');
  const order = book.checkout({ channel: 'creem', customerId: data.customerId }, 'secret-key');
  const checkout = book.page(order.checkoutUrl.split('/').at(-1));
  book.page(checkout.token, 'pay', checkout.nonce);
  const paid = { ...data, taskId: 'secret-paid-task' };
  const reservation = book.reserve(paid);
  book.settle(reservation.id, 'commit');
  book.settle(book.reserve(paid).id, 'commit');
  book.refund(order.id);
  const report = usageReport(state, now);
  assert.deepEqual(report.totals[7], {
    committed: 2,
    customers: 1,
    paid: 1,
    free: 1,
    alipay: 0,
    wechat: 0,
    creem: 1,
    monthly: 0,
    reserved: 0,
    released: 0,
    expired: 0,
  });
  const serialized = JSON.stringify(report) + usageCSV(report.days);
  for (const secret of [
    'secret',
    'prj_private',
    order.id,
    checkout.token,
    checkout.nonce,
    reservation.id,
    'customerId',
    'amount',
    'taskId',
    'checkoutUrl',
  ])
    assert.ok(!serialized.includes(secret));
});

test('source counts and monthly usage track completed tasks, not the number or price of orders', () => {
  const state = {
    orders: [
      { id: 'monthly', billing: 'monthly', status: 'refunded' },
      { id: 'order', status: 'paid' },
      { id: 'not-used', status: 'paid' },
    ],
    holds: [
      hold(now, 'one'),
      { ...hold(now, 'one', 'alipay'), purchase: 'order' },
      { ...hold(now, 'two', 'wechat'), purchase: 'monthly' },
      { ...hold(now, 'two', 'wechat'), purchase: 'monthly' },
      { ...hold(now, 'three', 'creem'), purchase: 'order' },
    ],
  };
  const report = usageReport(state, now);
  const last = report.days.at(-1);
  assert.deepEqual(last, {
    date: '2028-03-01',
    committed: 5,
    customers: 3,
    free: 1,
    paid: 4,
    alipay: 1,
    wechat: 2,
    creem: 1,
    monthly: 2,
    reserved: 0,
    released: 0,
    expired: 0,
  });
  assert.deepEqual(report.totals[7], report.totals[30]);
  const csv = usageCSV(report.days.slice(-7));
  assert.equal(csv.trim().split('\r\n').length, 8);
  assert.equal(csv.trim().split('\r\n').at(-1), '2028-03-01,5,3,1,4,1,2,1,2,0,0,0');
  assert.doesNotMatch(usageCSV([{ ...last, project: '=formula' }]), /formula/);
  for (const row of [
    { ...last, date: '=formula' },
    { ...last, paid: '+99' },
    { ...last, monthly: -1 },
  ]) {
    assert.throws(() => usageCSV([row]), /Invalid daily usage/);
  }
});
