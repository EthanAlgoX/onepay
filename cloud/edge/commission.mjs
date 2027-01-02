// Project volume counts orders, never a sum of different currencies.
// Count by UTC creation month so historical rows need no payment-time migration.
export function monthStart(now) {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}
export function qualified(orders = [], now = Date.now()) {
  const start = monthStart(now);
  return orders.reduce(
    (n, o) => n + Number(o.status === 'paid' && o.created >= start && o.created <= now),
    0,
  );
}
export function validSteps(base, steps) {
  if (
    !Number.isSafeInteger(base) ||
    base < 0 ||
    base > 1000 ||
    !Array.isArray(steps) ||
    steps.length > 2
  )
    return false;
  let after = 0,
    bps = base;
  for (const item of steps) {
    if (
      !item ||
      typeof item !== 'object' ||
      Object.keys(item).length !== 2 ||
      !Number.isSafeInteger(item.after) ||
      item.after <= after ||
      item.after > 1000 ||
      !Number.isSafeInteger(item.bps) ||
      item.bps < 0 ||
      item.bps >= bps
    )
      return false;
    ({ after, bps } = item);
  }
  return true;
}
export function currentRate(base, steps, count) {
  if (!steps?.length) return { feeBps: base };
  if (!validSteps(base, steps) || !Number.isSafeInteger(count) || count < 0)
    throw Error('Invalid commission schedule');
  const feeBps = steps.findLast((step) => count >= step.after)?.bps ?? base;
  return { feeBps, feePlan: { base, steps, count } };
}
