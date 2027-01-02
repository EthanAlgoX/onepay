import { check, dto, fields, missing, projectOp } from './api.mjs';
import { createBook, EdgeError } from './book.mjs';

import { channelLabels } from './pricing.mjs';
const week = 7 * 86400000;
// Keep the ISO year at four digits for chronological sorting and CSV.
const lastIsoDate = Date.parse('9999-12-31T23:59:59.999Z');
const validOrder = (value) => typeof value === 'string' && /^ord_[a-f0-9]{32}$/.test(value);

// Match book.subscription's findLast rule in one pass over the entire project.
// A refund ends this term and must not resurrect an older paid month.
function view({ orders }, now) {
  const latest = new Map();
  for (const order of orders) {
    if (order.billing === 'monthly' && ['paid', 'refunded'].includes(order.status))
      latest.set(order.customerId, order);
  }
  const items = [];
  for (const order of latest.values()) {
    const { id, channel, periodStart, periodEnd, remaining } = order;
    if (
      !validOrder(id) ||
      typeof channel !== 'string' ||
      !Object.hasOwn(channelLabels, channel) ||
      !Number.isSafeInteger(periodStart) ||
      !Number.isSafeInteger(periodEnd) ||
      periodStart < 0 ||
      periodEnd > lastIsoDate ||
      periodEnd <= periodStart ||
      !Number.isSafeInteger(remaining) ||
      remaining < 0
    )
      throw Error('Invalid subscription snapshot');
    let status = 'active';
    if (order.status === 'refunded') status = 'refunded';
    else if (periodEnd <= now) status = 'expired';
    else if (order.cancelledAt !== undefined) status = 'cancelled';
    const ended = status === 'expired' || status === 'refunded';
    // Order ID is the sole lookup key exposed to the UI and CSV. No customer
    // identifier, idempotency key, checkout capability or project secret.
    items.push({
      orderId: id,
      channel,
      status,
      periodStart: new Date(periodStart).toISOString(),
      periodEnd: new Date(periodEnd).toISOString(),
      remaining: ended ? 0 : remaining,
      expiring: !ended && periodEnd <= now + week,
    });
  }
  const closed = (item) => item.status === 'refunded' || item.status === 'expired';
  // Upcoming deadlines first, then ended terms in reverse chronological order.
  items.sort((a, b) => {
    const group = Number(closed(a)) - Number(closed(b));
    if (group || a.periodEnd === b.periodEnd) return group;
    const chronological = a.periodEnd < b.periodEnd ? -1 : 1;
    return closed(a) ? -chronological : chronological;
  });
  return { asOf: new Date(now).toISOString(), items };
}

export async function subscriptions(db, origin, owner, id, data) {
  if (data === undefined) {
    const row = await db
      .prepare('SELECT id,name,offer,enabled,state FROM projects WHERE id=? AND owner=?')
      .bind(id, owner)
      .first();
    if (!row) missing();
    const project = dto(row);
    if (project.billing !== 'monthly') missing();
    const state = JSON.parse(row.state);
    const now = Date.now();
    // Release expired holds on the in-memory copy only. Viewing or exporting
    // subscriptions cannot advance the project revision or post ledger events.
    createBook(project, state, origin, now);
    return view(state, now);
  }
  fields(data, ['action', 'orderId']);
  check(data.action === 'cancel' && validOrder(data.orderId));
  return projectOp(db, origin, 'id=? AND owner=?', [id, owner], (book, project, _, state) => {
    if (project.billing !== 'monthly') missing();
    const order = state.orders.find((o) => o.id === data.orderId && o.billing === 'monthly');
    if (!order) missing();
    // Resolve the buyer from the order again on each CAS attempt. A stale
    // request cannot cancel the replacement term after renewal or refund.
    if (book.subscription(order.customerId).orderId !== order.id)
      throw new EdgeError(409, 'subscription_inactive', '订阅已变更，请刷新后核对。');
    book.cancelSubscription(order.customerId, order.id);
    return view(state, Date.now());
  });
}
