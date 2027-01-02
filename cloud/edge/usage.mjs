// A task is a reservation. The ledger records its start time, not the eventual
// commit time. A retry reuses the same row. A refund doesn't undo work done.
const dayMs = 86400000;
const sources = new Set(['free', 'alipay', 'wechat', 'creem', 'stripe']);

function empty(stripe = false) {
  return {
    committed: 0,
    customers: 0,
    free: 0,
    paid: 0,
    alipay: 0,
    wechat: 0,
    creem: 0,
    monthly: 0,
    reserved: 0,
    released: 0,
    expired: 0,
    ...(stripe ? { stripe: 0 } : {}),
  };
}

export function usageReport(state, now = Date.now()) {
  // Keep previous projects' wire and CSV schema stable.
  const stripe =
    state.orders?.some((o) => o.channel === 'stripe') || state.holds?.some((h) => h.source === 'stripe');
  const start = (Math.floor(now / dayMs) - 29) * dayMs;
  const days = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(start + i * dayMs).toISOString().slice(0, 10),
    ...empty(stripe),
  }));
  const customers = days.map(() => new Set());
  const monthly = new Set();
  for (const order of state.orders ?? []) {
    if (order.billing === 'monthly') monthly.add(order.id);
  }
  for (const hold of state.holds ?? []) {
    const { created, status, source, customerId, purchase } = hold;
    if (!Number.isSafeInteger(created) || created < start || created > now) continue;
    const i = Math.floor((created - start) / dayMs);
    const day = days[i];
    if (status === 'committed' && sources.has(source)) {
      day.committed++;
      day[source]++;
      if (source !== 'free') {
        day.paid++;
        if (monthly.has(purchase)) day.monthly++;
      }
      customers[i].add(customerId);
      day.customers = customers[i].size;
    } else if (status === 'released') day.released++;
    else if (status === 'expired' || (status === 'reserved' && hold.expires <= now)) day.expired++;
    else if (status === 'reserved') day.reserved++;
  }
  function total(window) {
    const counts = empty(stripe);
    const distinct = new Set();
    for (let i = days.length - window; i < days.length; i++) {
      for (const key of Object.keys(counts)) counts[key] += days[i][key];
      for (const customer of customers[i]) distinct.add(customer);
    }
    counts.customers = distinct.size;
    return counts;
  }
  return { asOf: new Date(now).toISOString(), days, totals: { 7: total(7), 30: total(30) } };
}

// Deliberately export only a bounded date and non-negative integers. Never
// include free text from the project, customers, orders or task identifiers.
export function usageCSV(days) {
  const fields = Object.keys(empty(days.some((day) => Object.hasOwn(day, 'stripe'))));
  const lines = [['dateUTC', ...fields].join(',')];
  for (const day of days) {
    const values = fields.map((name) => day[name]);
    if (
      typeof day.date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day.date) ||
      !values.every((value) => Number.isSafeInteger(value) && value >= 0)
    )
      throw Error('Invalid daily usage');
    lines.push([day.date, ...values].join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
