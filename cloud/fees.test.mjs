import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDirect } from './direct.mjs';
import { createFees } from './fees.mjs';
import { defaults, openLedger } from './ledger.mjs';

const origin = 'https://example.test';
const project = 'prj_default';
const merchant = { mode: 'test', productId: 'prod_mine' };
const standard = [project, merchant];
const live = [project, { ...merchant, mode: 'live' }];
const none = { sales: 0, refunds: 0, gross: 0, reversed: 0, fee: 0 };
const uid = () => randomBytes(16).toString('hex');
function open(file = ':memory:') {
  const ledger = openLedger({ origin, file, apiKey: 'op_test_' + uid() + uid() });
  createDirect(ledger, { origin, merchants: [] });
  return ledger;
}
function order(ledger, amount, key = standard, status = 'paid', proof = true) {
  const [tenant, { mode, productId }] = key;
  const id = 'dir_' + uid();
  ledger.db
    .prepare(
      `INSERT INTO direct_orders
    (id,project,mode,product,customer,idem,amount,created,checkout,receipt,status)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      id,
      tenant,
      mode,
      productId,
      'buyer-private-' + uid(),
      uid(),
      amount,
      Date.now(),
      'ch_' + uid(),
      proof ? 'ord_' + uid() : null,
      status,
    );
  return id;
}
function setup(t, ledger = open()) {
  t.after(() => ledger.close());
  let time = Date.UTC(2026, 0, 1);
  const fees = createFees(ledger, { now: () => time++ });
  const report = (key = standard) => fees.report(...key);
  const issue = (key = standard, revision = report(key).revision) =>
    ledger.transact(() => fees.issue(...key, revision));
  const collect = (id, ref, key = standard) => ledger.transact(() => fees.collect(...key, id, ref));
  const refund = (id) =>
    ledger.db.prepare("UPDATE direct_orders SET status='refunded' WHERE id=?").run(id);
  const rate = (bps) =>
    ledger.db
      .prepare(
        "UPDATE projects SET settings=json_set(settings,'$.feeBps',CAST(? AS INTEGER)) WHERE id=?",
      )
      .run(bps, project);
  return { ledger, fees, report, issue, collect, refund, rate };
}

test('fees: only verified sales, per-order rounding, stale preview and test receipt replay', (t) => {
  const { ledger, fees, report, issue, collect, rate } = setup(t);
  for (const status of ['pending', 'creating', 'cancelled', 'refunded'])
    order(ledger, 500, standard, status);
  order(ledger, 500, standard, 'paid', false);
  assert.deepEqual(report(), { pending: none, credit: 0, revision: null, invoices: [] });
  assert.throws(() => issue(), { status: 409 });
  order(ledger, 50);
  const stale = report().revision;
  order(ledger, 50);
  assert.throws(() => issue(standard, stale), { status: 409 });
  const { pending, revision } = report();
  assert.deepEqual(pending, { ...none, sales: 2, gross: 100, fee: 2 });
  rate(101);
  assert.throws(() => issue(standard, revision), { status: 409 }); // even if rounding hides the change
  const row = issue();
  assert.match(row.id, /^fee_[a-f0-9]{32}$/);
  assert.equal(row.status, 'open');
  assert.equal(row.amount, 2);
  assert.throws(() => issue(standard, revision), { status: 409 });
  assert.equal(report().revision, null);
  assert.throws(() => collect(row.id, 'test-123'), { status: 400 });
  assert.throws(() => collect(row.id, null), { status: 400 });
  const paid = collect(row.id);
  assert.ok(paid.paidAt);
  assert.equal(paid.status, 'paid');
  assert.deepEqual(collect(row.id), paid);
  assert.deepEqual(report().invoices, [paid]);
  assert.doesNotMatch(fees.csv(...standard, row.id), /buyer-private|ch_|ord_/);
});

test('fees: reverse the original fee once and carry credit over future invoices only', (t) => {
  const { ledger, fees, report, issue, collect, refund, rate } = setup(t);
  const id = order(ledger, 999);
  const first = issue();
  assert.equal(first.amount, 10);
  const original = fees.csv(...standard, first.id);
  rate(200);
  refund(id);
  order(ledger, 100);
  assert.deepEqual(report().pending, { sales: 1, refunds: 1, gross: 100, reversed: 999, fee: -8 });
  const reversal = issue();
  assert.equal(reversal.status, 'credited');
  assert.equal(reversal.amount, 0);
  assert.equal(report().credit, 8);
  assert.deepEqual(report().pending, none);
  assert.throws(() => collect(reversal.id), { status: 409 });
  const rows = fees
    .csv(...standard, reversal.id)
    .trim()
    .split('\r\n')
    .slice(1)
    .map((row) => row.split(','));
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.find((row) => row[4] === id).slice(5, 9), ['refund', '-999', '100', '-10']);
  assert.equal(
    rows.reduce((n, row) => n + Number(row[8]), 0),
    reversal.fee,
  );
  assert.deepEqual(rows[0].slice(9), ['0', '8', '0']);
  assert.deepEqual(rows[1].slice(9), ['', '', '']);
  assert.equal(fees.csv(...standard, first.id), original);
  assert.deepEqual(report().invoices[1], first);
  order(ledger, 200);
  assert.equal(issue().amount, 0);
  assert.equal(report().credit, 4);
  order(ledger, 300);
  const latest = issue();
  assert.equal(latest.fee, 6);
  assert.equal(latest.amount, 2);
  assert.equal(report().credit, 0);
  assert.equal(collect(first.id).amount, 10);
});

test('fees: isolate projects, modes and products; unique live references, no raw reference in storage', (t) => {
  const { ledger, fees, report, issue, collect, refund } = setup(t);
  const other = [ledger.provision(defaults).project.id, live[1]];
  const replacement = [project, { mode: 'live', productId: 'prod_other' }];
  const original = order(ledger, 1000, live);
  for (const key of [other, replacement, standard]) order(ledger, 100, key);
  const preview = report(live);
  assert.equal(preview.pending.gross, 1000);
  const row = issue(live);
  for (const key of [other, replacement, standard, [project, null]]) {
    assert.equal(report(key).invoices.length, 0);
    assert.throws(() => issue(key, preview.revision), { status: key[1] ? 409 : 404 });
    assert.throws(() => fees.csv(...key, row.id), { status: 404 });
    assert.throws(() => collect(row.id, 'bank-123', key), { status: 404 });
  }
  for (const ref of [
    undefined,
    '',
    'bad',
    'a'.repeat(81),
    'bank-123\n',
    'given name',
    'op_test_private',
    'creem_private',
    123456,
  ]) {
    assert.throws(() => collect(row.id, ref, live), { status: 400 });
  }
  const paid = collect(row.id, 'Bank-123', live);
  assert.deepEqual(collect(row.id, 'bank-123', live), paid);
  assert.throws(() => collect(row.id, 'bank-456', live), { status: 409 });
  const next = issue(other);
  assert.throws(() => collect(next.id, 'BANK-123', other), { status: 409 });
  assert.equal(report(other).invoices[0].status, 'open');
  assert.equal(collect(next.id, 'BANK-456', other).status, 'paid');
  assert.doesNotMatch(
    JSON.stringify(ledger.db.prepare('SELECT * FROM fee_invoices').all()) +
      JSON.stringify(report(live)) +
      fees.csv(...live, row.id),
    /bank-/i,
  );
  refund(original);
  issue(live);
  assert.equal(report(live).credit, 10);
  for (const key of [other, replacement, standard]) assert.equal(report(key).credit, 0);
});

test('fees: upgrade existing ledger, roll back interrupted writes, persist across restarts', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'onepay-fees-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const file = join(tmp, 'ledger.sqlite');
  const old = open(file);
  const orderId = order(old, 499, live);
  old.close();
  const ledger = open(file);
  const fees = createFees(ledger);
  const revision = fees.report(...live).revision;
  assert.throws(
    () =>
      ledger.transact(() => {
        fees.issue(...live, revision);
        throw Error('interrupted');
      }),
    /interrupted/,
  );
  assert.equal(fees.report(...live).revision, revision);
  const row = ledger.transact(() => fees.issue(...live, revision));
  assert.throws(
    () =>
      ledger.transact(() => {
        fees.collect(...live, row.id, 'bank-123');
        throw Error('interrupted');
      }),
    /interrupted/,
  );
  assert.equal(fees.report(...live).invoices[0].status, 'open');
  const paid = ledger.transact(() => fees.collect(...live, row.id, 'bank-456'));
  ledger.db.prepare("UPDATE direct_orders SET status='refunded' WHERE id=?").run(orderId);
  ledger.transact(() => fees.issue(...live, fees.report(...live).revision));
  ledger.close();
  const { report, issue, collect, ledger: reopened } = setup(t, open(file));
  assert.equal(report(live).credit, 5);
  assert.deepEqual(report(live).invoices[1], paid);
  assert.deepEqual(collect(row.id, 'bank-456', live), paid);
  order(reopened, 1000, live);
  const next = issue(live);
  assert.equal(next.amount, 5);
  assert.throws(() => collect(next.id, 'BANK-456', live), { status: 409 });
});

test('fees: keep all open invoices plus the 20 most recent settled, including zero fees', (t) => {
  const { ledger, fees, report, issue, rate } = setup(t);
  order(ledger, 499);
  const open = issue();
  rate(0);
  const closed = Array.from({ length: 23 }, () => {
    order(ledger, 499);
    return issue();
  });
  assert.equal(closed[0].status, 'credited');
  assert.deepEqual(report().invoices, [...closed.slice(-20).reverse(), open]);
  assert.match(fees.csv(...standard, closed[0].id), /,sale,499,0,0,/);
});
