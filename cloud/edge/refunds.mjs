import { check, dto, fields, missing, projectOp } from './api.mjs';
import { createBook, EdgeError } from './book.mjs';
import { channelLabels, usesUsd } from './pricing.mjs';

const orderKey = (id) => typeof id === 'string' && /^ord_[a-f0-9]{32}$/.test(id);
const reasons = ['customer', 'duplicate', 'delivery', 'test'];
const integer = (n) => Number.isSafeInteger(n) && n >= 0;
const changed = () => {
  throw new EdgeError(409, 'refund_changed', '订单、可收回次数或账单已变化，请刷新退款列表后重新核对。');
};

function receipt(order) {
  const info = order.refundInfo;
  if (!info) return null;
  if (
    order.status !== 'refunded' ||
    !reasons.includes(info.reason) ||
    !integer(info.time) ||
    !integer(info.reclaimed) ||
    info.reclaimed > order.pack
  )
    throw Error('Invalid refund record');
  return {
    reason: info.reason,
    refundedAt: new Date(info.time).toISOString(),
    reclaimed: info.reclaimed,
  };
}

function report(book, state, revision, now) {
  const holds = new Map();
  for (const r of state.holds) {
    if (r.purchase && r.status === 'reserved') holds.set(r.purchase, (holds.get(r.purchase) ?? 0) + 1);
  }
  const items = [];
  for (const order of state.orders) {
    if (!['paid', 'refunded'].includes(order.status)) continue;
    const { id, channel, status, amount, bps, remaining, created } = order;
    if (
      !orderKey(id) ||
      typeof channel !== 'string' ||
      !Object.hasOwn(channelLabels, channel) ||
      !integer(amount) ||
      amount < 1 ||
      amount > 99999999 ||
      !integer(bps) ||
      bps > 10000 ||
      !integer(remaining) ||
      remaining > order.pack ||
      !integer(created)
    )
      throw Error('Invalid refund snapshot');
    // Return only order references, never customer IDs, tokens or request keys.
    // Reversals use the actual discounted price and the order's frozen fee rate.
    items.push({
      orderId: id,
      channel,
      currency: usesUsd(channel) ? 'USD' : 'CNY',
      amount,
      feeBps: bps,
      fee: Math.floor((amount * bps + 5000) / 10000),
      status,
      remaining,
      reserved: holds.get(id) ?? 0,
      createdAt: new Date(created).toISOString(),
      monthly: order.billing === 'monthly',
      salePosted: !!order.saleBatch,
      refundPosted: !!order.refundBatch,
      refund: receipt(order),
    });
  }
  const flow = book.settlement();
  return {
    mode: 'test',
    revision,
    asOf: new Date(now).toISOString(),
    automatic: flow.automatic,
    pendingRequests: Object.keys(flow.requests).length,
    items: items.reverse(),
  };
}

export async function refunds(db, origin, owner, id, data) {
  if (data === undefined) {
    const row = await db
      .prepare('SELECT id,name,offer,enabled,state,revision FROM projects WHERE id=? AND owner=?')
      .bind(id, owner)
      .first();
    if (!row) missing();
    // Create the preview from a disposable copy. Expired holds and terms
    // affect the amounts shown but reads must never commit ledger changes.
    const state = JSON.parse(row.state);
    const now = Date.now();
    return report(createBook(dto(row), state, origin, now), state, row.revision, now);
  }

  fields(data, ['orderId', 'reason', 'revision', 'remaining', 'confirm']);
  const { orderId, reason, revision, remaining, confirm } = data;
  check(
    orderKey(orderId) &&
      reasons.includes(reason) &&
      integer(revision) &&
      integer(remaining) &&
      remaining <= 100000 &&
      confirm === true,
    '请核对订单、选择原因并确认模拟全额退款。',
  );

  return projectOp(db, origin, 'id=? AND owner=?', [id, owner], (book, project, row, state) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) missing();
    // One immutable full refund per order. A retry cannot replace an older
    // reason or attribute an SDK/legacy refund to an operator in this view.
    if (order.status === 'refunded') {
      if (order.refundInfo?.reason !== reason) changed();
    } else {
      if (order.status !== 'paid' || row.revision !== revision || order.remaining !== remaining)
        changed();
      if (state.holds.some((r) => r.purchase === orderId && r.status === 'reserved'))
        throw new EdgeError(409, 'active_reservation', '该订单仍有任务预留，请先完成或释放预留。');
      book.refund(orderId);
      order.refundInfo = { reason, time: Date.now(), reclaimed: remaining };
    }
    return { mode: project.mode, orderId, ...receipt(order) };
  });
}
