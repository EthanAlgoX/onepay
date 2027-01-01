import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createBook } from './book.mjs';
import { merchantAnalytics, analyticsView, analyticsCSV } from './analytics.mjs';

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
