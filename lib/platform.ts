import { randomUUID, randomBytes, createHash, timingSafeEqual, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { NextResponse, type NextRequest } from 'next/server';
import { input, localOnly, onError } from './http';
import { ledgerUser, ledgerDatabase, run } from './ledger';
import type { ConsoleSnapshot, Project, Sale, StoreView } from './platform-types';
import type { Channel, Snapshot } from './types';
import { parsePrompt } from './prompt';

const derive = promisify(scrypt);
const digest = (v: string) => createHash('sha256').update(v).digest('hex');
const week = 7 * 24 * 3600;
const validSlug = /^p_[0-9a-f]{20}$/;
const maxLoginTries = 10;
const keys = (slug: string, id: string) => 'store/' + slug + '/' + id;
const channels: Channel[] = ['alipay', 'creem'];
type Actor = { id: string; name: string; scope: string };
type Data = Record<string, unknown>;
const database = () => {
  const db = ledgerDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS developers (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, salt TEXT NOT NULL,
      hash TEXT NOT NULL, account TEXT UNIQUE, UNIQUE(scope,name)
    );
    CREATE TABLE IF NOT EXISTS signins (
      token TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES developers(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_limits (
      scope TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, attempts INTEGER NOT NULL,
      until_ms INTEGER NOT NULL, PRIMARY KEY(scope,name)
    );
    CREATE TABLE IF NOT EXISTS projects (
      slug TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES developers(id), settings TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS link_keys (
      slug TEXT PRIMARY KEY REFERENCES projects(slug), digest TEXT UNIQUE NOT NULL
    );
    CREATE TABLE IF NOT EXISTS linked_sales (
      slug TEXT REFERENCES projects(slug), buyer TEXT NOT NULL, id TEXT NOT NULL,
      channel TEXT NOT NULL, amount INTEGER NOT NULL, pack INTEGER NOT NULL,
      created INTEGER NOT NULL, status TEXT NOT NULL, remaining INTEGER NOT NULL,
      feeBps INTEGER NOT NULL, PRIMARY KEY(slug,id)
    );
    CREATE INDEX IF NOT EXISTS project_by_owner ON projects(owner);
    CREATE INDEX IF NOT EXISTS signin_expiry ON signins(expires);
  `);
  return db;
};
type DB = ReturnType<typeof database>;
function loadProject(db: DB, slug: string, owner?: string): Project {
  if (!validSlug.test(slug)) throw Error('无效的项目地址。');
  const item = db.prepare('SELECT settings,owner FROM projects WHERE slug=?').get(slug);
  if (!item || (owner && item.owner !== owner)) throw Error('项目不存在或无权访问。');
  return JSON.parse(String(item.settings));
}
function normalize(data: Data, prior?: Project): Project {
  const merged = { feeBps: 100, enabled: true, channels, ...prior, ...data };
  const { name, text, enabled, feeBps, channels: list } = merged as Data;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 40 ||
    /[\u0000-\u001f]/.test(name)
  )
    throw Error('请输入 1 到 40 字的项目名称。');
  if (typeof text !== 'string' || text.length > 600) throw Error('请输入 600 字以内的收费指令。');
  const offer = parsePrompt(text);
  if (
    typeof enabled !== 'boolean' ||
    typeof feeBps !== 'number' ||
    !Number.isInteger(feeBps) ||
    feeBps < 0 ||
    feeBps > 10000
  )
    throw Error('请检查项目状态和服务费率。');
  if (
    !Array.isArray(list) ||
    list.length < 1 ||
    list.length > 2 ||
    !list.every((c) => channels.includes(c)) ||
    new Set(list).size !== list.length
  )
    throw Error('请至少启用一种有效的模拟付款方式。');
  return {
    slug: prior?.slug ?? 'p_' + randomBytes(10).toString('hex'),
    name: name.trim(),
    text: text.trim(),
    offer,
    channels: list,
    enabled,
    feeBps,
    created: prior?.created ?? Date.now(),
  };
}

async function authenticate(db: DB, scope: string, data: Data): Promise<Actor> {
  if (typeof data.name !== 'string' || !/^[\p{Script=Han}a-zA-Z0-9._-]{3,32}$/u.test(data.name.trim()))
    throw Error('登录名为 3 到 32 个汉字、英文字母、数字、点、短横线或下划线。');
  const name = data.name.trim(),
    password = data.password;
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || !password.trim())
    throw Error('密码须为 8 到 128 个字符。');
  const now = Date.now();
  db.prepare('DELETE FROM login_limits WHERE until_ms<=?').run(now);
  const attempts = db
    .prepare('SELECT attempts FROM login_limits WHERE scope=? AND name=?')
    .get(scope, name);
  if (attempts && Number(attempts.attempts) >= maxLoginTries)
    throw Error('请求过于频繁，请在 5 分钟后重试。');
  db.prepare(
    'INSERT INTO login_limits VALUES(?,?,1,?) ON CONFLICT(scope,name) DO UPDATE SET attempts=attempts+1',
  ).run(scope, name, now + 300000);
  const row = db
    .prepare('SELECT id,salt,hash,name FROM developers WHERE scope=? AND name=?')
    .get(scope, name);
  const salt = data.action === 'login' && row ? String(row.salt) : randomBytes(16).toString('hex');
  const key = (await derive(password, salt, 64)) as Buffer;
  let actor: Actor;
  if (data.action === 'register') {
    if (scope !== 'owner' && !loadProject(db, scope).enabled) throw Error('项目已暂停注册。');
    actor = { id: randomUUID(), name, scope };
    const account = scope === 'owner' ? null : ledgerUser(keys(scope, actor.id));
    const inserted = db
      .prepare('INSERT OR IGNORE INTO developers VALUES(?,?,?,?,?,?)')
      .run(actor.id, scope, name, salt, key.toString('hex'), account);
    if (!inserted.changes) throw Error('这个登录名已注册，请登录或更换名称。');
  } else {
    if (!row || !timingSafeEqual(Buffer.from(String(row.hash), 'hex'), key))
      throw Error('登录名或密码有误。');
    actor = { id: String(row.id), scope, name: String(row.name) };
  }
  db.prepare('DELETE FROM login_limits WHERE scope=? AND name=?').run(scope, name);
  return actor;
}
function buyerCount(db: DB, slug: string) {
  return Number(
    db
      .prepare(
        `SELECT
    (SELECT count(*) FROM developers WHERE scope=?)
    + (SELECT count(DISTINCT buyer) FROM linked_sales WHERE slug=?) AS n`,
      )
      .get(slug, slug)?.n ?? 0,
  );
}
function sales(db: DB, slug: string): Sale[] {
  const rows = db
    .prepare(
      `SELECT d.name AS buyer,p.id,p.created,p.status,p.pack,p.channel,p.amount,r.fee_bps AS feeBps,
    coalesce(a.remaining,c.remaining,0) AS remaining
    FROM developers d JOIN purchases p ON p.user=d.account JOIN sale_rates r ON r.user=p.user AND r.id=p.id
    LEFT JOIN alipay_remote a ON a.user=p.user AND a.id=p.id
    LEFT JOIN creem_batches c ON c.user=p.user AND c.id=p.id
    WHERE d.scope=? ORDER BY p.created DESC,p.rowid DESC`,
    )
    .all(slug);
  const linked = db
    .prepare(
      `SELECT '应用·' || substr(buyer,1,10) AS buyer, id, created, status,
    pack, channel, amount, feeBps, remaining FROM linked_sales WHERE slug=?`,
    )
    .all(slug);
  return [...rows, ...linked]
    .sort((a, b) => Number(b.created) - Number(a.created))
    .map((row) => {
      const order = row as unknown as Sale;
      const gross = order.status === 'paid' ? order.amount : 0;
      const fee = Math.floor((gross * order.feeBps + 5000) / 10000);
      return { ...order, fee, net: gross - fee };
    });
}
function statement(rows: Sale[]) {
  const cell = (s: string | number) =>
    '"' +
    String(s)
      .replace(/^[\s]*[=+@-]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  const lines = [
    [
      '模拟订单',
      '创建时间 UTC',
      '买家',
      '状态',
      '渠道',
      '币种',
      '标价',
      '费率 %',
      '服务费试算',
      '扣费后试算',
      '每包次数',
      '剩余',
    ],
    ...rows.map((o) => [
      o.id,
      new Date(o.created).toISOString(),
      o.buyer,
      o.status,
      o.channel,
      o.channel === 'creem' ? 'USD' : 'CNY',
      ...[o.amount, o.feeBps, o.fee, o.net].map((n) => (n / 100).toFixed(2)),
      o.pack,
      o.remaining,
    ]),
  ];
  return '\uFEFF' + lines.map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}
async function consoleView(
  db: DB,
  owner: Actor,
  action: string,
  data: Data,
  slug: string,
): Promise<ConsoleSnapshot> {
  let linkKey: string | undefined;
  if (action === 'issue_key' || action === 'revoke_key') {
    loadProject(db, slug, owner.id);
    if (action === 'issue_key') {
      linkKey = 'oplocal_' + randomBytes(32).toString('hex');
      if (!db.prepare('INSERT OR IGNORE INTO link_keys VALUES(?,?)').run(slug, digest(linkKey)).changes)
        throw Error('已有同步密钥，请先撤销。');
    } else db.prepare('DELETE FROM link_keys WHERE slug=?').run(slug);
  } else if (action === 'create') {
    const project = normalize(data);
    db.prepare('INSERT INTO projects VALUES(?,?,?)').run(
      project.slug,
      owner.id,
      JSON.stringify(project),
    );
    slug = project.slug;
  } else if (action === 'update') {
    const old = loadProject(db, slug, owner.id);
    const project = normalize(data, old);
    if (buyerCount(db, slug) > 0 && JSON.stringify(project.offer) !== JSON.stringify(old.offer))
      throw Error('已有买家，不能改动原报价。可创建新项目。');
    db.prepare('UPDATE projects SET settings=? WHERE slug=? AND owner=?').run(
      JSON.stringify(project),
      slug,
      owner.id,
    );
  } else if (action === 'refund') {
    loadProject(db, slug, owner.id);
    if (typeof data.id !== 'string') throw Error('缺少订单编号。');
    const row = db
      .prepare(
        `SELECT d.id FROM developers d JOIN purchases p ON p.user=d.account WHERE d.scope=? AND p.id=?`,
      )
      .get(slug, data.id);
    if (row) await run(keys(slug, String(row.id)), 'refund', { id: data.id });
    else if (
      !db
        .prepare(
          `UPDATE linked_sales SET status='refunded',remaining=0
      WHERE slug=? AND id=? AND status IN ('paid','refunded')`,
        )
        .run(slug, data.id).changes
    )
      throw Error('未找到该项目的已付订单。');
  } else if (action !== 'state') throw Error('不支持的控制台操作。');
  const projects = db
    .prepare(
      'SELECT p.settings,k.slug AS linked FROM projects p LEFT JOIN link_keys k USING(slug) WHERE owner=? ORDER BY p.rowid DESC',
    )
    .all(owner.id)
    .map((r) => ({ ...JSON.parse(String(r.settings)), linked: !!r.linked }) as Project);
  if (slug && !projects.some((p) => p.slug === slug)) throw Error('项目不存在或无权访问。');
  const selected = slug || projects[0]?.slug || null;
  return {
    ...(linkKey && { linkKey }),
    owner: { name: owner.name },
    projects,
    selected,
    orders: selected ? sales(db, selected) : [],
    buyers: selected ? buyerCount(db, selected) : 0,
  };
}
async function buyerView(
  db: DB,
  buyer: Actor,
  action: string,
  data: Data,
  slug: string,
): Promise<StoreView> {
  const project = loadProject(db, slug);
  const session = keys(slug, buyer.id);
  const before = await run(session, 'apply', { offer: project.offer });
  let state: Snapshot = before;
  if (action !== 'state') {
    const { id } = data;
    if (typeof id !== 'string' || !/^[\w.:-]{1,128}$/.test(id)) throw Error('任务或订单号无效。');
    if (action === 'generate') {
      if (typeof data.topic !== 'string' || !data.topic.trim() || data.topic.length > 160)
        throw Error('请输入 1 到 160 字的主题。');
      state = await run(session, 'generate', {
        id,
        topic: data.topic,
        source: data.source,
        fail: data.fail === true,
      });
    } else if (action === 'checkout') {
      const active = loadProject(db, slug);
      if (!active.enabled || !active.channels.includes(data.channel as Channel))
        throw Error('当前项目或付款方式已暂停。');
      // Stable per-buyer keys let clients retry the same checkout, without allowing
      // another buyer in the same store to supply a conflicting public order ID.
      const entry = before.orders.find((o) => o.id === id);
      const orderId = entry?.id ?? digest(session + '|' + id).slice(0, 32);
      state = await run(session, 'checkout', {
        id: orderId,
        channel: data.channel,
        taskId: data.taskId,
        feeBps: active.feeBps,
      });
    } else if (action === 'pay' || action === 'cancel') {
      const order = before.orders.find((o) => o.id === id);
      if (!order) throw Error('订单不存在。');
      const active = loadProject(db, slug);
      if (
        action === 'pay' &&
        order.status === 'pending' &&
        (!active.enabled || !active.channels.includes(order.channel))
      )
        throw Error('当前项目或付款方式已暂停。');
      state = await run(session, action, { id });
    } else throw Error('买家不能执行此操作。');
  }
  state.waiting = db
    .prepare("SELECT id,topic FROM jobs WHERE user=? AND status='waiting' ORDER BY rowid DESC LIMIT 25")
    .all(ledgerUser(session)) as { id: string; topic: string }[];
  return { project, buyer: { name: buyer.name }, state };
}

export async function platform(req: NextRequest, kind: 'console' | 'store') {
  try {
    localOnly(req);
    const db = database();
    const body: Data = req.method === 'GET' ? {} : await input(req);
    const store = kind === 'store';
    const slug = String((store ? undefined : body.slug) ?? req.nextUrl.searchParams.get('slug') ?? '');
    const scope = store ? slug : 'owner';
    const project = store ? loadProject(db, slug) : null;
    let action = req.method === 'GET' ? 'state' : String(body.action);
    const name = 'op3_' + (req.headers.get('host')?.split(':').pop() || 'local') + '_' + scope;
    const token = digest(req.cookies.get(name)?.value || '');
    const now = Date.now();
    db.prepare('DELETE FROM signins WHERE expires<=?').run(now);
    let actor = db
      .prepare(
        'SELECT d.id,d.scope,d.name FROM signins s JOIN developers d ON d.id=s.person WHERE s.token=? AND d.scope=?',
      )
      .get(token, scope) as Actor | undefined;
    let setToken: string | undefined;
    if (action === 'register' || action === 'login') {
      actor = await authenticate(db, scope, body);
      setToken = randomBytes(32).toString('hex');
      db.prepare('DELETE FROM signins WHERE token=?').run(token);
      db.prepare('INSERT INTO signins VALUES(?,?,?)').run(
        digest(setToken),
        actor.id,
        Date.now() + week * 1000,
      );
      action = 'state';
    } else if (action === 'logout') {
      db.prepare('DELETE FROM signins WHERE token=?').run(token);
      actor = undefined;
      setToken = '';
      action = 'state';
    }
    if (!actor && action !== 'state') throw Error('请先登录。');
    const result = store
      ? actor
        ? await buyerView(db, actor, action, body, slug)
        : { project, buyer: null, state: null }
      : actor
        ? await consoleView(db, actor, action, body, slug)
        : { owner: null, projects: [], selected: null, orders: [], buyers: 0 };
    const csv = !store && req.method === 'GET' && req.nextUrl.searchParams.get('format') === 'csv';
    if (csv && (!actor || !slug)) throw Error('请登录并选择项目。');
    const response = csv
      ? new NextResponse(statement((result as ConsoleSnapshot).orders), {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="onepay-' + slug + '.csv"',
          },
        })
      : NextResponse.json(result);
    response.headers.set('Cache-Control', 'no-store');
    if (setToken !== undefined)
      response.cookies.set(name, setToken, {
        httpOnly: true,
        sameSite: 'strict',
        path: '/api/' + kind,
        maxAge: setToken ? week : 0,
      });
    return response;
  } catch (e) {
    return onError(e);
  }
}

// The local app holds a project-specific key. A receipt is only a simulation,
// never a gateway confirmation. No customer data or task content is required.
export async function syncProject(req: NextRequest) {
  try {
    localOnly(req);
    const token = req.headers.get('authorization')?.match(/^Bearer (oplocal_[0-9a-f]{64})$/)?.[1];
    if (!token || req.headers.has('origin')) throw Error('仅允许已连接的本机应用同步。');
    const { offer, buyer, orders } = await input(req);
    const db = database();
    const row = db.prepare('SELECT slug FROM link_keys WHERE digest=?').get(digest(token));
    if (!row) throw Error('项目密钥已失效，请检查本地配置。');
    const project = loadProject(db, String(row.slug));
    const { slug, enabled, feeBps } = project;
    if (!offer || Object.entries(project.offer).some(([k, v]) => offer[k] !== v))
      throw Error('独立应用与控制台的报价不一致，请确认免费次数、每包次数与两地价格。');
    const opaque = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
    if (!Array.isArray(orders) || orders.length > 20 || (orders.length && !opaque(buyer)))
      throw Error('无效的同步数据。');
    const refunds: string[] = [];
    if (orders.length) {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const o of orders) {
          if (
            !o ||
            !opaque(o.id) ||
            !channels.includes(o.channel) ||
            o.pack !== project.offer.pack ||
            o.amount !== (o.channel === 'alipay' ? offer.cny : offer.usd) ||
            !Number.isSafeInteger(o.created) ||
            o.created < 1 ||
            o.created > Date.now() + 60_000 ||
            !['pending', 'paid', 'cancelled', 'refunded'].includes(o.status) ||
            !Number.isInteger(o.remaining) ||
            o.remaining < 0 ||
            o.remaining > (o.status === 'paid' ? o.pack : 0)
          )
            throw Error('订单数据与项目配置不匹配。');
          const id = 'ext_' + digest([slug, buyer, o.id].join('|')).slice(0, 32);
          const old = db.prepare('SELECT * FROM linked_sales WHERE slug=? AND id=?').get(slug, id);
          if (!old) {
            db.prepare('INSERT INTO linked_sales VALUES(?,?,?,?,?,?,?,?,?,?)').run(
              slug,
              buyer,
              id,
              o.channel,
              o.amount,
              o.pack,
              o.created,
              o.status,
              o.remaining,
              feeBps,
            );
          } else {
            if (old.channel !== o.channel || old.created !== o.created) throw Error('订单信息冲突。');
            // Out-of-order snapshots must never restore a spent credit or undo a refund.
            if (old.status === 'pending' || (old.status === 'paid' && o.status === 'refunded'))
              db.prepare('UPDATE linked_sales SET status=?,remaining=? WHERE slug=? AND id=?').run(
                o.status,
                o.remaining,
                slug,
                id,
              );
            else if (old.status === 'paid' && o.status === 'paid')
              db.prepare('UPDATE linked_sales SET remaining=min(remaining,?) WHERE slug=? AND id=?').run(
                o.remaining,
                slug,
                id,
              );
            else if (old.status === 'refunded' && o.status === 'paid') refunds.push(o.id);
          }
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
    return NextResponse.json(
      { slug, enabled, channels: project.channels, refunds },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (e) {
    return onError(e);
  }
}
