import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dashboard, dashboardCSV, dashboardView } from './dashboard.mjs';

const now = Date.parse('2028-03-01T08:00:00Z');
const midnight = Date.parse('2028-03-01T00:00:00Z');
const day = 86400000;
const order = (status, values = {}) => ({
  channel: 'alipay',
  created: now,
  status,
  amount: 1250,
  bps: 100,
  customerId: 'buyer-private',
  token: 'checkout-private',
  ...values,
});

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const file of ['schema', 'store-schema', 'ops-schema'])
    sql.exec(readFileSync(new URL(file + '.sql', import.meta.url), 'utf8'));
  let ordinal = 0;
  function project({ owner = 'merchant-private', enabled = 1, store, state } = {}) {
    const id = 'prj_' + (++ordinal).toString(16).padStart(32, '0');
    sql
      .prepare(
        'INSERT INTO projects(id,owner,name,enabled,offer,auth,state,created) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        owner,
        '=PRIVATE' + ordinal,
        enabled,
        '{}',
        'op_test_private' + ordinal,
        state ? JSON.stringify({ projectId: id, ...state }) : '{}',
        now,
      );
    if (store)
      sql
        .prepare('INSERT INTO merchant_stores VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          id,
          'store-' + id,
          owner,
          'demo',
          'store-private',
          'product-private',
          'Private store',
          'Private product',
          199,
          store,
          now,
          now,
        );
  }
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
          first: () => prepared.get(...values),
        }),
      };
    },
  };
  return { sql, db, project, queries: () => queries };
}

test('one read aggregates all pages and current review queues without project or buyer data', async (t) => {
  const { sql, db, project, queries } = fixture(t);
  for (let i = 0; i < 11; i++) project();
  project({
    store: 'pending',
    state: {
      operatorBlocked: true,
      settlement: { requests: { CNY: { status: 'pending' }, USD: { status: 'pending' } } },
      orders: [order('refunded', { created: midnight - 50 * day, saleBatch: 'posted' })],
    },
  });
  project({
    owner: 'other-private',
    enabled: 0,
    store: 'approved',
    state: {
      feeBps: 800,
      orders: [
        order('paid'),
        order('paid', { channel: 'wechat', amount: 777, bps: 300 }),
        order('refunded'),
        order('cancelled'),
        order('pending'),
        order('paid', { channel: 'creem', amount: 199 }),
      ],
    },
  });
  project({
    state: { orders: [order('refunded', { saleBatch: 'old', refundBatch: 'old', created: 0 })] },
  });
  project({ state: { projectId: 'wrong-project', orders: [order('paid')] } });
  sql.exec('PRAGMA query_only = ON');
  const result = await dashboard(db, now);
  assert.equal(queries(), 1);
  assert.deepEqual(result.overview, {
    merchants: 2,
    projects: 14,
    paused: 2,
    storeReviews: 1,
    settlementReviews: 2,
    unposted: 2,
  });
  assert.equal(result.rows.length, 3);
  assert.doesNotMatch(
    JSON.stringify(result),
    /private|prj_|op_test_|buyer|token|owner|customer|store_label/i,
  );
  const cny = dashboardView(result, 7, 'CNY');
  assert.deepEqual(cny.totals, {
    placed: 5,
    paid: 3,
    refunds: 1,
    pending: 1,
    cancelled: 1,
    gross: 3277,
    refunded: 1250,
    fee: 36,
  });
  assert.equal(cny.days.length, 7);
  assert.equal(cny.days.at(-1).fee, 36);
  assert.equal(cny.breakdown[0].fee, 13);
  assert.equal(cny.breakdown[1].fee, 23);
  const usd = dashboardView(result, 7, 'USD');
  assert.equal(usd.totals.placed, 1);
  assert.equal(usd.totals.gross, 199);
  assert.equal(usd.totals.fee, 2);
  assert.equal(usd.breakdown.length, 1);
});

test('rolling UTC windows include leap days and both boundaries, with zero-filled CSV by currency', async (t) => {
  const { db, project } = fixture(t);
  project({
    state: {
      orders: [
        order('paid', { created: midnight - 29 * day - 1 }),
        order('paid', { created: midnight - 29 * day }),
        order('paid', { created: midnight - 6 * day - 1 }),
        order('paid', { created: midnight - 6 * day }),
        order('paid', { created: now + 1 }),
        order('paid', { channel: '=PRIVATE()' }),
      ],
    },
  });
  const report = await dashboard(db, now);
  const month = dashboardView(report, 30, 'CNY');
  assert.equal(month.days[0].day, '2028-02-01');
  assert.equal(month.days.at(-2).day, '2028-02-29');
  assert.equal(month.days.at(-2).placed, 0);
  assert.equal(month.totals.placed, 3);
  const week = dashboardView(report, 7, 'CNY');
  assert.equal(week.days[0].day, '2028-02-24');
  assert.equal(week.totals.placed, 1);
  const csv = dashboardCSV(report, 7, 'CNY');
  assert.ok(csv.startsWith('\uFEFFdayUTC,currency,channel,'));
  assert.ok(csv.includes('\r\n2028-02-24,CNY,alipay,1,1,0,0,0,1250,0,13\r\n'));
  assert.equal(csv.trimEnd().split('\r\n').length, 15);
  assert.doesNotMatch(csv, /USD|creem|private|prj_|op_test_|buyer|checkout/i);
  const empty = dashboardCSV(report, 30, 'USD');
  assert.equal(empty.trimEnd().split('\r\n').length, 31);
  assert.doesNotMatch(empty, /CNY|alipay|wechat|1250/);
  assert.throws(() => dashboardCSV(report, 7, '=1+1'));
  assert.throws(() => dashboardView(report, 365, 'USD'));
  report.rows[0].fee = '=CSV()';
  assert.throws(() => dashboardCSV(report, 7, 'CNY'));
});

test('an empty platform returns zero queues and never fabricates an order', async (t) => {
  const { db } = fixture(t);
  const report = await dashboard(db, now);
  assert.ok(Object.values(report.overview).every((value) => value === 0));
  assert.deepEqual(report.rows, []);
  assert.equal(dashboardView(report, 30, 'USD').totals.placed, 0);
  assert.equal(dashboardView(report, 7, 'CNY').days.length, 7);
});

test('dashboard aggregates guard against unsafe totals', async (t) => {
  const { db, project } = fixture(t);
  project({
    state: {
      orders: [
        order('paid', { amount: Number.MAX_SAFE_INTEGER, bps: 0 }),
        order('paid', { channel: 'wechat' }),
      ],
    },
  });
  await assert.rejects(dashboard(db, now), /Invalid dashboard value/);
});

test('only a valid independent operator session can read the private dashboard', async (t) => {
  const { publicApi } = await import('./platform.mjs');
  const { db, sql, project, queries } = fixture(t);
  project();
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const token = randomBytes(32).toString('hex');
  const operatorHash = hash(randomBytes(32));
  const cookie = '__Host-onepay-ops=' + token;
  sql
    .prepare('INSERT INTO operator_sessions(digest, principal, expires) VALUES(?,?,?)')
    .run(hash(token), hash('onepay-ops/' + operatorHash), Date.now() + 60000);
  const origin = 'https://onepay.example.test';
  function request(session = '', query = '', method = 'GET') {
    const req = new Request(origin + '/ops-api/dashboard' + query, {
      method,
      headers: { cookie: session, origin },
    });
    return publicApi(req, db, 'merchant-user', undefined, undefined, { operatorHash });
  }
  assert.equal((await request()).status, 401);
  assert.equal((await request(cookie, '?owner=mine')).status, 400);
  assert.ok([404, 405].includes((await request(cookie, '', 'POST')).status));
  assert.equal(queries(), 0);
  const response = await request(cookie);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  const { data } = await response.json();
  assert.equal(data.overview.projects, 1);
  assert.equal(queries(), 1);
  sql.exec('UPDATE operator_sessions SET expires=0');
  assert.equal((await request(cookie)).status, 401);
  assert.equal(queries(), 1);
});
