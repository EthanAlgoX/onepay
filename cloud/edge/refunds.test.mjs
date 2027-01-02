import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { dto } from './api.mjs';
import { createBook } from './book.mjs';
import { refunds } from './refunds.mjs';

const origin = 'https://example.test';
const owner = 'a'.repeat(64);
const id = 'prj_' + 'b'.repeat(32);
const now = Date.parse('2028-02-01T12:00:00.000Z');
const request = (row, revision = 0) => ({
  orderId: row.id,
  remaining: row.remaining,
  reason: 'duplicate',
  revision,
  confirm: true,
});
const privateFields = /hidden-|customerId|checkout|prj_|nonce|rsv_|evt_|[a-f0-9]{64}/i;

function fixture(t, monthly = false) {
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
    stripe: true,
    ...(monthly && { billing: 'monthly' }),
  };
  sql
    .prepare('INSERT INTO projects(id,owner,name,offer,auth,created) VALUES(?,?,?,?,?,?)')
    .run(id, owner, 'hidden-merchant', JSON.stringify(offer), 'c'.repeat(64), now);
  const db = {
    prepare: (query) => ({
      bind: (...args) => ({
        first: () => sql.prepare(query).get(...args),
        run: () => ({ meta: sql.prepare(query).run(...args) }),
      }),
    }),
  };
  const row = () => sql.prepare('SELECT * FROM projects').get();
  const state = {};
  const ledger = createBook(dto(row()), state, origin, now);
  const save = () => sql.prepare('UPDATE projects SET state=?').run(JSON.stringify(state));
  const call = (data, tenant = owner, project = id) => refunds(db, origin, tenant, project, data);
  const pay = (channel = 'creem', pricing) => {
    const order = ledger.checkout(
      { channel, customerId: 'hidden-buyer' },
      'hidden-key-' + crypto.randomUUID(),
      pricing,
    );
    const token = order.checkoutUrl.split('/').at(-1);
    return ledger.page(token, 'pay', ledger.page(token).nonce).order;
  };
  return { ledger, sql, row, state, save, call, pay };
}

test('refund manager loads all paid and refunded history without exposing private order fields', async (t) => {
  const { call, row, sql, save, ledger, pay } = fixture(t);
  const first = pay('alipay', { linkId: 'hidden-link', couponId: 'hidden-code', discount: 398 });
  ledger.refund(first.id);
  for (let i = 0; i < 55; i++) pay(i % 2 ? 'stripe' : 'wechat');
  ledger.checkout({ channel: 'creem', customerId: 'hidden-pending' }, 'hidden-key');
  save();
  const before = row();
  sql.exec('PRAGMA query_only=ON');
  const result = await call();
  assert.equal(result.items.length, 56);
  const last = result.items.at(-1);
  assert.equal(last.orderId, first.id);
  assert.equal(last.status, 'refunded');
  assert.equal(last.amount, 1592);
  assert.equal(last.fee, 16);
  assert.equal(last.refund, null);
  assert.doesNotMatch(JSON.stringify(result), privateFields);
  assert.deepEqual(row(), before);
});

test('refund review is owner-bound and requires explicit fixed-choice input', async (t) => {
  const { call, pay, save, row } = fixture(t);
  assert.deepEqual((await call()).items, []);
  const sale = pay();
  const input = request(sale);
  save();
  const before = row();
  for (const body of [undefined, input]) {
    await assert.rejects(call(body, 'other'), { status: 404 });
    await assert.rejects(call(body, owner, id + '0'), { status: 404 });
  }
  for (const bad of [
    { confirm: false },
    { confirm: 1 },
    { reason: '' },
    { reason: 'untrusted' },
    { reason: 'constructor' },
    { amount: 1 },
    { mode: 'live' },
    { revision: null },
    { remaining: -1 },
    { remaining: 0.5 },
    { orderId: 'other' },
  ]) {
    await assert.rejects(call({ ...input, ...bad }), { status: 400 });
  }
  await assert.rejects(call({ ...input, orderId: 'ord_' + 'd'.repeat(32) }), { status: 404 });
  await assert.rejects(call({ ...input, remaining: 1 }), { status: 409, code: 'refund_changed' });
  await assert.rejects(call({ ...input, revision: 1 }), { status: 409, code: 'refund_changed' });
  assert.deepEqual(row(), before);
});

test('active holds prevent a refund and expired holds affect previews without a GET write', async (t) => {
  const { call, pay, save, ledger, row } = fixture(t);
  const sale = pay('alipay');
  ledger.reserve({ customerId: sale.customerId, taskId: 'hidden-task' });
  save();
  const before = row();
  const item = (await call()).items[0];
  assert.equal(item.reserved, 1);
  assert.equal(item.remaining, 3);
  const stale = { ...request(sale), remaining: 3 };
  await assert.rejects(call(stale), { code: 'active_reservation' });
  t.mock.timers.setTime(now + 300000);
  await assert.rejects(call(stale), { code: 'refund_changed' });
  const fresh = (await call()).items[0];
  assert.equal(fresh.reserved, 0);
  assert.equal(fresh.remaining, 4);
  assert.deepEqual(row(), before);
  assert.equal((await call(request(sale))).reclaimed, 4);
});

test('competing refunds post a single reversal and invalidate pending requests without mutating past batches', async (t) => {
  const { ledger, pay, save, state, call, row } = fixture(t);
  ledger.reconcile({ automatic: true, revision: 0, confirm: true });
  const sale = pay('stripe');
  ledger.settle(ledger.reserve({ customerId: sale.customerId, taskId: 'hidden-task' }).id, 'commit');
  const batch = state.batches[0];
  ledger.requestSettlement({
    currency: 'USD',
    amount: 5,
    batchId: batch.id,
    revision: 1,
    confirm: true,
  });
  state.webhooks = { active: true, events: [], dropped: 0, digest: 'hidden-secret' };
  save();
  const report = await call();
  assert.equal(report.pendingRequests, 1);
  assert.equal(report.automatic, true);
  assert.equal(report.items[0].salePosted, true);
  const input = { ...request(sale), remaining: 3 };
  const [one, two] = await Promise.all([call(input), call(input)]);
  assert.deepEqual(one, two);
  assert.equal(one.reclaimed, 3);
  assert.doesNotMatch(JSON.stringify(one), privateFields);
  await assert.rejects(call({ ...input, reason: 'customer' }), { code: 'refund_changed' });
  const after = row();
  assert.equal(after.revision, 1);
  const saved = JSON.parse(after.state);
  assert.equal(saved.batches.length, 2);
  assert.deepEqual(saved.batches[0], batch);
  assert.equal(saved.batches[1].totals.USD.fee, -5);
  assert.equal(saved.settlement.history[0].status, 'stale');
  assert.equal(saved.webhooks.events.filter((r) => r.event.type === 'order.refunded').length, 1);
  assert.doesNotMatch(JSON.stringify(saved.webhooks.events), /duplicate|reclaimed|refundInfo/);
  const book = createBook(dto(after), saved, origin);
  assert.equal(book.balance(sale.customerId).available, 0);
  assert.equal(book.fees().buckets.USD.due, 0);
  const snapshot = structuredClone(saved);
  assert.doesNotMatch(JSON.stringify(book.refund(sale.id)), /duplicate|reclaimed|refundInfo/);
  assert.deepEqual(saved, snapshot);
  const [item] = (await call()).items;
  assert.equal(item.refundPosted, true);
  assert.equal(item.refund.reason, 'duplicate');
  assert.equal(item.refund.reclaimed, 3);
});

test('a prior SDK refund cannot be annotated later and competing reasons cannot overwrite each other', async (t) => {
  const { call, pay, save, ledger } = fixture(t);
  const first = pay();
  ledger.refund(first.id);
  const second = pay();
  save();
  await assert.rejects(call(request(first)), { code: 'refund_changed' });
  const results = await Promise.allSettled(
    ['test', 'delivery'].map((reason) => call({ ...request(second), reason })),
  );
  const approved = results.filter((r) => r.status === 'fulfilled');
  assert.equal(approved.length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'refund_changed');
  const [recent, legacy] = (await call()).items;
  assert.equal(recent.refund.reason, approved[0].value.reason);
  assert.equal(legacy.refund, null);
});

test('monthly expiry invalidates old credit previews even without a revision change', async (t) => {
  const { call, pay, save } = fixture(t, true);
  const sale = pay('wechat');
  save();
  const [before] = (await call()).items;
  assert.equal(before.monthly, true);
  t.mock.timers.setTime(Date.parse(sale.periodEnd));
  await assert.rejects(call(request(sale)), { code: 'refund_changed' });
  const preview = await call();
  assert.equal(preview.items[0].remaining, 0);
  assert.equal(preview.revision, 0);
  assert.equal((await call({ ...request(sale), remaining: 0 })).reclaimed, 0);
});
