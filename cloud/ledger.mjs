import { createStatements } from './statements.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function fail(status, code, message) {
  throw new ApiError(status, code, message);
}
export function check(ok, message = 'Invalid input') {
  if (!ok) fail(400, 'invalid_request', message);
}
export function fields(value, names) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => names.includes(k)),
    'Unexpected fields or invalid request body',
  );
}
export function identifier(input, name = 'identifier') {
  check(
    typeof input === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(input),
    'Invalid ' + name,
  );
  return input;
}
const random = (length = 32) => randomBytes(length).toString('hex');
const digest = (s) => createHash('sha256').update(s).digest('hex');
const same = (a, b) =>
  typeof a === 'string' && timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
const iso = (n) => new Date(n).toISOString();
const methods = ['alipay', 'creem'];
const positive = (n) => Number.isSafeInteger(n) && n >= 1;
export const defaults = {
  name: 'CopyLab',
  offer: { free: 1, pack: 20, cny: 1990, usd: 499 },
  feeBps: 100,
  channels: methods,
};
export function validateProject(values) {
  fields(values, ['name', 'offer', 'feeBps', 'channels']);
  const { name, offer, feeBps = 100, channels = methods } = values;
  check(
    typeof name === 'string' && name.trim() && name.length <= 60 && !/[\x00-\x1f]/.test(name),
    'Invalid name',
  );
  fields(offer, ['free', 'pack', 'cny', 'usd']);
  check(
    Number.isInteger(offer.free) &&
      offer.free >= 0 &&
      offer.free <= 100000 &&
      positive(offer.pack) &&
      offer.pack <= 100000 &&
      positive(offer.cny) &&
      offer.cny < 100000000 &&
      positive(offer.usd) &&
      offer.usd < 100000000,
    'Invalid offer. Use integer minor units',
  );
  check(Number.isInteger(feeBps) && feeBps >= 0 && feeBps <= 10000, 'Invalid feeBps');
  check(
    Array.isArray(channels) &&
      channels.length > 0 &&
      new Set(channels).size === channels.length &&
      channels.every((x) => methods.includes(x)),
    'Invalid channels',
  );
  return { name: name.trim(), offer, feeBps, channels };
}

// Pin the database under a write lock before initialization can rotate the
// default key. Existing pre-v1.8 test data can be adopted in place. Never
// reclassify an unmarked historical database as a production ledger.
function bindEnvironment(db, profile) {
  const conflict = () => {
    throw Error(
      'OnePay ledger environment mismatch. Keep the original database and use an isolated ledger.',
    );
  };
  if (profile !== 'test' && profile !== 'live') conflict();
  db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try {
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all()
        .map((row) => row.name),
    );
    const record = tables.has('meta')
      ? db.prepare("SELECT value FROM meta WHERE name='payment_environment'").get()
      : null;
    if (record && record.value !== profile) conflict();
    if (!record) {
      if (
        tables.size &&
        (profile === 'live' ||
          !tables.has('meta') ||
          !tables.has('projects') ||
          !db.prepare("SELECT 1 FROM meta WHERE name='signing'").get())
      )
        conflict();
      for (const table of ['direct_keys', 'direct_orders', 'plan_purchases', 'fee_invoices']) {
        if (
          tables.has(table) &&
          db.prepare('SELECT 1 FROM ' + table + " WHERE mode='live' LIMIT 1").get()
        )
          conflict();
      }
      db.exec('CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)');
      db.prepare("INSERT INTO meta(name,value) VALUES ('payment_environment',?)").run(profile);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
export function openLedger({
  file,
  origin,
  apiKey,
  adminKey,
  now = Date.now,
  holdSeconds = 300,
  paymentEnvironment = 'test',
}) {
  if (!/^op_test_[a-f0-9]{64}$/.test(apiKey || '')) throw Error('A valid ONEPAY_API_KEY is required');
  if (adminKey && !/^op_admin_[a-f0-9]{64}$/.test(adminKey)) throw Error('Invalid ONEPAY_ADMIN_KEY');
  if (!positive(holdSeconds) || holdSeconds > 3600)
    throw Error('Reservation TTL must be 1–3600 seconds');
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  try {
    bindEnvironment(db, paymentEnvironment);
  } catch (error) {
    db.close();
    throw error;
  }
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, settings TEXT NOT NULL, auth TEXT UNIQUE NOT NULL, enabled INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customers (
      project TEXT REFERENCES projects(id), customer TEXT, free INTEGER NOT NULL CHECK(free>=0),
      PRIMARY KEY(project,customer)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, project TEXT NOT NULL, customer TEXT NOT NULL,
      idem TEXT NOT NULL, channel TEXT NOT NULL, amount INTEGER NOT NULL, pack INTEGER NOT NULL,
      bps INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','paid','cancelled','refunded')),
      remaining INTEGER NOT NULL CHECK(remaining>=0 AND remaining<=pack), created INTEGER NOT NULL,
      UNIQUE(project,idem), FOREIGN KEY(project,customer) REFERENCES customers(project,customer)
    );
    CREATE INDEX IF NOT EXISTS by_customer ON orders(project,customer,status);
    CREATE INDEX IF NOT EXISTS by_project ON orders(project);
    CREATE TABLE IF NOT EXISTS holds (
      id TEXT PRIMARY KEY, project TEXT NOT NULL, customer TEXT NOT NULL, task TEXT NOT NULL,
      source TEXT NOT NULL, purchase TEXT REFERENCES orders(id), created INTEGER NOT NULL, expires INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('reserved','committed','released','expired')),
      UNIQUE(project,customer,task), FOREIGN KEY(project,customer) REFERENCES customers(project,customer)
    );
    CREATE INDEX IF NOT EXISTS active_holds ON holds(project,status,expires);
    CREATE INDEX IF NOT EXISTS hold_order ON holds(purchase,status);
  `);
  const exec = (sql, ...args) => db.prepare(sql).run(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  function transact(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  const signing = transact(() => {
    exec("INSERT OR IGNORE INTO meta VALUES ('signing',?)", random());
    // Bind the operator-managed default key to the default project. Other tenants
    // have independent, individually rotatable keys and cannot affect this one.
    exec(
      "INSERT INTO projects VALUES('prj_default',?,?,1) ON CONFLICT(id) DO UPDATE SET auth=excluded.auth",
      JSON.stringify(defaults),
      digest(apiKey),
    );
    return one("SELECT value FROM meta WHERE name='signing'").value;
  });
  const sign = (message) => createHmac('sha256', signing).update(message).digest('hex');
  const tokenFor = (id) => id + '.' + sign('checkout/' + id);
  function unpack(row) {
    if (!row) fail(404, 'not_found', 'Project not found');
    return { id: row.id, ...JSON.parse(row.settings), enabled: Boolean(row.enabled), mode: 'test' };
  }
  const project = (id) => unpack(one('SELECT * FROM projects WHERE id=?', id));
  function authenticate(bearer, admin = false) {
    if (admin && adminKey && same(bearer, adminKey)) return;
    if (!admin && /^op_test_[a-f0-9]{64}$/.test(bearer || '')) {
      const row = one('SELECT * FROM projects WHERE auth=?', digest(bearer));
      if (row) return unpack(row);
    }
    fail(401, 'unauthorized', 'Missing or invalid API key');
  }
  function provision(values) {
    const validated = validateProject(values),
      id = 'prj_' + random(16),
      key = 'op_test_' + random();
    exec('INSERT INTO projects VALUES(?,?,?,1)', id, JSON.stringify(validated), digest(key));
    return { project: project(id), apiKey: key };
  }
  function rotate(id) {
    project(id);
    if (id === 'prj_default')
      fail(409, 'managed_key', 'Change ONEPAY_API_KEY and restart to rotate the default key');
    const key = 'op_test_' + random();
    exec('UPDATE projects SET auth=? WHERE id=?', digest(key), id);
    return { project: project(id), apiKey: key };
  }
  function enable(id, enabled) {
    check(typeof enabled === 'boolean', 'Expected enabled');
    exec('UPDATE projects SET enabled=? WHERE id=?', Number(enabled), id);
    return project(id);
  }
  function requireActive(p) {
    if (!p.enabled) fail(403, 'project_paused', 'Project is paused');
  }
  function customer(p, id) {
    identifier(id, 'customerId');
    exec('INSERT OR IGNORE INTO customers VALUES(?,?,?)', p.id, id, p.offer.free);
  }
  function restore(row, status) {
    if (row.purchase)
      exec("UPDATE orders SET remaining=remaining+1 WHERE id=? AND status='paid'", row.purchase);
    else
      exec('UPDATE customers SET free=free+1 WHERE project=? AND customer=?', row.project, row.customer);
    exec('UPDATE holds SET status=? WHERE id=?', status, row.id);
  }
  // Every call is synchronous under the same write lock. Reconciliation also
  // runs after a restart and is committed before any subsequent business error.
  function sweep(p) {
    transact(() => {
      for (const row of all(
        "SELECT * FROM holds WHERE project=? AND status='reserved' AND expires<=?",
        p.id,
        now(),
      ))
        restore(row, 'expired');
    });
  }
  function balance(p, id) {
    identifier(id, 'customerId');
    const r = one(
      "SELECT coalesce(sum(CASE WHEN channel='alipay' THEN remaining ELSE 0 END),0) AS alipay,coalesce(sum(CASE WHEN channel='creem' THEN remaining ELSE 0 END),0) AS creem FROM orders WHERE project=? AND customer=? AND status='paid'",
      p.id,
      id,
    );
    const free =
      one('SELECT free FROM customers WHERE project=? AND customer=?', p.id, id)?.free ?? p.offer.free;
    const reserved = one(
      "SELECT count(*) AS n FROM holds WHERE project=? AND customer=? AND status='reserved'",
      p.id,
      id,
    ).n;
    return { customerId: id, free, ...r, available: free + r.alipay + r.creem, reserved };
  }
  function orderJson(r) {
    if (!r) fail(404, 'not_found', 'Order not found');
    const paid = r.status === 'paid' ? r.amount : 0,
      fee = Math.floor((paid * r.bps + 5000) / 10000);
    return {
      id: r.id,
      customerId: r.customer,
      channel: r.channel,
      currency: r.channel === 'alipay' ? 'CNY' : 'USD',
      amount: r.amount,
      pack: r.pack,
      remaining: r.remaining,
      status: r.status,
      feeBps: r.bps,
      fee,
      net: paid - fee,
      createdAt: iso(r.created),
      checkoutUrl: origin + '/checkout/' + tokenFor(r.id),
    };
  }
  const order = (p, id) => orderJson(one('SELECT * FROM orders WHERE project=? AND id=?', p.id, id));
  function checkout(p, data, key) {
    fields(data, ['customerId', 'channel']);
    identifier(key, 'Idempotency-Key');
    const { customerId, channel } = data;
    identifier(customerId, 'customerId');
    check(methods.includes(channel), 'Invalid channel');
    const old = one('SELECT * FROM orders WHERE project=? AND idem=?', p.id, key);
    if (old) {
      if (old.customer !== customerId || old.channel !== channel)
        fail(409, 'idempotency_conflict', 'Idempotency key already used for another request');
      return orderJson(old);
    }
    requireActive(p);
    if (!p.channels.includes(channel)) fail(403, 'channel_disabled', 'Channel disabled');
    customer(p, customerId);
    const id = 'ord_' + random(16);
    exec(
      "INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,'pending',0,?)",
      id,
      p.id,
      customerId,
      key,
      channel,
      channel === 'alipay' ? p.offer.cny : p.offer.usd,
      p.offer.pack,
      p.feeBps,
      now(),
    );
    return order(p, id);
  }
  function page(token, action, nonce) {
    const id = token.split('.')[0];
    if (!/^ord_[a-f0-9]{32}$/.test(id) || !same(token, tokenFor(id)))
      fail(404, 'not_found', 'Checkout not found');
    const r = one('SELECT * FROM orders WHERE id=?', id);
    if (!r) fail(404, 'not_found', 'Checkout not found');
    const p = project(r.project),
      proof = sign('form/' + id);
    // The browser can revisit a paid receipt without any intervening API call.
    if (action === undefined && r.status === 'paid') sweep(p);
    if (action !== undefined) {
      if (!same(nonce, proof)) fail(403, 'invalid_form', 'Invalid checkout form');
      check(['pay', 'cancel'].includes(action), 'Invalid checkout action');
      if (r.status === 'pending') {
        if (action === 'pay') requireActive(p);
        exec(
          "UPDATE orders SET status=?,remaining=? WHERE id=? AND status='pending'",
          action === 'pay' ? 'paid' : 'cancelled',
          action === 'pay' ? r.pack : 0,
          id,
        );
      }
    }
    return { projectName: p.name, order: order(p, id), token, nonce: proof };
  }
  function listOrders(p, query) {
    fields(query, ['customerId', 'limit', 'cursor']);
    const { customerId, cursor, limit = '20' } = query;
    check(/^[1-9][0-9]?$|^100$/.test(limit), 'Limit must be 1–100');
    let where = 'project=?',
      args = [p.id];
    if (customerId !== undefined) {
      where += ' AND customer=?';
      args.push(identifier(customerId, 'customerId'));
    }
    if (cursor !== undefined) {
      const prev = one('SELECT rowid AS seq FROM orders WHERE ' + where + ' AND id=?', ...args, cursor);
      check(prev, 'Invalid cursor');
      where += ' AND rowid<?';
      args.push(prev.seq);
    }
    const rows = all(
      'SELECT * FROM orders WHERE ' + where + ' ORDER BY rowid DESC LIMIT ?',
      ...args,
      Number(limit) + 1,
    );
    return {
      items: rows.slice(0, Number(limit)).map(orderJson),
      nextCursor: rows.length > Number(limit) ? rows[Number(limit) - 1].id : null,
    };
  }
  function refund(p, id) {
    const r = order(p, id);
    if (r.status === 'refunded') return r;
    if (r.status !== 'paid') fail(409, 'not_paid', 'Only paid orders can be refunded');
    if (one("SELECT 1 FROM holds WHERE purchase=? AND status='reserved'", id))
      fail(409, 'active_reservation', 'Settle active reservations before refund');
    exec("UPDATE orders SET status='refunded',remaining=0 WHERE id=?", id);
    return order(p, id);
  }
  function holdJson(r) {
    if (!r) fail(404, 'not_found', 'Reservation not found');
    return {
      id: r.id,
      customerId: r.customer,
      taskId: r.task,
      source: r.source,
      status: r.status,
      createdAt: iso(r.created),
      expiresAt: iso(r.expires),
    };
  }
  const find = (p, id) => one('SELECT * FROM holds WHERE project=? AND id=?', p.id, id);
  function reserve(p, data) {
    fields(data, ['customerId', 'taskId']);
    const { customerId, taskId } = data;
    identifier(taskId, 'taskId');
    customer(p, customerId);
    const existing = one(
      'SELECT * FROM holds WHERE project=? AND customer=? AND task=?',
      p.id,
      customerId,
      taskId,
    );
    if (existing) return holdJson(existing);
    requireActive(p);
    let source = 'free',
      purchase = null;
    if (
      !exec(
        'UPDATE customers SET free=free-1 WHERE project=? AND customer=? AND free>0',
        p.id,
        customerId,
      ).changes
    ) {
      const r = one(
        "SELECT * FROM orders WHERE project=? AND customer=? AND status='paid' AND remaining>0 ORDER BY rowid LIMIT 1",
        p.id,
        customerId,
      );
      if (!r) fail(402, 'insufficient_credits', 'Not enough credits');
      exec('UPDATE orders SET remaining=remaining-1 WHERE id=?', r.id);
      source = r.channel;
      purchase = r.id;
    }
    const id = 'rsv_' + random(16),
      time = now();
    exec(
      "INSERT INTO holds VALUES(?,?,?,?,?,?,?,?,'reserved')",
      id,
      p.id,
      customerId,
      taskId,
      source,
      purchase,
      time,
      time + holdSeconds * 1000,
    );
    return holdJson(find(p, id));
  }
  function settle(p, id, action) {
    const r = find(p, id);
    const current = holdJson(r);
    if (!action) return current;
    const result = action === 'commit' ? 'committed' : 'released';
    if (r.status === result) return current;
    if (r.status !== 'reserved') fail(409, 'reservation_closed', 'Reservation is ' + r.status);
    if (result === 'released') restore(r, 'released');
    else exec("UPDATE holds SET status='committed' WHERE id=?", id);
    return holdJson(find(p, id));
  }
  return {
    db,
    statements: createStatements(db, fail, now),
    project,
    authenticate,
    provision,
    rotate,
    enable,
    order,
    listOrders,
    checkout,
    page,
    refund,
    balance,
    reserve,
    settle,
    sweep,
    transact,
    close: () => db.close(),
  };
}
