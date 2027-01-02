import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { dto } from './api.mjs';
import { createBook } from './book.mjs';
import { subscriptions } from './subscriptions.mjs';

const origin = 'https://example.test';
const owner = 'a'.repeat(64);
const id = 'prj_' + 'b'.repeat(32);
const now = Date.parse('2028-03-01T12:00:00.000Z');
const cancel = (order) => ({ action: 'cancel', orderId: order.id });

function fixture(t, monthly = true) {
  t.mock.timers.enable({ apis: ['Date'], now });
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'));
  const offer = {
    free: 0,
    pack: 4,
    cny: 1990,
    usd: 499,
    wechat: true,
    ...(monthly ? { billing: 'monthly' } : {}),
  };
  sql
    .prepare('INSERT INTO projects(id,owner,name,offer,auth,created) VALUES (?,?,?,?,?,?)')
    .run(id, owner, 'hidden-shop', JSON.stringify(offer), 'c'.repeat(64), now);
  const db = {
    prepare: (query) => ({
      bind: (...args) => ({
        first: () => sql.prepare(query).get(...args),
        run: () => ({ meta: sql.prepare(query).run(...args) }),
      }),
    }),
  };
  const snapshot = () => sql.prepare('SELECT * FROM projects').get();
  const save = (state) => sql.prepare('UPDATE projects SET state=?').run(JSON.stringify(state));
  const state = {};
  const book = (time = now) => createBook(dto(snapshot()), state, origin, time);
  const call = (data, tenant = owner, project = id) => subscriptions(db, origin, tenant, project, data);
  return { db, sql, state, save, book, snapshot, call };
}

function pay(book, customerId, channel = 'creem') {
  const order = book.checkout({ customerId, channel }, 'hidden-key-' + crypto.randomUUID());
  const token = order.checkoutUrl.split('/').at(-1);
  return book.page(token, 'pay', book.page(token).nonce).order;
}

test('the subscription list is an owner-only read on monthly project snapshots', async (t) => {
  const { call, sql, snapshot, save } = fixture(t);
  const before = snapshot();
  sql.exec('PRAGMA query_only=ON');
  assert.deepEqual((await call()).items, []);
  assert.deepEqual(snapshot(), before);
  sql.exec('PRAGMA query_only=OFF');
  for (const data of [undefined, cancel({ id: 'ord_' + '0'.repeat(32) })]) {
    await assert.rejects(call(data, 'other'), { status: 404 });
    await assert.rejects(call(data, owner, id + '0'), { status: 404 });
  }
  save({ projectId: 'prj_other', orders: [], holds: [], free: {} });
  await assert.rejects(call(), { status: 404 });
  await assert.rejects(call(cancel({ id: 'ord_' + '0'.repeat(32) })), { status: 404 });
});

test('packs do not expose subscription controls or accept a cancellation', async (t) => {
  const { call, book, save, state } = fixture(t, false);
  const order = pay(book(), 'hidden-buyer');
  save(state);
  await assert.rejects(call(), { status: 404 });
  await assert.rejects(call(cancel(order)), { status: 404 });
});

test('list shows only the latest paid term per buyer across all channels, with strict date boundaries', async (t) => {
  const { call, book, sql, save, state, snapshot } = fixture(t);
  const old = book(Date.parse('2028-01-31T12:00:00Z'));
  const replaced = pay(old, 'hidden-renewed');
  pay(old, 'hidden-refunded');
  const expires = pay(book(Date.parse('2028-02-01T12:00:00Z')), 'hidden-expired');
  const soon = pay(book(Date.parse('2028-02-08T12:00:00Z')), 'hidden-soon', 'alipay');
  const later = pay(book(Date.parse('2028-02-08T12:00:00.001Z')), 'hidden-later', 'wechat');
  const live = book();
  const renewed = pay(live, 'hidden-renewed');
  live.settle(live.reserve({ customerId: 'hidden-renewed', taskId: 'hidden-task' }).id, 'commit');
  const refunded = pay(live, 'hidden-refunded');
  live.refund(refunded.id);
  const pending = live.checkout({ customerId: 'hidden-pending', channel: 'wechat' }, 'hidden-key');
  live.cancelSubscription('hidden-soon', soon.id);
  save(state);
  const before = snapshot();
  sql.exec('PRAGMA query_only=ON');
  const report = await call();
  assert.deepEqual(snapshot(), before);
  assert.equal(report.asOf, new Date(now).toISOString());
  assert.deepEqual(
    report.items.map((r) => [r.orderId, r.channel, r.status, r.remaining, r.expiring]),
    [
      [soon.id, 'alipay', 'cancelled', 4, true],
      [later.id, 'wechat', 'active', 4, false],
      [renewed.id, 'creem', 'active', 3, false],
      [refunded.id, 'creem', 'refunded', 0, false],
      [expires.id, 'creem', 'expired', 0, false],
    ],
  );
  assert.equal(report.items[0].periodEnd, soon.periodEnd);
  assert.equal(report.items[1].periodStart, later.periodStart);
  assert.doesNotMatch(JSON.stringify(report), /hidden-|checkout|customer|prj_|rsv_|[a-f0-9]{64}/i);
  sql.exec('PRAGMA query_only=OFF');
  for (const order of [pending, refunded, replaced, expires]) {
    await assert.rejects(call(cancel(order)), { status: 409, code: 'subscription_inactive' });
  }
  assert.deepEqual(snapshot(), before);
});

test('view releases a stale hold in memory without mutating the stored balance or revision', async (t) => {
  const { call, book, save, state, snapshot } = fixture(t);
  const ledger = book(now - 300000);
  pay(ledger, 'hidden-buyer');
  ledger.reserve({ customerId: 'hidden-buyer', taskId: 'hidden-task' });
  assert.equal(state.orders[0].remaining, 3);
  save(state);
  const before = snapshot();
  assert.equal((await call()).items[0].remaining, 4);
  assert.deepEqual(snapshot(), before);
});

test('merchant list covers buyers omitted from the 50 most recent console orders', async (t) => {
  const { call, book, save, state } = fixture(t);
  const ledger = book();
  for (let i = 0; i < 65; i++) pay(ledger, 'hidden-buyer-' + i);
  save(state);
  assert.equal((await call()).items.length, 65);
});

test('concurrent term cancellations preserve credits and enqueue exactly one event with the CAS update', async (t) => {
  const { call, book, save, state, snapshot } = fixture(t);
  const ledger = book();
  const order = pay(ledger, 'hidden-buyer');
  const other = pay(ledger, 'hidden-other');
  state.webhooks = { active: true, events: [], dropped: 0, digest: 'hidden-secret' };
  save(state);
  const reports = await Promise.all([call(cancel(order)), call(cancel(order))]);
  for (const report of reports) {
    assert.equal(report.items.find((item) => item.orderId === order.id).status, 'cancelled');
    assert.equal(report.items.find((item) => item.orderId === other.id).status, 'active');
    assert.doesNotMatch(JSON.stringify(report), /hidden-|checkout|nonce|prj_|evt_/);
  }
  const row = snapshot();
  assert.equal(row.revision, 1);
  const saved = JSON.parse(row.state);
  assert.equal(saved.webhooks.events.length, 1);
  const event = saved.webhooks.events[0].event;
  assert.equal(event.type, 'subscription.cancelled');
  assert.equal(event.data.orderId, order.id);
  const after = createBook(dto(row), saved, origin);
  assert.equal(after.balance('hidden-buyer').available, 4);
  assert.deepEqual(after.report(), ledger.report());
  assert.throws(() => pay(after, 'hidden-buyer'), { code: 'subscription_active' });
  t.mock.timers.setTime(Date.parse(order.periodEnd));
  const expired = await call();
  assert.ok(
    expired.items.every((item) => item.status === 'expired' && !item.remaining && !item.expiring),
  );
  assert.deepEqual(snapshot(), row);
});

test('cancellation rejects injected customer IDs, unowned orders and malformed payloads without writes', async (t) => {
  const { call, book, save, state, snapshot } = fixture(t);
  const order = pay(book(), 'hidden-buyer');
  save(state);
  const before = snapshot();
  await assert.rejects(call(cancel(order), 'other'), { status: 404 });
  await assert.rejects(call(cancel({ id: 'ord_' + '9'.repeat(32) })), { status: 404 });
  for (const data of [
    null,
    [],
    {},
    { action: 'renew', orderId: order.id },
    { action: 'cancel', orderId: [order.id] },
    { action: 'cancel', orderId: '=FORMULA' },
    { ...cancel(order), customerId: 'hidden-buyer' },
  ]) {
    await assert.rejects(call(data), { status: 400 });
  }
  assert.deepEqual(snapshot(), before);
  state.orders[0].id = '=FORMULA';
  save(state);
  await assert.rejects(call(), /Invalid subscription snapshot/);
});
