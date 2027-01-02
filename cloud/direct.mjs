// The merchant's own Creem store uses a separate credential, order table and
// fulfillment path. Neither a simulated payment nor a plan order can reach it.
import { createHash, randomBytes } from 'node:crypto';
import { createPaymentRail } from './payment-rail.mjs';
import { paymentDecision } from './payment-core.mjs';
import { createCreem } from './creem.mjs';
import { check, fail, fields, identifier } from './ledger.mjs';

const digest = (s) => createHash('sha256').update(s).digest('hex');
const directKey = (key) => typeof key === 'string' && /^op_direct_[a-f0-9]{64}$/.test(key);
const deny = () => fail(401, 'unauthorized', 'Missing or invalid merchant key');
const missing = () => fail(404, 'not_found', 'Merchant order not found');
const invalid = () => {
  throw Error('Invalid direct merchant configuration');
};
const scope = (m) => [m.projectId, m.mode, m.productId];
const conflict = () => fail(409, 'receipt_conflict', 'Conflicting provider receipt');

export function createDirect(
  ledger,
  {
    origin,
    merchants = [],
    fees,
    activate = ledger.transact,
    allowLive = false,
    fetchImpl = globalThis.fetch,
    now = Date.now,
  },
) {
  const { db } = ledger;
  const exec = (q, ...args) => db.prepare(q).run(...args);
  const one = (q, ...args) => db.prepare(q).get(...args);
  const projects = new Map(),
    keys = new Map();
  const active = (m) => {
    if (!one('SELECT 1 FROM direct_active WHERE project=? AND binding=?', m.projectId, m.binding))
      deny();
    return ledger.project(m.projectId).enabled;
  };
  const requireActive = (m) => {
    if (!active(m)) fail(403, 'project_paused', 'Project is paused');
  };
  if (!Array.isArray(merchants)) invalid();
  for (const item of merchants) {
    fields(item, ['projectId', 'mode', 'key', 'apiKey', 'productId', 'webhookSecret']);
    const { projectId, mode, key, apiKey, productId, webhookSecret } = item;
    if (
      !directKey(key) ||
      keys.has(digest(key)) ||
      projects.has(projectId) ||
      typeof projectId !== 'string' ||
      !/^prj_(?:default|[a-f0-9]{32})$/.test(projectId) ||
      (webhookSecret !== undefined &&
        (typeof webhookSecret !== 'string' ||
          !webhookSecret.trim() ||
          webhookSecret === key ||
          webhookSecret === apiKey)) ||
      (mode === 'live' && !webhookSecret)
    )
      invalid();
    const p = ledger.project(projectId);
    if (!p.channels.includes('creem')) invalid();
    const amount = p.offer.usd;
    const m = {
      projectId,
      mode,
      amount,
      productId,
      callbacks: !!webhookSecret,
      binding: digest(JSON.stringify([projectId, mode, key, apiKey, productId, webhookSecret, amount])),
    };
    const config = { mode, apiKey, productId, webhookSecret, amount, allowLive, origin };
    m.gateway = createCreem(config, (url, options) => {
      active(m);
      return fetchImpl(url, options);
    });
    // Each attempt tracks whether it actually crossed the POST boundary.
    m.attempt = (onSubmit) =>
      createCreem(config, (url, options) => {
        if (options.method === 'POST') {
          requireActive(m);
          onSubmit();
        }
        return fetchImpl(url, options);
      });
    projects.set(projectId, m);
    keys.set(digest(key), m);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS direct_keys (
      digest TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), mode TEXT NOT NULL, product TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS direct_active (
      project TEXT PRIMARY KEY REFERENCES projects(id), binding TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS direct_orders (
      id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id), mode TEXT NOT NULL,
      product TEXT NOT NULL, customer TEXT NOT NULL, idem TEXT NOT NULL,
      amount INTEGER NOT NULL, created INTEGER NOT NULL, checkout TEXT, receipt TEXT, url TEXT,
      status TEXT NOT NULL CHECK(status IN ('creating','pending','paid','cancelled','refunded')),
      UNIQUE(project,mode,idem), UNIQUE(mode,checkout), UNIQUE(mode,receipt)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS direct_open ON direct_orders(project,mode,customer)
      WHERE status IN ('creating','pending');
    CREATE INDEX IF NOT EXISTS direct_history ON direct_orders(project,mode,product,created);
  `);
  // Changing mode, product or project must never silently repurpose a test key.
  activate(() => {
    exec('DELETE FROM direct_active');
    for (const [hash, m] of keys) {
      exec('INSERT OR IGNORE INTO direct_keys VALUES(?,?,?,?)', hash, ...scope(m));
      if (
        !one(
          'SELECT 1 FROM direct_keys WHERE digest=? AND project=? AND mode=? AND product=?',
          hash,
          ...scope(m),
        )
      )
        invalid();
      exec('INSERT INTO direct_active VALUES(?,?)', m.projectId, m.binding);
    }
  });

  const describe = (projectId) => {
    const m = projects.get(projectId);
    if (!m) return null;
    active(m);
    return { mode: m.mode, productId: m.productId };
  };
  function view(row, includeUrl = false) {
    return {
      id: row.id,
      customerId: row.customer,
      status: row.status,
      amount: row.amount,
      currency: 'USD',
      mode: row.mode,
      createdAt: new Date(row.created).toISOString(),
      ...(includeUrl && row.status === 'pending' && row.url && { checkoutUrl: row.url }),
    };
  }
  const scoped = 'SELECT * FROM direct_orders WHERE project=? AND mode=? AND product=?';
  const list = (projectId) => {
    const m = projects.get(projectId);
    if (!m) return [];
    active(m);
    return db
      .prepare(scoped + ' ORDER BY created DESC,rowid DESC LIMIT 20')
      .all(...scope(m))
      .map((r) => view(r));
  };
  // Estimate against the current project rate and verified base prices only.
  // Refunds (including partial reversals) are excluded, never booked as money owed.
  function estimate(projectId) {
    const m = projects.get(projectId);
    if (!m) return null;
    active(m);
    const bps = ledger.project(projectId).feeBps;
    const row = one(
      "SELECT count(*) AS sales,coalesce(sum(amount),0) AS gross,coalesce(sum((amount*CAST(? AS INTEGER)+5000)/10000),0) AS fee FROM direct_orders WHERE project=? AND mode=? AND product=? AND status='paid'",
      bps,
      ...scope(m),
    );
    return { ...row, bps };
  }
  const lookup = (m, id) => {
    const row = one(scoped + ' AND id=?', ...scope(m), id);
    if (!row) missing();
    return row;
  };
  async function checkout(m, data, idem) {
    fields(data, ['customerId']);
    identifier(idem, 'Idempotency-Key');
    const customer = identifier(data.customerId, 'customerId');
    check(
      [customer, idem].every(
        (value) => !/^(?:op_(?:direct|test|admin)|creem_(?:live|test))_/i.test(value),
      ),
      'Use opaque customer and purchase IDs',
    );
    requireActive(m);
    const row = ledger.transact(() => {
      const old = one(
        'SELECT * FROM direct_orders WHERE project=? AND mode=? AND idem=?',
        m.projectId,
        m.mode,
        idem,
      );
      if (old) {
        if (old.customer !== customer || old.product !== m.productId || old.amount !== m.amount)
          fail(409, 'idempotency_conflict', 'Idempotency key already in use');
        return old;
      }
      if (
        one(
          "SELECT 1 FROM direct_orders WHERE project=? AND mode=? AND customer=? AND status IN ('creating','pending')",
          m.projectId,
          m.mode,
          customer,
        )
      )
        fail(409, 'checkout_open', 'Reconcile the existing order before requesting another checkout');
      const id = 'dir_' + randomBytes(16).toString('hex');
      exec(
        "INSERT INTO direct_orders(id,project,mode,product,customer,idem,amount,created,status) VALUES(?,?,?,?,?,?,?,?,'creating')",
        id,
        ...scope(m),
        customer,
        idem,
        m.amount,
        now(),
      );
      return { id };
    });
    if (row.status) return view(row, true);
    const { id } = row;
    let result,
      submitted = false;
    try {
      const gateway = m.attempt(() => {
        submitted = true;
      });
      result = await gateway.create({ reference: id, returnUrl: origin + '/direct/return' });
    } catch {
      if (!submitted) {
        exec("UPDATE direct_orders SET status='cancelled' WHERE id=? AND status='creating'", id);
        requireActive(m);
        fail(502, 'preflight_failed', 'Check merchant product settings. No checkout submitted');
      }
      // A POST may have succeeded despite a timeout. Persist the lock through
      // restarts. A signed event plus a fresh verification can recover it.
      fail(502, 'checkout_unconfirmed', 'Reconcile this order. Do not submit a new checkout');
    }
    const { checkoutId, url } = result;
    // If permissions changed in flight, retain the provider locator for
    // reconciliation but never release the old checkout link to the caller.
    exec(
      "UPDATE OR IGNORE direct_orders SET checkout=?,url=?,status='pending' WHERE id=? AND status='creating'",
      checkoutId,
      url,
      id,
    );
    requireActive(m);
    const current = lookup(m, id);
    if (current.checkout !== checkoutId) conflict();
    return view(current, true);
  }

  const checking = new Map(),
    receipts = new Map();
  async function verify(m, row, checkoutId) {
    if (row.amount !== m.amount) fail(409, 'offer_changed', 'Original price required for verification');
    let result, receipt;
    try {
      result = await m.gateway.verify({
        reference: row.id,
        checkoutId,
        onOrder(orderId) {
          receipt = orderId;
          receipts.set(orderId, row.id);
        },
      });
    } catch {
      fail(502, 'verification_failed', 'Could not verify the merchant order');
    } finally {
      if (receipts.get(receipt) === row.id) receipts.delete(receipt);
    }
    active(m);
    const { status, orderId } = result;
    // The adapter has validated the provider's full checkout, order and
    // transaction. Compare that normalized observation against the stored intent.
    const decision = paymentDecision(
      {
        channel: 'creem',
        mode: row.mode,
        reference: row.id,
        amount: row.amount,
        currency: 'USD',
        status: row.status,
      },
      {
        channel: 'creem',
        mode: m.gateway.mode,
        reference: row.id,
        amount: m.gateway.amount,
        currency: 'USD',
        status,
      },
    );
    if (decision === 'reject' || decision === 'stale') conflict();
    if (status === 'paid' || status === 'refunded') {
      if (!orderId || (row.receipt && row.receipt !== orderId)) conflict();
      exec(
        `UPDATE OR IGNORE direct_orders SET receipt=?,checkout=?,status=?,url=NULL
        WHERE id=? AND status IN ('creating','pending','paid')
        AND (receipt IS NULL OR receipt=?) AND (checkout IS NULL OR checkout=?)`,
        orderId,
        checkoutId,
        status,
        row.id,
        orderId,
        checkoutId,
      );
      const current = lookup(m, row.id);
      if (current.checkout !== checkoutId || current.receipt !== orderId) conflict();
    } else if (status === 'cancelled') {
      exec(
        "UPDATE direct_orders SET status='cancelled',url=NULL WHERE id=? AND status='pending'",
        row.id,
      );
    }
    const latest = lookup(m, row.id);
    if (latest.status === 'paid' && status !== 'paid') conflict();
    if (latest.status === 'creating') fail(409, 'not_ready', 'Checkout not confirmed');
  }
  async function sync(m, id, recovery) {
    active(m);
    const row = lookup(m, id);
    if (row.status === 'cancelled' || row.status === 'refunded') return;
    const checkoutId = row.checkout || recovery;
    if (!checkoutId) fail(409, 'not_ready', 'Checkout not confirmed');
    if (!checking.has(id)) {
      const task = verify(m, row, checkoutId).finally(() => checking.delete(id));
      checking.set(id, task);
    }
    await checking.get(id);
  }
  async function webhook(projectId, raw, signature) {
    const m = projects.get(projectId);
    if (!m?.callbacks) fail(404, 'disabled', 'Merchant webhook not configured');
    active(m);
    let locator;
    try {
      locator = m.gateway.webhook(raw, signature);
    } catch {
      fail(400, 'invalid_webhook', 'Invalid merchant webhook');
    }
    if (!locator) return;
    const event = JSON.parse(raw.toString());
    await rail.accept(m, event, locator, event.object?.request_id);
  }
  async function processNotification(m, job) {
    let row, recovery;
    if (job.checkout) {
      const locator = job.checkout;
      row = one(scoped + ' AND checkout=?', ...scope(m), locator);
      if (!row) {
        const ref = job.reference;
        if (typeof ref === 'string' && /^dir_[a-f0-9]{32}$/.test(ref)) {
          row = one(scoped + " AND id=? AND status='creating'", ...scope(m), ref);
          recovery = locator;
        }
      }
    } else {
      row = one(scoped + ' AND receipt=?', ...scope(m), job.receipt);
      const checkingId = receipts.get(job.receipt);
      if (!row && checkingId) row = one(scoped + ' AND id=?', ...scope(m), checkingId);
    }
    if (!row) return 'unmatched';
    // A webhook arriving during verification needs a read that starts after it.
    const prior = checking.get(row.id);
    if (prior) await Promise.allSettled([prior]);
    await sync(m, row.id, recovery);
    return lookup(m, row.id).status;
  }
  const rail = createPaymentRail({ db, now, verify: processNotification, bindings: projects, active });
  async function request(bearer, method, path, data, idempotencyKey, after = '0') {
    const m = directKey(bearer) && keys.get(digest(bearer));
    if (!m) deny();
    active(m);
    if (
      path === '/v1/direct/events' ||
      path === '/v1/direct/recovery' ||
      path.startsWith('/v1/direct/recovery/')
    )
      return rail.request(m, method, path, data, after);
    if (method === 'GET' && path === '/v1/direct/fees' && fees)
      return fees.report(m.projectId, describe(m.projectId));
    if (method === 'POST' && path === '/v1/direct/checkouts') return checkout(m, data, idempotencyKey);
    const route = path.match(/^\/v1\/direct\/orders\/(dir_[a-f0-9]{32})(\/sync)?$/);
    if (!route || method !== (route[2] ? 'POST' : 'GET')) missing();
    const id = route[1];
    if (route[2]) {
      fields(data, []);
      await sync(m, id);
    }
    return view(lookup(m, id), active(m));
  }
  return { describe, list, estimate, request, webhook, drain: rail.drain };
}
