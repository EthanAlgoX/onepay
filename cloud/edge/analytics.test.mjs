import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createBook } from './book.mjs';
import {
  merchantAnalytics,
  analyticsView,
  analyticsBounds,
  analyticsPeriod,
  analyticsCSV,
  conversionCSV,
  rate,
} from './analytics.mjs';

const owner = 'a'.repeat(64),
  outsider = 'b'.repeat(64);
const now = Date.parse('2028-03-01T17:30:00.000Z');
const start = Date.parse('2028-03-01T00:00:00.000Z');
const day = 86400000;
const id = (n) => 'prj_' + n.toString(16).padStart(32, '0');
function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf-8'));
  let queries = 0;
  const db = {
    prepare(statement) {
      const prepared = sql.prepare(statement);
      return {
        bind: (...values) => ({
          all: () => {
            queries++;
            return { results: prepared.all(...values) };
          },
        }),
      };
    },
  };
  let count = 0;
  function insert(state, tenant = owner, name = 'CopyLab ' + count) {
    const projectId = id(++count);
    const value = typeof state === 'string' ? state : JSON.stringify(state);
    sql
      .prepare('INSERT INTO projects(id,owner,name,offer,auth,state,created) VALUES(?,?,?,?,?,?,?)')
      .run(projectId, tenant, name, '{}', 'auth-' + count, value, now + count);
  }
  return { db, insert, queries: () => queries };
}

function order(state, projectId, channel, status, when = now, bps = 100, amount = 1990) {
  const book = createBook(
    {
      id: projectId,
      name: 'Analytics test',
      enabled: true,
      mode: 'test',
      channels: ['alipay', 'wechat', 'creem'],
      feeBps: bps,
      offer: { free: 1, pack: 20, cny: amount, usd: 499 },
    },
    state,
    'https://demo.example.test',
    when,
  );
  const purchase = book.checkout(
    { customerId: 'private-buyer', channel },
    'private-request-' + state.orders.length,
  );
  const token = purchase.checkoutUrl.split('/').at(-1);
  if (status !== 'pending')
    book.page(token, status === 'cancelled' ? 'cancel' : 'pay', book.page(token).nonce);
  if (status === 'refunded') book.refund(purchase.id);
  return book;
}

test('one read scopes all project rows, including empty projects, and withholds checkout capabilities', async (t) => {
  const { db, insert, queries } = fixture(t);
  const state = {};
  order(state, id(1), 'wechat', 'paid');
  insert(state, owner, 'https://demo.example.test/checkout/' + state.orders[0].token);
  insert({});
  const hidden = {};
  order(hidden, id(3), 'creem', 'paid');
  insert(hidden, outsider, 'Foreign project');
  const report = await merchantAnalytics(db, owner, now);
  assert.equal(queries(), 1);
  assert.deepEqual(
    report.projects.map((p) => p.id),
    [id(2), id(1)],
  );
  assert.equal(report.rows.length, 1);
  assert.equal(report.rows[0].projectId, id(1));
  for (const secret of [
    'private-buyer',
    'private-request',
    'checkout/',
    state.orders[0].token,
    state.orders[0].nonce,
    state.orders[0].id,
    owner,
    id(3),
    'Foreign project',
    'auth-1',
  ])
    assert.ok(!JSON.stringify(report).includes(secret));
  assert.deepEqual((await merchantAnalytics(db, 'c'.repeat(64), now)).projects, []);
  await assert.rejects(merchantAnalytics(db, '', now));
  await assert.rejects(merchantAnalytics(db, "' OR 1=1", now));
  assert.equal(queries(), 2);
});

test('each order retains its own fee, calculated to cents before aggregation, with refunds fully reversed', async (t) => {
  const { db, insert } = fixture(t);
  const state = {};
  order(state, id(1), 'wechat', 'paid', now, 100, 50);
  order(state, id(1), 'wechat', 'paid', now, 100, 50);
  order(state, id(1), 'wechat', 'paid', now, 0, 50);
  order(state, id(1), 'alipay', 'paid', now, 250);
  order(state, id(1), 'creem', 'refunded');
  order(state, id(1), 'creem', 'pending');
  order(state, id(1), 'alipay', 'cancelled');
  const book = order(state, id(1), 'creem', 'paid');
  insert(state);
  const state2 = {};
  order(state2, id(2), 'alipay', 'refunded');
  insert(state2);
  const report = await merchantAnalytics(db, owner, now);
  const { totals, channels } = analyticsView(report, 7);
  assert.deepEqual(totals.CNY, {
    orders: 5,
    refunds: 1,
    gross: 4130,
    refunded: 1990,
    fee: 52,
    net: 2088,
  });
  assert.deepEqual(totals.USD, { orders: 2, refunds: 1, gross: 998, refunded: 499, fee: 5, net: 494 });
  assert.equal(channels.wechat.fee, 2);
  assert.equal(channels.alipay.fee, 50);
  assert.equal(channels.creem.net, 494);
  for (const currency of ['CNY', 'USD']) {
    const project = analyticsView(report, 7, id(1)).totals[currency];
    const ledger = book.totals()[currency];
    assert.equal(project.net, ledger.net);
    assert.equal(project.fee, ledger.fee);
    assert.equal(project.gross - project.refunded, ledger.amount);
  }
});

test('UTC calendar bounds include today and exclude future orders, across leap day', async (t) => {
  const { db, insert } = fixture(t);
  const state = {};
  for (const time of [
    start - 29 * day - 1,
    start - 29 * day,
    start - 6 * day - 1,
    start - 6 * day,
    start - 1,
    now,
    now + 1,
  ])
    order(state, id(1), 'creem', 'paid', time);
  insert(state);
  const report = await merchantAnalytics(db, owner, now);
  const week = analyticsView(report, 7);
  assert.equal(week.days[0].day, '2028-02-24');
  assert.equal(week.days[5].day, '2028-02-29');
  assert.equal(week.days[5].USD.orders, 1);
  assert.equal(week.totals.USD.orders, 3);
  const month = analyticsView(report, 30);
  assert.equal(month.days.length, 30);
  assert.equal(month.days[0].day, '2028-02-01');
  assert.equal(month.totals.USD.orders, 5);
  assert.equal(month.rows.length, 5);
  assert.throws(() => analyticsView(report, 90));
});

test('CSV contains only the selected period and projects, with numeric cents and generated IDs', async (t) => {
  const { db, insert } = fixture(t);
  const state = {};
  order(state, id(1), 'wechat', 'paid');
  order(state, id(1), 'creem', 'paid', start - 10 * day);
  insert(state, owner, '=dangerous()');
  const state2 = {};
  order(state2, id(2), 'alipay', 'paid');
  insert(state2);
  const report = await merchantAnalytics(db, owner, now);
  const view = analyticsView(report, 7, id(1));
  const lines = analyticsCSV(view.rows).trim().split('\r\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[1], '2028-03-01,' + id(1) + ',wechat,CNY,1,0,1990,0,20,1970');
  for (const bad of [
    { day: '+formula' },
    { channel: '=x' },
    { fee: -1 },
    { gross: 1.2 },
    { projectId: '@unsafe' },
    { refunds: 5 },
    { refunded: 1990 },
  ])
    assert.throws(() => analyticsCSV([{ ...view.rows[0], ...bad }]));
});

test('30 near-capacity projects produce bounded projections and no cross-project data', async (t) => {
  const { db, insert, queries } = fixture(t);
  for (let n = 1; n <= 30; n++) {
    const state = {};
    order(state, id(n), 'creem', 'paid');
    state.testPrivate = 'hidden'.repeat(150000);
    insert(state);
  }
  const report = await merchantAnalytics(db, owner, now);
  assert.equal(queries(), 1);
  assert.equal(report.projects.length, 30);
  assert.equal(report.rows.length, 30);
  assert.ok(JSON.stringify(report).length < 15000);
  assert.equal(analyticsView(report, 30).totals.USD.gross, 30 * 499);
});

test('funnel includes unpaid checkouts, counts refunded as paid and scopes projects and currencies independently', async (t) => {
  const { db, insert, queries } = fixture(t);
  const state = {};
  for (const status of ['paid', 'refunded', 'cancelled', 'pending'])
    order(state, id(1), 'alipay', status);
  order(state, id(1), 'wechat', 'cancelled');
  order(state, id(1), 'creem', 'pending');
  insert(state);
  const other = {};
  order(other, id(2), 'wechat', 'paid');
  insert(other);
  const hidden = {};
  order(hidden, id(3), 'creem', 'pending');
  order(hidden, id(3), 'alipay', 'cancelled', start - 42 * day);
  insert(hidden, outsider);

  const report = await merchantAnalytics(db, owner, now);
  assert.equal(report.rows.length, 2);
  assert.equal(report.unpaid.length, 3);
  assert.ok(!JSON.stringify(report).includes(id(3)));
  const all = analyticsView(report, 30);
  assert.equal(all.conversion.CNY.placed, 6);
  assert.equal(all.conversion.CNY.paid, 3);
  assert.equal(all.totals.CNY.net, 3940);
  const filtered = analyticsView(report, 7, id(1));
  assert.deepEqual(filtered.conversion.CNY, {
    placed: 5,
    paid: 2,
    refunds: 1,
    cancelled: 2,
    pending: 1,
  });
  assert.deepEqual(filtered.conversion.USD, {
    placed: 1,
    paid: 0,
    refunds: 0,
    cancelled: 0,
    pending: 1,
  });
  assert.equal(filtered.totals.USD.gross, 0);
  assert.equal(filtered.totals.CNY.net, 1970);
  assert.equal(filtered.byChannel.wechat.placed, 1);
  assert.equal(filtered.byChannel.alipay.placed, 4);
  assert.deepEqual(filtered.projects[0].conversion, filtered.conversion);
  assert.deepEqual(analyticsView(report, 7, id(3)).details, []);
  assert.equal(queries(), 1);
});

test('custom periods compare adjacent UTC windows, including the oldest selectable day and prior 31 days', async (t) => {
  const { db, insert } = fixture(t);
  const state = {};
  for (const age of [0, 29, 30, 58, 59, 89, 90, 120, 121])
    order(state, id(1), 'creem', 'paid', start - age * day);
  order(state, id(1), 'creem', 'cancelled', start - 89 * day);
  order(state, id(1), 'creem', 'pending', start - 90 * day);
  insert(state);
  const report = await merchantAnalytics(db, owner, now);
  const past = (age) => new Date(start - age * day).toISOString().slice(0, 10);
  assert.deepEqual(analyticsBounds(report), { min: past(89), max: past(0), maxRange: 31 });
  assert.equal(report.rows.length, 2);
  assert.equal(report.earlier.length, 6);
  const span = analyticsView(report, { from: past(89), to: past(59) });
  assert.equal(span.days.length, 31);
  assert.equal(span.period.priorFrom, past(120));
  assert.equal(span.period.priorTo, past(90));
  assert.equal(span.conversion.USD.placed, 3);
  assert.equal(span.conversion.USD.cancelled, 1);
  assert.equal(span.previous.conversion.USD.pending, 1);
  assert.equal(span.totals.USD.gross, 998);
  assert.equal(span.previous.totals.USD.net, 988);
  const single = analyticsView(report, { from: past(29), to: past(29) });
  assert.equal(single.days.length, 1);
  assert.equal(single.previous.totals.USD.orders, 1);
  assert.equal(single.totals.USD.orders, 1);
  const month = analyticsView(report, 30);
  assert.equal(month.previous.totals.USD.orders, 3);
  assert.equal(month.previous.conversion.USD.placed, 3);
});

test('date filters reject gaps, invalid calendar days, oversized selections and out-of-window values', () => {
  const report = { asOf: new Date(now).toISOString() };
  const to = '2028-03-01';
  for (const value of [
    null,
    {},
    '30',
    1,
    31,
    90,
    { from: '2028-01-30', to },
    { from: '2028-02-30', to },
    { from: '2028-02-29T00:00Z', to },
    { from: '2028-03-02', to },
    { from: '2028-02-27', to: '2028-03-02' },
    { from: '2027-12-01', to: '2027-12-03' },
    { from: '2028-02-29', to: '2028-02-28' },
  ])
    assert.throws(() => analyticsPeriod(report, value));
  assert.equal(analyticsPeriod(report, { from: '2028-02-29', to }).length, 2);
});

test('conversion CSV is lossless for unpaid-only groups, omits the baseline and rejects injected fields', async (t) => {
  const { db, insert } = fixture(t);
  const state = {};
  for (const status of ['paid', 'paid', 'refunded', 'pending', 'cancelled'])
    order(state, id(1), 'creem', status);
  order(state, id(1), 'wechat', 'pending');
  order(state, id(1), 'alipay', 'paid', start - day);
  insert(state, owner, '=unsafe()');
  const report = await merchantAnalytics(db, owner, now);
  const view = analyticsView(report, { from: '2028-03-01', to: '2028-03-01' });
  const csv = conversionCSV(view.details);
  assert.equal(csv[0], '\uFEFF');
  const [header, paid, pending, ...rest] = csv.trim().split('\r\n');
  assert.equal(rest.length, 0);
  assert.equal(header.split(',').length, 15);
  assert.equal(paid, '2028-03-01,' + id(1) + ',creem,USD,5,1,1,3,1,60.0,33.3,1497,499,10,988');
  assert.equal(pending, '2028-03-01,' + id(1) + ',wechat,CNY,1,1,0,0,0,0.0,,0,0,0,0');
  assert.equal(rate(0, 0), '');
  assert.ok(!/unsafe|private-buyer|private-request|checkout|ord_|alipay/i.test(csv));
  for (const patch of [
    { projectId: '=danger' },
    { channel: '+cmd' },
    { day: '2028-03-01\r\n=1' },
    { pending: '=1' },
    { cancelled: -1 },
    { pending: 1.5 },
    { orders: 0 },
    { fee: Number.MAX_SAFE_INTEGER },
  ])
    assert.throws(() => conversionCSV([{ ...view.details[0], ...patch }]));
});
