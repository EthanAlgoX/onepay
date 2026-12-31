import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { confirmPayment, consumeAlipay, openCheckout } from './gateways';
import { startCheckout, lookup, checkSandbox, status, verifiedReference } from './sandbox/config';
import { generateReport } from './report';
import type { Offer } from './prompt';
import type { Channel, GatewayOrder, Order, Snapshot, Task } from './types';

// One local Node process. Keep the per-account queue across Next.js hot reloads.
const runtime = globalThis as typeof globalThis & {
  demoBilling?: { db: DatabaseSync; queues: Map<string, Promise<void>>; version: number };
};

function storage() {
  if (runtime.demoBilling?.version === 4) return runtime.demoBilling;
  const file = process.env.DEMO_DB || resolve('.data/ledger.sqlite');
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = runtime.demoBilling?.db ?? new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS accounts (
      user TEXT PRIMARY KEY, free INTEGER NOT NULL, pack INTEGER NOT NULL,
      cny INTEGER NOT NULL, usd INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS purchases (
      user TEXT REFERENCES accounts ON DELETE CASCADE, id TEXT NOT NULL, channel TEXT NOT NULL,
      amount INTEGER NOT NULL, pack INTEGER NOT NULL, created INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','paid','cancelled','refunded')),
      task_id TEXT,
      PRIMARY KEY(user,id)
    );
    -- Only sandbox orders have server-generated public references. Neither
    -- the browser nor a notification is allowed to choose a provider binding.
    CREATE TABLE IF NOT EXISTS sandbox_orders (
      user TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL, reference TEXT NOT NULL UNIQUE,
      binding TEXT NOT NULL, checkout_id TEXT UNIQUE, url TEXT, transaction_id TEXT,
      remaining INTEGER NOT NULL DEFAULT 0 CHECK(remaining>=0),
      UNIQUE(channel,transaction_id), PRIMARY KEY(user,id),
      FOREIGN KEY(user,id) REFERENCES purchases ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS sale_rates (
      user TEXT NOT NULL, id TEXT NOT NULL, fee_bps INTEGER NOT NULL CHECK(fee_bps BETWEEN 0 AND 10000),
      PRIMARY KEY(user,id), FOREIGN KEY(user,id) REFERENCES purchases ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS creem_batches (
      user TEXT, id TEXT, remaining INTEGER NOT NULL CHECK(remaining >= 0),
      PRIMARY KEY(user,id), FOREIGN KEY(user,id) REFERENCES purchases ON DELETE CASCADE
    );
    -- This table stands in for the remote quota service. No local credits for Alipay.
    CREATE TABLE IF NOT EXISTS alipay_remote (
      user TEXT, id TEXT, remaining INTEGER NOT NULL CHECK(remaining >= 0),
      PRIMARY KEY(user,id), FOREIGN KEY(user,id) REFERENCES purchases ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS jobs (
      user TEXT REFERENCES accounts ON DELETE CASCADE, id TEXT NOT NULL,
      topic TEXT NOT NULL, source TEXT, purchase TEXT, result TEXT, created INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('waiting','settling','done')),
      blocked INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(user,id), FOREIGN KEY(user,purchase) REFERENCES purchases ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS events (
      user TEXT REFERENCES accounts ON DELETE CASCADE, id TEXT PRIMARY KEY,
      at INTEGER NOT NULL, text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_by_user ON events(user);
  `);
  // An old waiting row could be either a failed request or a paywall. Require a
  // fresh blocked attempt before attaching an order to an ambiguous legacy row.
  transact(db, () => {
    if (
      !db
        .prepare('PRAGMA table_info(purchases)')
        .all()
        .some((row) => row.name === 'task_id')
    ) {
      db.exec('ALTER TABLE purchases ADD COLUMN task_id TEXT');
    }
    if (
      !db
        .prepare('PRAGMA table_info(jobs)')
        .all()
        .some((row) => row.name === 'blocked')
    ) {
      db.exec('ALTER TABLE jobs ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0');
    }
  });
  const queues = runtime.demoBilling?.queues ?? new Map<string, Promise<void>>();
  return (runtime.demoBilling = { db, queues, version: 4 });
}

const mockNames = { alipay: '支付宝即刻收', creem: 'Creem', free: '免费' };
const tables = { alipay: 'alipay_remote', creem: 'creem_batches' };

function channel(value: unknown): Channel {
  if (value !== 'alipay' && value !== 'creem') throw new Error('请选择支付宝或 Creem。');
  return value;
}

function offerFor(value: Offer): Offer {
  const valid = (n: number, low: number, high: number) => Number.isInteger(n) && n >= low && n <= high;
  if (
    !value ||
    !valid(value.free, 0, 100000) ||
    !valid(value.pack, 1, 100000) ||
    !valid(value.cny, 1, 99999999) ||
    !valid(value.usd, 1, 99999999)
  ) {
    throw new Error('请检查免费次数、套餐次数和价格，价格须为正整数分。');
  }
  return { free: value.free, pack: value.pack, cny: value.cny, usd: value.usd };
}

function transact(db: DatabaseSync, write: () => void) {
  db.exec('BEGIN IMMEDIATE');
  try {
    write();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// SDK calls and report generation always run outside SQLite transactions.
// Serialize commands (including reads and reset) only for this demo account.
export type Mode = 'sandbox' | 'mock';
export function ledgerDatabase() {
  return storage().db;
}
export function ledgerUser(session: string, mode: Mode = 'mock') {
  return createHash('sha256')
    .update(mode === 'sandbox' ? 'sandbox:' + session : session)
    .digest('hex')
    .slice(0, 32);
}
export async function run(
  session: string,
  action: string,
  data: any = {},
  mode: Mode = 'mock',
): Promise<Snapshot> {
  if (typeof session !== 'string' || !session.trim()) throw new Error('会话无效，请刷新后重试。');
  const user = ledgerUser(session, mode);
  return serialized(user, action, data, mode);
}

export async function notifyProvider(c: Channel, raw: string, signature: string) {
  const reference = await verifiedReference(c, raw, signature);
  if (!reference) return;
  const row = storage()
    .db.prepare('SELECT user,id FROM sandbox_orders WHERE reference=? AND channel=?')
    .get(reference, c);
  if (!row) return; // A store can serve multiple apps.
  const state = await serialized(
    String(row.user),
    'sync',
    { id: String(row.id), callback: true },
    'sandbox',
  );
  if (!state.orders.some((o) => o.reference === reference && o.status === 'paid'))
    throw Error('平台查单尚未确认到账。');
}

async function serialized(user: string, action: string, data: any, mode: Mode) {
  const { db, queues } = storage();
  const previous = queues.get(user);
  let unlock!: () => void;
  const current = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  queues.set(user, current);
  try {
    await previous;
    const state = await command(db, user, action, data ?? {}, mode);
    return mode === 'sandbox' ? { ...state, sandbox: status() } : state;
  } finally {
    unlock();
    if (queues.get(user) === current) queues.delete(user);
  }
}

async function command(
  db: DatabaseSync,
  user: string,
  action: string,
  data: any,
  mode: Mode,
): Promise<Snapshot> {
  const sandbox = mode === 'sandbox';
  const names = sandbox ? { alipay: '支付宝沙箱', creem: 'Creem 测试', free: '免费' } : mockNames;
  if (sandbox && ['pay', 'refund', 'cancel', 'replay', 'reset'].includes(action))
    throw Error('官方沙箱禁止本地模拟支付、撤单或退款。');
  function log(text: string) {
    db.prepare('INSERT INTO events VALUES(?,?,?,?)').run(user, randomUUID(), Date.now(), text);
  }
  function snapshot(): Snapshot {
    const account = db.prepare('SELECT free,pack,cny,usd FROM accounts WHERE user=?').get(user);
    if (!account)
      return { offer: null, free: 0, alipay: 0, creem: 0, orders: [], tasks: [], events: [] };
    const offer = offerFor(account as Offer);
    const orders = db
      .prepare(
        `
      SELECT p.id,p.channel,p.amount,p.pack,p.created,p.status,p.task_id AS taskId,
             coalesce(b.remaining,c.remaining,a.remaining,0) AS remaining,
             b.reference,b.url AS checkoutUrl,b.transaction_id AS transactionId
      FROM purchases p
      LEFT JOIN sandbox_orders b USING(user,id)
      LEFT JOIN creem_batches c USING(user,id)
      LEFT JOIN alipay_remote a USING(user,id)
      WHERE p.user=? ORDER BY p.rowid DESC
    `,
      )
      .all(user) as Order[];
    for (const order of orders) {
      for (const key of ['taskId', 'reference', 'checkoutUrl', 'transactionId'] as const)
        if (order[key] == null) delete order[key];
    }
    const pending = db.prepare("SELECT id,topic FROM jobs WHERE user=? AND status='settling'").get(user);
    const tasks = db
      .prepare(
        `
      SELECT id,topic,source,created,result FROM jobs WHERE user=? AND status='done'
      ORDER BY created DESC, rowid DESC
    `,
      )
      .all(user) as Task[];
    const events = db
      .prepare('SELECT id,at,text FROM events WHERE user=? ORDER BY rowid DESC LIMIT 100')
      .all(user) as Snapshot['events'];
    const total = (c: Channel) => orders.reduce((n, o) => (o.channel === c ? n + o.remaining : n), 0);
    return {
      offer,
      free: offer.free - tasks.filter((t) => t.source === 'free').length,
      alipay: total('alipay'),
      creem: total('creem'),
      orders,
      tasks,
      events,
      ...(pending && { settling: { id: String(pending.id), topic: String(pending.topic) } }),
    };
  }
  const before = snapshot();
  if (action === 'state') return before;
  if (sandbox && action === 'check') {
    await checkSandbox(
      channel(data.channel),
      before.offer?.usd ?? data.amount,
      before.offer?.pack ?? data.pack,
    );
    return before;
  }
  if (action === 'reset') {
    transact(db, () => {
      db.prepare('DELETE FROM accounts WHERE user=?').run(user);
    });
    return snapshot();
  }
  if (action === 'apply') {
    const o = offerFor(data.offer);
    if (before.offer) {
      if (JSON.stringify(before.offer) !== JSON.stringify(o))
        throw new Error('请先重置演示，再更换收费规则。');
      return before;
    }
    transact(db, () => {
      db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?)').run(user, o.free, o.pack, o.cny, o.usd);
      log(`已启用收费规则，免费额度 ${o.free} 次。`);
    });
    return snapshot();
  }
  const offer = before.offer;
  if (!offer) throw new Error('请先应用收费规则。');
  const id = data.id;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_:.\-]{1,128}$/.test(id))
    throw new Error('任务或订单编号无效。');
  function gateway(o: Order): GatewayOrder {
    return { id: o.id, amount: o.amount, pack: o.pack, user };
  }

  if (action === 'generate') {
    const topic = typeof data.topic === 'string' ? data.topic.trim() : '';
    if (!topic || topic.length > 500) throw new Error('请输入 1 到 500 字的报告主题。');
    const original = db.prepare('SELECT * FROM jobs WHERE user=? AND id=?').get(user, id);
    if (original && original.topic !== topic) throw new Error('同一任务不能更换主题，请发起新任务。');
    const delivered = before.tasks.find((t) => t.id === id);
    if (delivered) return { ...before, result: delivered };
    if (before.settling && before.settling.id !== id)
      throw new Error('有未完成的核销，请先重试原任务。');

    // Bind a blocked or failed request to its original topic too.
    if (!original) {
      db.prepare("INSERT INTO jobs(user,id,topic,created,status) VALUES(?,?,?,?,'waiting')").run(
        user,
        id,
        topic,
        Date.now(),
      );
    }
    let source: Task['source'];
    let batch: Order | undefined;
    if (original?.status === 'settling') {
      source = original.source as Task['source'];
      if (data.freeOnly === true && source !== 'free') return { ...before, blocked: true };
      batch = before.orders.find((o) => o.id === original.purchase);
    } else {
      const preferred = data.source == null ? undefined : channel(data.source);
      source =
        before.free > 0 || data.freeOnly === true
          ? 'free'
          : (preferred ?? (before.alipay > 0 ? 'alipay' : 'creem'));
      if (before[source] < 1) {
        if (!original?.blocked) {
          db.prepare('UPDATE jobs SET blocked=1 WHERE user=? AND id=?').run(user, id);
          log(
            data.freeOnly === true
              ? '免费次数已用完，未扣已购额度。'
              : '可用次数不足，已保留原任务，等待购买。',
          );
        }
        return { ...snapshot(), blocked: true };
      }
      // Consume the oldest unspent pack of the chosen channel.
      batch = [...before.orders].reverse().find((o) => o.channel === source && o.remaining > 0);
      if (data.fail === true) {
        db.prepare('UPDATE jobs SET blocked=0 WHERE user=? AND id=?').run(user, id);
        log('模拟生成失败，已释放额度，未扣次数。');
        throw new Error('已模拟生成失败，未扣次数。请用原任务重试。');
      }
      // Only a trusted server wrapper can supply an actual business operation.
      // It runs inside the account queue, after the allowance check and before debit.
      const report: string =
        typeof data.deliver === 'function' ? await data.deliver() : generateReport(topic);
      if (!report?.trim()) throw new Error('生成结果为空，未扣次数。');
      db.prepare(
        "UPDATE jobs SET source=?,purchase=?,result=?,status='settling' WHERE user=? AND id=?",
      ).run(source, batch?.id ?? null, report, user, id);
    }
    if (source !== 'free' && !batch?.remaining) throw new Error('原套餐额度异常，请核查订单。');
    if (!sandbox && source === 'alipay' && batch) {
      // The same task ID goes to the mock gateway again if interrupted after saving.
      await consumeAlipay(gateway(batch), id, batch.remaining);
    }
    transact(db, () => {
      if (source !== 'free' && batch) {
        const update = db
          .prepare(
            `UPDATE ${sandbox ? 'sandbox_orders' : tables[source]} SET remaining=remaining-1
          WHERE user=? AND id=? AND remaining>0`,
          )
          .run(user, batch.id);
        if (!update.changes) throw new Error('套餐余额不足，未扣次数。');
      }
      const saved = db
        .prepare("UPDATE jobs SET status='done',created=? WHERE user=? AND id=? AND status='settling'")
        .run(Date.now(), user, id);
      if (!saved.changes) throw new Error('任务状态异常，请重新读取任务。');
      log(
        `报告已生成，${names[source]}${!sandbox && source === 'alipay' ? '模拟远端核销' : '扣除'} 1 次，剩余 ${before[source] - 1} 次。`,
      );
    });
    const after = snapshot();
    return { ...after, result: after.tasks.find((t) => t.id === id) };
  }

  const order = before.orders.find((o) => o.id === id);
  if (action === 'checkout') {
    const c = channel(data.channel);
    const taskId = data.taskId ?? undefined;
    if (order) {
      if (order.channel !== c) throw new Error('同一订单不能更换渠道。');
      if (order.taskId !== taskId) throw new Error('同一订单不能更换任务。');
      return before;
    }
    if (
      taskId !== undefined &&
      (typeof taskId !== 'string' ||
        !db
          .prepare("SELECT 1 FROM jobs WHERE user=? AND id=? AND status='waiting' AND blocked=1")
          .get(user, taskId))
    ) {
      throw new Error('只能关联当前账号因额度不足而暂停的任务。');
    }
    const amount = c === 'alipay' ? offer.cny : offer.usd;
    const reference = randomUUID().replaceAll('-', '');
    const checkout = sandbox
      ? await startCheckout(c, { reference, amount, pack: offer.pack })
      : undefined;
    if (!sandbox) await openCheckout(c, { id, amount, pack: offer.pack, user });
    transact(db, () => {
      db.prepare(
        "INSERT INTO purchases(user,id,channel,amount,pack,created,status,task_id) VALUES(?,?,?,?,?,?,'pending',?)",
      ).run(user, id, c, amount, offer.pack, Date.now(), taskId ?? null);
      if (data.feeBps !== undefined && !sandbox) {
        db.prepare('INSERT INTO sale_rates(user,id,fee_bps) VALUES(?,?,?)').run(user, id, data.feeBps);
      }
      if (checkout) {
        db.prepare(
          'INSERT INTO sandbox_orders(user,id,channel,reference,binding,checkout_id,url) VALUES (?,?,?,?,?,?,?)',
        ).run(user, id, c, reference, checkout.binding, checkout.checkoutId ?? null, checkout.url);
        log(`${names[c]} 订单已创建，等待官方确认付款。`);
      } else log(`${names[c]} 模拟订单已创建，等待付款。`);
    });
    return snapshot();
  }
  if (!order) throw new Error('未找到当前会话的订单。');
  const c = order.channel;
  if (sandbox && action === 'sync') {
    if (order.status === 'paid') return before;
    if (order.status !== 'pending' || !order.reference) throw Error('该订单不可查询。');
    const saved = db
      .prepare('SELECT binding,checkout_id FROM sandbox_orders WHERE user=? AND id=? AND channel=?')
      .get(user, id, c);
    if (!saved) throw Error('未找到沙箱订单。');
    const paid = await lookup(
      c,
      {
        reference: order.reference,
        amount: order.amount,
        pack: order.pack,
        checkoutId: saved.checkout_id ? String(saved.checkout_id) : undefined,
      },
      String(saved.binding),
    );
    if (!paid) return before;
    transact(db, () => {
      if (
        db
          .prepare('SELECT 1 FROM sandbox_orders WHERE channel=? AND transaction_id=?')
          .get(c, paid.transactionId)
      )
        throw Error('此平台交易号已经入账。');
      const changed = db
        .prepare("UPDATE purchases SET status='paid' WHERE user=? AND id=? AND status='pending'")
        .run(user, id);
      if (!changed.changes) throw Error('订单已变更，请刷新重试。');
      const grant = db
        .prepare(
          'UPDATE sandbox_orders SET remaining=?,transaction_id=?,url=NULL WHERE user=? AND id=? AND transaction_id IS NULL',
        )
        .run(order.pack, paid.transactionId, user, id);
      if (!grant.changes) throw Error('订单已到账，请刷新。');
      log(
        `${names[c]} ${data.callback ? '通知验签并查单' : '主动查单'}确认付款，到账 ${order.pack} 次。`,
      );
    });
    return snapshot();
  }
  if (action === 'pay' || action === 'replay') {
    if (order.status === 'cancelled') throw new Error('订单已取消。');
    if (action === 'replay' && order.status === 'pending') throw new Error('未付款的订单无法重放。');
    await confirmPayment(c, gateway(order));
    transact(db, () => {
      // The mock gives each checkout a single immutable external order number.
      // Deduplicate by that order, even when a resend has a new event ID.
      const paid = db
        .prepare("UPDATE purchases SET status='paid' WHERE user=? AND id=? AND status='pending'")
        .run(user, id);
      if (!paid.changes) {
        log(
          `${names[c]} 已忽略${order.status === 'refunded' ? '退款后的' : '重复'}支付通知，额度不变。`,
        );
        return;
      }
      db.prepare(`INSERT INTO ${tables[c]} VALUES(?,?,?)`).run(user, id, order.pack);
      log(
        c === 'creem'
          ? `Creem 回调验签通过，本地到账 ${order.pack} 次。`
          : `支付宝模拟远端到账 ${order.pack} 次，未增加本地余额。`,
      );
    });
  } else if (action === 'cancel') {
    if (order.status === 'cancelled') return before;
    if (order.status !== 'pending') throw new Error('只能取消未付款的订单。');
    transact(db, () => {
      db.prepare("UPDATE purchases SET status='cancelled' WHERE user=? AND id=?").run(user, id);
      log(`${names[c]} 已取消模拟订单。`);
    });
  } else if (action === 'refund') {
    if (order.status === 'refunded') return before;
    if (order.status !== 'paid') throw new Error('只能模拟退款已付款的订单。');
    if (
      db.prepare("SELECT 1 FROM jobs WHERE user=? AND purchase=? AND status='settling'").get(user, id)
    ) {
      throw new Error('该订单有待核销的任务，请先重试任务。');
    }
    transact(db, () => {
      db.prepare("UPDATE purchases SET status='refunded' WHERE user=? AND id=?").run(user, id);
      db.prepare(`UPDATE ${tables[c]} SET remaining=0 WHERE user=? AND id=?`).run(user, id);
      log(
        `${names[c]} 模拟退款已冲销未用 ${order.remaining} 次。` +
          (order.remaining < order.pack ? '已使用部分保留记录，待人工复核。' : ''),
      );
    });
  } else {
    throw new Error('未知操作。');
  }
  return snapshot();
}
