import { randomBytes } from 'node:crypto';
import { fail } from './ledger.mjs';
import { createCreem, CreemPreflightError } from './creem.mjs';

// A developer's one-time purchase is independent of every application's test orders.
export function createPlans({ db, origin, billing = {}, now = Date.now, fetchImpl }) {
  const mode = billing.mode ?? 'mock';
  const amount = billing.amount ?? 990;
  if (!Number.isInteger(amount) || amount < 1 || amount > 99999999)
    throw Error('Invalid Pro price in USD cents');
  if (!['mock', 'test', 'live'].includes(mode)) throw Error('Invalid platform checkout mode');
  if (mode === 'live' && !billing.webhookSecret?.trim()) throw Error('Set the platform webhook secret');
  const gateway = mode === 'mock' ? null : createCreem({ ...billing, mode, amount, origin }, fetchImpl);
  const autoSync = Boolean(gateway) && (billing.autoSync ?? true);
  const day = 86_400_000;
  const interval = 30_000;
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
    CREATE INDEX IF NOT EXISTS plan_history ON plan_purchases(developer, mode, created);
    CREATE INDEX IF NOT EXISTS plan_reconcile ON plan_purchases(mode, status, created);
    CREATE TABLE IF NOT EXISTS plan_checks (
      purchase TEXT PRIMARY KEY REFERENCES plan_purchases(id),
      checked INTEGER NOT NULL, due INTEGER NOT NULL, failures INTEGER NOT NULL
    );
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
  const inFlight = new Map();
  const checkingOrders = new Map();
  const webhookReads = new Set();
  const history = db.prepare(`
    SELECT p.id,p.status,p.amount,p.created,c.checked,c.failures
    FROM plan_purchases p LEFT JOIN plan_checks c ON c.purchase=p.id
    WHERE p.developer=? AND p.mode=? ORDER BY p.created DESC,p.rowid DESC LIMIT 5`);
  function plan(developer) {
    const row = current(developer);
    const pro = row?.status === 'paid';
    return {
      mode,
      autoSync: autoSync && row?.status === 'pending' && row.created >= now() - day,
      history: history.all(developer, mode).map((item) => ({
        id: item.id,
        amount: item.amount,
        status: item.status,
        createdAt: new Date(item.created).toISOString(),
        lastCheckedAt: item.checked == null ? null : new Date(item.checked).toISOString(),
        checkFailed: item.failures > 0,
      })),
      tier: pro ? 'pro' : 'free',
      limit: pro ? 10 : 1,
      amount: row?.amount ?? amount,
      ...(row?.status === 'pending' && { pending: { id: row.id, url: row.url } }),
    };
  }
  async function upgrade(developer) {
    const row = current(developer);
    if (row?.status === 'paid') fail(409, 'already_pro', '当前账号已开通 Pro。');
    if (row?.status === 'pending') return;
    // A surviving 'creating' row could already have been submitted before a disconnect or restart.
    if (row) fail(409, 'processing', '收银台创建结果待确认，请刷新或联系运营者核对，勿重复付款。');
    const id = 'pro_' + randomBytes(16).toString('hex');
    db.prepare(
      `INSERT INTO plan_purchases(id,developer,mode,product,amount,created,status) VALUES(?,?,?,?,?,?,'creating')`,
    ).run(id, developer, mode, product, amount, now());
    try {
      const { checkoutId, url } = gateway
        ? await gateway.create({ reference: id, returnUrl: origin + '/portal/return' })
        : { checkoutId: id, url: origin + '/portal/purchases/' + id };
      db.prepare(
        "UPDATE plan_purchases SET checkout=?,url=?,status='pending' WHERE id=? AND status='creating'",
      ).run(checkoutId, url, id);
    } catch (error) {
      if (error instanceof CreemPreflightError) {
        db.prepare("UPDATE plan_purchases SET status='cancelled' WHERE id=? AND status='creating'").run(
          id,
        );
        fail(502, 'provider_error', '未提交收银台订单，请检查商品和渠道配置后重试。');
      }
      fail(502, 'provider_error', '收银台创建结果待确认，请联系运营者核对，勿重复付款。');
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
  function record(id, status, failed) {
    const checked = now();
    const previous = db.prepare('SELECT failures FROM plan_checks WHERE purchase=?').get(id);
    const failures = failed ? Math.min((previous?.failures ?? 0) + 1, 6) : 0;
    const created = db.prepare('SELECT created FROM plan_purchases WHERE id=?').get(id).created;
    const age = checked - created;
    const pendingDelay = age < 300_000 ? interval : age < 3_600_000 ? 300_000 : 3_600_000;
    const delay = failed
      ? Math.min(interval * 2 ** (failures - 1), 900_000)
      : status === 'paid'
        ? day / 2
        : pendingDelay;
    db.prepare(
      `INSERT INTO plan_checks(purchase,checked,due,failures) VALUES(?,?,?,?)
      ON CONFLICT(purchase) DO UPDATE SET checked=excluded.checked,due=excluded.due,failures=excluded.failures`,
    ).run(id, checked, checked + delay, failures);
  }
  async function sync(id, developer) {
    const row = lookup(id, developer);
    if (!gateway) {
      record(id, row.status, false);
      return row.status;
    }
    if (['cancelled', 'refunded'].includes(row.status)) return row.status;
    if (!row.checkout) fail(409, 'not_ready', '订单暂未创建完成。');
    // Always authorize before joining a check, including webhook and timer races.
    if (inFlight.has(id)) return inFlight.get(id);
    const task = verify(row)
      .then(
        (status) => {
          record(id, status, false);
          return status;
        },
        (error) => {
          record(id, row.status, true);
          throw error;
        },
      )
      .finally(() => inFlight.delete(id));
    inFlight.set(id, task);
    return task;
  }
  async function verify(row) {
    const { id, developer } = row;
    // Existing checkouts are verified against their original, server-stored offer.
    const verifier =
      row.product === product && row.amount === amount
        ? gateway
        : createCreem(
            { ...billing, mode, origin, amount: row.amount, productId: row.product },
            fetchImpl,
          );
    let result, checking;
    try {
      result = await verifier.verify({
        reference: id,
        checkoutId: row.checkout,
        // Before the first transaction read, a refund can reference an order not yet
        // persisted locally. This temporary mapping only locates a fresh verification.
        onOrder(orderId) {
          checking = orderId;
          checkingOrders.set(orderId, { id, developer });
        },
      });
    } catch {
      fail(502, 'verification_failed', '尚未核实付款，请稍后再查询，不要重复付款。');
    } finally {
      if (checkingOrders.get(checking)?.id === id) checkingOrders.delete(checking);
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
    const task = checkAfterEvent(checkout);
    webhookReads.add(task);
    try {
      await task;
    } finally {
      webhookReads.delete(task);
    }
  }
  async function checkAfterEvent(checkout) {
    const row =
      typeof checkout === 'string'
        ? db
            .prepare('SELECT id,developer FROM plan_purchases WHERE mode=? AND checkout=?')
            .get(mode, checkout)
        : (db
            .prepare('SELECT id,developer FROM plan_purchases WHERE mode=? AND receipt=?')
            .get(mode, checkout.orderId) ?? checkingOrders.get(checkout.orderId));
    if (!row) return;
    // Never acknowledge a new event using a read started before its arrival.
    // Events waiting on the same old read can still share the next verification.
    const prior = inFlight.get(row.id);
    if (prior) await Promise.allSettled([prior]);
    await sync(row.id, row.developer);
  }
  // Poll existing references only. Never create a checkout, retry a charge or
  // infer payment from the age of an order or the contents of a webhook.
  async function reconcile() {
    if (!autoSync) return;
    const time = now();
    const due = db
      .prepare(
        `
      SELECT p.id,p.developer FROM plan_purchases p LEFT JOIN plan_checks c ON c.purchase=p.id
      WHERE p.mode=? AND p.checkout IS NOT NULL AND (
        (p.status='pending' AND p.created>=?) OR (p.status='paid' AND p.created>=?)
      ) AND coalesce(c.due,p.created+?)<=?
      ORDER BY coalesce(c.due,p.created),p.rowid LIMIT 5`,
      )
      .all(mode, time - day, time - 30 * day, interval, time);
    const results = await Promise.allSettled(due.map((row) => sync(row.id, row.developer)));
    for (const result of results) {
      if (result.status === 'rejected' && result.reason?.code !== 'verification_failed')
        console.error('OnePay plan check failed');
    }
  }
  let timer;
  function start() {
    if (!autoSync || timer) return;
    timer = setInterval(() => {
      reconcile().catch(() => console.error('OnePay plan reconciliation unavailable'));
    }, interval);
    timer.unref();
  }
  function stop() {
    clearInterval(timer);
    timer = undefined;
    return Promise.allSettled([...inFlight.values(), ...webhookReads]);
  }
  return { plan, upgrade, mock, sync, webhook, reconcile, start, stop };
}
