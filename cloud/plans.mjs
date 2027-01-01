import { randomBytes } from 'node:crypto';
import { fail } from './ledger.mjs';
import { createCreem } from './creem.mjs';

// A developer's one-time purchase is independent of every application's test orders.
export function createPlans({ db, origin, billing = {}, now = Date.now, fetchImpl }) {
  const mode = billing.mode ?? 'mock';
  const amount = billing.amount ?? 990;
  if (!Number.isInteger(amount) || amount < 1 || amount > 99999999)
    throw Error('Invalid Pro price in USD cents');
  if (!['mock', 'test', 'live'].includes(mode)) throw Error('Invalid platform checkout mode');
  if (mode === 'live' && !billing.webhookSecret?.trim()) throw Error('Set the platform webhook secret');
  const gateway = mode === 'mock' ? null : createCreem({ ...billing, mode, amount, origin }, fetchImpl);
  const product = gateway?.productId ?? 'local-pro';
  db.exec(`
    CREATE TABLE IF NOT EXISTS plan_purchases (
      id TEXT PRIMARY KEY, developer TEXT NOT NULL REFERENCES developers(id),
      mode TEXT NOT NULL, product TEXT NOT NULL, amount INTEGER NOT NULL,
      checkout TEXT, url TEXT, receipt TEXT, created INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('creating','pending','paid','cancelled','refunded')),
      UNIQUE(mode,checkout), UNIQUE(mode,receipt)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_open_plan ON plan_purchases(developer,mode)
      WHERE status IN ('creating','pending','paid');
  `);
  const lookup = (id, developer) => {
    const row = db
      .prepare('SELECT * FROM plan_purchases WHERE developer=? AND id=? AND mode=?')
      .get(developer, id, mode);
    if (!row) fail(404, 'not_found', '找不到该笔套餐订单。');
    return row;
  };
  const current = (developer) =>
    db
      .prepare(
        "SELECT * FROM plan_purchases WHERE developer=? AND mode=? AND status IN ('creating','pending','paid')",
      )
      .get(developer, mode);
  const busy = new Set();
  function plan(developer) {
    const row = current(developer);
    const pro = row?.status === 'paid';
    return {
      mode,
      tier: pro ? 'pro' : 'free',
      limit: pro ? 10 : 1,
      amount: row?.amount ?? amount,
      ...(row?.status === 'pending' && { pending: { id: row.id, url: row.url } }),
    };
  }
  function sameOffer(row) {
    if (row.product !== product || row.amount !== amount)
      fail(409, 'plan_changed', '订单与当前配置不一致，请联系运营者核对，切勿再次购买。');
  }
  async function upgrade(developer) {
    let row = current(developer);
    if (row?.status === 'paid') fail(409, 'already_pro', '当前账号已开通 Pro。');
    if (row?.status === 'pending') return;
    if (row) sameOffer(row);
    if (!row) {
      const id = 'pro_' + randomBytes(16).toString('hex');
      db.prepare(
        `INSERT INTO plan_purchases(id,developer,mode,product,amount,created,status) VALUES(?,?,?,?,?,?,'creating')`,
      ).run(id, developer, mode, product, amount, now());
      row = lookup(id, developer);
    }
    const id = row.id;
    if (busy.has(id)) fail(409, 'processing', '正在创建收银台，请稍后刷新。');
    busy.add(id);
    try {
      // A failed create never exposes a checkout URL. Reuse the same reference on explicit retry.
      const { checkoutId, url } = gateway
        ? await gateway.create({ reference: id, returnUrl: origin + '/portal/return' })
        : { checkoutId: id, url: origin + '/portal/purchases/' + id };
      db.prepare(
        "UPDATE plan_purchases SET checkout=?,url=?,status='pending' WHERE id=? AND status='creating'",
      ).run(checkoutId, url, id);
    } catch {
      fail(502, 'provider_error', '创建收银台失败，请检查商品和渠道配置后重试。');
    } finally {
      busy.delete(id);
    }
  }
  function mock(id, developer, decision) {
    if (gateway) fail(404, 'not_found', '该收银台不可用。');
    const row = lookup(id, developer);
    if (decision !== undefined) {
      if (!['pay', 'cancel'].includes(decision)) fail(400, 'invalid_action', '请选择确认或取消。');
      db.prepare("UPDATE plan_purchases SET status=? WHERE id=? AND status='pending'").run(
        decision === 'pay' ? 'paid' : 'cancelled',
        id,
      );
    }
    const { status, amount } = lookup(row.id, developer);
    return { id, status, amount };
  }
  async function sync(id, developer) {
    const row = lookup(id, developer);
    if (!gateway || ['cancelled', 'refunded'].includes(row.status)) return row.status;
    if (!row.checkout) fail(409, 'not_ready', '订单暂未创建完成。');
    sameOffer(row);
    let result;
    try {
      result = await gateway.verify({ reference: id, checkoutId: row.checkout });
    } catch {
      fail(502, 'verification_failed', '尚未核实付款，请稍后再查询，不要重复付款。');
    }
    const { status, orderId } = result;
    if (status === 'paid' || status === 'refunded') {
      if (!orderId || (row.receipt && orderId !== row.receipt))
        fail(409, 'receipt_conflict', '订单标识不一致。');
      // A delayed success can never overwrite a refund. A different receipt cannot replace a settled one.
      db.prepare(
        `UPDATE plan_purchases SET status=?,receipt=? WHERE id=?
        AND status IN ('pending','paid') AND (receipt IS NULL OR receipt=?)`,
      ).run(status, orderId, id, orderId);
    } else if (status === 'cancelled') {
      db.prepare("UPDATE plan_purchases SET status='cancelled' WHERE id=? AND status='pending'").run(id);
    }
    return lookup(id, developer).status;
  }
  async function webhook(raw, signature) {
    if (!gateway || !billing.webhookSecret?.trim()) fail(404, 'disabled', '未开启平台回调。');
    let checkout;
    try {
      checkout = gateway.webhook(raw, signature);
    } catch {
      fail(400, 'invalid_webhook', '无效的回调。');
    }
    if (!checkout) return;
    const row =
      typeof checkout === 'string'
        ? db
            .prepare('SELECT id,developer FROM plan_purchases WHERE mode=? AND checkout=?')
            .get(mode, checkout)
        : db
            .prepare('SELECT id,developer FROM plan_purchases WHERE mode=? AND receipt=?')
            .get(mode, checkout.orderId);
    if (row) await sync(row.id, row.developer);
  }
  return { plan, upgrade, mock, sync, webhook };
}
