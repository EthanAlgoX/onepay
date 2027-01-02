// Durable provider inbox + transactional status feed for the self-hosted API.
// A work item can only re-read a receipt. It never creates a new checkout.
import { createHash, randomBytes } from 'node:crypto';
import { retryDelay } from './payment-core.mjs';
import { fail, check, fields } from './ledger.mjs';
const random = () => randomBytes(16).toString('hex');
const scope = (m) => [m.projectId, m.mode, m.productId];
const filter = 'project=? AND mode=? AND product=?';
const iso = (time) => new Date(time).toISOString();
const maskError = (e) =>
  ['receipt_conflict', 'verification_failed', 'offer_changed', 'not_ready'].includes(e?.code)
    ? e.code
    : 'verification_failed';

export function createPaymentRail({ db, now, verify, bindings, active }) {
  const exec = (sql, ...args) => db.prepare(sql).run(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_inbox(
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id),
      mode TEXT NOT NULL, product TEXT NOT NULL, source TEXT NOT NULL,
      kind TEXT NOT NULL, checkout TEXT, receipt TEXT, reference TEXT,
      state TEXT NOT NULL CHECK(state IN ('waiting','running','failed','done')),
      attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL, lease TEXT,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, reason TEXT,
      UNIQUE(project,mode,product,source)
    );
    CREATE INDEX IF NOT EXISTS payment_due ON payment_inbox(state,due);
    CREATE INDEX IF NOT EXISTS payment_scope ON payment_inbox(project,mode,product,state,updated);
    CREATE TABLE IF NOT EXISTS payment_events(
      project TEXT NOT NULL, mode TEXT NOT NULL, product TEXT NOT NULL,
      sequence INTEGER NOT NULL, direct_order TEXT NOT NULL REFERENCES direct_orders(id),
      status TEXT NOT NULL, amount INTEGER NOT NULL, recorded INTEGER NOT NULL,
      PRIMARY KEY(project,mode,product,sequence), UNIQUE(direct_order,status)
    );
    CREATE TRIGGER IF NOT EXISTS direct_order_transition AFTER UPDATE OF status ON direct_orders
    WHEN OLD.status <> NEW.status AND NEW.status IN ('paid','refunded','cancelled')
    BEGIN
      INSERT INTO payment_events(project,mode,product,sequence,direct_order,status,amount,recorded)
      SELECT NEW.project,NEW.mode,NEW.product,coalesce(max(sequence),0)+1,NEW.id,NEW.status,NEW.amount,
        CAST(unixepoch('subsec')*1000 AS INTEGER)
      FROM payment_events WHERE project=NEW.project AND mode=NEW.mode AND product=NEW.product;
    END;
  `);

  function report(m) {
    const counts = { running: 0, waiting: 0, failed: 0, done: 0 };
    for (const r of all(
      'SELECT state,count(*) AS n FROM payment_inbox WHERE ' + filter + ' GROUP BY state',
      ...scope(m),
    ))
      counts[r.state] = r.n;
    const items = all(
      'SELECT * FROM payment_inbox WHERE ' +
        filter +
        " AND state!='done' ORDER BY (state='failed') DESC,due,id LIMIT 50",
      ...scope(m),
    ).map((r) => ({
      id: r.id,
      event: r.kind,
      state: r.state,
      attempts: r.attempts,
      reason: r.reason,
      createdAt: iso(r.created),
      updatedAt: iso(r.updated),
      nextAttemptAt: r.state === 'waiting' ? iso(r.due) : null,
    }));
    return { mode: m.mode, counts, items };
  }
  function events(m, after) {
    check(
      typeof after === 'string' &&
        /^(0|[1-9][0-9]{0,15})$/.test(after) &&
        Number.isSafeInteger(Number(after)),
      'Invalid event cursor',
    );
    const rows = all(
      'SELECT * FROM payment_events WHERE ' + filter + ' AND sequence>? ORDER BY sequence LIMIT 51',
      ...scope(m),
      Number(after),
    );
    const items = rows
      .slice(0, 50)
      .map((r) => ({
        sequence: r.sequence,
        orderId: r.direct_order,
        status: r.status,
        amount: r.amount,
        currency: 'USD',
        recordedAt: iso(r.recorded),
      }));
    return {
      mode: m.mode,
      items,
      hasMore: rows.length > 50,
      cursor: items.at(-1)?.sequence ?? Number(after),
    };
  }
  async function run(m, id, trigger) {
    active(m);
    const time = now(),
      lease = random();
    // SQLite owns the claim. A dead process can delay, but cannot lose a job.
    // A late completion must not update the next worker's attempt.
    const job = one(
      `UPDATE payment_inbox SET state='running',lease=?,due=?,updated=?,
      attempts=CASE WHEN state='failed' THEN 1 ELSE attempts+1 END
      WHERE ${filter} AND id=? AND (
        (state='waiting' AND (due<=? OR ?=1)) OR
        (state='running' AND due<=?) OR (state='failed' AND ?=1)
      ) RETURNING *`,
      lease,
      time + 90000,
      time,
      ...scope(m),
      id,
      time,
      trigger === 'timer' ? 0 : 1,
      time,
      trigger === 'manual' ? 1 : 0,
    );
    if (!job) {
      if (trigger === 'manual') fail(409, 'not_retryable', 'No retryable event in this store');
      return;
    }
    let failure = null,
      complete = false;
    try {
      const status = await verify(m, job);
      active(m);
      complete =
        status === 'refunded' ||
        status === 'cancelled' ||
        (status === 'paid' && job.kind === 'checkout.completed');
    } catch (error) {
      failure = error;
    }
    const delay = retryDelay(job.attempts),
      finished = now();
    const state = complete ? 'done' : delay === null ? 'failed' : 'waiting';
    exec(
      `UPDATE payment_inbox SET state=?,due=?,lease=NULL,updated=?,reason=?,
      checkout=CASE WHEN ? THEN NULL ELSE checkout END,
      receipt=CASE WHEN ? THEN NULL ELSE receipt END,
      reference=CASE WHEN ? THEN NULL ELSE reference END WHERE id=? AND lease=?`,
      state,
      finished + (delay ?? 0),
      finished,
      complete ? null : failure ? maskError(failure) : 'not_ready',
      +complete,
      +complete,
      +complete,
      id,
      lease,
    );
    if (failure) throw failure;
  }
  // Called only after adapter signature + mode checks. No customer details,
  // raw callbacks, tokens, URLs, provider event IDs or credentials are retained.
  async function accept(m, event, locator, reference) {
    if (typeof event.id !== 'string' || !event.id || event.id.length > 256)
      fail(400, 'invalid_webhook', 'Invalid merchant webhook');
    const source = createHash('sha256')
      .update(JSON.stringify(['creem', event.eventType, event.id]))
      .digest('hex');
    const time = now();
    const checkout = typeof locator === 'string' ? locator : null;
    const receipt = checkout ? null : locator.orderId;
    const ref =
      checkout && typeof reference === 'string' && /^dir_[a-f0-9]{32}$/.test(reference)
        ? reference
        : null;
    exec(
      `INSERT INTO payment_inbox
      (id,project,mode,product,source,kind,checkout,receipt,reference,state,due,created,updated)
      VALUES(?,?,?,?,?,?,?,?,?,'waiting',?,?,?) ON CONFLICT(project,mode,product,source) DO NOTHING`,
      'job_' + random(),
      ...scope(m),
      source,
      event.eventType,
      checkout,
      receipt,
      ref,
      time,
      time,
      time,
    );
    const job = one(
      'SELECT * FROM payment_inbox WHERE ' + filter + ' AND source=?',
      ...scope(m),
      source,
    );
    if (job.state === 'done') return;
    if (job.checkout !== checkout || job.receipt !== receipt || job.reference !== ref)
      fail(409, 'receipt_conflict', 'Conflicting provider receipt');
    await run(m, job.id, 'callback');
  }
  async function drain() {
    if (!bindings.size) return;
    const due = all(
      `SELECT i.id,i.project,i.product,i.mode FROM payment_inbox i JOIN direct_active a ON i.project=a.project
      JOIN json_each(?) config ON i.project=json_extract(config.value,'$[0]') AND i.mode=json_extract(config.value,'$[1]') AND i.product=json_extract(config.value,'$[2]')
      WHERE i.state IN ('waiting','running') AND i.due<=? ORDER BY i.due,i.id LIMIT 8`,
      JSON.stringify([...bindings.values()].map(scope)),
      now(),
    );
    for (const item of due) {
      const m = bindings.get(item.project);
      if (!m || m.mode !== item.mode || m.productId !== item.product) continue;
      try {
        await run(m, item.id, 'timer');
      } catch {
        /* Already rescheduled. Never relay provider errors into logs. */
      }
    }
  }
  async function request(m, method, path, body, after) {
    if (method === 'GET' && path === '/v1/direct/events') return events(m, after);
    if (method === 'GET' && path === '/v1/direct/recovery') return report(m);
    const match = path.match(/^\/v1\/direct\/recovery\/(job_[a-f0-9]{32})\/retry$/);
    if (method !== 'POST' || !match) fail(404, 'not_found', 'Unknown recovery resource');
    fields(body, []);
    await run(m, match[1], 'manual');
    active(m);
    return report(m);
  }
  return { accept, drain, request };
}
