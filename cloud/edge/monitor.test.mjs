import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { monitor } from './monitor.mjs';

const now = Date.UTC(2027, 0, 2);
const minute = 60000;
const day = 24 * 60 * minute;
const order = (status, created = now, overrides = {}) => ({
  created,
  status,
  channel: 'alipay',
  customerId: 'customer-private',
  token: 'checkout-private',
  linkId: 'lnk_private',
  couponId: 'cpn_private',
  ...overrides,
});
const copies = (n, status = 'pending', created = now) =>
  Array.from({ length: n }, () => order(status, created));
function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const name of ['schema', 'ops-schema', 'plan-schema', 'store-schema'])
    sql.exec(readFileSync(new URL(name + '.sql', import.meta.url), 'utf8'));
  let next = 0;
  function project(orders = [], { enabled = 1, ...override } = {}) {
    const id = 'prj_' + (++next).toString(16).padStart(32, '0');
    sql
      .prepare(
        'INSERT INTO projects(id,owner,name,enabled,offer,auth,state,created) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        'owner-private',
        'name-private' + next,
        enabled,
        JSON.stringify({ free: 1, pack: 20, cny: 1990, usd: 499 }),
        'op_test_private' + next,
        JSON.stringify({
          projectId: id,
          orders,
          free: {},
          holds: [],
          paymentLinks: [{ token: 'token-private', secret: 'secret-private' }],
          ...override,
        }),
        now - day,
      );
    return id;
  }
  let reads = 0;
  const db = {
    prepare(query) {
      const prepared = sql.prepare(query);
      return {
        bind: (...args) => ({
          all() {
            reads++;
            return { results: prepared.all(...args) };
          },
          first: () => prepared.get(...args),
        }),
      };
    },
  };
  return { sql, db, project, reads: () => reads };
}

test('risk thresholds include both exact boundaries, exclude stale and future orders, and cover unpaged projects', async (t) => {
  const { sql, db, project, reads } = fixture(t);
  for (let i = 0; i < 12; i++) project(copies(9, 'cancelled'));
  const id = project([
    ...copies(3, 'pending'),
    ...copies(3, 'cancelled'),
    order('paid', now - 10 * minute),
    order('paid', now, { channel: 'wechat' }),
    order('refunded', now, { channel: 'creem' }),
    order('refunded', now, { customerId: 'other-private' }),
    order('paid', now + 1),
    order('paid', now - day - 1),
  ]);
  project([...copies(9), order('paid', now - 10 * minute - 1), order('paid', now + 1)]);
  project([...copies(8), order('paid', now, { channel: 'unknown' }), order('invalid')]);
  project(copies(15), { projectId: 'different' });
  sql.exec('PRAGMA query_only=ON');
  const result = await monitor(db, now);
  assert.equal(reads(), 1);
  assert.deepEqual(result.items, [
    {
      id,
      enabled: true,
      blocked: false,
      volume: 10,
      peak: 3,
      payments: 4,
      refunded: 2,
      flags: { burst: true, repeat: true, refunds: true },
    },
  ]);
  assert.equal(result.asOf, new Date(now).toISOString());
  assert.doesNotMatch(
    JSON.stringify(result),
    /private|customer|buyer|token|secret|owner|lnk_|cpn_|op_test_|checkout|merchant/i,
  );
});

test('repeat purchases are grouped by buyer and project; missing identities never merge into a false repeat', async (t) => {
  const { db, project } = fixture(t);
  project(copies(2, 'paid'));
  project(copies(2, 'paid'));
  project(Array.from({ length: 4 }, (_, n) => order('paid', now, { customerId: 'buyer-' + n })));
  project(Array.from({ length: 4 }, () => order('paid', now, { customerId: null })));
  project([
    ...copies(2, 'paid'),
    order('paid', now - 10 * minute - 1),
    order('cancelled'),
    order('pending'),
  ]);
  const id = project(copies(3, 'paid'));
  const report = await monitor(db, now);
  assert.deepEqual(
    report.items.map((row) => row.id),
    [id],
  );
  assert.deepEqual(report.items[0].flags, { burst: false, repeat: true, refunds: false });
});

test('refund rate uses paid plus refunded, a minimum sample and a rolling 24-hour order creation window', async (t) => {
  const { db, project } = fixture(t);
  const refunded = copies(2, 'refunded', now - day);
  const paid = copies(2, 'paid', now - day);
  project([...refunded, ...paid, order('paid', now - day)]);
  project([...refunded, order('paid', now - day)]);
  project([...refunded, order('paid', now - day), order('paid', now - day - 1)]);
  const id = project([...refunded, ...paid, order('cancelled'), order('pending')]);
  const report = await monitor(db, now);
  assert.deepEqual(
    report.items.map((row) => row.id),
    [id],
  );
  assert.deepEqual(report.items[0].flags, { burst: false, repeat: false, refunds: true });
  assert.equal(report.items[0].payments, 4);
  assert.equal(report.items[0].refunded, 2);
  assert.deepEqual((await monitor(db, now + 1)).items, []);
});

test('monitoring keeps both forms of paused project visible and never pauses a running project', async (t) => {
  const { db, project, sql } = fixture(t);
  assert.deepEqual((await monitor(db, now)).items, []);
  const paused = project(copies(10), { enabled: 0 });
  const blocked = project(copies(10), { operatorBlocked: true });
  const running = project(copies(10));
  const before = sql.prepare('SELECT * FROM projects').all();
  const report = await monitor(db, now);
  assert.deepEqual(
    report.items.map(({ id, enabled, blocked }) => [id, enabled, blocked]),
    [
      [running, true, false],
      [paused, false, false],
      [blocked, false, true],
    ],
  );
  assert.deepEqual(sql.prepare('SELECT * FROM projects').all(), before);
  assert.deepEqual((await monitor(db, now + 10 * minute + 1)).items, []);
});

test('invalid monitor rows never escape through project IDs or counts', async () => {
  const row = {
    id: 'prj_' + 'a'.repeat(32),
    enabled: 1,
    blocked: 0,
    volume: 10,
    peak: 0,
    payments: 0,
    refunded: 0,
  };
  for (const change of [
    { id: 'op_test_ABC' },
    { payments: -1 },
    { volume: Infinity },
    { refunded: 1 },
    { peak: '10' },
    { enabled: 2 },
  ]) {
    const db = {
      prepare: () => ({ bind: () => ({ all: () => ({ results: [{ ...row, ...change }] }) }) }),
    };
    await assert.rejects(monitor(db, now), /Invalid monitor row/);
  }
});

test('only an unexpired operator can read the monitor with no parameters and no cache', async (t) => {
  const { publicApi } = await import('./platform.mjs');
  const { db, project, sql, reads } = fixture(t);
  for (let n = 0; n < 12; n++) project();
  const id = project(copies(10, 'pending', Date.now()));
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const token = randomBytes(32).toString('hex');
  const operatorHash = hash(randomBytes(32));
  const cookie = '__Host-onepay-ops=' + token;
  sql
    .prepare('INSERT INTO operator_sessions(digest, principal, expires) VALUES(?,?,?)')
    .run(hash(token), hash('onepay-ops/' + operatorHash), Date.now() + 60000);
  const origin = 'https://onepay.example.test';
  const get = (path, session = '', method = 'GET') =>
    publicApi(
      new Request(origin + '/ops-api/' + path, {
        method,
        headers: { cookie: session, origin },
      }),
      db,
      'merchant-only',
      undefined,
      undefined,
      { operatorHash },
    );
  assert.equal((await get('monitor')).status, 401);
  assert.equal((await get('projects/' + id)).status, 401);
  assert.equal((await get('monitor?owner=mine', cookie)).status, 400);
  assert.ok([404, 405].includes((await get('monitor', cookie, 'POST')).status));
  assert.equal(reads(), 0);
  const response = await get('monitor', cookie);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  assert.equal((await response.json()).data.items[0].id, id);
  const projectReview = await get('projects/' + id, cookie);
  assert.equal(projectReview.status, 200);
  assert.match(projectReview.headers.get('cache-control'), /private, no-store/);
  const { data } = await projectReview.json();
  assert.equal(data.id, id);
  assert.doesNotMatch(
    JSON.stringify(data),
    /customer-private|token-private|secret-private|checkout-private|op_test_private|lnk_private|cpn_private/,
  );
  assert.equal((await get('projects/' + id + '?owner=mine', cookie)).status, 400);
  assert.equal((await get('projects/prj_' + 'f'.repeat(32), cookie)).status, 404);
  sql.exec('UPDATE operator_sessions SET expires=0');
  assert.equal((await get('monitor', cookie)).status, 401);
  assert.equal((await get('projects/' + id, cookie)).status, 401);
  assert.equal(reads(), 1);
});
