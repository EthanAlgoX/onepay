// The public beta's developer plan never changes a project's buyer entitlements.
// Imports are shared with the private Worker, which has no merchant plan tables.
export const FREE_LIMIT = 10;
export const PRO_LIMIT = 30;
export const PLAN_PRICE = 990;

export function planInfo(pro) {
  return pro ? { tier: 'pro', limit: PRO_LIMIT } : { tier: 'free', limit: FREE_LIMIT };
}

export async function quota(db, owner) {
  const paid = await db
    .prepare("SELECT 1 FROM merchant_plan_orders WHERE owner=? AND status='paid'")
    .bind(owner)
    .first();
  return planInfo(paid);
}
