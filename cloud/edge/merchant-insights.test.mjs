import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyticsView } from './analytics.mjs';
import { merchantInsights, sortInsights, projectComparisonCSV } from './merchant-insights.mjs';

const A = 'prj_' + 'a'.repeat(32);
const B = 'prj_' + 'b'.repeat(32);
const projects = [
  { id: A, name: '=private,\r\n+formula' },
  { id: B, name: 'Demo' },
];
const day = '2028-03-01';
const lastWeek = '2028-02-23';
const report = (extra = {}) => ({ asOf: day + 'T12:00:00.000Z', projects, rows: [], ...extra });
const sales = (projectId, day, channel, orders, refunds = 0) => ({
  projectId,
  day,
  channel,
  orders,
  refunds,
  gross: 1000 * orders,
  refunded: 1000 * refunds,
  fee: 10 * (orders - refunds),
});
const unpaid = (projectId, day, channel, pending, cancelled = 0) => ({
  projectId,
  day,
  channel,
  pending,
  cancelled,
});
const mixed = report({
  rows: [
    sales(A, day, 'alipay', 2),
    sales(B, day, 'wechat', 2, 1),
    sales(A, day, 'stripe', 14),
    sales(A, lastWeek, 'wechat', 5),
    sales(B, lastWeek, 'creem', 4),
  ],
  unpaid: [unpaid(A, day, 'alipay', 1, 1), unpaid(B, day, 'creem', 4), unpaid(A, lastWeek, 'wechat', 1)],
});
const calculate = (data, unit = 'CNY', period = 7, project = '') =>
  merchantInsights(data, analyticsView(data, period, project), unit);

test('net contribution uses all merchant projects in exactly one currency even on drill-down', () => {
  const result = calculate(mixed);
  assert.equal(result.total, 2970);
  assert.deepEqual(
    result.projects.map((p) => [p.net, p.share, p.previous, p.change]),
    [
      [1980, '66.7', 4950, -2970],
      [990, '33.3', 0, 990],
    ],
  );
  assert.equal(result.movement.id, A);
  assert.equal(result.refunds.id, B);
  assert.equal(result.pending.id, A);
  const one = calculate(mixed, 'CNY', 7, B);
  assert.deepEqual(one.projects, [result.projects[1]]);
  assert.equal(one.total, result.total);
  assert.equal(one.pending, undefined);
  assert.equal(one.channel.delta, null);
  const usd = calculate(mixed, 'USD');
  assert.equal(usd.total, 13860);
  assert.equal(usd.projects[0].share, '100.0');
  assert.equal(usd.projects[1].share, '0.0');
  assert.equal(usd.projects[1].change, -3960);
  assert.equal(usd.pending.id, B);
  assert.equal(usd.refunds, undefined);
});

test('prior interval includes earlier data across UTC year and leap boundaries, never adjacent dates', () => {
  const data = report({
    earlier: [
      sales(A, '2027-12-30', 'alipay', 25),
      sales(A, '2027-12-31', 'alipay', 2),
      sales(A, '2028-01-01', 'alipay', 5),
      sales(A, '2028-01-02', 'alipay', 35),
    ],
    rows: [sales(A, '2028-02-29', 'alipay', 3), sales(A, day, 'alipay', 1)],
  });
  const january = calculate(data, 'CNY', { from: '2028-01-01', to: '2028-01-01' });
  assert.equal(january.total, 4950);
  assert.equal(january.movement.change, 2970);
  const march = calculate(data, 'CNY', { from: day, to: day });
  assert.equal(march.total, 990);
  assert.equal(march.movement.previous, 2970);
  assert.equal(march.movement.change, -1980);
});

test('channel reminder compares rates by percentage points and includes unpaid and cancelled orders', () => {
  const data = report({
    rows: [
      sales(A, day, 'alipay', 1),
      sales(A, lastWeek, 'alipay', 3),
      sales(B, day, 'wechat', 1),
      sales(B, lastWeek, 'wechat', 1),
    ],
    unpaid: [
      unpaid(A, lastWeek, 'alipay', 1),
      unpaid(A, day, 'alipay', 1, 2),
      unpaid(B, lastWeek, 'wechat', 9),
      unpaid(B, day, 'wechat', 9),
    ],
  });
  const { channel } = calculate(data);
  assert.equal(channel.key, 'alipay');
  assert.equal(channel.placed, 4);
  assert.equal(channel.prior.placed, 4);
  assert.equal(channel.delta, -50);
  const waiting = calculate(
    report({ unpaid: [unpaid(A, day, 'alipay', 1, 20), unpaid(B, day, 'wechat', 3)] }),
  );
  assert.equal(waiting.channel.key, 'wechat');
  assert.equal(waiting.channel.delta, null);
  assert.equal(waiting.pending.id, B);
  assert.equal(waiting.pending.orders, 0);
});

test('fully refunded and quiet periods have no net denominator, but retain actual prior change', () => {
  const empty = calculate(report({ rows: [sales(B, lastWeek, 'wechat', 1)] }));
  assert.equal(empty.movement.change, -990);
  assert.equal(empty.channel, undefined);
  assert.equal(empty.refunds, undefined);
  assert.equal(empty.pending, undefined);
  const refunded = calculate(report({ rows: [sales(B, day, 'wechat', 3, 3)] }));
  assert.equal(refunded.movement.id, B);
  assert.equal(refunded.refunds.refunded, 3000);
  assert.equal(refunded.refunds.share, '');
  assert.equal(refunded.projects[0].share, '');
  assert.equal(refunded.channel.paid, 3);
});

test('rankings never reorder the source or reuse another criterion', () => {
  const { projects: rows } = calculate(mixed);
  for (const [sort, id] of Object.entries({ net: A, gain: B, loss: A, pending: A, refund: B })) {
    assert.equal(sortInsights(rows, sort)[0].id, id);
  }
  assert.equal(rows[0].id, A);
  assert.throws(() => sortInsights(rows, '__proto__'));
});

test('project CSV preserves the selected sort, amount signs and blank ratios, with no merchant text', () => {
  const { period } = analyticsView(mixed, 7);
  const rows = sortInsights(calculate(mixed).projects, 'refund');
  const text = projectComparisonCSV(period, 'CNY', rows);
  assert.ok(text.startsWith('\uFEFFfromUTC,toUTC,priorFromUTC,priorToUTC,'));
  assert.doesNotMatch(text, /private|formula|Demo|USD/);
  const [head, b, a, end] = text.split('\r\n');
  assert.equal(head.split(',').length, 20);
  assert.equal(
    b,
    '2028-02-24,2028-03-01,2028-02-17,2028-02-23,' +
      B +
      ',CNY,2,2,0,0,1,100.0,50.0,2000,1000,10,990,0,990,33.3',
  );
  assert.equal(
    a,
    '2028-02-24,2028-03-01,2028-02-17,2028-02-23,' +
      A +
      ',CNY,4,2,1,1,0,50.0,0.0,2000,0,20,1980,4950,-2970,66.7',
  );
  assert.equal(end, '');
  assert.ok(
    projectComparisonCSV(period, 'USD', calculate(report(), 'USD').projects).includes(
      'USD,0,0,0,0,0,,,0,0,0,0,0,0,\r\n',
    ),
  );
});

test('exports reject unknown currencies, untrusted IDs, unsafe amounts and nonnumeric fields', () => {
  const { period } = analyticsView(mixed, 7);
  const rows = calculate(mixed).projects;
  assert.throws(() => calculate(mixed, 'EUR'));
  assert.throws(() => projectComparisonCSV(period, '=formula', rows));
  assert.throws(() => projectComparisonCSV({ ...period, from: '+formula' }, 'CNY', rows));
  for (const patch of [
    { id: '=formula' },
    { share: '0,=text' },
    { share: '100.1' },
    { gross: -1 },
    { fee: Number.MAX_SAFE_INTEGER + 1 },
    { pending: '0' },
  ]) {
    assert.throws(() => projectComparisonCSV(period, 'CNY', [{ ...rows[0], ...patch }]));
  }
});
