import { channelLabels, usesUsd } from './pricing.mjs';
import { enqueue } from './events.mjs';
import { movements, makeBatch, sealOrders, statementCSV } from '../settlements.mjs';
// Only intentionally public errors may be serialized by the HTTP adapter.
export class EdgeError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function fail(status, code, message) {
  throw new EdgeError(status, code, message);
}
function check(ok, message = 'Invalid input') {
  if (!ok) fail(400, 'invalid_request', message);
}
const record = (v) =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
function fields(value, names) {
  check(
    record(value) && Object.keys(value).every((k) => names.includes(k)),
    'Unexpected fields or invalid request body',
  );
}
export const containsCredential = (value) =>
  typeof value === 'string' &&
  /(?:op_(?:test|admin|direct|live|service|ops|recovery|hook)|whsec|(?:creem|sk|rk)_(?:test|live))_[a-z0-9_-]{16,}/i.test(
    value,
  );
function identifier(value, name) {
  check(
    typeof value === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value) &&
      !containsCredential(value),
    'Invalid ' + name,
  );
}
const hex = () => crypto.randomUUID().replaceAll('-', '');
const iso = (time) => new Date(time).toISOString();
const channels = Object.keys(channelLabels);
const currency = (o) => (usesUsd(o.channel) ? 'USD' : 'CNY');
const feeFor = (o) => (o.status === 'paid' ? Math.floor((o.amount * o.bps + 5000) / 10000) : 0);
const valid = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;

// Anchor each manually purchased month to the successful payment, retaining
// UTC time-of-day and clamping the day to the last day of the following month.
function nextMonth(time) {
  const date = new Date(time);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + 2, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  check(Number.isFinite(date.getTime()), 'Invalid subscription date');
  return date.getTime();
}

// One request, one project snapshot. The caller commits its version atomically.
export function createBook(project, state, origin, now = Date.now()) {
  check(record(project), 'Invalid project');
  const { id, name, offer, feeBps } = project;
  const monthly = project.billing === 'monthly';
  identifier(id, 'project ID');
  check(
    !id.includes('.') &&
      project.mode === 'test' &&
      typeof project.enabled === 'boolean' &&
      typeof name === 'string' &&
      name.trim() &&
      name.length <= 60 &&
      !/[\x00-\x1f]/.test(name) &&
      valid(feeBps, 0, 10000) &&
      Array.isArray(project.channels) &&
      project.channels.length &&
      new Set(project.channels).size === project.channels.length &&
      project.channels.every((c) => channels.includes(c)),
    'Invalid project',
  );
  check(
    record(offer) &&
      valid(offer.free, 0, 100000) &&
      valid(offer.pack, 1, 100000) &&
      valid(offer.cny, 1, 99999999) &&
      valid(offer.usd, 1, 99999999),
    'Invalid offer',
  );
  let url;
  try {
    url = new URL(origin);
  } catch {
    fail(400, 'invalid_request', 'Invalid service origin');
  }
  check(
    url.origin === origin &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))),
    'Invalid service origin',
  );
  check(valid(now, 0, 8640000000000000 - 300000), 'Invalid time');
  check(record(state), 'Invalid project snapshot');
  if (!Object.keys(state).length)
    Object.assign(state, { projectId: id, free: {}, orders: [], holds: [] });
  if (state.projectId !== id) fail(404, 'not_found', 'Project not found');
  const { free, orders, holds } = state;
  check(record(free) && Array.isArray(orders) && Array.isArray(holds), 'Invalid project snapshot');

  // Only prefixed keys reach a JSON object. Identifiers such as "constructor" are legal.
  const freeFor = (customer) =>
    Object.hasOwn(free, '$' + customer) ? free['$' + customer] : offer.free;
  const remember = (customer) => {
    free['$' + customer] = freeFor(customer);
  };
  const byId = new Map(orders.map((o) => [o.id, o]));
  function find(id) {
    const row = byId.get(id);
    if (!row) fail(404, 'not_found', 'Order not found');
    return row;
  }
  function active() {
    if (!project.enabled) fail(403, 'project_paused', 'Project is paused');
  }
  // Entitlement expiry does not reverse a payment or any posted commission.
  // Keep subscription dates on the underlying order so the existing snapshot
  // transaction covers both payment and entitlement without a second write.
  const expired = (o) => o.billing === 'monthly' && o.periodEnd <= now;
  for (const order of orders) {
    if (order.status === 'paid' && expired(order)) order.remaining = 0;
  }
  function currentMonth(customerId) {
    return orders.find(
      (o) =>
        o.customerId === customerId && o.billing === 'monthly' && o.status === 'paid' && !expired(o),
    );
  }
  function subscription(customerId) {
    identifier(customerId, 'customerId');
    const last = orders.findLast(
      (o) =>
        o.customerId === customerId &&
        o.billing === 'monthly' &&
        (o.status === 'paid' || o.status === 'refunded'),
    );
    if (!last || last.status === 'refunded') {
      return {
        status: 'none',
        periodStart: null,
        periodEnd: null,
        remaining: 0,
        orderId: null,
        channel: null,
      };
    }
    return {
      status: expired(last) ? 'expired' : last.cancelledAt !== undefined ? 'cancelled' : 'active',
      periodStart: iso(last.periodStart),
      periodEnd: iso(last.periodEnd),
      remaining: last.remaining,
      orderId: last.id,
      channel: last.channel,
    };
  }
  function cancelSubscription(customerId, orderId) {
    identifier(customerId, 'customerId');
    identifier(orderId, 'orderId');
    const row = find(orderId);
    if (row.customerId !== customerId || row.billing !== 'monthly')
      fail(404, 'not_found', '找不到该客户的月订阅。');
    if (row.status !== 'paid' || expired(row))
      fail(409, 'subscription_inactive', '本期订阅已失效，请刷新后核对。');
    if (row.cancelledAt === undefined) {
      row.cancelledAt = now;
      orderEvent('subscription.cancelled', row);
    }
    return subscription(customerId);
  }
  function requireNewPeriod(customerId) {
    if (currentMonth(customerId))
      fail(409, 'subscription_active', '本期订阅仍有效，无需重复购买。请在本期结束后手动续订。');
  }
  function restore(r, status) {
    if (r.purchase) {
      const order = find(r.purchase);
      if (order.status === 'paid' && !expired(order)) order.remaining++;
    } else free['$' + r.customerId]++;
    r.status = status;
  }
  for (const r of holds) {
    if (r.status === 'reserved' && r.expires <= now) restore(r, 'expired');
  }

  function balance(customerId) {
    identifier(customerId, 'customerId');
    const trial = freeFor(customerId);
    let alipay = 0,
      wechat = 0,
      creem = 0,
      stripe = 0,
      reserved = 0;
    for (const row of orders) {
      if (row.customerId !== customerId || row.status !== 'paid') continue;
      if (row.channel === 'alipay') alipay += row.remaining;
      else if (row.channel === 'wechat') wechat += row.remaining;
      else if (row.channel === 'stripe') stripe += row.remaining;
      else creem += row.remaining;
    }
    for (const r of holds) if (r.customerId === customerId && r.status === 'reserved') reserved++;
    return {
      customerId,
      free: trial,
      alipay,
      creem,
      ...(project.channels.includes('wechat') || wechat ? { wechat } : {}),
      ...(project.channels.includes('stripe') || stripe ? { stripe } : {}),
      ...(monthly ? { subscription: subscription(customerId) } : {}),
      available: trial + alipay + wechat + creem + stripe,
      reserved,
    };
  }
  function orderJson(row) {
    const fee = feeFor(row);
    return {
      id: row.id,
      customerId: row.customerId,
      channel: row.channel,
      currency: currency(row),
      amount: row.amount,
      ...(row.linkId
        ? {
            linkId: row.linkId,
            listAmount: row.listAmount,
            discount: row.listAmount - row.amount,
            ...(row.couponId ? { couponId: row.couponId } : {}),
          }
        : {}),
      pack: row.pack,
      remaining: row.remaining,
      status: row.status,
      feeBps: row.bps,
      fee,
      net: row.status === 'paid' ? row.amount - fee : 0,
      createdAt: iso(row.created),
      ...(row.billing === 'monthly'
        ? {
            billing: 'monthly',
            periodStart: row.periodStart === undefined ? null : iso(row.periodStart),
            periodEnd: row.periodEnd === undefined ? null : iso(row.periodEnd),
          }
        : {}),
      checkoutUrl: origin + '/checkout/' + row.token,
    };
  }
  function orderEvent(type, row) {
    if (!state.webhooks?.active && !state.notifications) return;
    // Allowlist immutable public identifiers and amounts only. Neither
    // customer inputs nor the bearer checkout URL belong in an event.
    const { id: orderId, channel, currency, amount, pack, status, periodEnd } = orderJson(row);
    enqueue(
      state,
      type,
      { orderId, channel, currency, amount, pack, status, ...(periodEnd ? { periodEnd } : {}) },
      now,
    );
  }
  // Link pricing is calculated by the server in the payment transaction.
  // Never accept a discount or amount in the SDK checkout request.
  function checkout(data, key, pricing) {
    fields(data, ['customerId', 'channel']);
    identifier(key, 'Idempotency-Key');
    const { customerId, channel } = data;
    identifier(customerId, 'customerId');
    check(channels.includes(channel), 'Invalid channel');
    const old = orders.find((o) => o.idem === key);
    if (old) {
      if (old.customerId !== customerId || old.channel !== channel)
        fail(409, 'idempotency_conflict', 'Idempotency key already used for another request');
      return orderJson(old);
    }
    active();
    if (!project.channels.includes(channel)) fail(403, 'channel_disabled', 'Channel disabled');
    if (monthly) requireNewPeriod(customerId);
    const listAmount = currency(data) === 'CNY' ? offer.cny : offer.usd;
    if (pricing) {
      identifier(pricing.linkId, 'link ID');
      if (pricing.couponId) identifier(pricing.couponId, 'coupon ID');
      check(
        valid(pricing.discount, 0, listAmount - 1) &&
          Boolean(pricing.discount) === Boolean(pricing.couponId),
      );
    }
    const row = {
      id: 'ord_' + hex(),
      customerId,
      channel,
      idem: key,
      amount: listAmount - (pricing?.discount ?? 0),
      ...(pricing
        ? {
            linkId: pricing.linkId,
            listAmount,
            ...(pricing.couponId ? { couponId: pricing.couponId } : {}),
          }
        : {}),
      ...(monthly ? { billing: 'monthly' } : {}),
      pack: offer.pack,
      bps: feeBps,
      remaining: 0,
      status: 'pending',
      created: now,
      token: id + '.' + crypto.randomUUID(),
      nonce: hex() + hex(),
    };
    remember(customerId);
    orders.push(row);
    byId.set(row.id, row);
    orderEvent('order.created', row);
    return orderJson(row);
  }
  function page(token, action, nonce) {
    const row = orders.find((o) => o.token === token);
    if (!row) fail(404, 'not_found', 'Checkout not found');
    if (action !== undefined) {
      if (nonce !== row.nonce) fail(403, 'invalid_form', 'Invalid checkout form');
      check(action === 'pay' || action === 'cancel', 'Invalid checkout action');
      if (row.status === 'pending') {
        if (action === 'pay') active();
        if (action === 'pay' && row.billing === 'monthly') {
          requireNewPeriod(row.customerId);
          row.periodEnd = nextMonth(now);
          row.periodStart = now;
          // Close concurrent checkout links. They must not be reusable to
          // start a later term after a refund or the end of this month.
          for (const other of orders) {
            if (
              other !== row &&
              other.status === 'pending' &&
              other.billing === 'monthly' &&
              other.customerId === row.customerId
            ) {
              other.status = 'cancelled';
              other.superseded = true;
              orderEvent('order.cancelled', other);
            }
          }
        }
        row.status = action === 'pay' ? 'paid' : 'cancelled';
        row.remaining = action === 'pay' ? row.pack : 0;
        orderEvent(action === 'pay' ? 'order.paid' : 'order.cancelled', row);
        if (action === 'pay') postMovement();
      }
    }
    return {
      projectName: name,
      order: orderJson(row),
      token,
      nonce: row.nonce,
      ...(row.billing === 'monthly'
        ? {
            expired: expired(row),
            superseded: row.superseded === true,
            endsAtPeriod: row.cancelledAt !== undefined,
          }
        : {}),
    };
  }
  function listOrders(query = {}) {
    fields(query, ['customerId', 'limit', 'cursor']);
    const { customerId, cursor, limit = '20' } = query;
    check(typeof limit === 'string' && /^(?:[1-9][0-9]?|100)$/.test(limit), 'Limit must be 1–100');
    if (customerId !== undefined) identifier(customerId, 'customerId');
    const matches = (o) => customerId === undefined || o.customerId === customerId;
    let end = orders.length;
    if (cursor !== undefined) {
      end = orders.findIndex((o) => o.id === cursor && matches(o));
      check(end >= 0, 'Invalid cursor');
    }
    const items = [];
    for (let i = end - 1; i >= 0; i--) {
      if (!matches(orders[i])) continue;
      if (items.length === Number(limit)) return { items, nextCursor: items.at(-1).id };
      items.push(orderJson(orders[i]));
    }
    return { items, nextCursor: null };
  }
  function refund(id) {
    const row = find(id);
    if (row.status === 'refunded') return orderJson(row);
    if (row.status !== 'paid') fail(409, 'not_paid', 'Only paid orders can be refunded');
    if (holds.some((r) => r.purchase === id && r.status === 'reserved'))
      fail(409, 'active_reservation', 'Settle active reservations before refund');
    row.status = 'refunded';
    row.remaining = 0;
    orderEvent('order.refunded', row);
    postMovement();
    return orderJson(row);
  }
  function holdJson(r) {
    return {
      id: r.id,
      customerId: r.customerId,
      taskId: r.taskId,
      source: r.source,
      status: r.status,
      createdAt: iso(r.created),
      expiresAt: iso(r.expires),
    };
  }
  function reserve(data, textDigest) {
    fields(data, ['customerId', 'taskId']);
    const { customerId, taskId } = data;
    identifier(taskId, 'taskId');
    identifier(customerId, 'customerId');
    const old = holds.find((r) => r.customerId === customerId && r.taskId === taskId);
    if (old) {
      // Console runs include a digest. API-only reservations do not. Neither
      // may silently consume or replay a task created through the other path.
      if (old.textDigest !== textDigest)
        fail(409, 'task_conflict', '该任务号已用于其他请求，请更换任务号。');
      return holdJson(old);
    }
    active();
    const trial = freeFor(customerId);
    const paid = trial
      ? null
      : orders.find((o) => o.customerId === customerId && o.status === 'paid' && o.remaining > 0);
    if (!trial && !paid) {
      if (monthly && currentMonth(customerId))
        fail(
          402,
          'insufficient_credits',
          '本期额度不足。请等待正在进行的任务结束，或在本期结束后手动续订。',
        );
      fail(402, 'insufficient_credits', 'Not enough credits');
    }
    const row = {
      id: 'rsv_' + hex(),
      customerId,
      taskId,
      textDigest,
      source: paid?.channel ?? 'free',
      purchase: paid?.id ?? null,
      created: now,
      expires: paid?.billing === 'monthly' ? Math.min(paid.periodEnd, now + 300000) : now + 300000,
      status: 'reserved',
    };
    if (paid) paid.remaining--;
    else free['$' + customerId] = trial - 1;
    holds.push(row);
    return holdJson(row);
  }
  function settle(id, action) {
    const row = holds.find((r) => r.id === id);
    if (!row) fail(404, 'not_found', 'Reservation not found');
    if (action === undefined) return holdJson(row);
    check(action === 'commit' || action === 'release', 'Invalid reservation action');
    const status = action === 'commit' ? 'committed' : 'released';
    if (row.status === status) return holdJson(row);
    if (row.status !== 'reserved') fail(409, 'reservation_closed', 'Reservation is ' + row.status);
    if (status === 'released') restore(row, status);
    else row.status = status;
    return holdJson(row);
  }
  function totals() {
    const empty = () => ({ count: 0, amount: 0, fee: 0, net: 0 });
    const sums = { CNY: empty(), USD: empty() };
    for (const row of orders) {
      if (row.status !== 'paid') continue;
      const bucket = sums[currency(row)];
      bucket.count++;
      bucket.amount += row.amount;
      bucket.fee += feeFor(row);
      bucket.net = bucket.amount - bucket.fee;
    }
    return sums;
  }
  function report() {
    const { totals } = movements(orders);
    return { pending: totals, batches: (state.batches || []).slice(-20).reverse() };
  }
  function unposted() {
    return movements(orders).rows;
  }
  function closeStatement() {
    const { totals, rows } = movements(orders);
    if (!rows.length) fail(409, 'statement_changed', '没有待对账的明细。');
    const batch = makeBatch(totals, now);
    sealOrders(orders, batch.id);
    (state.batches ??= []).push(batch);
    enqueue(state, 'statement.closed', { batchId: batch.id, totals: batch.totals }, now);
    return batch;
  }
  function fees() {
    // Use every immutable batch, including those outside report()'s recent history.
    const batches = state.batches ?? [];
    const receipts = state.feeReceipts ?? [];
    function bucket(unit) {
      const fee = batches.reduce((sum, b) => sum + b.totals[unit].fee, 0);
      const collected = receipts.reduce((sum, r) => sum + (r.currency === unit ? r.amount : 0), 0);
      return { fee, collected, due: Math.max(0, fee - collected), credit: Math.max(0, collected - fee) };
    }
    return {
      batchId: batches.at(-1)?.id ?? null,
      batchCount: batches.length,
      buckets: { CNY: bucket('CNY'), USD: bucket('USD') },
      receipts: receipts.slice(-5).reverse(),
    };
  }
  // One statement ID covers both currencies. Any new posting invalidates
  // every outstanding quote, even when the amount in one currency is unchanged.
  // Read-only calls must leave legacy D1 snapshots untouched.
  function settlement() {
    return state.settlement ?? { automatic: false, revision: 0, requests: {}, history: [] };
  }
  function changed() {
    fail(409, 'settlement_changed', '账单或申请已变化，请刷新订单后重新核对。');
  }
  function updateFlow(flow) {
    flow.revision++;
    state.settlement = flow;
  }
  function finishRequest(request, status, receiptId) {
    const flow = settlement();
    delete flow.requests[request.currency];
    flow.history = [
      { ...request, status, resolvedAt: iso(now), ...(receiptId ? { receiptId } : {}) },
      ...flow.history,
    ].slice(0, 24);
    updateFlow(flow);
    enqueue(
      state,
      'settlement.' + status,
      {
        requestId: request.id,
        currency: request.currency,
        amount: request.amount,
        batchId: request.batchId,
        ...(receiptId ? { receiptId } : {}),
      },
      now,
    );
  }
  function postMovement() {
    const flow = settlement();
    for (const request of Object.values(flow.requests)) finishRequest(request, 'stale');
    if (flow.automatic) closeStatement();
  }
  function reconcile(data) {
    fields(data, ['automatic', 'revision', 'confirm']);
    const { automatic, revision, confirm } = data;
    check(typeof automatic === 'boolean' && Number.isSafeInteger(revision) && confirm === true);
    const flow = settlement();
    if (revision !== flow.revision || automatic === flow.automatic) changed();
    if (automatic && unposted().length)
      fail(409, 'statement_pending', '请先为现有交易生成对账单，再开启自动对账。');
    flow.automatic = automatic;
    updateFlow(flow);
  }
  function checkBill(data) {
    const { currency, amount, batchId, confirm } = data;
    check(
      (currency === 'USD' || currency === 'CNY') &&
        Number.isSafeInteger(amount) &&
        amount > 0 &&
        typeof batchId === 'string' &&
        confirm === true,
    );
    const bill = fees();
    if (bill.batchId !== batchId || unposted().length || amount !== bill.buckets[currency].due)
      changed();
  }
  function requestSettlement(data) {
    fields(data, ['currency', 'amount', 'batchId', 'revision', 'confirm']);
    const { currency, amount, batchId, revision } = data;
    check(Number.isSafeInteger(revision));
    checkBill(data);
    const flow = settlement();
    if (revision !== flow.revision || flow.requests[currency]) changed();
    flow.requests[currency] = {
      id: 'req_' + hex(),
      currency,
      amount,
      batchId,
      createdAt: iso(now),
      status: 'pending',
    };
    updateFlow(flow);
    enqueue(
      state,
      'settlement.requested',
      { requestId: flow.requests[currency].id, currency, amount, batchId },
      now,
    );
  }
  function pendingRequest(data) {
    const { currency, requestId, confirm } = data;
    check(
      (currency === 'USD' || currency === 'CNY') && typeof requestId === 'string' && confirm === true,
    );
    const request = settlement().requests[currency];
    if (!request || request.id !== requestId) changed();
    return request;
  }
  function withdrawSettlement(data) {
    fields(data, ['currency', 'requestId', 'confirm']);
    finishRequest(pendingRequest(data), 'withdrawn');
  }
  function resolveSettlement(data) {
    fields(data, ['currency', 'requestId', 'amount', 'batchId', 'action', 'confirm']);
    const { currency, amount, batchId, action, confirm } = data;
    check(action === 'approve' || action === 'reject');
    const request = pendingRequest(data);
    checkBill(data);
    if (request.amount !== amount || request.batchId !== batchId) changed();
    // Both changes share the same project CAS. No independent payment side effect.
    const receiptId = action === 'approve' ? collect({ currency, batchId, confirm }, request.id) : null;
    finishRequest(request, receiptId ? 'approved' : 'rejected', receiptId);
  }
  function collect(data, requestId) {
    fields(data, ['currency', 'batchId', 'confirm']);
    const { currency, batchId, confirm } = data;
    check(currency === 'CNY' || currency === 'USD', '请选择币种。');
    check(confirm === true, '请先确认模拟收款。');
    if (settlement().requests[currency]?.id !== requestId) changed();
    // Each CAS retry rechecks the last closed batch and recomputes the entire balance.
    const bill = fees();
    if (!batchId || batchId !== bill.batchId || unposted().length)
      fail(409, 'fees_changed', '账单已变化，请刷新订单并先完成对账。');
    const amount = bill.buckets[currency].due;
    if (!amount) fail(409, 'nothing_due', '该币种暂无应收，请刷新订单。');
    const id = 'fee_' + hex();
    (state.feeReceipts ??= []).push({
      id,
      currency,
      amount,
      batchId,
      createdAt: iso(now),
    });
    enqueue(state, 'fee.received', { receiptId: id, currency, amount, batchId }, now);
    return id;
  }
  function csv(batchId) {
    const batch = state.batches?.find((b) => b.id === batchId);
    if (!batch) fail(404, 'not_found', '找不到该批次。');
    return statementCSV(batch, movements(orders, batchId).rows);
  }
  return {
    report,
    unposted,
    closeStatement,
    settlement,
    reconcile,
    requestSettlement,
    withdrawSettlement,
    resolveSettlement,
    fees,
    collect,
    csv,
    balance,
    subscription,
    cancelSubscription,
    checkout,
    order: (id) => orderJson(find(id)),
    listOrders,
    refund,
    reserve,
    settle,
    page,
    totals,
  };
}
