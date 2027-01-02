// Public deployment only. Login identities, operator sessions and SDK keys use
// separate boundaries. No API can configure a live gateway or transfer funds.
import { timingSafeEqual } from 'node:crypto';
import {
  handle,
  projectOp,
  statementRevision,
  body,
  fields,
  check,
  ownerHash,
  hash,
  random,
  dto,
  originCheck,
  missing,
} from './api.mjs';
import { EdgeError } from './book.mjs';
import { enrollment } from './enrollment.mjs';
import { refunds } from './refunds.mjs';
import { reconciliation } from './reconciliation.mjs';
import { environmentGuard, paymentOverview } from './environment.mjs';
import { merchantPlan } from './plan-orders.mjs';
import { merchantReferrals, operatorReferrals } from './referrals.mjs';
import { quota, activePlanSQL } from './tiers.mjs';
import { merchantAnalytics } from './analytics.mjs';
import { growth } from './growth.mjs';
import { paymentLab } from './payment-lab.mjs';
import { manageRates } from './commercial.mjs';
import { monitor } from './monitor.mjs';
import { qualified, validSteps, currentRate } from './commission.mjs';
import { withNotifications, merchantNotifications } from './notifications.mjs';
import { merchantDomain } from './domains.mjs';
import { merchantBrand } from './brand.mjs';
import { dashboard } from './dashboard.mjs';
import { subscriptions } from './subscriptions.mjs';
import { merchantLinks, payLink } from './links.mjs';
import { explore } from './explorer.mjs';
import { diagnose } from './diagnostics.mjs';
import { merchantHooks, relayRoute } from './webhooks.mjs';
import { emailRoute, emailUser } from './email.mjs';
import { getStore, bindStore, removeStore, reviewStore } from './store.mjs';

const fail = (status, code, message) => {
  throw new EdgeError(status, code, message);
};
const deny = () => fail(401, 'operator_required', '请使用独立的运营口令登录。');
const stale = () => fail(409, 'changed', '数据已更新，请刷新后重新核对。');
const sessionAge = 3600;
const enc = new TextEncoder();
const operatorCookie = (url) => (url.protocol === 'https:' ? '__Host-onepay-ops' : 'onepay-ops-dev');
function setCookie(headers, url, token) {
  headers.set(
    'Set-Cookie',
    operatorCookie(url) +
      '=' +
      token +
      '; HttpOnly; Path=/; SameSite=Strict; Max-Age=' +
      (token ? sessionAge : 0) +
      (url.protocol === 'https:' ? '; Secure' : ''),
  );
}
async function operator(request, db, url, headers, secret) {
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) deny();
  const post = request.method === 'POST';
  const cookies = (request.headers.get('cookie') || '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.startsWith(operatorCookie(url) + '='));
  const value = cookies.length === 1 ? cookies[0].split('=')[1] : '';
  const digest = /^[a-f0-9]{64}$/.test(value) ? await hash(value) : null;
  if (post && url.pathname === '/ops-api/logout') {
    if (digest) await db.prepare('DELETE FROM operator_sessions WHERE digest=?').bind(digest).run();
    setCookie(headers, url, '');
    return null;
  }
  if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/.test(secret)) deny();
  const principal = await hash('onepay-ops/' + secret);
  const now = Date.now();
  if (post && url.pathname === '/ops-api/login') {
    const data = await body(request);
    fields(data, ['token']);
    if (
      typeof data.token !== 'string' ||
      !/^op_ops_[a-f0-9]{64}$/.test(data.token) ||
      !timingSafeEqual(enc.encode(await hash(data.token)), enc.encode(secret))
    )
      deny();
    const token = random(32);
    await db.batch([
      db
        .prepare('DELETE FROM operator_sessions WHERE expires<=? OR digest=? OR principal<>?')
        .bind(now, digest || '', principal),
      db
        .prepare('INSERT INTO operator_sessions(digest,principal,expires) VALUES(?,?,?)')
        .bind(await hash(token), principal, now + sessionAge * 1000),
    ]);
    setCookie(headers, url, token);
    return null;
  }
  if (
    !digest ||
    !(await db
      .prepare('SELECT 1 FROM operator_sessions WHERE digest=? AND principal=? AND expires>?')
      .bind(digest, principal, now)
      .first())
  )
    deny();
  return principal;
}

async function operatorProject(db, origin, id, principal, actor, action, data, tier) {
  // A review is a separate compare-and-swap on the immutable application id.
  // Never issue a second review from a ledger retry.
  if (action === 'review') {
    const row = await db
      .prepare('SELECT id,name,offer,enabled,owner FROM projects WHERE id=?')
      .bind(id)
      .first();
    if (!row) missing();
    if (row.owner === actor) fail(403, 'self_review', '请退出商户账号，并使用独立运营员身份审核。');
    await reviewStore(db, dto(row), principal, data);
  }
  return projectOp(db, origin, 'id=?', [id], async (book, project, row, state) => {
    let event,
      details = {};
    if (action === 'steps') {
      if (row.owner === actor) fail(403, 'self_rate', '请使用独立运营员身份调整费率。');
      fields(data, ['steps', 'revision', 'confirm']);
      const base = state.feeBps ?? 100;
      check(
        data.confirm === true &&
          Number.isSafeInteger(data.revision) &&
          data.revision >= 0 &&
          validSteps(base, data.steps),
        '门槛必须递增，各档费率必须逐档降低。',
      );
      const steps = data.steps.map(({ after, bps }) => ({ after, bps }));
      const previous = state.feeSteps ?? [];
      if (
        data.revision !== (state.feeRevision ?? 0) ||
        JSON.stringify(previous) === JSON.stringify(steps)
      )
        stale();
      if (steps.length) state.feeSteps = steps;
      else delete state.feeSteps;
      state.feeRevision = data.revision + 1;
      event = 'steps';
      details = { base, previous, steps };
    } else if (action === 'rate') {
      if (row.owner === actor) fail(403, 'self_rate', '请使用独立运营员身份调整费率。');
      fields(data, ['feeBps', 'revision', 'confirm']);
      const { feeBps, revision, confirm } = data;
      check(
        Number.isSafeInteger(feeBps) &&
          feeBps >= 0 &&
          feeBps <= 1000 &&
          Number.isSafeInteger(revision) &&
          revision >= 0 &&
          confirm === true,
      );
      if (state.feeSteps) fail(409, 'active_steps', '请先关闭阶梯费率，再修改固定费率。');
      if (revision !== (state.feeRevision ?? 0) || feeBps === project.feeBps) stale();
      const fromBps = project.feeBps;
      state.feeBps = feeBps;
      state.feeRevision = revision + 1;
      project.feeBps = feeBps;
      event = 'rate';
      details = { fromBps, toBps: feeBps };
    } else if (action === 'status') {
      fields(data, ['enabled']);
      check(typeof data.enabled === 'boolean');
      if (!!state.operatorBlocked === !data.enabled) stale();
      state.operatorBlocked = !data.enabled;
      project.enabled = !!row.enabled && data.enabled;
      event = data.enabled ? 'resume' : 'pause';
    } else if (action === 'close') {
      fields(data, ['revision']);
      const revision = await statementRevision(id, book);
      if (!revision || revision !== data.revision) stale();
      book.closeStatement();
      event = 'close';
    } else if (action === 'resolve') {
      if (row.owner === actor) fail(403, 'self_settlement', '请使用独立运营员身份审核结算。');
      book.resolveSettlement(data);
      event = data.action;
      details = { requestId: data.requestId, currency: data.currency, amount: data.amount };
    } else if (action === 'collect') {
      if (row.owner === actor) fail(403, 'self_settlement', '请使用独立运营员身份确认模拟收款。');
      fields(data, ['currency', 'amount', 'batchId', 'confirm']);
      const { currency, amount, batchId, confirm } = data;
      check(
        ['USD', 'CNY'].includes(currency) &&
          Number.isSafeInteger(amount) &&
          amount > 0 &&
          confirm === true,
      );
      if (amount !== book.fees().buckets[currency].due) stale();
      book.collect({ currency, batchId, confirm });
      event = 'collect';
    } else if (action === 'review') {
      event = data.action;
    }
    if (event)
      state.operatorEvents = [
        { action: event, ...details, at: Date.now() },
        ...(state.operatorEvents || []),
      ].slice(0, 24);
    const count = qualified(state.orders);
    return {
      id,
      name: project.name,
      merchantId: 'm_' + row.owner.slice(0, 16),
      offer: project.offer,
      tier: tier ?? (await quota(db, row.owner)).tier,
      ...currentRate(state.feeBps ?? 100, state.feeSteps, count),
      qualified: count,
      feeRevision: state.feeRevision ?? 0,
      enabled: project.enabled,
      blocked: !!state.operatorBlocked,
      enrollmentStatus: state.enrollment?.status ?? 'none',
      store: await getStore(db, id),
      fees: book.fees(),
      settlement: book.settlement(),
      audit: state.operatorEvents || [],
      statement: { revision: await statementRevision(id, book), pending: book.report().pending },
    };
  });
}

async function operations(request, db, url, headers, secret, actor) {
  const principal = await operator(request, db, url, headers, secret);
  if (!principal) return { ok: true };
  if (url.pathname === '/ops-api/growth')
    return growth(db, principal, url, request.method === 'POST' ? await body(request) : undefined);
  if (url.pathname === '/ops-api/commercial') {
    const post = request.method === 'POST';
    const data = post ? await body(request) : undefined;
    if (post) fields(data, ['revision', 'feeBps', 'referralBps', 'confirm']);
    return manageRates(db, principal, data);
  }
  const application = url.pathname.match(/^\/ops-api\/projects\/(prj_[a-f0-9]{32})\/enrollment$/);
  if (application)
    return enrollment(
      db,
      url.origin,
      application[1],
      { principal, actor },
      request.method === 'POST' ? await body(request) : undefined,
    );
  if (request.method === 'GET' && url.pathname === '/ops-api/monitor') return monitor(db);
  const project = url.pathname.match(/^\/ops-api\/projects\/(prj_[a-f0-9]{32})$/);
  if (request.method === 'GET' && project)
    return operatorProject(db, url.origin, project[1], principal, actor);
  if (request.method === 'GET' && url.pathname === '/ops-api/dashboard') return dashboard(db);
  if (request.method === 'GET' && url.pathname === '/ops-api/referrals')
    return operatorReferrals(db, url, principal, actor);
  const referralAction = url.pathname.match(
    /^\/ops-api\/referrals\/(ref_[a-f0-9]{32})\/(settle|recover)$/,
  );
  if (request.method === 'POST' && referralAction)
    return operatorReferrals(db, url, principal, actor, referralAction, await body(request));
  if (request.method === 'GET' && url.pathname === '/ops-api/projects') {
    const cursor = url.searchParams.get('cursor') || '';
    check(!url.search || (url.searchParams.size === 1 && /^prj_[0-9a-f]{32}$/.test(cursor)));
    const { results } = await db
      .prepare(
        `SELECT id, EXISTS(SELECT 1 FROM merchant_plan_orders p WHERE p.owner=projects.owner AND ${activePlanSQL()}) AS pro FROM projects WHERE id>? ORDER BY id LIMIT 11`,
      )
      .bind(cursor)
      .all();
    const items = [];
    for (const { id, pro } of results.slice(0, 10))
      items.push(
        await operatorProject(
          db,
          url.origin,
          id,
          principal,
          actor,
          undefined,
          undefined,
          pro ? 'pro' : 'free',
        ),
      );
    return { items, nextCursor: results.length > 10 ? items.at(-1).id : null };
  }
  const route = url.pathname.match(
    /^\/ops-api\/projects\/(prj_[0-9a-f]{32})\/(status|review|close|collect|resolve|rate|steps)$/,
  );
  if (request.method !== 'POST' || !route) missing();
  return operatorProject(db, url.origin, route[1], principal, actor, route[2], await body(request));
}

export async function publicApi(request, db, hostedId, parsePrompt, rewrite, config = {}) {
  const url = new URL(request.url),
    path = url.pathname;
  const blocked = environmentGuard(request);
  if (blocked) return blocked;
  const headers = new Headers({
    'X-OnePay-Environment': 'test',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex,nofollow',
    'X-Request-Id': crypto.randomUUID(),
  });
  const json = (data) => Response.json({ data }, { headers });
  try {
    db = withNotifications(db, config);
    if (path.startsWith('/pay/') || path.startsWith('/embed/'))
      return await payLink(request, db, url, headers);
    if (path.startsWith('/v1/webhooks/')) return json(await relayRoute(request, db, url));
    if (path.startsWith('/account/')) return await emailRoute(request, db, { ...config, hostedId });
    if (!path.startsWith('/console/') && !path.startsWith('/ops-api/'))
      return await handle(request, db, undefined, parsePrompt, rewrite, config.serviceGrants);
    const post = request.method === 'POST';
    if (!post && request.method !== 'GET') missing();
    if (
      url.search &&
      (post ||
        !['/ops-api/projects', '/ops-api/growth', '/ops-api/referrals', '/console/referrals'].includes(
          path,
        ))
    )
      check(false);
    if (post) originCheck(request, url.origin);
    const email = await emailUser(request, db);
    const user = email ? 'email-account/' + email.userId : hostedId;
    if (path.startsWith('/ops-api/')) {
      const actor = user ? await ownerHash(user) : null;
      return json(await operations(request, db, url, headers, config.operatorHash, actor));
    }
    const owner = await ownerHash(user);
    if (path === '/console/referrals')
      return json(await merchantReferrals(db, owner, url, post ? await body(request) : undefined));
    const plan = path.match(/^\/console\/plan(?:\/(checkout|pay|cancel|refund))?$/);
    if (plan) {
      if (post !== !!plan[1]) fail(405, 'method_not_allowed', '不支持的套餐操作。');
      return json(await merchantPlan(db, owner, plan[1], post ? await body(request) : undefined));
    }
    if (path === '/console/analytics') {
      if (post) fail(405, 'method_not_allowed', '经营分析仅支持查询。');
      return json(await merchantAnalytics(db, owner));
    }
    const tools = path.match(
      /^\/console\/projects\/(prj_[a-f0-9]{32})\/(diagnostics|webhooks|links|subscriptions|brand|notifications|domain|enrollment|refunds|reconciliation|payment-lab|environment)$/,
    );
    if (tools) {
      const data = post ? await body(request) : undefined;
      if (tools[2] === 'payment-lab') {
        if (!post) fail(405, 'method_not_allowed', '请使用 POST 请求。');
        fields(data, ['channel']);
        return json(await paymentLab(db, owner, tools[1], url.origin, data.channel));
      }
      if (tools[2] === 'enrollment')
        return json(await enrollment(db, url.origin, tools[1], { owner }, data));
      if (tools[2] === 'refunds') return json(await refunds(db, url.origin, owner, tools[1], data));
      if (tools[2] === 'reconciliation' || tools[2] === 'environment') {
        if (post) fail(405, 'method_not_allowed', '此报告为只读。');
        return json(
          tools[2] === 'reconciliation'
            ? await reconciliation(db, url.origin, owner, tools[1])
            : await paymentOverview(db, owner, tools[1]),
        );
      }
      if (tools[2] === 'domain')
        return json(await merchantDomain(db, url.origin, owner, tools[1], data, config));
      if (tools[2] === 'notifications')
        return json(await merchantNotifications(db, url.origin, owner, tools[1], data, email, config));
      if (tools[2] === 'brand') return json(await merchantBrand(db, url.origin, owner, tools[1], data));
      if (tools[2] === 'links') return json(await merchantLinks(db, url.origin, owner, tools[1], data));
      if (tools[2] === 'subscriptions')
        return json(await subscriptions(db, url.origin, owner, tools[1], data));
      if (tools[2] === 'webhooks')
        return json(await merchantHooks(db, url.origin, owner, tools[1], data));
      if (!post) fail(405, 'method_not_allowed', '请使用 POST 请求。');
      fields(data, []);
      return json(await diagnose(db, url.origin, owner, tools[1]));
    }
    const explorer = path.match(/^\/console\/projects\/(prj_[a-f0-9]{32})\/explore$/);
    if (explorer) {
      if (!post) fail(405, 'method_not_allowed', '请使用 POST 请求。');
      return json(await explore(db, url.origin, owner, explorer[1], await body(request)));
    }
    if (path.endsWith('/collect')) fail(403, 'operator_only', '仅运营员可以确认模拟收款。');
    const route = path.match(/^\/console\/projects\/(prj_[a-f0-9]{32})\/store(\/remove)?$/);
    if (route) {
      const row = await db
        .prepare(
          "SELECT id,offer,name,enabled,json_extract(state,'$.operatorBlocked') AS blocked FROM projects WHERE id=? AND owner=?",
        )
        .bind(route[1], owner)
        .first();
      if (!row) missing();
      if (!post) {
        if (route[2]) missing();
        return json({ store: await getStore(db, row.id) });
      }
      const project = dto(row),
        data = await body(request);
      if (!route[2] && project.billing === 'monthly')
        fail(409, 'monthly_store', '现阶段店铺核验只接受一次性商品。');
      if (!route[2] && !project.enabled) fail(403, 'paused', '项目暂停期间不能提交申请。');
      return json({
        store: route[2]
          ? await removeStore(db, project, owner, data)
          : await bindStore(db, project, owner, data),
      });
    }
    return await handle(request, db, user, parsePrompt, rewrite, config.serviceGrants, true);
  } catch (e) {
    const safe = e instanceof EdgeError;
    return Response.json(
      {
        error: safe
          ? { code: e.code, message: e.message }
          : { code: 'unavailable', message: '请求未完成，请稍后重试。' },
      },
      { status: safe ? e.status : 503, headers },
    );
  }
}
