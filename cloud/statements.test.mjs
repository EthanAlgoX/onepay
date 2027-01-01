import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openLedger, defaults } from './ledger.mjs';
import { createBook } from './edge/book.mjs';

const origin = 'https://example.test';
const cfg = { file: ':memory:', origin, apiKey: 'op_test_' + randomBytes(32).toString('hex') };
function buy(l, p, channel, key) {
  const order = l.checkout(p, { channel, customerId: 'anonymous' }, key);
  const token = order.checkoutUrl.split('/').pop();
  return l.page(token, 'pay', l.page(token).nonce).order;
}
function close(l, p, revision = l.statements.report(p, true).revision) {
  return l.transact(() => l.statements.close(p, revision));
}
test('statements persist, preserve original fees, reject stale snapshots and isolate projects', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'onepay-report-'));
  const options = { ...cfg, file: join(dir, 'db.sqlite') };
  let l = openLedger(options);
  t.after(() => {
    l.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { project: p } = l.provision({ ...defaults, feeBps: 250 });
  const second = l.project('prj_default');
  assert.throws(() => close(l, p), { status: 409 });
  const purchase = buy(l, p, 'creem', 'first');
  const stale = l.statements.report(p, true).revision;
  const cny = buy(l, p, 'alipay', 'second');
  assert.throws(() => close(l, p, stale), { status: 409 });
  const batch = close(l, p);
  assert.equal(batch.totals.CNY.fee, 50);
  assert.equal(batch.totals.USD.fee, 12);
  assert.equal(batch.totals.USD.net, 487);
  const original = l.statements.csv(p, batch.id);
  assert.ok(!original.includes('anonymous'));
  assert.throws(() => l.statements.csv(second, batch.id), { status: 404 });
  assert.deepEqual(l.statements.report(second).batches, []);
  l.close();
  l = openLedger(options);
  assert.equal(l.statements.report(p, true).revision, null);
  l.refund(p, purchase.id);
  l.refund(p, purchase.id);
  const next = close(l, p);
  assert.deepEqual(next.totals.USD, {
    sales: 0,
    refunds: 1,
    gross: 0,
    reversed: 499,
    fee: -12,
    net: -487,
  });
  assert.equal(l.statements.csv(p, batch.id), original);
  assert.ok(!l.statements.csv(p, next.id).includes(cny.id));
  assert.equal(l.statements.report(p).batches[1].id, batch.id);
});
test('D1 and SQLite agree for early refunds, half-cent rounding, and pending checkouts', (t) => {
  const l = openLedger(cfg);
  t.after(() => l.close());
  const { project: p } = l.provision({ ...defaults, offer: { ...defaults.offer, usd: 50 } });
  const b = createBook(p, {}, origin);
  const data = { channel: 'creem', customerId: 'anonymous' };
  for (const k of ['a', 'b', 'unpaid']) {
    const a = l.checkout(p, data, k),
      d = b.checkout(data, k);
    if (k === 'unpaid') continue;
    for (const [ledger, order] of [
      [l, a],
      [b, d],
    ]) {
      const token = order.checkoutUrl.split('/').pop();
      ledger.page(token, 'pay', ledger.page(token).nonce);
      if (k === 'b') ledger === l ? l.refund(p, order.id) : b.refund(order.id);
    }
  }
  assert.deepEqual(b.report(), l.statements.report(p));
  const totals = b.closeStatement().totals;
  assert.deepEqual(totals, close(l, p).totals);
  assert.deepEqual(totals.USD, { sales: 2, refunds: 1, gross: 100, reversed: 50, fee: 1, net: 49 });
  assert.deepEqual(b.report().pending, l.statements.report(p).pending);
});
test('statement batches roll back atomically on an interrupted write', (t) => {
  const l = openLedger(cfg);
  t.after(() => l.close());
  const p = l.project('prj_default');
  buy(l, p, 'alipay', 'sale-1');
  const before = l.statements.report(p, true);
  assert.throws(
    () =>
      l.transact(() => {
        l.statements.close(p, before.revision);
        throw Error('interrupted');
      }),
    /interrupted/,
  );
  assert.deepEqual(l.statements.report(p, true), before);
  close(l, p, before.revision);
  assert.throws(() => close(l, p, before.revision), { status: 409 });
});
