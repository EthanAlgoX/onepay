import { check, fields, missing, random } from './api.mjs';
import { EdgeError } from './book.mjs';
import { PLAN_PRICE, planInfo } from './tiers.mjs';

const conflict = () => {
  throw new EdgeError(409, 'plan_conflict', '套餐订单状态已变化，请刷新套餐后核对。');
};

// At most one pending OR paid order per merchant. An idempotency key remains
// consumed after cancellation/refund. The tier is derived from this same row.
export async function merchantPlan(db, owner, action, data) {
  const now = Date.now();
  if (action === 'checkout') {
    fields(data, ['requestId']);
    check(
      typeof data.requestId === 'string' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(data.requestId),
    );
    const { meta } = await db
      .prepare(
        "INSERT INTO merchant_plan_orders (id,owner,request_id,status,amount,created,updated) VALUES (?,?,?,'pending',?,?,?) ON CONFLICT DO NOTHING",
      )
      .bind('pln_' + random(16), owner, data.requestId, PLAN_PRICE, now, now)
      .run();
    if (!meta.changes) {
      const prior = await db
        .prepare('SELECT 1 FROM merchant_plan_orders WHERE owner=? AND request_id=?')
        .bind(owner, data.requestId)
        .first();
      if (!prior) conflict();
    }
  } else if (action) {
    fields(data, ['orderId', 'confirm']);
    const { orderId, confirm } = data;
    check(typeof orderId === 'string' && /^pln_[a-f0-9]{32}$/.test(orderId) && confirm === true);
    const next = { pay: 'paid', cancel: 'cancelled', refund: 'refunded' }[action];
    check(['paid', 'cancelled', 'refunded'].includes(next));
    const from = action === 'refund' ? 'paid' : 'pending';
    const { meta } = await db
      .prepare('UPDATE merchant_plan_orders SET status=?,updated=? WHERE owner=? AND id=? AND status=?')
      .bind(next, now, owner, orderId, from)
      .run();
    if (!meta.changes) {
      const row = await db
        .prepare('SELECT status FROM merchant_plan_orders WHERE owner=? AND id=?')
        .bind(owner, orderId)
        .first();
      if (!row) missing();
      if (row.status !== next) conflict();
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
    .map(({ id, amount, status, created, updated }) => ({
      id,
      amount,
      status,
      createdAt: new Date(created).toISOString(),
      updatedAt: new Date(updated).toISOString(),
    }));
  const pro = orders.some((order) => order.status === 'paid');
  return {
    ...planInfo(pro),
    projects: results[0].projects,
    price: PLAN_PRICE,
    orders,
  };
}
