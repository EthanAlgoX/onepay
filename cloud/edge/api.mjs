// Cloudflare Worker adapter. Each project is one versioned, bounded D1 row.
// All balance changes and the order/reservation that caused them commit together.
import { containsCredential, createBook, EdgeError } from './book.mjs';
import { currentRate, monthStart, qualified } from './commission.mjs';
import { cloudPricing, enabledChannels } from './pricing.mjs';
import { environmentGuard } from './environment.mjs';
import { apiMeter, setLimit, meteredCall, apiWallet, changeWallet } from './meter.mjs';
import { FREE_LIMIT, PRO_LIMIT, activePlanSQL, planInfo } from './tiers.mjs';
import { usageReport } from './usage.mjs';
import { checkoutPage } from '../pages.mjs';

const encoder = new TextEncoder();
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const hash = async (value) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
const buyer = 'demo-buyer';
function fail(status, code, message) {
  throw new EdgeError(status, code, message);
}
function check(ok, message = '请求参数不正确。') {
  if (!ok) fail(400, 'invalid_request', message);
}
function fields(obj, keys) {
  check(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => keys.includes(k)),
  );
}
const missing = () => fail(404, 'not_found', '项目或资源不存在。');
const denied = () => fail(401, 'unauthorized', '请检查登录状态或项目密钥。');
function ownerHash(user) {
  // Only the authenticated account ID is a tenant. Never coerce a missing
  // identity, an object or an array into a shared string such as "[object Object]".
  if (
    typeof user !== 'string' ||
    !user ||
    user !== user.trim() ||
    user.length > 512 ||
    /[\x00-\x1f\x7f\ud800-\udfff]/u.test(user) ||
    containsCredential(user)
  )
    denied();
  return hash('onepay-owner/' + user);
}
const originCheck = (request, origin) => {
  if (request.headers.get('origin') !== origin) fail(403, 'invalid_origin', '仅允许本站操作。');
};
const dto = (r) => {
  const { billing, wechat, stripe, ...offer } = JSON.parse(r.offer);
  return {
    id: r.id,
    name: r.name,
    offer,
    ...(billing === 'monthly' ? { billing } : {}),
    enabled: !!r.enabled && !r.blocked,
    ...(r.blocked ? { blocked: true } : {}),
    channels: enabledChannels(wechat === true, stripe === true),
    ...currentRate(r.feeBps ?? 100, r.steps, r.qualified),
    mode: 'test',
  };
};
export function projectSnapshot(row, state, now = Date.now()) {
  return dto({
    ...row,
    blocked: state.operatorBlocked,
    feeBps: state.feeBps,
    steps: state.feeSteps,
    qualified: state.feeSteps ? qualified(state.orders, now) : 0,
  });
}
async function body(request, form = false) {
  const type = form ? 'application/x-www-form-urlencoded' : 'application/json';
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== type)
    fail(415, 'content_type', '请求格式错误。');
  const reader = request.body?.getReader();
  let size = 0,
    raw = '';
  const decoder = new TextDecoder();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) {
      await reader.cancel();
      fail(413, 'payload_too_large', '请求过大。');
    }
    raw += decoder.decode(value, { stream: true });
  }
  raw += decoder.decode();
  if (form) {
    const params = new URLSearchParams(raw);
    const data = Object.fromEntries(params);
    check(Object.keys(data).length === params.size);
    return data;
  }
  try {
    return JSON.parse(raw);
  } catch {
    fail(400, 'invalid_json', '无效的 JSON。');
  }
}
function projectOp(db, origin, where, params, operation, authByKey = false) {
  return stateOp(
    db,
    where,
    params,
    (state, row) => {
      const now = Date.now();
      const project = projectSnapshot(row, state, now);
      return operation(createBook(project, state, origin, now), project, row, state);
    },
    authByKey,
  );
}

// Relay leases use this primitive directly. They cannot expire reservations
// or perform any other business operation as a side effect of polling.
export async function stateOp(db, where, params, operation, authByKey = false) {
  // Authenticate again after each lost race, including changes to the key or project status.
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await db
      .prepare('SELECT * FROM projects WHERE ' + where)
      .bind(...params)
      .first();
    if (!row) {
      if (authByKey) denied();
      missing();
    }
    const state = JSON.parse(row.state);
    const result = await operation(state, row);
    const updated = JSON.stringify(state);
    if (row.state === updated && !row.changed) return result;
    if (encoder.encode(updated).length > 1_000_000)
      fail(409, 'demo_capacity', '演示账本已满，请另建项目。');
    const write = await db
      .prepare(
        'UPDATE projects SET state=?, auth=?, enabled=?, revision=revision+1 WHERE id=? AND revision=? AND ' +
          where,
      )
      .bind(updated, row.auth, row.enabled, row.id, row.revision, ...params)
      .run();
    if (write.meta.changes === 1) {
      if (
        state.notifications?.mode === 'email' &&
        state.notifications.items.some(
          (item) => item.status === 'queued' || (item.status === 'sending' && item.until <= Date.now()),
        )
      )
        db.afterCommit?.(row.id, row.owner);
      return result;
    }
  }
  fail(409, 'busy', '项目更新较多，请稍后用同一任务号重试。');
}

export function apiCall(book, project, path, post, data, key, query) {
  if (!post && path === '/v1/project') return project;
  if (!post && path === '/v1/settlements') return book.report();
  let found = path.match(/^\/v1\/customers\/([^/]+)\/balance$/);
  if (found && !post) return book.balance(found[1]);
  found = path.match(/^\/v1\/customers\/([^/]+)\/subscription(\/cancel)?$/);
  if (found && post === !!found[2]) {
    check(project.billing === 'monthly', '仅限月订阅项目。');
    if (!post) return book.subscription(found[1]);
    fields(data, ['orderId']);
    check(typeof data.orderId === 'string' && /^ord_[a-f0-9]{32}$/.test(data.orderId));
    return book.cancelSubscription(found[1], data.orderId);
  }
  if (path === '/v1/orders' && !post) {
    const filter = Object.fromEntries(query);
    check(Object.keys(filter).length === query.size);
    return book.listOrders(filter);
  }
  if (path === '/v1/checkouts' && post) return book.checkout(data, key);
  found = path.match(/^\/v1\/orders\/([^/]+)(\/refund)?$/);
  if (found && !post && !found[2]) return book.order(found[1]);
  if (found && post && found[2]) {
    fields(data, []);
    return book.refund(found[1]);
  }
  if (path === '/v1/reservations' && post) return book.reserve(data);
  found = path.match(/^\/v1\/reservations\/([^/]+)(?:\/(commit|release))?$/);
  if (found && post === !!found[2]) {
    fields(data, []);
    return book.settle(found[1], found[2]);
  }
  missing();
}

export async function statementRevision(projectId, book) {
  const items = book.unposted();
  return items.length ? hash(JSON.stringify([projectId, items])) : null;
}

export { projectOp, body, fields, check, ownerHash, hash, random, dto, originCheck, missing };

async function portal(db, origin, path, post, data, owner, parsePrompt, rewrite, publicPlans = false) {
  if (path === '/console/projects') {
    if (!post) {
      // Read the quota and the matching project list from a single snapshot,
      // even for a Pro merchant who has not created any projects yet.
      const now = Date.now();
      const membership = publicPlans
        ? `SELECT EXISTS(SELECT 1 FROM merchant_plan_orders WHERE owner=? AND ${activePlanSQL()}) AS pro`
        : 'SELECT 0 AS pro';
      const { results } = await db
        .prepare(
          `SELECT q.pro,p.id,p.name,p.offer,p.enabled,json_extract(p.state,'$.operatorBlocked') AS blocked,
            json_extract(p.state,'$.feeBps') AS feeBps,
            json_extract(p.state,'$.feeSteps') AS tiers,
            CASE WHEN json_type(p.state,'$.feeSteps')='array' THEN
              (SELECT count(*) FROM json_each(p.state,'$.orders') o
              WHERE json_extract(o.value,'$.status')='paid' AND json_extract(o.value,'$.created') BETWEEN ? AND ?)
            ELSE 0 END AS qualified FROM (${membership}) q
            LEFT JOIN projects p ON p.owner=? ORDER BY p.created DESC,p.id DESC`,
        )
        .bind(monthStart(now), now, ...(publicPlans ? [owner, owner] : [owner]))
        .all();
      return {
        projects: results
          .filter((r) => r.id)
          .map((r) => dto({ ...r, steps: r.tiers ? JSON.parse(r.tiers) : undefined })),
        ...(publicPlans ? { plan: planInfo(results[0].pro) } : {}),
      };
    }
    fields(data, ['name', 'prompt']);
    const name = typeof data.name === 'string' && data.name.trim();
    check(name && name.length <= 60 && !/[\x00-\x1f]/.test(name), '请填写 1 至 60 字的项目名。');
    check(!containsCredential(name) && !containsCredential(data.prompt), '请勿填写支付密钥。');
    let offer;
    try {
      const { pricing, monthly, wechat, stripe } = cloudPricing(data.prompt);
      offer = {
        ...parsePrompt(pricing),
        ...(monthly ? { billing: 'monthly' } : {}),
        ...(wechat ? { wechat: true } : {}),
        ...(stripe ? { stripe: true } : {}),
      };
    } catch (e) {
      // The local pricing grammar throws plain Errors with user-facing hints.
      if (e?.constructor !== Error || e.code || e.status || containsCredential(e.message)) throw e;
      fail(400, 'invalid_offer', e.message);
    }
    const key = 'op_test_' + random(32),
      id = 'prj_' + random(16);
    // Check the current plan and the project count in the INSERT itself.
    // Concurrent refunds and project creations cannot bypass this limit.
    const cap = publicPlans
      ? `CASE WHEN EXISTS(SELECT 1 FROM merchant_plan_orders WHERE owner=? AND ${activePlanSQL()}) THEN ${PRO_LIMIT} ELSE ${FREE_LIMIT} END`
      : String(FREE_LIMIT);
    // Snapshot the default inside the same statement as the quota check. The
    // private worker has no commercial tables and retains the original 1%.
    const rate = publicPlans
      ? 'COALESCE((SELECT fee_bps FROM commercial_rates ORDER BY revision DESC LIMIT 1),100)'
      : '100';
    const result = await db
      .prepare(
        `INSERT INTO projects(id,owner,name,offer,auth,created,state)
    SELECT ?,?,?,?,?,?, CASE WHEN bps=100 THEN '{}' ELSE json_object('projectId',?,'free',json('{}'),'orders',json('[]'),'holds',json('[]'),'feeBps',bps) END
    FROM (SELECT ${rate} AS bps) WHERE (SELECT count(*) FROM projects WHERE owner=?) < ${cap}
    ON CONFLICT(owner,name) DO NOTHING RETURNING COALESCE(json_extract(state,'$.feeBps'),100) AS feeBps`,
      )
      .bind(
        id,
        owner,
        name,
        JSON.stringify(offer),
        await hash(key),
        Date.now(),
        id,
        owner,
        ...(publicPlans ? [owner] : []),
      )
      .first();
    if (!result) fail(409, 'project_conflict', '项目重名或已达到当前套餐的项目上限。');
    return {
      project: dto({ id, name, offer: JSON.stringify(offer), enabled: 1, feeBps: result.feeBps }),
      apiKey: key,
    };
  }
  const route = path.match(
    /^\/console\/projects\/(prj_[a-f0-9]{32})(?:\/(rotate|status|run|checkout|pay|cancel|refund|close|collect|reconcile|request|withdraw|end-subscription))?$/,
  );
  if (!route || post !== !!route[2]) missing();
  const action = route[2];
  let rotatingFrom;
  return projectOp(
    db,
    origin,
    'id=? AND owner=?',
    [route[1], owner],
    async (book, project, row, state) => {
      const revision = () => statementRevision(project.id, book);
      const summary = async () => ({
        statement: { ...book.report(), revision: await revision() },
        fees: book.fees(),
        ...(publicPlans ? { settlement: book.settlement() } : {}),
        project: project.feePlan ? projectSnapshot(row, state) : project,
        balance: book.balance(buyer),
        totals: book.totals(),
        orders: book.listOrders({ limit: '50' }).items.map(({ checkoutUrl, ...o }) => o),
      });
      if (!post) return summary();
      if (['reconcile', 'request', 'withdraw'].includes(action)) {
        if (!publicPlans) missing();
        if (action === 'reconcile') book.reconcile(data);
        else if (action === 'request') book.requestSettlement(data);
        else book.withdrawSettlement(data);
        return summary();
      }
      if (action === 'end-subscription') {
        fields(data, ['orderId']);
        check(
          project.billing === 'monthly' &&
            typeof data.orderId === 'string' &&
            /^ord_[a-f0-9]{32}$/.test(data.orderId),
        );
        book.cancelSubscription(buyer, data.orderId);
        return summary();
      }
      if (action === 'collect') {
        book.collect(data);
        return summary();
      }
      if (action === 'close') {
        fields(data, ['revision']);
        const current = await revision();
        if (!current || data.revision !== current)
          fail(409, 'statement_changed', '待对账明细已变化，请刷新后重新核对。');
        book.closeStatement();
        return summary();
      }
      if (action === 'rotate') {
        fields(data, []);
        // Retry ordinary ledger races, but never supersede a key just issued by
        // another rotation that won the same revision.
        rotatingFrom ??= row.auth;
        if (rotatingFrom !== row.auth) fail(409, 'key_changed', '密钥已轮换，请先核对当前密钥。');
        const apiKey = 'op_test_' + random(32);
        row.auth = await hash(apiKey);
        row.changed = true;
        return { project, apiKey };
      }
      if (action === 'status') {
        fields(data, ['enabled']);
        check(typeof data.enabled === 'boolean');
        if (project.blocked) fail(403, 'operator_paused', '平台已暂停该项目，请联系运营员。');
        row.enabled = Number(data.enabled);
        project.enabled = data.enabled;
        row.changed = true;
        return summary();
      }
      if (action === 'run') {
        fields(data, ['taskId', 'text']);
        check(typeof data.taskId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}$/.test(data.taskId));
        check(
          typeof data.text === 'string' && data.text.trim() && data.text.length <= 1000,
          '请输入 1 至 1000 字的文案。',
        );
        check(!containsCredential(data.text), '请勿填写支付密钥。');
        const hold = book.reserve(
          { customerId: buyer, taskId: 'copylab:' + data.taskId },
          await hash(data.text),
        );
        const result = rewrite(data.text);
        check(result?.trim(), '请更换示例重试。');
        book.settle(hold.id, 'commit');
        return { ...(await summary()), result };
      }
      if (action === 'checkout') {
        fields(data, ['channel', 'requestId']);
        const order = book.checkout({ channel: data.channel, customerId: buyer }, data.requestId);
        return { ...(await summary()), selectedId: order.id };
      }
      fields(data, ['id']);
      if (action === 'refund') book.refund(data.id);
      else {
        const order = book.order(data.id);
        if (order.customerId !== buyer) missing();
        const token = order.checkoutUrl.split('/').at(-1);
        const { nonce } = book.page(token);
        book.page(token, action, nonce);
      }
      return summary();
    },
  );
}

// Optional headless merchants. The deployment holds a list of key digests only.
// This namespace can never resolve to a signed-in user's owner hash.
async function serviceOwner(request, grants) {
  const key = request.headers.get('authorization')?.match(/^Bearer (op_service_[0-9a-f]{64})$/)?.[1];
  if (!key || typeof grants !== 'string' || !grants) denied();
  const digest = await hash(key);
  if (!grants.split(',').some((entry) => entry.trim() === digest)) denied();
  return hash('onepay-service/' + digest);
}

export async function handle(
  request,
  db,
  ownerId,
  parsePrompt,
  rewrite,
  serviceGrants = '',
  publicPlans = false,
) {
  const blocked = environmentGuard(request);
  if (blocked) return blocked;
  const requestId = crypto.randomUUID();
  const headers = {
    'X-OnePay-Environment': 'test',
    'X-Request-Id': requestId,
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'strict-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex,nofollow',
  };
  const json = (data, status = 200) => Response.json(data, { status, headers });
  try {
    const url = new URL(request.url),
      path = url.pathname,
      origin = url.origin;
    const post = request.method === 'POST';
    if (!post && request.method !== 'GET') fail(405, 'method_not_allowed', '仅支持 GET 或 POST。');
    if (url.search && (post || path !== '/v1/orders')) check(false);
    if (!db) fail(503, 'unavailable', '数据库暂不可用。');
    if (path === '/healthz' && !post) {
      await db.prepare('SELECT id FROM projects LIMIT 1').first();
      return json({
        ok: true,
        version: '0.8.0',
        release: '1.9.0',
        mode: 'test',
        planMode: 'mock',
        storage: 'd1',
      });
    }
    const statementPath = path.match(
      /^\/console\/projects\/(prj_[a-f0-9]{32})\/settlements\/(stl_[a-f0-9]{32})\.csv$/,
    );
    if (!post && statementPath) {
      const owner = await ownerHash(ownerId);
      const [, projectId, batchId] = statementPath;
      const csv = await projectOp(db, origin, 'id=? AND owner=?', [projectId, owner], (book) =>
        book.csv(batchId),
      );
      return new Response(csv, {
        headers: {
          ...headers,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="onepay-' + batchId + '.csv"',
        },
      });
    }
    const meterPath = path.match(/^\/console\/projects\/(prj_[a-f0-9]{32})\/(meter|wallet)$/);
    if (meterPath) {
      const wallet = meterPath[2] === 'wallet';
      const owner = await ownerHash(ownerId);
      if (!post)
        return json({
          data: await stateOp(db, 'id=? AND owner=?', [meterPath[1], owner], (state) =>
            wallet ? apiWallet(state) : apiMeter(state),
          ),
        });
      originCheck(request, origin);
      const input = await body(request);
      fields(
        input,
        wallet
          ? [
              'revision',
              'confirm',
              'action',
              ...(input?.action === 'topup' ? ['amount', 'requestId'] : ['enabled']),
            ]
          : ['revision', 'month', 'limit', 'confirm'],
      );
      const report = await projectOp(
        db,
        origin,
        'id=? AND owner=?',
        [meterPath[1], owner],
        (_book, _project, _row, state) => (wallet ? changeWallet(state, input) : setLimit(state, input)),
      );
      return json({ data: report });
    }
    // Use a read-only snapshot so viewing usage cannot modify expired holds.
    const usage = !post && path.match(/^\/console\/projects\/(prj_[a-f0-9]{32})\/usage$/);
    if (usage || (!post && path === '/v1/usage')) {
      let row;
      if (usage) {
        const owner = await ownerHash(ownerId);
        row = await db
          .prepare('SELECT state FROM projects WHERE id=? AND owner=?')
          .bind(usage[1], owner)
          .first();
        if (!row) missing();
      } else {
        if (request.headers.has('origin')) fail(403, 'server_only', '项目密钥仅用于服务端。');
        const key = request.headers.get('authorization')?.match(/^Bearer (op_test_[0-9a-f]{64})$/)?.[1];
        if (!key) denied();
        row = await db
          .prepare('SELECT state FROM projects WHERE auth=?')
          .bind(await hash(key))
          .first();
        if (!row) denied();
      }
      return json({ data: usageReport(JSON.parse(row.state)) });
    }
    if (path.startsWith('/console/')) {
      const owner = await ownerHash(ownerId);
      if (post) originCheck(request, origin);
      return json({
        data: await portal(
          db,
          origin,
          path,
          post,
          post ? await body(request) : {},
          owner,
          parsePrompt,
          rewrite,
          publicPlans,
        ),
      });
    }
    if (path.startsWith('/checkout/')) {
      if (post) originCheck(request, origin);
      const token = path.slice('/checkout/'.length);
      if (!/^prj_[a-f0-9]{32}\.[a-f0-9-]{36}$/.test(token)) missing();
      const form = post ? await body(request, true) : {};
      fields(form, ['action', 'nonce']);
      if (post) check(['pay', 'cancel'].includes(form.action) && typeof form.nonce === 'string');
      const page = await projectOp(
        db,
        origin,
        'id=?',
        [token.split('.')[0]],
        (book, _project, _row, state) => ({
          ...book.page(token, form.action, form.nonce),
          brand: state.checkoutBrand,
        }),
      );
      if (post) return new Response(null, { status: 303, headers: { ...headers, Location: path } });
      return new Response(checkoutPage(page), {
        headers: {
          ...headers,
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
        },
      });
    }
    if (!path.startsWith('/v1/')) missing();
    if (request.headers.has('origin')) fail(403, 'server_only', '项目密钥仅用于服务端。');
    if (path.startsWith('/v1/merchant/')) {
      const owner = await serviceOwner(request, serviceGrants);
      if (!/^\/v1\/merchant\/projects(?:\/prj_[a-f0-9]{32}(?:\/(?:rotate|status))?)?$/.test(path))
        missing();
      return json({
        data: await portal(
          db,
          origin,
          path.replace('/v1/merchant/', '/console/'),
          post,
          post ? await body(request) : {},
          owner,
          parsePrompt,
          rewrite,
        ),
      });
    }
    const key = request.headers.get('authorization')?.match(/^Bearer (op_test_[0-9a-f]{64})$/)?.[1];
    if (!key) denied();
    if (!post && path === '/v1/meter')
      return json({
        data: await stateOp(db, 'auth=?', [await hash(key)], (state) => apiMeter(state), true),
      });
    const data = post ? await body(request) : {};
    const result = await projectOp(
      db,
      origin,
      'auth=?',
      [await hash(key)],
      (book, project, _row, state) =>
        meteredCall(state, () =>
          apiCall(
            book,
            project,
            path,
            post,
            data,
            request.headers.get('idempotency-key'),
            url.searchParams,
          ),
        ),
      true,
    );
    return json({ data: result });
  } catch (e) {
    const safe = e instanceof EdgeError;
    return json(
      {
        error: safe
          ? { code: e.code, message: e.message }
          : { code: 'internal_error', message: '请求未完成，请稍后重试。' },
        requestId,
      },
      safe ? e.status : 500,
    );
  }
}
