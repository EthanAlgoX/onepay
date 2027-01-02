import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { diagnose } from './diagnostics.mjs';
import { createBook } from './book.mjs';

const owner = 'a'.repeat(64);
const id = 'prj_' + 'c'.repeat(32);
const auth = '8'.repeat(64);
const origin = 'https://example.test';
const offer = { free: 3, pack: 20, cny: 1990, usd: 499 };
const snapshot = { projectId: id, orders: [], free: {}, holds: [] };
const status = (report, id) => report.checks.find((c) => c.id === id)?.status;

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const name of ['schema', 'store-schema'])
    sql.exec(readFileSync(new URL(name + '.sql', import.meta.url), 'utf8'));
  sql
    .prepare('INSERT INTO projects(id,owner,name,offer,auth,created) VALUES (?,?,?,?,?,?)')
    .run(id, owner, 'private-project', JSON.stringify(offer), auth, Date.now());
  const db = {
    prepare: (query) => ({
      bind: (...args) => ({ first: () => sql.prepare(query).get(...args) }),
    }),
  };
  const update = (state, price = offer) =>
    sql
      .prepare('UPDATE projects SET state=?, offer=?')
      .run(JSON.stringify(state), JSON.stringify(price));
  const read = async () => {
    const before = sql.prepare('SELECT * FROM projects').get();
    sql.exec('PRAGMA query_only=ON');
    let report;
    try {
      report = await diagnose(db, origin, owner, id);
    } finally {
      sql.exec('PRAGMA query_only=OFF');
    }
    assert.deepEqual(sql.prepare('SELECT * FROM projects').get(), before);
    assert.equal(report.scope, 'isolated');
    assert.equal(report.mode, 'test');
    assert.equal(report.productionReady, false);
    assert.ok(report.blockers.length);
    assert.doesNotMatch(
      JSON.stringify(report),
      /private-|op_hook_|op_test_|creem_test_|prj_|ord_|rsv_|evt_|\/checkout\/|[0-9a-f]{64}/,
    );
    return report;
  };
  return { sql, db, update, read };
}

test('diagnostics isolate a fresh project and always block production even after every simulation passes', async (t) => {
  const { db, read } = fixture(t);
  await assert.rejects(diagnose(db, origin, 'other', id), { status: 404 });
  await assert.rejects(diagnose(db, origin, owner, id + '0'), { status: 404 });
  const report = await read();
  assert.equal(report.testReady, true);
  for (const name of ['project', 'auth', 'alipay', 'creem', 'statement'])
    assert.equal(status(report, name), 'passed');
  assert.equal(status(report, 'wechat'), undefined);
  for (const name of ['store', 'webhooks']) assert.equal(status(report, name), 'skipped');
});

test('monthly projects exercise all three channels, automatic statements and zero-fee refunds', async (t) => {
  const { update, read } = fixture(t);
  update(
    { ...snapshot, feeBps: 0, settlement: { automatic: true, revision: 1, requests: {}, history: [] } },
    { free: 0, pack: 1, cny: 1, usd: 1, billing: 'monthly', wechat: true },
  );
  const report = await read();
  assert.equal(report.testReady, true);
  for (const name of ['alipay', 'wechat', 'creem']) assert.equal(status(report, name), 'passed');
  assert.equal(status(report, 'store'), 'skipped');
  assert.match(JSON.stringify(report), /自动对账/);
});

test('expired reservations, undelivered events and unposted orders stay untouched and identifiers stay private', async (t) => {
  const { read, update } = fixture(t);
  const state = {};
  const project = {
    id,
    offer,
    name: 'private-project',
    feeBps: 100,
    channels: ['alipay', 'creem'],
    enabled: true,
    mode: 'test',
  };
  const book = createBook(project, state, origin, 1);
  const buyer = { customerId: 'private-buyer' };
  book.reserve({ ...buyer, taskId: 'private-job' });
  const order = book.checkout({ ...buyer, channel: 'creem' }, 'private-checkout');
  const { token, nonce } = book.page(order.checkoutUrl.split('/').at(-1));
  book.page(token, 'pay', nonce);
  state.webhooks = {
    active: true,
    events: [{ status: 'queued', event: { id: 'evt_private', data: { token: 'op_hook_private' } } }],
  };
  update(state);
  const report = await read();
  assert.equal(report.testReady, true);
  assert.equal(status(report, 'statement'), 'warning');
  assert.equal(status(report, 'webhooks'), 'warning');
  state.webhooks.events[0].status = 'delivered';
  update(state);
  assert.equal(status(await read(), 'webhooks'), 'passed');
  state.webhooks.dropped = 2;
  state.webhooks.events[0].status = 'failed';
  update(state);
  assert.match(JSON.stringify(await read()), /失败 1 条，丢弃 2 条/);
});

test('store checks inspect only an owner-matched snapshot without contacting Creem', async (t) => {
  const { sql, read } = fixture(t);
  sql
    .prepare('INSERT INTO merchant_stores VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(
      id,
      'private-store',
      'other',
      'creem',
      'private-hash',
      'private-product',
      'private-label',
      'private-name',
      499,
      'approved',
      1,
      1,
    );
  assert.equal(status(await read(), 'store'), 'skipped');
  sql.prepare('UPDATE merchant_stores SET owner=?').run(owner);
  assert.equal(status(await read(), 'store'), 'passed');
  sql.exec("UPDATE merchant_stores SET source='demo'");
  assert.equal(status(await read(), 'store'), 'skipped');
  sql.exec("UPDATE merchant_stores SET source='creem', amount=500");
  assert.equal(status(await read(), 'store'), 'warning');
  for (const value of ['suspended', 'pending', 'rejected']) {
    sql.prepare('UPDATE merchant_stores SET amount=499, status=?').run(value);
    assert.equal(status(await read(), 'store'), 'warning');
  }
});

test('paused projects skip simulations and malformed quotes, auth records or mismatched ledgers fail closed', async (t) => {
  const { sql, update, read } = fixture(t);
  sql.exec('UPDATE projects SET enabled=0');
  let report = await read();
  assert.equal(report.testReady, false);
  assert.equal(status(report, 'creem'), 'skipped');
  sql.exec('UPDATE projects SET enabled=1');
  update({ ...snapshot, operatorBlocked: true });
  report = await read();
  assert.equal(report.testReady, false);
  assert.match(JSON.stringify(report), /平台已暂停/);
  update({ ...snapshot, projectId: 'private-other' });
  assert.equal((await read()).testReady, false);
  update(snapshot, { ...offer, billing: 'private-invalid' });
  assert.equal((await read()).testReady, false);
  update(snapshot, { ...offer, usd: 0 });
  assert.equal((await read()).testReady, false);
  update(snapshot);
  sql.exec("UPDATE projects SET auth='private-invalid'");
  report = await read();
  assert.equal(report.testReady, false);
  assert.equal(status(report, 'auth'), 'failed');
});
