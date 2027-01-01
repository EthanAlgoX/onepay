import { createHash } from 'node:crypto';
import { offer } from './config';
import { ledgerDatabase } from './lib/ledger';
import type { Channel, Order } from './lib/types';
import { OnePay, OnePayError, type Order as CloudOrder } from './sdk/index.js';

export class Problem extends Error {
  constructor(
    message: string,
    public code = 400,
  ) {
    super(message);
  }
}

const hash = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export async function connectCloud(session: string) {
  const apiKey = process.env.ONEPAY_CLOUD_KEY;
  const baseUrl = process.env.ONEPAY_CLOUD_URL;
  const sitesToken = process.env.ONEPAY_SITES_TOKEN;
  if (!apiKey && !baseUrl && !sitesToken) return;
  if (!apiKey || !baseUrl || process.env.ONEPAY_LOCAL_KEY || process.env.ONEPAY_ALLOW_SANDBOX === '1')
    throw new Problem('云端测试需要同时配置地址和项目密钥，不能混用控制台同步或官方沙箱。', 503);
  const client = new OnePay({ baseUrl, apiKey, sitesToken });
  const project = await client.project();
  if (
    project.mode !== 'test' ||
    Object.entries(offer).some(([k, v]) => project.offer[k as keyof typeof offer] !== v)
  )
    throw new Problem('请核对云端测试项目的免费次数、每包次数和两地价格。', 503);
  const origin = new URL(baseUrl).origin;
  const customerId = hash(origin, project.id, session);
  return { client, project, origin, customerId };
}
type Cloud = NonNullable<Awaited<ReturnType<typeof connectCloud>>>;

export async function cloudView(
  { client, project, origin, customerId }: Cloud,
  input?: { action: string; id: string; channel: Channel },
) {
  let selected: CloudOrder | undefined;
  if (input) {
    const { id, action, channel } = input;
    if (typeof id !== 'string' || !/^[\w.:-]{1,128}$/.test(id)) throw new Problem('订单编号无效。');
    if (action === 'checkout') {
      if (!project.enabled || !project.channels.includes(channel)) throw new Problem('当前渠道不可用。');
      selected = await client.createCheckout({
        customerId,
        channel,
        idempotencyKey: hash(customerId, id),
      });
    } else if (action === 'sync') {
      selected = await client.getOrder(id);
      if (selected.customerId !== customerId) throw new Problem('订单不存在。', 404);
    } else throw new Problem('请通过云端模拟收银台操作。');
  }
  const [balance, { items }] = await Promise.all([
    client.balance(customerId),
    client.listOrders({ customerId, limit: 50 }),
  ]);
  if (selected && !items.some((o) => o.id === selected?.id)) items.unshift(selected);
  const orders: Order[] = items.map((o) => {
    const url = new URL(o.checkoutUrl);
    if (
      o.customerId !== customerId ||
      url.origin !== origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith('/checkout/')
    )
      throw new Problem('云端订单验证失败。', 503);
    return {
      id: o.id,
      channel: o.channel,
      created: Date.parse(o.createdAt),
      status: o.status,
      amount: o.amount,
      pack: o.pack,
      remaining: o.remaining,
      ...(o.status === 'pending' && { checkoutUrl: url.href }),
    };
  });
  const { free, alipay, creem } = balance;
  return {
    cloud: true,
    selectedId: selected?.id,
    offer,
    free,
    alipay,
    creem,
    orders,
    channels: project.enabled ? project.channels : [],
  };
}

// One in-flight handler per logical task. Persist the result BEFORE settlement so
// a lost commit response can be retried without calling the business code twice.
type Cached = { fingerprint: string; stage: string; hold: string; result: string };
const running = new Map<string, Promise<void>>();
export async function cloudTask(
  { client, customerId }: Cloud,
  id: string,
  topic: string,
  deliver: () => Promise<string>,
) {
  const taskId = hash(customerId, id);
  const prior = running.get(taskId);
  let finish!: () => void;
  const current = new Promise<void>((resolve) => {
    finish = resolve;
  });
  running.set(taskId, current);
  try {
    await prior;
    const db = ledgerDatabase();
    db.exec(`CREATE TABLE IF NOT EXISTS onepay_cloud_tasks (
      task TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, stage TEXT NOT NULL, hold TEXT, result TEXT
    )`);
    db.prepare(
      "INSERT OR IGNORE INTO onepay_cloud_tasks(task,fingerprint,stage) VALUES(?,?,'waiting')",
    ).run(taskId, topic);
    const row = db
      .prepare('SELECT * FROM onepay_cloud_tasks WHERE task=?')
      .get(taskId) as unknown as Cached;
    if (row.fingerprint !== topic) throw new Problem('同一任务号不能提交不同内容。', 409);
    if (row.stage === 'failed') {
      // Release is idempotent, including when a prior release lost its response.
      await client.release(row.hold);
      throw new Problem('此任务已释放，请用新任务号重试。', 409);
    }
    if (row.stage === 'running') throw new Problem('任务执行中或上次执行中断，请检查原任务。', 409);
    if (row.stage === 'waiting') {
      const hold = await client.reserve({ customerId, taskId }).catch((e) => {
        if (e instanceof OnePayError && e.status === 402 && e.code === 'insufficient_credits') return;
        throw e;
      });
      if (!hold) return { blocked: true, remaining: 0 };
      if (
        hold.status !== 'reserved' ||
        !db
          .prepare(
            "UPDATE onepay_cloud_tasks SET stage='running',hold=? WHERE task=? AND stage='waiting'",
          )
          .run(hold.id, taskId).changes
      )
        throw new Problem('任务已处理，请核对原任务。', 409);
      try {
        row.result = await deliver();
      } catch (e) {
        db.prepare("UPDATE onepay_cloud_tasks SET stage='failed' WHERE task=?").run(taskId);
        await client.release(hold.id);
        throw e;
      }
      db.prepare("UPDATE onepay_cloud_tasks SET stage='pending',result=? WHERE task=?").run(
        row.result,
        taskId,
      );
      row.hold = hold.id;
    }
    if (row.stage !== 'done') {
      const receipt = await client.commit(row.hold);
      if (
        receipt.status !== 'committed' ||
        receipt.customerId !== customerId ||
        receipt.taskId !== taskId
      )
        throw new Problem('确认扣次失败，请用原任务号重试。', 503);
      db.prepare("UPDATE onepay_cloud_tasks SET stage='done' WHERE task=?").run(taskId);
    }
    const balance = await client.balance(customerId);
    return { result: row.result, remaining: balance.available };
  } finally {
    finish();
    if (running.get(taskId) === current) running.delete(taskId);
  }
}

export function cloudProblem(e: unknown) {
  if (!(e instanceof OnePayError)) return e;
  if (e.status === 404) return new Problem('订单不存在。', 404);
  if (e.status === 409) return new Problem('云端订单或预留状态冲突，请先核对原记录。', 409);
  if (e.code === 'project_paused') return new Problem('云端项目已暂停。', 403);
  return new Problem('云端测试服务暂不可用，请检查配置并使用原任务号重试。', 503);
}
