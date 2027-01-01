// Direct Creem receivables only. This module has no payment or transfer client.
// Resolve the authenticated binding with direct.describe. Wrap each write and
// its authorization checks in a single ledger.transact at the call site.
import { createHash, randomBytes } from 'node:crypto';
import { check, fail } from './ledger.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const missing = () => fail(404, 'not_found', 'Fee invoice not found');
const empty = () => ({ sales: 0, refunds: 0, gross: 0, reversed: 0, fee: 0 });
const iso = (value) => new Date(value).toISOString();

function scope(projectId, binding) {
  if (
    !binding ||
    !['test', 'live'].includes(binding.mode) ||
    typeof binding.productId !== 'string' ||
    !/^prod_[A-Za-z0-9_-]{1,120}$/.test(binding.productId)
  )
    missing();
  return [projectId, binding.mode, binding.productId];
}

function view({ id, created, sales, refunds, gross, reversed, fee, amount, paid }) {
  return {
    id,
    createdAt: iso(created),
    sales,
    refunds,
    gross,
    reversed,
    fee,
    amount,
    status: amount === 0 ? 'credited' : paid === null ? 'open' : 'paid',
    paidAt: paid === null ? null : iso(paid),
  };
}

function referenceHash(mode, reference) {
  if (mode === 'test') {
    check(reference === undefined, 'Omit the external reference for test invoices');
    return null;
  }
  check(
    typeof reference === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{5,79}$/.test(reference) &&
      !/^(?:op_|creem_)/i.test(reference),
    'Invalid external payment reference',
  );
  return digest(reference.toUpperCase());
}

export function createFees(ledger, { now = Date.now } = {}) {
  const { db } = ledger;
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  db.exec(`
    CREATE TABLE IF NOT EXISTS fee_invoices (
      seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, project TEXT NOT NULL REFERENCES projects(id),
      mode TEXT NOT NULL CHECK(mode IN ('test','live')), product TEXT NOT NULL, created INTEGER NOT NULL,
      sales INTEGER NOT NULL, refunds INTEGER NOT NULL, gross INTEGER NOT NULL, reversed INTEGER NOT NULL,
      fee INTEGER NOT NULL, creditBefore INTEGER NOT NULL CHECK(creditBefore>=0),
      creditAfter INTEGER NOT NULL CHECK(creditAfter=MAX(0,creditBefore-fee)),
      amount INTEGER NOT NULL CHECK(amount=MAX(0,fee-creditBefore)),
      paid INTEGER, reference_hash TEXT UNIQUE,
      CHECK((paid IS NULL AND reference_hash IS NULL) OR
        (paid IS NOT NULL AND amount>0 AND ((mode='test' AND reference_hash IS NULL)
          OR (mode='live' AND reference_hash IS NOT NULL))))
    );
    CREATE INDEX IF NOT EXISTS fee_scope ON fee_invoices(project,mode,product,seq);
    CREATE TABLE IF NOT EXISTS fee_lines (
      invoice TEXT NOT NULL REFERENCES fee_invoices(id), purchase TEXT NOT NULL REFERENCES direct_orders(id),
      kind TEXT NOT NULL CHECK(kind IN ('sale','refund')), base INTEGER NOT NULL CHECK(base>0),
      bps INTEGER NOT NULL CHECK(bps BETWEEN 0 AND 10000),
      fee INTEGER NOT NULL CHECK(fee BETWEEN 0 AND base), PRIMARY KEY(purchase,kind)
    );
    CREATE INDEX IF NOT EXISTS fee_by_invoice ON fee_lines(invoice,purchase);
  `);
  const scoped = 'SELECT * FROM fee_invoices WHERE project=? AND mode=? AND product=?';
  function find(projectId, binding, id) {
    if (typeof id !== 'string' || !/^fee_[a-f0-9]{32}$/.test(id)) missing();
    const row = one(scoped + ' AND id=?', ...scope(projectId, binding), id);
    if (!row) missing();
    return row;
  }

  function preview(key) {
    const { feeBps } = ledger.project(key[0]);
    const credit = one(scoped + ' ORDER BY seq DESC LIMIT 1', ...key)?.creditAfter ?? 0;
    // A first sighting in refunded state never earns a credit. Only reverse
    // sales that were actually billed in this exact environment and product.
    const orders = all(
      `SELECT o.id,o.status,o.amount,s.base,s.bps,s.fee
      FROM direct_orders o
      LEFT JOIN fee_lines s ON s.purchase=o.id AND s.kind='sale'
      LEFT JOIN fee_invoices original ON original.id=s.invoice
      LEFT JOIN fee_lines r ON r.purchase=o.id AND r.kind='refund'
      WHERE o.project=? AND o.mode=? AND o.product=? AND o.checkout<>'' AND o.receipt<>''
        AND ((o.status='paid' AND s.purchase IS NULL)
          OR (o.status='refunded' AND r.purchase IS NULL AND original.project=o.project
              AND original.mode=o.mode AND original.product=o.product))
      ORDER BY o.id`,
      ...key,
    );
    const pending = empty();
    const lines = orders.map((o) => {
      if (!/^dir_[a-f0-9]{32}$/.test(o.id)) throw Error('Invalid direct order ID');
      if (o.status === 'refunded') {
        pending.refunds++;
        pending.reversed += o.base;
        pending.fee -= o.fee;
        return [o.id, 'refund', o.base, o.bps, o.fee];
      }
      if (
        !Number.isInteger(o.amount) ||
        o.amount < 1 ||
        o.amount >= 100000000 ||
        !Number.isInteger(feeBps) ||
        feeBps < 0 ||
        feeBps > 10000
      )
        throw Error('Invalid direct fee inputs');
      const fee = Math.floor((o.amount * feeBps + 5000) / 10000);
      pending.sales++;
      pending.gross += o.amount;
      pending.fee += fee;
      return [o.id, 'sale', o.amount, feeBps, fee];
    });
    if (![...Object.values(pending), credit - pending.fee].every(Number.isSafeInteger))
      fail(409, 'fee_overflow', 'Fee totals exceed supported integer range');
    const revision = lines.length ? digest(JSON.stringify([key, credit, lines])) : null;
    return { pending, credit, revision, lines };
  }

  function report(projectId, binding) {
    if (!binding) return { pending: empty(), credit: 0, revision: null, invoices: [] };
    const key = scope(projectId, binding);
    const { pending, credit, revision } = preview(key);
    // A concurrent collection must not put one invoice in both lists.
    const invoices = all(
      `${scoped} AND amount>0 AND paid IS NULL
       UNION ALL
       SELECT * FROM (${scoped} AND (amount=0 OR paid IS NOT NULL) ORDER BY seq DESC LIMIT 20)
       ORDER BY seq DESC`,
      ...key,
      ...key,
    );
    return {
      pending,
      credit,
      revision,
      invoices: invoices.map(view),
    };
  }

  function issue(projectId, binding, revision) {
    const key = scope(projectId, binding);
    const { pending, credit, revision: current, lines } = preview(key);
    if (!current || current !== revision)
      fail(409, 'fees_changed', 'Refresh the invoice preview before issuing');
    const { sales, refunds, gross, reversed, fee } = pending;
    const id = 'fee_' + randomBytes(16).toString('hex');
    db.prepare(
      `INSERT INTO fee_invoices
      (id,project,mode,product,created,sales,refunds,gross,reversed,fee,creditBefore,creditAfter,amount)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id,
      ...key,
      now(),
      sales,
      refunds,
      gross,
      reversed,
      fee,
      credit,
      Math.max(0, credit - fee),
      Math.max(0, fee - credit),
    );
    const insert = db.prepare(
      'INSERT INTO fee_lines (invoice,purchase,kind,base,bps,fee) VALUES (?,?,?,?,?,?)',
    );
    for (const line of lines) insert.run(id, ...line);
    return view(find(projectId, binding, id));
  }

  function collect(projectId, binding, id, reference) {
    const row = find(projectId, binding, id);
    const hash = referenceHash(row.mode, reference);
    if (row.amount === 0) fail(409, 'no_balance', 'Invoice has no outstanding balance');
    if (row.paid !== null && row.reference_hash === hash) return view(row);
    const result = db
      .prepare(
        `UPDATE OR IGNORE fee_invoices SET paid=?,reference_hash=?
      WHERE seq=? AND paid IS NULL AND amount>0`,
      )
      .run(now(), hash, row.seq);
    if (!result.changes)
      fail(409, 'collection_conflict', 'Invoice already paid or reference already recorded');
    return view(find(projectId, binding, id));
  }

  function csv(projectId, binding, id) {
    const row = find(projectId, binding, id);
    const lines = all('SELECT * FROM fee_lines WHERE invoice=? ORDER BY purchase', id);
    const records = [
      'invoiceId,createdAt,mode,currency,orderId,kind,base,feeBps,fee,creditBefore,creditAfter,amountDue',
    ];
    for (const [i, line] of lines.entries()) {
      const sign = line.kind === 'sale' ? 1 : -1;
      // Only emit generated IDs, controlled enums, timestamps and integers.
      if (!/^dir_[a-f0-9]{32}$/.test(line.purchase)) throw Error('Invalid direct order ID');
      records.push(
        [
          id,
          iso(row.created),
          row.mode,
          'USD',
          line.purchase,
          line.kind,
          sign * line.base,
          line.bps,
          sign * line.fee,
          ...(i === 0 ? [row.creditBefore, row.creditAfter, row.amount] : ['', '', '']),
        ].join(','),
      );
    }
    return '\uFEFF' + records.join('\r\n') + '\r\n';
  }
  const invoice = (projectId, binding, id) => view(find(projectId, binding, id));
  return { report, issue, collect, csv, invoice };
}
