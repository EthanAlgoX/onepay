import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { connectCloud, cloudView, cloudTask, cloudProblem, Problem } from './cloud';
import { offer, route, userFor } from './config';
import { run, ledgerDatabase, ledgerUser, type Mode } from './lib/ledger';
import type { Channel, Order, Snapshot } from './lib/types';

type UserLookup = (request: NextRequest) => Promise<string | null> | string | null;
type Handler = (request: NextRequest) => Promise<Response> | Response;
const hash = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const error = (e: unknown) => {
  e = cloudProblem(e);
  const status = e instanceof Problem ? e.code : 400;
  const message =
    e instanceof Error && e.message.length < 175 && /[\u4e00-\u9fff]/.test(e.message)
      ? e.message
      : '请求未完成。请检查登录状态、请求参数和本地配置。';
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
};

type Link = { slug: string; enabled: boolean; channels: Channel[]; refunds: string[] };
const receiptId = (id: string) => hash(id).slice(0, 32);
async function exchange(key: string, buyer?: string, orders: Order[] = []): Promise<Link> {
  if (!/^oplocal_[0-9a-f]{64}$/.test(key)) throw new Problem('请检查独立应用的本机同步密钥。');
  try {
    const receipts = orders.map(({ id, channel, created, status, pack, amount, remaining }) => ({
      id: receiptId(id),
      channel,
      created,
      status,
      pack,
      amount,
      remaining,
    }));
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.set('Authorization', 'Bearer ' + key);
    const res = await fetch('http://127.0.0.1:3188/api/bridge', {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers,
      body: JSON.stringify({ offer, buyer, orders: receipts }),
    });
    const data = await res.json();
    if (!res.ok) throw new Problem(data.error || '同步失败，请检查本机配置。', 503);
    if (
      !/^p_[a-f0-9]{20}$/.test(data.slug) ||
      typeof data.enabled !== 'boolean' ||
      !Array.isArray(data.channels) ||
      !Array.isArray(data.refunds)
    )
      throw Error();
    return data;
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem('请启动本机 3188 端口的 OnePay 控制台后重试。', 503);
  }
}
async function reconcile(session: string, key: string, snapshot: Snapshot) {
  if (!snapshot.orders.length) return snapshot;
  const db = ledgerDatabase();
  db.exec('CREATE TABLE IF NOT EXISTS local_profiles (account TEXT PRIMARY KEY, buyer TEXT NOT NULL)');
  const account = ledgerUser(session);
  db.prepare('INSERT OR IGNORE INTO local_profiles VALUES(?,?)').run(
    account,
    randomBytes(16).toString('hex'),
  );
  const buyer = String(
    db.prepare('SELECT buyer FROM local_profiles WHERE account=?').get(account)!.buyer,
  );
  let result = snapshot;
  for (let i = 0; i < snapshot.orders.length; i += 20) {
    const batch = snapshot.orders.slice(i, i + 20);
    const { refunds } = await exchange(key, buyer, batch);
    for (const o of batch) {
      if (o.status === 'paid' && refunds.includes(receiptId(o.id)))
        result = await run(session, 'refund', { id: o.id });
    }
  }
  return result;
}

async function context(req: NextRequest) {
  const host = req.headers.get('host') || '',
    origin = req.headers.get('origin');
  if (
    !/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(host) ||
    (origin && !['http://' + host, 'https://' + host].includes(origin)) ||
    (req.headers.get('sec-fetch-site') === 'cross-site' && req.method === 'POST')
  )
    throw new Problem('该测试工程只能在本机访问。', 403);
  const mode: Mode = process.env.ONEPAY_ALLOW_SANDBOX === '1' ? 'sandbox' : 'mock';
  const lookup = userFor as UserLookup | undefined;
  const name = 'op_guest_' + hash(host + '|' + route).slice(0, 16);
  const existing = req.cookies.get(name)?.value;
  const fresh = !existing || !/^[a-f0-9]{64}$/.test(existing);
  const guest = fresh ? randomBytes(32).toString('hex') : existing;
  const id = lookup
    ? await lookup(new NextRequest(req.url, { headers: req.headers, method: req.method }))
    : guest;
  if (typeof id !== 'string' || !id.trim() || id.length > 512)
    throw new Problem('请先登录原应用。', 401);
  const key = process.env.ONEPAY_LOCAL_KEY;
  if (key && mode !== 'mock') throw new Problem('控制台同步仅限本地模拟，请关闭官方沙箱。');
  const cloud = await connectCloud(JSON.stringify([route, lookup ? 'member' : 'browser', id]));
  const link = key ? await exchange(key) : undefined;
  const session = JSON.stringify([
    route,
    lookup ? 'member' : 'browser',
    id,
    ...(link ? [link.slug] : []),
  ]);
  const sync = (s: Snapshot) => (key ? reconcile(session, key, s) : Promise.resolve(s));
  const channels = link ? (link.enabled ? link.channels : []) : undefined;
  function reply(res: Response) {
    const response = new NextResponse(res.body, {
      headers: res.headers,
      status: res.status,
      statusText: res.statusText,
    });
    response.headers.set('Cache-Control', 'private, no-store');
    if (!lookup && fresh)
      response.cookies.set(name, guest, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 7 * 86400,
      });
    return response;
  }
  return { session, mode, reply, sync, channels, cloud };
}

function view(s: Snapshot, channels?: Channel[], syncPending = false) {
  const { offer, free, alipay, creem, sandbox, orders } = s;
  // Raw business results and input fingerprints never appear on the billing endpoint.
  return { offer, free, alipay, creem, sandbox, channels, syncPending, orders: orders.slice(0, 50) };
}
export async function billing(req: NextRequest): Promise<Response> {
  try {
    const { session, mode, reply, sync, channels, cloud } = await context(req);
    const state = cloud ? undefined : await sync(await run(session, 'apply', { offer }, mode));
    if (req.method === 'GET')
      return reply(NextResponse.json(cloud ? await cloudView(cloud) : view(state!, channels)));
    if (!req.headers.get('content-type')?.includes('application/json'))
      throw new Problem('请提交 JSON。');
    const raw = await req.text();
    if (raw.length > 4096) throw new Problem('请求过长。');
    const { action, id, channel, taskId } = JSON.parse(raw);
    if (cloud) {
      try {
        return reply(NextResponse.json(await cloudView(cloud, { action, id, channel })));
      } catch (e) {
        // Preserve a first-time buyer's identity if the checkout response was lost.
        return reply(error(e));
      }
    }
    if (!(mode === 'mock' ? ['checkout', 'cancel', 'pay'] : ['checkout', 'sync']).includes(action))
      throw new Problem('操作不可用。');
    if (channels && (action === 'checkout' || action === 'pay')) {
      const method = action === 'checkout' ? channel : state!.orders.find((o) => o.id === id)?.channel;
      if (!channels.includes(method)) throw new Problem('当前项目或付款方式已暂停。');
    }
    const updated = await run(session, action, { id, channel, taskId }, mode);
    // Local commit has succeeded. An outage here must not lead to a second purchase.
    try {
      return reply(NextResponse.json(view(await sync(updated), channels)));
    } catch {
      return reply(NextResponse.json(view(updated, channels, true)));
    }
  } catch (e) {
    return error(e);
  }
}

export function withBilling(handler: Handler) {
  return async (req: NextRequest): Promise<Response> => {
    try {
      const c = await context(req);
      const id =
        req.headers.get('idempotency-key') ?? req.headers.get('x-onepay-task-id') ?? randomUUID();
      if (!/^[\w.:-]{1,128}$/.test(id)) throw new Problem('任务编号无效。');
      const type = req.headers.get('content-type') || '';
      if (type && !/^(application\/json|text\/plain)(;|$)/i.test(type))
        throw new Problem('此版本只支持 JSON 或文本请求。', 415);
      const bytes = Buffer.from(await req.clone().arrayBuffer());
      if (bytes.length > 1024 * 1024) throw new Problem('请求体不得超过 1 MiB。', 413);
      const topic = hash(JSON.stringify([req.nextUrl.pathname, req.nextUrl.search, type, hash(bytes)]));
      let original: Response | undefined;
      const deliver = async () => {
        try {
          original = await handler(req);
        } catch {
          throw new Problem('原应用执行失败，未扣次。', 502);
        }
        if (!original.ok) throw new Problem('业务执行失败。');
        const ct = original.headers.get('content-type') || '';
        if (!/^(application\/(?:[a-z.+-]+\+)?json|text\/plain)(;|$)/i.test(ct))
          throw new Problem('业务响应不是 JSON 或文本，未扣次。', 422);
        const body = await original.clone().text();
        if (!body.trim() || Buffer.byteLength(body) > 1024 * 1024)
          throw new Problem('业务结果为空或大于 1 MiB，未扣次。', 422);
        if (/json/i.test(ct)) {
          const parsed = JSON.parse(body);
          if (parsed == null || parsed?.error || parsed?.success === false || parsed?.ok === false)
            throw new Problem('业务返回错误，未扣次。', 422);
        }
        return JSON.stringify({ body, ct, status: original.status });
      };
      let blocked: boolean | undefined, result: string | undefined, remaining: number;
      let syncPending = false;
      try {
        if (c.cloud) {
          ({ blocked, result, remaining } = await cloudTask(c.cloud, id, topic, deliver));
        } else {
          await c.sync(await run(c.session, 'apply', { offer }, c.mode));
          const s = await run(c.session, 'generate', { id, topic, deliver }, c.mode);
          blocked = s.blocked;
          result = s.result?.result;
          const latest = blocked ? s : await c.sync(s).catch(() => undefined);
          syncPending = !latest;
          const balance = latest ?? s;
          remaining = balance.free + balance.alipay + balance.creem;
        }
      } catch (e) {
        if (original && !original.ok) return c.reply(original);
        // A first request can fail after the cloud has already committed the hold.
        if (c.cloud) return c.reply(error(e));
        throw e;
      }
      const headers = {
        'X-OnePay-Task-Id': id,
        'X-OnePay-Remaining': String(remaining),
      };
      if (blocked)
        return c.reply(
          NextResponse.json(
            {
              error:
                c.cloud?.project.billing === 'monthly'
                  ? '次数用完，请查看本期订阅状态。'
                  : '次数用完，请先购买次数包。',
              code: 'ONEPAY_REQUIRED',
              taskId: id,
              payUrl: '/onepay',
            },
            { status: 402, headers },
          ),
        );
      if (!result) throw new Problem('无法确认结果，请用原任务号重试。');
      const cached = JSON.parse(result);
      const reply = c.reply(
        original ??
          new Response(cached.body, { status: cached.status, headers: { 'Content-Type': cached.ct } }),
      );
      for (const [name, value] of Object.entries(headers)) reply.headers.set(name, value);
      if (syncPending) reply.headers.set('X-OnePay-Sync', 'pending');
      return reply;
    } catch (e) {
      return error(e);
    }
  };
}
