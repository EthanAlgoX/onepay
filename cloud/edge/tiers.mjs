// The public beta's developer plan never changes a project's buyer entitlements.
// Imports are shared with the private Worker, which has no merchant plan tables.
export const FREE_LIMIT = 10;
export const PRO_LIMIT = 30;
export const PLAN_PRICE = 990;
export const TERM_PRICE = 299;
export const TERM_MS = 30 * 86400000;
// The immutable server-generated ID distinguishes the product independently
// of price. Legacy pln_<uuid> orders never expire. updated is fixed while paid.
export function activePlanSQL(now = Date.now()) {
  if (!Number.isSafeInteger(now)) throw Error('Invalid plan timestamp');
  return `status='paid' AND (id NOT GLOB 'pln_30d_*' OR updated>${now - TERM_MS})`;
}

export function planInfo(pro) {
  return pro ? { tier: 'pro', limit: PRO_LIMIT } : { tier: 'free', limit: FREE_LIMIT };
}

export async function quota(db, owner) {
  const paid = await db
    .prepare(`SELECT 1 FROM merchant_plan_orders WHERE owner=? AND ${activePlanSQL()}`)
    .bind(owner)
    .first();
  return planInfo(paid);
}
