// Public playground only. No persistence, credentials or provider calls.
export function createSession(offer, rewrite = (text) => text) {
  const { free: trial, pack, cny, usd } = offer;
  const valid = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  if (
    !valid(trial, 0, 100_000) ||
    !valid(pack, 1, 100_000) ||
    !valid(cny, 1, 99_999_999) ||
    !valid(usd, 1, 99_999_999)
  )
    throw new RangeError('无效的试用次数、次数包或价格。');
  if (typeof rewrite !== 'function') throw new TypeError('请提供文案改写函数。');

  let free = trial;
  let pending = null;
  let lastText = null;
  let result = null;
  const orders = [];
  const checkout = () => (orders[0]?.status === 'pending' ? orders[0] : null);
  const credit = () => orders.findLast((o) => o.status === 'paid' && o.remaining > 0);

  function snapshot() {
    const paid = orders.reduce((sum, o) => sum + o.remaining, 0);
    return {
      offer: { free: trial, pack, cny, usd },
      free,
      paid,
      available: free + paid,
      pending: pending !== null,
      selected: checkout()?.channel ?? null,
      result,
      orders: orders.map((o) => ({ ...o })),
    };
  }

  function run(text) {
    // This single-task demo treats consecutive submissions of identical text as retries.
    if (
      pending !== null ||
      text === lastText ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 1000
    )
      return snapshot();
    result = null;
    lastText = null;
    const order = credit();
    if (!free && !order) {
      pending = text;
      return snapshot();
    }
    let output;
    try {
      output = rewrite(text);
    } catch {
      // Keep every unused credit if the simulated business operation fails.
      return snapshot();
    }
    if (typeof output !== 'string' || !output.trim()) return snapshot();
    if (free) free--;
    else order.remaining--;
    lastText = text;
    result = output;
    return snapshot();
  }

  function skipTrial() {
    if (free && pending === null && !credit()) {
      free = 0;
      lastText = null;
    }
    return snapshot();
  }

  function choose(channel) {
    if (pending !== null && !checkout() && (channel === 'alipay' || channel === 'creem')) {
      orders.unshift({
        id: 'demo_' + String(orders.length + 1).padStart(4, '0'),
        channel,
        amount: channel === 'alipay' ? cny : usd,
        fee: 0,
        remaining: 0,
        status: 'pending',
      });
    }
    return snapshot();
  }

  function confirm() {
    const order = checkout();
    if (!order || pending === null) return snapshot();
    order.status = 'paid';
    order.remaining = pack;
    order.fee = Math.floor((order.amount * 100 + 5000) / 10000);
    const text = pending;
    pending = null;
    return run(text);
  }

  function cancel() {
    const order = checkout();
    if (order) order.status = 'cancelled';
    pending = null;
    return snapshot();
  }

  function refund(id) {
    const order = orders.find((o) => o.id === id);
    if (order?.status === 'paid') {
      order.status = 'refunded';
      order.remaining = 0;
      order.fee = 0;
    }
    return snapshot();
  }

  return { run, skipTrial, choose, confirm, cancel, refund, snapshot };
}
