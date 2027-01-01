import { randomUUID, timingSafeEqual } from 'node:crypto';
import { ApiError, fail, fields } from './ledger.mjs';
import { createBusiness } from './business.mjs';
import { createAccounts } from './accounts.mjs';
import { createPlans } from './plans.mjs';
import { authPage, dashboardPage } from './portal-pages.mjs';

function planReceipt({ id, status, amount }, csrf) {
  const note = { pending: '确认模拟升级', paid: '模拟升级成功', cancelled: '已取消模拟订单' }[status];
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="robots" content="noindex,nofollow"><title>OnePay Pro · 模拟订单</title>
    <style>body{font:16px/1.65 system-ui;color:#222039;background:#f5f6fb;margin:0}main{max-width:400px;margin:10vh auto;background:white;border:1px solid #e2e5f0;border-radius:24px;padding:32px;text-align:center}strong,a{color:#5949cc}h1{font-size:24px}b{font-size:36px}button{display:block;margin:12px auto;width:100%;border:0;border-radius:10px;background:#edeef9;color:#333154;padding:14px;font:inherit;cursor:pointer}button:first-of-type{background:#5949cc;color:white}p{color:#645f7f}</style></head>
    <body><main><strong>OnePay Pro · 平台套餐</strong><h1>${note}</h1><b>US$${(amount / 100).toFixed(2)}</b>
    <p>一次性升级至 10 个项目。仅本地模拟，不会扣款或自动续订。</p>
    ${
      status === 'pending'
        ? `<form method="post" action="/portal/purchases/${id}">
      <input type="hidden" name="csrf" value="${csrf}">
      <button name="decision" value="pay">确认模拟升级</button>
      <button name="decision" value="cancel">取消订单</button></form>`
        : '<p>返回控制台刷新套餐状态。</p>'
    }
    <a href="/portal">返回控制台</a></main></body></html>`;
}

function exportCsv(rows) {
  const values = [
    'id',
    'createdAt',
    'customerId',
    'channel',
    'status',
    'currency',
    'amount',
    'fee',
    'net',
    'pack',
    'remaining',
  ];
  const cell = (value) =>
    '"' +
    String(value)
      .replace(/^[=+\-@\r\t]/, "'$&")
      .replaceAll('"', '""') +
    '"';
  return (
    '\uFEFF' +
    [values.join(','), ...rows.map((o) => values.map((k) => cell(o[k])).join(','))].join('\r\n') +
    '\r\n'
  );
}
const denied = () => fail(403, 'invalid_csrf', '操作未通过验证，请刷新页面后重试。');
const missing = () => fail(404, 'not_found', '未找到该项目或页面。');

export function createPortal(ledger, options) {
  const { db } = ledger;
  const { origin, registration = true } = options;
  const secure = origin.startsWith('https:');
  const cookieName = secure ? '__Host-onepay_session' : 'onepay_dev_' + (new URL(origin).port || 80);
  const accounts = createAccounts({ db, now: options.now, registration });
  const plans = createPlans({
    db,
    origin,
    billing: options.billing,
    now: options.now,
    fetchImpl: options.billingFetch,
  });
  db.exec(`CREATE TABLE IF NOT EXISTS owned_projects(
    project TEXT PRIMARY KEY REFERENCES projects(id), developer TEXT NOT NULL REFERENCES developers(id),
    name TEXT NOT NULL, UNIQUE(developer,name)
  );`);
  const list = (id) =>
    db
      .prepare('SELECT project FROM owned_projects WHERE developer=? ORDER BY rowid DESC')
      .all(id)
      .map((r) => ledger.project(r.project));
  const projectFor = (developer, id) => {
    if (!db.prepare('SELECT 1 FROM owned_projects WHERE project=? AND developer=?').get(id, developer))
      missing();
    return ledger.project(id);
  };
  const business = createBusiness(ledger, options, accounts, projectFor);
  function summary(project) {
    const totals = {};
    for (const [currency, channel] of [
      ['CNY', 'alipay'],
      ['USD', 'creem'],
    ]) {
      const { count, amount, fee } = db
        .prepare(
          `SELECT count(*) AS count, coalesce(sum(amount),0) AS amount,
        coalesce(sum((amount*bps+5000)/10000),0) AS fee FROM orders WHERE project=? AND status='paid' AND channel=?`,
        )
        .get(project?.id ?? '', channel);
      totals[currency] = { count, amount, fee, net: amount - fee };
    }
    return totals;
  }

  async function handle({ req, res, url, read, html }) {
    const path = url.pathname;
    const post = req.method === 'POST';
    const redirect = (location) => {
      res.writeHead(303, { Location: location });
      res.end();
    };
    const address = req.socket.remoteAddress;
    const token = req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1);
    const cookie = (token) =>
      res.setHeader(
        'Set-Cookie',
        cookieName +
          '=' +
          token +
          '; HttpOnly; SameSite=Lax; Max-Age=' +
          (token ? 43200 : 0) +
          (secure ? '; Secure; Path=/' : '; Path=/portal'),
      );
    const user = accounts.session(token);
    const signup = path === '/portal/signup';
    const auth = signup || path === '/portal/login';
    let selectedId = url.searchParams.get('project');
    const dashboard = (status = 200, extra = {}) => {
      const projects = list(user.id);
      const selected = selectedId ? projectFor(user.id, selectedId) : (projects[0] ?? null);
      if (selected) ledger.sweep(selected);
      const orders = selected
        ? ledger.listOrders(selected, { limit: '20' }).items.map(({ checkoutUrl, ...rest }) => rest)
        : [];
      return html(
        status,
        dashboardPage({
          ...user,
          operator: user.id === options.operatorId,
          setupEnabled: !!options.setup?.enabled,
          origin,
          projects,
          selected,
          orders,
          totals: summary(selected),
          statement: selected ? ledger.statements.report(selected, true) : null,
          direct: selected ? options.direct?.describe(selected.id) : null,
          merchantEstimate: selected ? options.direct?.estimate?.(selected.id) : null,
          merchantOrders: selected ? options.direct?.list(selected.id) : [],
          plan: plans.plan(user.id),
          ...extra,
        }),
      );
    };
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    try {
      if (!post && req.method !== 'GET') fail(405, 'method_not_allowed', '仅支持 GET 或 POST。');
      if (!post && path === '/portal/return') return redirect('/portal');
      if (url.search && (post || path !== '/portal' || url.searchParams.size !== 1 || !selectedId))
        fail(400, 'invalid_request', '无效的页面参数。');
      if (post && req.headers.origin !== origin) denied();
      const data = post ? await read(req, 'application/x-www-form-urlencoded') : {};
      if (auth) {
        if (user) return redirect('/portal');
        if (!post) return html(200, authPage({ signup, registration }));
        fields(
          data,
          signup && registration === 'invite'
            ? ['username', 'password', 'invite']
            : ['username', 'password'],
        );
        const result = signup
          ? await accounts.register(data.username, data.password, address, data.invite)
          : await accounts.login(data.username, data.password, address);
        cookie(result.token);
        return redirect('/portal');
      }
      if (!user) {
        if (!post) return redirect('/portal/login');
        fail(401, 'sign_in', '登录已过期，请重新登录。');
      }
      function ensureSession() {
        if (accounts.session(token)?.id !== user.id) fail(401, 'sign_in', '登录已过期，请重新登录。');
      }
      if (post) {
        ensureSession();
        if (
          !/^[a-f0-9]{64}$/.test(data.csrf || '') ||
          !timingSafeEqual(Buffer.from(data.csrf), Buffer.from(user.csrf))
        )
          denied();
        delete data.csrf;
      }
      if (!post && path === '/portal') return dashboard();
      if (
        path === '/portal/ops' ||
        path.startsWith('/portal/ops/') ||
        path.startsWith('/portal/merchant/')
      )
        return await business({ path, user, post, data, html, res, redirect, ensureSession, address });
      if (post && path === '/portal/logout') {
        accounts.logout(token);
        cookie('');
        return redirect('/portal/login');
      }
      if (post && path === '/portal/projects') {
        fields(data, ['name', 'prompt']);
        const name = data.name?.trim();
        if (!name || name.length > 60 || /[\x00-\x1f]/.test(name))
          fail(400, 'invalid_name', '请填写不超过 60 字的项目名。');
        const { parsePrompt } = await import('../lib/prompt.ts');
        let offer;
        try {
          offer = parsePrompt(data.prompt);
        } catch (e) {
          fail(400, 'invalid_offer', e.message);
        }
        ensureSession();
        const issued = ledger.transact(() => {
          const owned = list(user.id);
          if (owned.length >= plans.plan(user.id).limit)
            fail(403, 'project_limit', '已达到当前套餐的项目上限。');
          if (owned.some((p) => p.name === name)) fail(409, 'duplicate_name', '项目名已存在。');
          const issued = ledger.provision({ name, offer });
          db.prepare('INSERT INTO owned_projects(project,developer,name) VALUES(?,?,?)').run(
            issued.project.id,
            user.id,
            name,
          );
          return issued;
        });
        selectedId = issued.project.id;
        return dashboard(200, { apiKey: issued.apiKey, notice: '已创建项目，请立即保存下方配置。' });
      }
      const statementMatch = path.match(
        /^\/portal\/projects\/(prj_[0-9a-f]{32})\/settlements(?:\/(stl_[a-f0-9]{32})\.csv)?$/,
      );
      if (statementMatch) {
        const [, id, batchId] = statementMatch;
        const project = projectFor(user.id, id);
        selectedId = id;
        if (!post && batchId) {
          const csv = ledger.statements.csv(project, batchId);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="onepay-' + batchId + '.csv"',
          });
          return res.end(csv);
        }
        if (!post || batchId) missing();
        fields(data, ['revision']);
        ledger.transact(() => ledger.statements.close(project, data.revision));
        return redirect('/portal?project=' + id + '#statements');
      }
      const projectMatch = path.match(
        /^\/portal\/projects\/(prj_[0-9a-f]{32})\/(rotate|status|demo|export\.csv)$/,
      );
      if (projectMatch) {
        const [, id, action] = projectMatch;
        const p = projectFor(user.id, id);
        selectedId = id;
        if (!post && action === 'export.csv') {
          ledger.sweep(p);
          const rows = [];
          let cursor;
          do {
            const page = ledger.listOrders(p, { limit: '100', cursor });
            rows.push(...page.items);
            if (rows.length > 10000) fail(413, 'too_many_orders', '订单超过一万条，请用 API 分页导出。');
            cursor = page.nextCursor;
          } while (cursor);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="onepay-' + id + '.csv"',
          });
          return res.end(exportCsv(rows));
        }
        if (!post) missing();
        if (action === 'rotate') {
          fields(data, ['password']);
          await accounts.verifyPassword(user.id, data.password, address);
          ensureSession();
          const issued = ledger.rotate(projectFor(user.id, id).id);
          return dashboard(200, { apiKey: issued.apiKey, notice: '已轮换项目密钥，旧密钥立即失效。' });
        }
        if (action === 'status') {
          fields(data, ['enabled']);
          if (!['true', 'false'].includes(data.enabled))
            fail(400, 'invalid_request', '请选择项目状态。');
          ledger.enable(id, data.enabled === 'true');
          return redirect('/portal?project=' + id);
        }
        if (action === 'demo') {
          fields(data, ['channel']);
          const order = ledger.transact(() =>
            ledger.checkout(p, { channel: data.channel, customerId: 'demo-buyer' }, randomUUID()),
          );
          return redirect(new URL(order.checkoutUrl).pathname);
        }
      }
      if (post && path === '/portal/upgrade') {
        fields(data, []);
        await plans.upgrade(user.id);
        return redirect('/portal');
      }
      const purchase = path.match(/^\/portal\/purchases\/(pro_[0-9a-f]{32})(\/sync)?$/);
      if (purchase) {
        const [, id, sync] = purchase;
        if (sync && post) {
          fields(data, []);
          const status = await plans.sync(id, user.id);
          ensureSession();
          return dashboard(200, {
            notice: {
              paid: 'Pro 已开通。',
              cancelled: '订单已取消。',
              pending: '付款尚未确认。',
              refunded: '套餐权益已撤回。',
            }[status],
          });
        }
        if (!sync) {
          fields(data, ['decision']);
          if (post && !data.decision) fail(400, 'invalid_action', '缺少订单操作。');
          const receipt = plans.mock(id, user.id, data.decision);
          if (post) return redirect(path);
          return html(200, planReceipt(receipt, user.csrf));
        }
      }
      missing();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      const error = e.code === 'invalid_request' ? '请求参数有误，请检查后重试。' : e.message;
      if (auth || !user || accounts.session(token)?.id !== user.id)
        return html(e.status, authPage({ signup, registration, error }));
      if (e.status === 404) selectedId = null;
      return dashboard(e.status, { error });
    }
  }
  return { handle, webhook: plans.webhook, start: plans.start, stop: plans.stop };
}
