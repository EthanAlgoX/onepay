import { createHash } from 'node:crypto';
import { movements, makeBatch, statementCSV } from './settlements.mjs';

// The caller holds the ledger transaction for close. Legacy paid/refunded orders
// without a line automatically appear in the first statement after upgrading.
export function createStatements(db, fail, now = Date.now) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects(id),created TEXT NOT NULL,totals TEXT NOT NULL);' +
      'CREATE INDEX IF NOT EXISTS batch_project ON batches(project);' +
      "CREATE TABLE IF NOT EXISTS statement_lines (purchase TEXT NOT NULL REFERENCES orders(id),kind TEXT NOT NULL CHECK(kind IN ('sale','refund')),batch TEXT NOT NULL REFERENCES batches(id),PRIMARY KEY(purchase,kind));" +
      'CREATE INDEX IF NOT EXISTS lines_by_batch ON statement_lines(batch);',
  );
  const select =
    'SELECT o.id,o.status,o.amount,o.bps,o.channel,s.batch AS saleBatch,r.batch AS refundBatch FROM orders o ' +
    "LEFT JOIN statement_lines s ON o.id=s.purchase AND s.kind='sale' LEFT JOIN statement_lines r ON o.id=r.purchase AND r.kind='refund' WHERE o.project=? ";
  const pending = db.prepare(
    select +
      "AND ((o.status IN ('paid','refunded') AND s.batch IS NULL) OR (o.status='refunded' AND r.batch IS NULL)) ORDER BY o.rowid",
  );
  const completed = db.prepare(select + 'AND (s.batch=? OR r.batch=?) ORDER BY o.rowid');
  const batchList = db.prepare(
    'SELECT id,created AS createdAt,totals FROM batches WHERE project=? ORDER BY rowid DESC LIMIT 20',
  );
  const fingerprint = (project, rows) =>
    rows.length
      ? createHash('sha256')
          .update(JSON.stringify([project, rows]))
          .digest('hex')
      : null;
  function report(p, portal = false) {
    const { totals, rows } = movements(pending.all(p.id));
    return {
      pending: totals,
      batches: batchList.all(p.id).map((b) => ({ ...b, totals: JSON.parse(b.totals) })),
      ...(portal ? { revision: fingerprint(p.id, rows) } : {}),
    };
  }
  function close(p, revision) {
    const { totals, rows } = movements(pending.all(p.id));
    if (!rows.length || fingerprint(p.id, rows) !== revision)
      fail(409, 'statement_changed', '待对账明细已变化，请刷新后重新核对。');
    const batch = makeBatch(totals, now());
    db.prepare('INSERT INTO batches(id,project,created,totals) VALUES(?,?,?,?)').run(
      batch.id,
      p.id,
      batch.createdAt,
      JSON.stringify(totals),
    );
    const insert = db.prepare('INSERT INTO statement_lines(purchase,kind,batch) VALUES(?,?,?)');
    for (const row of rows) insert.run(row.orderId, row.kind, batch.id);
    return batch;
  }
  function csv(p, id) {
    const batch = db
      .prepare('SELECT id,created AS createdAt FROM batches WHERE project=? AND id=?')
      .get(p.id, id);
    if (!batch) fail(404, 'not_found', '找不到该批次。');
    return statementCSV(batch, movements(completed.all(p.id, id, id), id).rows);
  }
  return { report, close, csv };
}
