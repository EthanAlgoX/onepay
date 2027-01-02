import { check, fields, missing, random } from './api.mjs';
import { EdgeError } from './book.mjs';
import { PLAN_PRICE, TERM_PRICE, TERM_MS, planInfo } from './tiers.mjs';

const conflict = () => {
  throw new EdgeError(409, 'plan_conflict', '套餐订单状态已变化，请刷新套餐后核对。');
};

// At most one pending OR paid order per merchant. An idempotency key remains
// consumed after cancellation/refund. The tier is derived from this same row.
export async function merchantPlan(db, owner, action, data) {
  const now = Date.now();
  if (action === 'checkout') {
    fields(data, ['requestId', 'cycle']);
    check(data.cycle === undefined || data.cycle === '30d');
    const term = data.cycle === '30d';
    check(
      typeof data.requestId === 'string' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.requestId),
    );
    // Reclaim the active slot lazily. Entitlement reads always use the clock,
    // so no background job or write on GET is needed for a timely downgrade.
    await db
      .prepare(
        "UPDATE merchant_plan_orders SET status='expired' WHERE owner=? AND status='paid' AND id GLOB 'pln_30d_*' AND updated<=?",
      )
      .bind(owner, now - TERM_MS)
      .run();
    const { meta } = await db
      .prepare(
        "INSERT INTO merchant_plan_orders (id,owner,request_id,status,amount,created,updated) VALUES (?,?,?,'pending',?,?,?) ON CONFLICT DO NOTHING",
      )
      .bind(
        (term ? 'pln_30d_' : 'pln_') + random(16),
        owner,
        data.requestId,
        term ? TERM_PRICE : PLAN_PRICE,
        now,
        now,
      )
      .run();
    if (!meta.changes) {
      const prior = await db
        .prepare('SELECT id FROM merchant_plan_orders WHERE owner=? AND request_id=?')
        .bind(owner, data.requestId)
        .first();
      if (!prior || prior.id.startsWith('pln_30d_') !== term) conflict();
    }
  } else if (action) {
    fields(data, ['orderId', 'confirm']);
    const { orderId, confirm } = data;
    check(
      typeof orderId === 'string' && /^pln_(?:30d_)?[a-f0-9]{32}$/.test(orderId) && confirm === true,
    );
    const next = { pay: 'paid', cancel: 'cancelled', refund: 'refunded' }[action];
    check(['paid', 'cancelled', 'refunded'].includes(next));
    const from = action === 'refund' ? 'paid' : 'pending';
    const { meta } = await db
      .prepare(
        "UPDATE merchant_plan_orders SET status=?,updated=? WHERE owner=? AND id=? AND status=? AND (status='pending' OR id NOT GLOB 'pln_30d_*' OR updated>?)",
      )
      .bind(next, now, owner, orderId, from, now - TERM_MS)
      .run();
    if (!meta.changes) {
      const row = await db
        .prepare('SELECT status,updated FROM merchant_plan_orders WHERE owner=? AND id=?')
        .bind(owner, orderId)
        .first();
      if (!row) missing();
      if (
        row.status !== next ||
        (next === 'paid' && orderId.startsWith('pln_30d_') && row.updated <= now - TERM_MS)
      )
        conflict();
    }
  }
  // A single statement provides a consistent view, including accounts with no orders.
  const { results } = await db
    .prepare(
      `SELECT counts.projects, o.id,o.amount,o.status,o.created,o.updated
      FROM (SELECT count(*) AS projects FROM projects WHERE owner=?) counts
      LEFT JOIN merchant_plan_orders o ON o.owner=?
      ORDER BY (o.status IN ('paid','pending')) DESC, o.created DESC, o.rowid DESC LIMIT 20`,
    )
    .bind(owner, owner)
    .all();
  const orders = results
    .filter((row) => row.id)
    .map(({ id, amount, status, created, updated }) => {
      const term = id.startsWith('pln_30d_');
      const expires = term && (status === 'paid' || status === 'expired') ? updated + TERM_MS : null;
      return {
        id,
        amount,
        status: expires && now >= expires ? 'expired' : status,
        ...(term && { cycle: '30d' }),
        ...(expires && { expiresAt: new Date(expires).toISOString() }),
        createdAt: new Date(created).toISOString(),
        updatedAt: new Date(updated).toISOString(),
      };
    });
  const pro = orders.some((order) => order.status === 'paid');
  return {
    ...planInfo(pro),
    projects: results[0].projects,
    price: PLAN_PRICE,
    orders,
  };
}
