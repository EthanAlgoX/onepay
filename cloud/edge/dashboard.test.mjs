import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dashboard, dashboardCSV, dashboardView, revenueView, revenueCSV } from './dashboard.mjs';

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
  for (const file of ['schema', 'store-schema', 'ops-schema', 'plan-schema', 'referral-schema'])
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
  assert.deepEqual(
    usd.breakdown.map((row) => row.channel),
    ['creem', 'stripe'],
  );
  assert.equal(usd.breakdown[1].gross, 0);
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
  assert.equal(empty.trimEnd().split('\r\n').length, 61);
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

function plansFixture(sql) {
  sql.prepare('INSERT INTO referral_codes VALUES(?,?,?)').run('inviter-private', 'invite-secret', 0);
  let index = 0;
  const plan = (owner, status = 'paid', created = now, amount = 990) => {
    const id = 'plan-private-' + ++index;
    sql
      .prepare('INSERT INTO merchant_plan_orders VALUES(?,?,?,?,?,?,?)')
      .run(id, owner, 'request-' + id, status, amount, created, now);
    return id;
  };
  const refer = (owner, bps = 2000) => {
    const id = 'ref-private-' + owner;
    sql
      .prepare('INSERT INTO merchant_referrals VALUES(?,?,?,?,?)')
      .run(id, 'inviter-private', owner, bps, 0);
    return id;
  };
  const settle = (referral, order, amount, recovered = null) => {
    sql
      .prepare('INSERT INTO referral_settlements VALUES(?,?,?,?,?,?,?)')
      .run(
        referral,
        order,
        amount,
        now,
        'operator-private',
        recovered,
        recovered ? 'operator-private' : null,
      );
  };
  return { plan, refer, settle };
}

test('one platform snapshot reconciles service fees, Pro and accrued referrals without cross joins or currency mixing', async (t) => {
  const { sql, db, project, queries } = fixture(t);
  const { plan, refer, settle } = plansFixture(sql);
  for (let n = 0; n < 11; n++) project();
  project({
    state: {
      orders: [
        order('paid'),
        order('refunded'),
        order('paid', { channel: 'stripe', amount: 499, bps: 80 }),
      ],
      feeReceipts: [{ currency: 'USD', amount: 4 }],
    },
  });
  project({
    owner: 'other-private',
    state: {
      orders: [
        order('paid', { channel: 'creem', amount: 499 }),
        order('refunded', { channel: 'stripe', amount: 499 }),
        order('cancelled', { channel: 'stripe' }),
        order('pending', { channel: 'creem' }),
      ],
    },
  });
  const first = refer('merchant-private');
  plan('merchant-private', 'cancelled');
  settle(first, plan('merchant-private'), 198);
  refer('no-project-private', 1500);
  plan('no-project-private');
  plan('reversed-private', 'refunded');
  refer('reversed-private');
  plan('unpaid-private', 'pending');
  sql.exec('PRAGMA query_only=ON');
  const report = await dashboard(db, now);
  assert.equal(queries(), 1);
  assert.doesNotMatch(JSON.stringify(report), /private|secret|prj_|buyer|token|owner|customer|@/i);
  const cny = revenueView(report, 7, 'CNY');
  assert.deepEqual(cny.totals, {
    grossFee: 26,
    reversedFee: 13,
    fee: 13,
    planGross: 0,
    planRefund: 0,
    plans: 0,
    rewards: 0,
    clawback: 0,
    net: 13,
  });
  const usd = revenueView(report, 7, 'USD');
  assert.deepEqual(usd.totals, {
    grossFee: 14,
    reversedFee: 5,
    fee: 9,
    planGross: 2970,
    planRefund: 990,
    plans: 1980,
    rewards: 347,
    clawback: 0,
    net: 1642,
  });
  assert.equal(usd.totals.fee, dashboardView(report, 7, 'USD').totals.fee);
  assert.equal(usd.days.at(-1).net, 1642);
  assert.equal(usd.previous.net, 0);
  assert.deepEqual(
    dashboardView(report, 7, 'USD').breakdown.map((x) => x.fee),
    [5, 4],
  );
  assert.match(dashboardCSV(report, 7, 'USD'), /USD,stripe,3,2,0,1,1,998,499,4/);
  const csv = revenueCSV(report, 7, 'USD');
  assert.equal(csv.trimEnd().split('\r\n').length, 15);
  assert.ok(csv.endsWith('current,2028-03-01,USD,14,5,9,2970,990,1980,347,0,1642\r\n'));
  assert.doesNotMatch(csv, /private|CNY|secret|prj_|checkout|operator/i);
});

test('refunded Pro purchase reverses first-order reward only, tracks unrecovered cost separately and never rewards a repurchase', async (t) => {
  const { sql, db } = fixture(t);
  const { plan, refer, settle } = plansFixture(sql);
  const first = refer('invited');
  const id = plan('invited');
  const view = async () => revenueView(await dashboard(db, now), 30, 'USD').totals;
  assert.equal((await view()).net, 792);
  settle(first, id, 198);
  assert.equal((await view()).net, 792);
  sql.prepare("UPDATE merchant_plan_orders SET status='refunded' WHERE id=?").run(id);
  assert.equal((await view()).clawback, 198);
  assert.equal((await view()).net, 0);
  plan('invited');
  assert.equal((await view()).net, 990);
  sql.prepare('UPDATE referral_settlements SET recovered=? WHERE referral=?').run(now, first);
  assert.equal((await view()).clawback, 0);
  assert.equal((await view()).net, 990);
  refer('historical');
  plan('historical', 'refunded', midnight - 61 * day);
  plan('historical');
  const result = await view();
  assert.equal(result.planGross, 2970);
  assert.equal(result.rewards, 0);
  assert.equal(result.net, 1980);
});

test('income comparison includes the prior window, leaves missing days zero and accepts plans without projects', async (t) => {
  const { db, sql, project } = fixture(t);
  const { plan } = plansFixture(sql);
  plan('before', 'paid', midnight - 59 * day - 1);
  plan('first', 'paid', midnight - 59 * day);
  plan('prior', 'paid', midnight - 29 * day - 1);
  plan('month', 'paid', midnight - 29 * day);
  plan('week', 'paid', midnight - 6 * day);
  plan('future', 'paid', now + 1);
  const only = await dashboard(db, now);
  assert.deepEqual(only.rows, []);
  assert.equal(revenueView(only, 7, 'USD').totals.net, 990);
  project({
    state: {
      orders: [
        order('paid', { channel: 'stripe', created: midnight - 59 * day }),
        order('paid', { channel: 'stripe', created: midnight - 13 * day }),
        order('paid', { channel: 'stripe', created: midnight - 6 * day - 1 }),
        order('paid', { channel: 'stripe', created: now }),
        order('paid', { channel: 'stripe', created: now + 1 }),
      ],
    },
  });
  const report = await dashboard(db, now);
  const month = revenueView(report, 30, 'USD');
  const week = revenueView(report, 7, 'USD');
  assert.equal(month.previous.net, 1993);
  assert.equal(month.totals.net, 2019);
  assert.equal(month.prior[0].day, '2028-01-02');
  assert.equal(month.days[0].day, '2028-02-01');
  assert.equal(week.previous.net, 26);
  assert.equal(week.totals.net, 1003);
  assert.equal(week.prior.at(-1).day, '2028-02-23');
  assert.equal(week.days.at(-2).day, '2028-02-29');
  assert.equal(week.days.at(-2).net, 0);
  assert.equal(revenueCSV(report, 30, 'USD').trimEnd().split('\r\n').length, 61);
});

test('invalid dashboard values, unsafe combined income and injected CSV fields are rejected', async (t) => {
  const { sql, db, project } = fixture(t);
  const { plan } = plansFixture(sql);
  project({ state: { orders: [order('paid', { channel: 'stripe' })] } });
  plan('ordinary');
  const report = await dashboard(db, now);
  assert.throws(() => revenueCSV(report, 28, 'USD'));
  assert.throws(() => revenueCSV(report, 7, '=SUM()'));
  report.plans[0].rewards = 991;
  assert.throws(() => revenueCSV(report, 7, 'USD'));
  report.plans[0].rewards = '=SUM()';
  assert.throws(() => revenueCSV(report, 7, 'USD'));
  report.rows[0].channel = '=private';
  assert.throws(() => revenueCSV(report, 7, 'USD'));
  sql.prepare('UPDATE merchant_plan_orders SET amount=?').run(Number.MAX_SAFE_INTEGER);
  await assert.rejects(dashboard(db, now), /Invalid dashboard value/);
});

test('expired term revenue is retained and only lifetime Pro triggers the referral', async (t) => {
  const { sql, db } = fixture(t);
  const { plan, refer } = plansFixture(sql);
  refer('invited');
  const prior = now - 31 * day;
  const id = plan('invited', 'paid', prior, 299);
  const term = 'pln_30d_' + 'b'.repeat(32);
  sql.prepare('UPDATE merchant_plan_orders SET id=?,updated=? WHERE id=?').run(term, prior, id);
  const view = async () => revenueView(await dashboard(db, now), 30, 'USD');
  assert.equal((await view()).previous.net, 299);
  sql.prepare("UPDATE merchant_plan_orders SET status='expired' WHERE id=?").run(term);
  plan('invited');
  const { totals, previous } = await view();
  assert.equal(previous.net, 299);
  assert.equal(previous.rewards, 0);
  assert.equal(totals.rewards, 198);
  assert.equal(totals.net, 792);
});
