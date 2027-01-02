import { EdgeError } from './book.mjs';
import { usesUsd, channelLabels } from './pricing.mjs';

const units = ['CNY', 'USD'];
const validOrder = (id) => typeof id === 'string' && /^ord_[a-f0-9]{32}$/.test(id);
const validBatch = (id) => typeof id === 'string' && /^stl_[a-f0-9]{32}$/.test(id);
const iso = (value) =>
  typeof value === 'string' &&
  /^\d{4}-/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const bucket = () => ({ sales: 0, refunds: 0, gross: 0, reversed: 0, fee: 0, net: 0 });
const totals = () => ({ CNY: bucket(), USD: bucket() });
function assertValid(ok) {
  if (!ok) throw Error('Invalid reconciliation snapshot');
}
function add(target, row) {
  const summary = target[row.currency];
  if (row.kind === 'sale') {
    summary.gross += row.amount;
    summary.sales++;
  } else {
    summary.reversed -= row.amount;
    summary.refunds++;
  }
  summary.fee += row.fee;
  summary.net += row.net;
  assertValid(Object.values(summary).every(Number.isSafeInteger));
}

// Derive the movements independently from checkout-time price and rate.
// One pass over all orders and all immutable batches, including old batches
// outside the console's 20-item download list. Never close a pending batch.
export function reconcileSnapshot({ orders = [], batches = [] }, now = Date.now()) {
  assertValid(Array.isArray(orders) && Array.isArray(batches));
  const index = new Map();
  const ids = new Set();
  const rows = [],
    issues = [];
  const pending = totals(),
    posted = totals();
  for (const { id, createdAt, totals: recorded } of batches) {
    assertValid(validBatch(id) && iso(createdAt));
    if (index.has(id)) {
      issues.push({ code: 'duplicate_batch', batchId: id });
      continue;
    }
    index.set(id, { position: index.size, createdAt, actual: totals(), recorded });
  }
  for (const { id, amount, bps, channel, status, saleBatch = null, refundBatch = null } of orders) {
    assertValid(
      validOrder(id) &&
        ['pending', 'paid', 'cancelled', 'refunded'].includes(status) &&
        (!saleBatch ? saleBatch === null : validBatch(saleBatch)) &&
        (!refundBatch ? refundBatch === null : validBatch(refundBatch)),
    );
    if (ids.has(id)) {
      issues.push({ code: 'duplicate_order', orderId: id });
      continue;
    }
    ids.add(id);
    if (status !== 'paid' && status !== 'refunded') {
      if (saleBatch || refundBatch) issues.push({ code: 'unexpected_entry', orderId: id });
      continue;
    }
    assertValid(
      typeof channel === 'string' &&
        Object.hasOwn(channelLabels, channel) &&
        Number.isSafeInteger(amount) &&
        amount > 0 &&
        amount <= 99999999 &&
        Number.isSafeInteger(bps) &&
        bps >= 0 &&
        bps <= 10000,
    );
    if (status === 'paid' && refundBatch) issues.push({ code: 'unexpected_entry', orderId: id });
    if (
      status === 'refunded' &&
      refundBatch &&
      (!saleBatch || index.get(refundBatch)?.position < index.get(saleBatch)?.position)
    )
      issues.push({ code: 'refund_before_sale', orderId: id });
    const fee = Math.round((amount * bps) / 10000);
    const currency = usesUsd(channel) ? 'USD' : 'CNY';
    const movement = (kind, batchId, sign) => {
      const batch = index.get(batchId);
      const row = {
        orderId: id,
        kind,
        currency,
        amount: sign * amount,
        fee: sign * fee || 0,
        net: sign * (amount - fee) || 0,
        batchId,
        createdAt: batch?.createdAt ?? null,
      };
      rows.push(row);
      if (!batchId) add(pending, row);
      else if (!batch) issues.push({ code: 'missing_batch', batchId, orderId: id, kind });
      else {
        add(posted, row);
        add(batch.actual, row);
      }
    };
    movement('sale', saleBatch, 1);
    if (status === 'refunded') movement('refund', refundBatch, -1);
  }
  for (const [batchId, { actual, recorded }] of index) {
    if (units.every((unit) => actual[unit].sales + actual[unit].refunds === 0))
      issues.push({ code: 'empty_batch', batchId });
    for (const currency of units) {
      for (const [field, expected] of Object.entries(actual[currency])) {
        const value = recorded?.[currency]?.[field];
        if (value !== expected)
          issues.push({
            code: 'total_mismatch',
            batchId,
            currency,
            field,
            expected,
            recorded: Number.isSafeInteger(value) ? value : null,
          });
      }
    }
  }
  return {
    mode: 'test',
    asOf: new Date(now).toISOString(),
    batchCount: batches.length,
    posted,
    pending,
    rows,
    issues,
  };
}

export async function reconciliation(db, _origin, owner, id) {
  const row = await db
    .prepare('SELECT state FROM projects WHERE id=? AND owner=?')
    .bind(id, owner)
    .first();
  if (row) {
    const state = JSON.parse(row.state);
    if (state && typeof state === 'object' && !Array.isArray(state)) {
      if (!Object.keys(state).length) return reconcileSnapshot({});
      if (state.projectId === id) {
        assertValid(Array.isArray(state.orders));
        return reconcileSnapshot(state);
      }
    }
  }
  throw new EdgeError(404, 'not_found', '项目或资源不存在。');
}

export const maxFileSize = 2 * 1024 * 1024;
const csvHeader = 'batchId,createdAt,orderId,kind,currency,amount,fee,net';
const keyOf = (id, kind) => id + '/' + kind;

// Only parse the fixed, unquoted OnePay statement format. The selected file
// stays in the browser. Never echo an untrusted cell as markup or a CSV value.
export function compareStatement(report, source) {
  const invalid = () => {
    throw Error('请选用未改格式的 OnePay 单批次明细 CSV。');
  };
  if (typeof source !== 'string' || source.length > maxFileSize) invalid();
  const lines = source
    .replace(/^\uFEFF/, '')
    .replace(/\r?\n$/, '')
    .split(/\r?\n/);
  if (lines.shift() !== csvHeader || !lines.length) invalid();
  const batchId = lines[0].split(',')[0];
  if (!validBatch(batchId)) invalid();
  const expected = new Map();
  for (const row of report.rows) {
    if (row.batchId === batchId && row.createdAt) expected.set(keyOf(row.orderId, row.kind), row);
  }
  if (!expected.size) throw Error('当前项目没有此批次，请刷新核对或切换项目。');
  const seen = new Set(),
    issues = [];
  let matched = 0;
  for (const line of lines) {
    const columns = line.split(',');
    const [batch, created, orderId, kind, currency, ...numbers] = columns;
    if (
      batch !== batchId ||
      columns.length !== 8 ||
      !validOrder(orderId) ||
      !iso(created) ||
      !['sale', 'refund'].includes(kind) ||
      !units.includes(currency) ||
      !numbers.every((n) => /^-?(0|[1-9]\d*)$/.test(n) && Number.isSafeInteger(Number(n)))
    )
      invalid();
    const key = keyOf(orderId, kind);
    const row = expected.get(key);
    if (seen.has(key)) issues.push({ code: 'duplicate', orderId, kind });
    else if (!row) issues.push({ code: 'extra', orderId, kind });
    else {
      const differences = ['createdAt', 'currency', 'amount', 'fee', 'net'].filter(
        (field, i) => String(row[field]) !== [created, currency, ...numbers][i],
      );
      if (differences.length) issues.push({ code: 'changed', orderId, kind, fields: differences });
      else matched++;
    }
    seen.add(key);
  }
  for (const [key, { orderId, kind }] of expected)
    if (!seen.has(key)) issues.push({ code: 'missing', orderId, kind });
  return { batchId, matched, issues };
}

export function reportCSV(report) {
  const lines = [
    'asOf,status,batchId,createdAt,orderId,kind,currency,amount,fee,net,issue,field,expected,recorded',
  ];
  assertValid(iso(report.asOf));
  for (const r of report.rows) {
    assertValid(
      validOrder(r.orderId) &&
        (!r.batchId || validBatch(r.batchId)) &&
        (!r.createdAt || iso(r.createdAt)) &&
        ['sale', 'refund'].includes(r.kind) &&
        units.includes(r.currency) &&
        [r.amount, r.fee, r.net].every(Number.isSafeInteger),
    );
    const status = !r.batchId ? 'pending' : r.createdAt ? 'posted' : 'unmatched';
    lines.push(
      [
        report.asOf,
        status,
        r.batchId,
        r.createdAt,
        r.orderId,
        r.kind,
        r.currency,
        r.amount,
        r.fee,
        r.net,
        '',
        '',
        '',
        '',
      ].join(','),
    );
  }
  for (const r of report.issues) {
    assertValid(
      (!r.orderId || validOrder(r.orderId)) &&
        (!r.batchId || validBatch(r.batchId)) &&
        (!r.kind || ['sale', 'refund'].includes(r.kind)) &&
        (!r.currency || units.includes(r.currency)) &&
        typeof r.code === 'string' &&
        /^[a-z_]+$/.test(r.code) &&
        (!r.field || Object.hasOwn(bucket(), r.field)) &&
        [r.expected, r.recorded].every((v) => v == null || Number.isSafeInteger(v)),
    );
    lines.push(
      [
        report.asOf,
        'issue',
        r.batchId,
        '',
        r.orderId,
        r.kind,
        r.currency,
        '',
        '',
        '',
        r.code,
        r.field,
        r.expected,
        r.recorded,
      ].join(','),
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
