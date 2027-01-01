// A platform fee checkout is independent of merchant sales and Pro upgrades.
// Only server-side verification can settle a positive USD test invoice.
import { randomBytes } from 'node:crypto';
import { createCreem } from './creem.mjs';
import { fail, fields } from './ledger.mjs';

const missing = () => fail(404, 'not_found', '找不到该测试账单。');
const conflict = () => fail(409, 'fee_receipt_conflict', '缴费记录不一致，请联系运营者核对。');
const disabled = () => fail(403, 'fee_checkout_disabled', '未启用 Creem 测试缴费。');
const unavailable = () => fail(409, 'fee_product_missing', '请运营者配置与账单同价的测试商品。');
const noop = () => {};

export function createFeeCheckout(
  ledger,
  { fees, origin, config, fetchImpl = globalThis.fetch, now = Date.now },
) {
  const { db } = ledger;
  const enabled = config != null;
  const products = new Map();
  const apiKey = config?.apiKey;
  const gateway = (amount, productId, transport) =>
    createCreem({ origin, apiKey, mode: 'test', amount, productId }, transport);
  if (enabled) {
    try {
      fields(config, ['apiKey', 'products']);
      if (!Array.isArray(config.products) || !config.products.length) throw Error();
      const ids = new Set();
      for (const item of config.products) {
        fields(item, ['amount', 'productId']);
        const { amount, productId } = item;
        // Validate the fixed USD amount, origin and test-only key at startup.
        gateway(amount, productId, fetchImpl);
        if (products.has(amount) || ids.has(productId)) throw Error();
        products.set(amount, productId);
        ids.add(productId);
      }
    } catch {
      throw Error(
        'Invalid Creem fee test configuration. Check the test key and distinct fixed-price products.',
      );
    }
  }

  db.exec(`CREATE TABLE IF NOT EXISTS fee_checkouts(
      id TEXT PRIMARY KEY, invoice TEXT NOT NULL REFERENCES fee_invoices(id),
      product TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>0),
      status TEXT NOT NULL CHECK(status IN ('creating','pending','paid','refunded','cancelled')),
      checkout TEXT UNIQUE, url TEXT, receipt TEXT UNIQUE, created INTEGER NOT NULL,
      CHECK((status='pending') = (url IS NOT NULL)),
      CHECK((status IN ('paid','refunded')) = (receipt IS NOT NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS fee_one_checkout ON fee_checkouts(invoice) WHERE status!='cancelled';
    CREATE INDEX IF NOT EXISTS fee_attempt_history ON fee_checkouts(invoice);`);
  const latest = db.prepare('SELECT * FROM fee_checkouts WHERE invoice=? ORDER BY rowid DESC LIMIT 1');

  // Resolve the invoice through the merchant's current project, store and mode
  // before inspecting any existing attempt. A foreign invoice never yields a URL.
  function read(project, binding, id) {
    if (binding?.mode !== 'test') missing();
    const bill = fees.invoice(project, binding, id);
    const attempt = latest.get(bill.id);
    if (
      attempt &&
      (bill.amount !== attempt.amount || (attempt.status === 'paid') !== (bill.status === 'paid'))
    )
      conflict();
    return { bill, attempt };
  }
  function view({ bill, attempt }) {
    const product = products.get(bill.amount);
    if (!attempt) return bill.status === 'open' && product ? { status: 'ready' } : null;
    const { status } = attempt;
    return status === 'pending' && product === attempt.product
      ? { status, checkoutUrl: attempt.url }
      : { status };
  }
  function describe(project, binding, id) {
    return binding?.mode === 'test' ? view(read(project, binding, id)) : null;
  }

  // The Creem adapter redacts provider errors. Keep authorization errors apart
  // and remember whether the POST might already have reached the provider.
  async function send(row, guard, create) {
    let submitted = false,
      denial;
    const provider = gateway(row.amount, row.product, (url, options) => {
      try {
        guard();
      } catch (error) {
        denial = error;
        throw error;
      }
      if (options.method === 'POST') submitted = true;
      return fetchImpl(url, options);
    });
    try {
      return create
        ? await provider.create({ reference: row.id, returnUrl: origin + '/portal/return' })
        : await provider.verify({ reference: row.id, checkoutId: row.checkout });
    } catch {
      if (create && !submitted)
        db.prepare("UPDATE fee_checkouts SET status='cancelled' WHERE id=? AND status='creating'").run(
          row.id,
        );
      if (denial) throw denial;
      if (!create) fail(502, 'fee_verification_failed', '尚未核实本次缴费，请稍后查询，勿重复付款。');
      if (submitted)
        fail(502, 'fee_checkout_unconfirmed', '收银台创建结果待核实，请联系运营者核对，勿重复付款。');
      fail(502, 'fee_preflight_failed', '未提交缴费订单，请核对 Creem 测试商品及价格后重试。');
    }
  }

  async function start(project, binding, id, guard = noop) {
    if (!enabled) disabled();
    const reservation = ledger.transact(() => {
      guard();
      const state = read(project, binding, id);
      const { bill, attempt } = state;
      if (attempt && attempt.status !== 'cancelled') return { existing: view(state) };
      if (bill.status !== 'open') fail(409, 'no_balance', '无需缴费。');
      const product = products.get(bill.amount);
      if (!product) unavailable();
      const row = { id: 'fc_' + randomBytes(16).toString('hex'), amount: bill.amount, product };
      // A crash or timeout after reserving the reference must never implicitly
      // submit a second checkout. Only a confirmed cancellation permits a retry.
      db.prepare(
        `INSERT INTO fee_checkouts(id,invoice,product,amount,status,created)
        VALUES(?,?,?,?,'creating',?)`,
      ).run(row.id, id, product, bill.amount, now());
      return { row };
    });
    if (reservation.existing) return reservation.existing;
    const { row } = reservation;
    const { checkoutId, url } = await send(row, guard, true);
    // If authorization expired in flight, keep the provider reference for the
    // owner's next session but never return the link to this caller.
    const saved = db
      .prepare(
        `UPDATE OR IGNORE fee_checkouts SET checkout=?,url=?,status='pending'
        WHERE id=? AND status='creating'`,
      )
      .run(checkoutId, url, row.id);
    guard();
    if (!saved.changes) conflict();
    return describe(project, binding, id);
  }

  async function sync(project, binding, id, guard = noop) {
    if (!enabled) disabled();
    guard();
    const { attempt: row } = read(project, binding, id);
    if (!row) missing();
    if (!['pending', 'paid'].includes(row.status)) return { status: row.status };
    // Use the price and product actually submitted, even after a catalog change.
    const { status, orderId } = await send(row, guard, false);
    return ledger.transact(() => {
      guard();
      const { attempt: current } = read(project, binding, id);
      if (current?.id !== row.id || current.checkout !== row.checkout) conflict();
      if (current.status === 'refunded' || current.status === 'cancelled')
        return { status: current.status };
      if (status === 'paid' || status === 'refunded') {
        if (!orderId || (current.receipt && current.receipt !== orderId)) conflict();
        if (status !== current.status) {
          const result = db
            .prepare(
              `UPDATE OR IGNORE fee_checkouts SET receipt=?,status=?,url=NULL
            WHERE id=? AND status IN ('pending','paid')`,
            )
            .run(orderId, status, row.id);
          if (!result.changes) conflict();
          if (status === 'paid') fees.collect(project, binding, id);
          else if (current.status === 'paid') {
            // Reverse this test receipt only. The invoice lines, merchant
            // orders and carry-forward credit remain unchanged.
            const restored = db
              .prepare(
                `UPDATE fee_invoices SET paid=NULL
              WHERE id=? AND project=? AND product=? AND mode='test' AND paid IS NOT NULL`,
              )
              .run(id, project, binding.productId);
            if (!restored.changes) conflict();
          }
        }
      } else if (current.status === 'pending' && status === 'cancelled') {
        db.prepare("UPDATE fee_checkouts SET status='cancelled',url=NULL WHERE id=?").run(row.id);
      }
      return describe(project, binding, id);
    });
  }
  return { enabled, describe, start, sync };
}
