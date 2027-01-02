import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { movements, makeBatch, sealOrders, statementCSV } from '../settlements.mjs';
import {
  reconciliation,
  reconcileSnapshot,
  reportCSV,
  compareStatement,
  maxFileSize,
} from './reconciliation.mjs';

const now = Date.UTC(2028, 4, 7, 12);
const order = (n, more = {}) => ({
  id: 'ord_' + n.toString(16).padStart(32, '0'),
  amount: 1990,
  channel: 'alipay',
  status: 'paid',
  bps: 100,
  token: 'private-url',
  customerId: 'private-customer',
  ...more,
});
function close(state) {
  const { rows, totals } = movements(state.orders);
  const batch = makeBatch(totals, now + state.batches.length);
  sealOrders(state.orders, batch.id);
  state.batches.push(batch);
  return { batch, csv: statementCSV(batch, rows) };
}

test('merchant reconciliation reads only the owner snapshot without changing its state or exposing buyer or project data', async (t) => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const id = 'prj_' + 'e'.repeat(32);
  const db = {
    prepare: (query) => ({ bind: (...args) => ({ first: () => sql.prepare(query).get(...args) }) }),
  };
  sql
    .prepare('INSERT INTO projects(id,owner,name,auth,offer,created) VALUES(?,?,?,?,?,?)')
    .run(id, 'owner', 'private-name', 'private-key', '{}', now);
  const read = (owner = 'owner') => reconciliation(db, 'https://example.test', owner, id);
  assert.deepEqual((await read()).rows, []);
  const state = {
    projectId: id,
    orders: [order(1)],
    batches: [],
    holds: [{ expires: 0, status: 'reserved' }],
  };
  close(state);
  const write = (state) =>
    sql.prepare('UPDATE projects SET state=? WHERE id=?').run(JSON.stringify(state), id);
  write(state);
  const snapshot = () => sql.prepare('SELECT * FROM projects').get();
  const before = snapshot();
  await assert.rejects(read('stranger'), { status: 404 });
  const report = await read();
  assert.equal(report.batchCount, 1);
  assert.deepEqual(snapshot(), before);
  assert.doesNotMatch(JSON.stringify(report) + reportCSV(report), /private|prj_|token|customerId|hold/);
  write({ ...state, projectId: 'foreign' });
  await assert.rejects(read(), { status: 404 });
});

test('cross-batch reversals, unposted movements and all channels reconcile at checkout rates after discounts', () => {
  const state = {
    orders: [
      order(1, { channel: 'creem', amount: 499 }),
      order(2, { channel: 'wechat', amount: 1592, listAmount: 1990 }),
      order(3, { channel: 'stripe', amount: 50 }),
      order(4, { status: 'cancelled' }),
      order(5, { status: 'pending' }),
    ],
    batches: [],
  };
  const first = close(state);
  state.orders[0].status = 'refunded';
  const open = reconcileSnapshot(state);
  assert.deepEqual(open.issues, []);
  assert.deepEqual(open.pending.USD, {
    sales: 0,
    refunds: 1,
    gross: 0,
    reversed: 499,
    fee: -5,
    net: -494,
  });
  const second = close(state);
  state.orders.push(order(6, { amount: 1200, status: 'refunded' }));
  const result = reconcileSnapshot(state);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.pending.CNY, {
    sales: 1,
    refunds: 1,
    gross: 1200,
    reversed: 1200,
    fee: 0,
    net: 0,
  });
  assert.deepEqual(result.posted.USD, {
    sales: 2,
    refunds: 1,
    gross: 549,
    reversed: 499,
    fee: 1,
    net: 49,
  });
  assert.deepEqual(result.posted.CNY, {
    sales: 1,
    refunds: 0,
    gross: 1592,
    reversed: 0,
    fee: 16,
    net: 1576,
  });
  const csv = reportCSV(result);
  assert.match(csv, /,refund,USD,-499,-5,-494,/);
  assert.match(csv, /,pending,,,ord_[a-f0-9]{32},refund,CNY,-1200,-12,-1188,/);
  assert.equal(result.rows.length, 6);
  assert.deepEqual(compareStatement(result, first.csv), {
    matched: 3,
    batchId: first.batch.id,
    issues: [],
  });
  assert.deepEqual(compareStatement(result, second.csv), {
    matched: 1,
    batchId: second.batch.id,
    issues: [],
  });
  const third = close(state);
  assert.deepEqual(compareStatement(reconcileSnapshot(state), third.csv), {
    matched: 2,
    batchId: third.batch.id,
    issues: [],
  });
});

test('all batches contribute, even when an old entry outside the most recent 20 was changed', () => {
  const state = { orders: [], batches: [] };
  for (let i = 0; i < 26; i++) {
    state.orders.push(order(i));
    close(state);
  }
  const oldest = state.batches[0];
  oldest.totals.CNY.fee++;
  oldest.totals.CNY.gross = '=DANGEROUS';
  const result = reconcileSnapshot(state);
  assert.equal(result.batchCount, 26);
  assert.equal(result.posted.CNY.sales, 26);
  assert.deepEqual(result.issues, [
    {
      code: 'total_mismatch',
      batchId: oldest.id,
      currency: 'CNY',
      field: 'gross',
      expected: 1990,
      recorded: null,
    },
    {
      code: 'total_mismatch',
      batchId: oldest.id,
      currency: 'CNY',
      field: 'fee',
      expected: 20,
      recorded: 21,
    },
  ]);
  const csv = reportCSV(result);
  assert.doesNotMatch(csv, /DANGEROUS/);
  assert.match(csv, /,total_mismatch,fee,20,21/);
  assert.ok(
    csv
      .trimEnd()
      .split('\r\n')
      .every((line) => line.split(',').length === 14),
  );
});

test('duplicate and orphan references remain visible as issues and do not inflate pending volume', () => {
  const state = { orders: [order(1)], batches: [] };
  const { batch } = close(state);
  state.orders[0].status = 'refunded';
  close(state);
  state.batches.reverse();
  state.batches.push(batch);
  state.orders.push(
    order(1),
    order(2, { saleBatch: 'stl_' + 'b'.repeat(32) }),
    order(3, { status: 'cancelled', saleBatch: batch.id }),
  );
  const result = reconcileSnapshot(state);
  assert.deepEqual(result.issues.map((i) => i.code).sort(), [
    'duplicate_batch',
    'duplicate_order',
    'missing_batch',
    'refund_before_sale',
    'unexpected_entry',
  ]);
  assert.equal(result.pending.CNY.sales, 0);
  assert.equal(result.posted.CNY.sales, 1);
  assert.match(reportCSV(result), /,unmatched,stl_/);
  state.orders.length = 0;
  assert.ok(reconcileSnapshot(state).issues.some((i) => i.code === 'empty_batch'));
});

test('a local statement comparison ignores line order and detects missing, extra, duplicate and changed rows', () => {
  const state = { orders: [order(1), order(2)], batches: [] };
  const { csv } = close(state);
  const report = reconcileSnapshot(state);
  const [header, one, two] = csv.trimEnd().split('\r\n');
  const compare = (lines) => compareStatement(report, [header, ...lines].join('\n'));
  assert.equal(compare([two, one]).matched, 2);
  const extra = one.replace(order(1).id, order(3).id);
  const output = compare([one, extra, one]);
  assert.equal(output.matched, 1);
  assert.deepEqual(
    output.issues.map((i) => i.code),
    ['extra', 'duplicate', 'missing'],
  );
  const changed = compare([one, two.replace('CNY,1990,20,1970', 'USD,1991,18,1973')]);
  assert.deepEqual(changed.issues[0].fields, ['currency', 'amount', 'fee', 'net']);
  assert.equal(compare([one, two.replace('2028-05', '2028-06')]).issues[0].fields[0], 'createdAt');
  for (const text of [
    '',
    header,
    csv.replace('CNY', 'CHF'),
    csv.replace('1990', '=SUM()'),
    csv.replace(order(1).id, 'private-secret'),
    csv.replace(/,20,/, ',2.0,'),
    'x'.repeat(maxFileSize + 1),
  ]) {
    assert.throws(() => compareStatement(report, text), /明细 CSV/);
  }
  const other = 'stl_' + 'd'.repeat(32);
  assert.throws(() => compare([one, two.replace(state.batches[0].id, other)]), /明细 CSV/);
  assert.throws(() => compare([one.replace(state.batches[0].id, other)]), /没有此批次/);
});

test('unsafe financial values or identifiers cannot enter a clean report or spreadsheet', () => {
  for (const patch of [
    { id: '=unsafe' },
    { channel: 'unknown' },
    { bps: NaN },
    { amount: Number.MAX_SAFE_INTEGER },
    { saleBatch: 'fake' },
    { refundBatch: 0 },
    { status: 'unknown' },
  ]) {
    assert.throws(() => reconcileSnapshot({ orders: [order(1, patch)] }), /Invalid/);
  }
  const report = reconcileSnapshot({ orders: [order(1)] });
  report.rows[0].amount = '=unsafe';
  assert.throws(() => reportCSV(report), /Invalid/);
});

test('an empty project has zero movements and never accepts a batch from another project', () => {
  const report = reconcileSnapshot({}, now);
  assert.equal(report.batchCount, 0);
  assert.deepEqual(report.rows, []);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.pending, movements([]).totals);
  assert.deepEqual(report.posted, movements([]).totals);
  assert.equal(reportCSV(report).trimEnd().split('\r\n').length, 1);
  const { csv } = close({ orders: [order(1)], batches: [] });
  assert.throws(() => compareStatement(report, csv), /没有此批次/);
});
