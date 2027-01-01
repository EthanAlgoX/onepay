// Server-rendered portal. Keep the project key out of URLs, forms and navigation.
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => entities[c]);
const segment = (s) => esc(encodeURIComponent(s));
const money = (currency, value) =>
  (currency === 'CNY' ? '¥' : '$') +
  (value / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const logo = `<svg width="33" height="33" viewBox="0 0 36 36" aria-hidden="true">
  <rect width="36" height="36" rx="10" fill="#6049ed"/>
  <path d="M16 6h11l-7 10h8L12 31l4-11H8z" fill="white"/>
</svg>`;
const base = `
*{box-sizing:border-box}
:root{--ink:#1b1b2f;--dim:#606376;--line:#e0e2ed;--purple:#5840dc;--lavender:#f1eeff;--green:#077153}
body{margin:0;background:#f6f7fb;color:var(--ink);font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}
h1,h2,h3,p,pre,dl,dd,ul,ol{margin:0}
h1,h2,h3{line-height:1.35}
h1{font-size:clamp(24px,3vw,31px);letter-spacing:-.035em}
h2{font-size:17px}
p,dt,.dim,small{color:var(--dim)}
small,.small{font-size:13px}
a,summary{cursor:pointer;color:var(--purple);font-weight:550;text-decoration:none}
a:hover{text-decoration:underline}
:focus-visible{outline:3px solid #9582ff;outline-offset:3px}
main,.bar{width:min(1180px,94%);margin-inline:auto}
header{background:white;border-bottom:1px solid var(--line)}
.bar,.row,.between,.brand{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.bar,.between{justify-content:space-between}
.bar{min-height:68px;padding:13px 0}
.brand{font-size:22px;letter-spacing:-.8px;gap:9px;font-weight:750;color:var(--ink)}
.brand:hover{text-decoration:none}
.section{border-left:1px solid var(--line);padding-left:13px;color:#4b4c64}
.card{min-width:0;padding:clamp(17px,2.2vw,24px);background:white;border-radius:16px;border:1px solid var(--line);box-shadow:0 3px 5px #23204b03}
.stack{display:grid;gap:16px;grid-template-columns:minmax(0,1fr);align-content:start}
form{margin:0}
input,button,textarea{font:inherit;color:inherit}
input,textarea{display:block;margin-top:6px;width:100%;padding:10px 12px;border:1px solid #ced1e2;border-radius:9px;background:white;font-weight:400}
input::placeholder{color:#797c91}
textarea{line-height:1.7;resize:vertical}
label{display:block;font-weight:600}
label small{font-weight:400;display:block;margin-top:5px}
button,.btn{display:inline-flex;justify-content:center;align-items:center;gap:8px;background:#fff;border:1px solid #daddEB;border-radius:9px;min-height:39px;padding:7px 14px;font-weight:600;color:#32334b;cursor:pointer}
button:hover,.btn:hover{background:#f5f4ff;text-decoration:none}
.primary{background:#6049ed;border-color:#6049ed;color:#fff;box-shadow:0 2px 4px #4a35d919}
.primary:hover{background:#4b33d2}
.full{width:100%;min-height:44px}
.msg{border-radius:10px;padding:13px 16px;color:#0c624d;background:#e0f7ee}
.danger{color:#a32e2e;background:#fff2f0;border-color:#f4cbc6}
button.danger:hover{background:#ffe3df}
code,pre,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
@media(max-width:610px){
  main,.bar{width:92%}.bar{min-height:60px;gap:8px}.brand{font-size:20px}.brand svg{width:29px;height:29px}.section{display:none}
  input,textarea{font-size:16px}.row,.between{gap:8px}button,.btn{min-height:42px;padding-inline:12px}
}
`;

function page(title, styles, header, content) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="strict-origin">
<title>${esc(title)} · OnePay</title>
<style>${base}${styles}</style>
</head>
<body>
<header><div class="bar">
  <div class="row"><a class="brand" href="/" aria-label="OnePay 首页">${logo} OnePay</a><span class="section">开发者控制台</span></div>
  ${header}
</div></header>
${content}
</body>
</html>`;
}

const feedback = (error, notice) =>
  error
    ? `<p class="msg danger" role="alert">${esc(error)}</p>`
    : notice
      ? `<p class="msg" role="status">${esc(notice)}</p>`
      : '';

const authStyle = `
main{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);max-width:920px;align-items:center;gap:clamp(44px,7vw,94px);padding:clamp(42px,12vh,146px) 0 40px}
.auth{padding:clamp(22px,4vw,38px);box-shadow:0 16px 48px #28245409}
.auth p:last-child{text-align:center}
.intro h2{font-size:clamp(28px,3.5vw,42px);letter-spacing:-.04em;margin-bottom:13px}
em{font-style:normal;color:var(--purple)}
.intro>p{font-size:16px;line-height:1.85}
ol{list-style:none;padding:16px 23px;background:#202039;border-radius:16px;color:#eceaff;margin-top:24px}
li{display:flex;align-items:center;gap:12px;padding:11px 0}
li+li{border-top:1px solid #ffffff1a}
li span{color:#b6aaff}
li b{margin-left:auto;color:#a9f6da;font-weight:600}
@media(max-width:800px){
  main{max-width:450px;grid-template-columns:minmax(0,1fr);gap:28px;padding-top:28px}
  .auth{grid-row:1}.intro h2{font-size:24px}.intro br{display:none}.intro>p{font-size:14px}ol{margin-top:16px}
}
`;

export function authPage({ signup = false, registration = true, error } = {}) {
  const create = signup && registration;
  const switchLink = create
    ? '<p>已有账号？ <a href="/portal/login">登录</a></p>'
    : registration
      ? `<p>第一次使用？ <a href="/portal/signup">${registration === 'invite' ? '凭邀请码注册' : '注册账号'}</a></p>`
      : '<p>当前服务暂未开放注册。</p>';
  const title = create ? '注册开发者账号' : '登录开发者控制台';
  return page(
    title,
    authStyle,
    '<a href="/openapi.json">查看 API 定义 ↗</a>',
    `
<main>
  <section class="intro">
    <h2>用一句话设定价格，<br><em>试完整个购买流程。</em></h2>
    <p>创建测试项目，获取 API 密钥，在应用中模拟支付宝和 Creem 收款。无需支付账号，不会扣款。</p>
    <ol aria-label="计费流程示例">
      <li><span class="mono">01</span> 免费使用 1 次 <b>剩余 0 次</b></li>
      <li><span class="mono">02</span> 模拟购买次数包 <b>+20 次</b></li>
      <li><span class="mono">03</span> 继续刚才的任务 <b>剩余 19 次</b></li>
    </ol>
  </section>
  <section class="card stack auth">
    <h1>${title}</h1>
    ${feedback(error)}
    <form method="post" action="/portal/${create ? 'signup' : 'login'}" class="stack">
      ${
        create && registration === 'invite'
          ? `<label>邀请码
        <input name="invite" type="password" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" required maxlength="64">
        <small>请向服务运营者获取邀请码。每个邀请码仅可注册一次。</small>
      </label>`
          : ''
      }
      <label>用户名
        <input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="40" pattern="[a-zA-Z0-9_\\-]{3,40}">
        ${create ? '<small>3 至 40 位，可使用英文字母、数字、下划线和短横线。</small>' : ''}
      </label>
      <label>密码
        <input name="password" type="password" required minlength="12" maxlength="128" autocomplete="${create ? 'new' : 'current'}-password">
        ${create ? '<small>请使用 12 至 128 位的独立密码。</small>' : ''}
      </label>
      <button class="primary full" type="submit">${create ? '注册账号' : '登录'}</button>
    </form>
    ${switchLink}
  </section>
</main>`,
  );
}

const dashboardStyle = `
main{display:grid;grid-template-columns:260px minmax(0,1fr);grid-template-rows:max-content max-content 1fr;grid-template-areas:"projects workspace" "billing workspace" ". workspace";gap:18px 22px;align-items:start;padding-block:28px 52px}
.user{white-space:nowrap;max-width:24ch;text-overflow:ellipsis;overflow:hidden}
.logout{min-height:34px;padding:4px 11px;font-size:13px}
.projects{grid-area:projects}
.billing{grid-area:billing}
.workspace{grid-area:workspace}
aside.card,nav.card{padding:18px}
aside h2,nav h2{font-size:15px}
.projectList{display:grid;gap:3px;max-height:260px;overflow:auto;padding:4px;margin:-4px}
.projectList a{display:flex;gap:9px;align-items:center;padding:9px 10px;color:#35354f;border-radius:8px}
.projectList a:before,.pill:before{content:"";display:inline-block;height:7px;width:7px;border-radius:50%;background:#14936b;flex:none}
.projectList a.paused:before,.pill.paused:before{background:#9595ad}
.projectList a:hover{background:#f6f6fb;text-decoration:none}
.projectList a[aria-current]{color:#5034d6;background:var(--lavender)}
.projectList span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
summary{cursor:pointer}
details > form{padding-top:14px}
.new{border-top:1px solid var(--line);padding-top:13px}
.new summary{font-size:14px}
.pill,.mode{display:inline-flex;align-items:center;gap:7px;background:#e5f9f1;color:var(--green);border-radius:7px;padding:3px 9px;font-weight:600;font-size:12px}
.pill.paused{color:#565769;background:#ecedf3}
.mode{background:var(--lavender);color:#5438d2}
.mode.live{background:#ffefe1;color:#984400}
.billing{gap:11px}
.billing strong{font-size:19px}
.billing .cost{padding-top:12px;border-top:1px solid var(--line)}
.billing .btn{font-size:14px}
.billing p,.help{font-size:13px}
.history{border-top:1px solid var(--line);padding-top:14px}
.history h3{font-size:14px}
.history .between{gap:6px}
.planOrder{margin-top:10px;padding:12px;background:#f6f7fb;border-radius:10px;font-variant-numeric:tabular-nums}
.planOrder b{font-size:16px}
.planStatus{border-radius:6px;padding:2px 7px;color:#50556c;background:#e8eaf2;font-size:12px}
.planStatus.paid{color:#11684e;background:#e0f5ea}
.planStatus.pending,.planStatus.creating{color:#874608;background:#ffedcc}
.planOrder summary,.planOrder code,.planOrder dl{font-size:12px}
.planOrder code{display:block;user-select:all;margin-top:3px}
.planOrder dl{margin-top:6px}
.planOrder .between{gap:2px}
.planOrder dd{color:#474960}
.planOrder .warning{margin-top:7px;color:#a12d26;font-size:12px}
.history details{margin-top:8px}
.earlier>summary{padding:4px 0;font-size:13px}
.big{font-size:16px;line-height:1.8}
.intro{padding:clamp(20px,4vw,42px);max-width:720px}
.intro h2{font-size:21px;margin-top:8px}
.intro form{margin-top:6px}
.intro button{justify-self:start;padding-inline:24px}
.id{color:var(--dim);display:block;margin-top:5px;user-select:all}
.key{background:#202039;border-color:#202039;color:#fff;gap:10px}
.key p,.key a{color:#e3defb}
.key pre{padding:15px 16px;color:#aef8dc;background:#141428;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8;user-select:all}
.offer{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(155px,100%),1fr));gap:12px}
.offer div{background:#f5f6fb;border-radius:10px;padding:13px 15px}
.offer dt,.stats dt{font-size:13px}
.offer dd{font-size:19px;font-weight:650;font-variant-numeric:tabular-nums}
.actions{border-top:1px solid var(--line);padding-top:15px}
.rotate form{max-width:450px}
.stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}
.stats .card{padding:18px 20px;display:grid;gap:8px}
.stats h3{font-size:14px}
.amount{font-size:clamp(23px,2.2vw,30px);font-weight:680;line-height:1.35;font-variant-numeric:tabular-nums;letter-spacing:-.025em}
.stats dl{display:flex;gap:12px 30px;flex-wrap:wrap}
.stats dd{font-weight:600;font-variant-numeric:tabular-nums}
.empty{border:1px dashed #d8d9e8;border-radius:10px;padding:26px 14px;text-align:center;background:#fafaff}
table{width:100%;border-collapse:collapse;text-align:left;font-size:13px;font-variant-numeric:tabular-nums}
th,td{padding:11px 6px}
tr+tr,tbody tr{border-top:1px solid var(--line)}
th{white-space:nowrap;font-weight:550;color:var(--dim)}
td:first-child{width:38%;max-width:260px}
td code,td small{display:block}
td code{font-size:12px;user-select:all}
td small{font-size:12px}
td:nth-child(3),td:nth-child(4),th:nth-child(3),th:nth-child(4){text-align:right}
td:last-child,th:last-child{text-align:right;white-space:nowrap}
td .badge{display:inline-block;font-size:12px;background:#f0f0f5;color:#54576b;border-radius:6px;padding:3px 8px}
td .paid{background:#e4f8ed;color:#11684e}
td .pending{background:#fff2d8;color:#91520e}
@media(max-width:940px){
  main{grid-template-columns:225px minmax(0,1fr);gap:15px}
  aside.billing{padding-inline:14px}
  .billing .btn{padding-inline:8px}
  .planOrder{padding-inline:10px}
  .stats .card{padding:16px}
  .stats dl{gap:8px 20px}
}
@media(max-width:810px){
  main{grid-template-columns:minmax(0,1fr);grid-template-areas:"projects" "workspace" "billing";padding-top:18px}
  nav.card{gap:12px}.projectList{display:flex;flex-wrap:wrap;max-height:155px}
  .projectList a{max-width:100%}
}
@media(max-width:610px){
  .stats{grid-template-columns:minmax(0,1fr);gap:10px}
  .offer{grid-template-columns:1fr 1fr;gap:8px}
  .offer div{padding:11px}.offer dd{font-size:17px}
  .user{max-width:14ch}.api-link{display:none}
  th{position:absolute;overflow:hidden;clip-path:inset(50%);width:1px;height:1px;padding:0}
  table,tbody{display:block}
  tbody tr{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;padding:15px 0}
  td{padding:0}td:first-child{grid-column:1/-1;width:auto;max-width:none}
  td:nth-child(4){text-align:left}
}
`;

function post(path, csrf, inner, attrs = '') {
  return `<form method="post" action="${path}"${attrs}>
    <input type="hidden" name="csrf" value="${esc(csrf)}">
    ${inner}
  </form>`;
}

function createForm(csrf) {
  return post(
    '/portal/projects',
    csrf,
    `
    <label>项目名称
      <input name="name" required maxlength="60" placeholder="例如 CopyLab">
    </label>
    <label>一句话定价
      <textarea name="prompt" required rows="4" maxlength="1000">每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。</textarea>
      <small>可改成自己的次数和价格。两种渠道共用同一个次数包。</small>
    </label>
    <button class="primary" type="submit">创建项目</button>
  `,
    ' class="stack"',
  );
}

const projectLink = (p) => '/portal?project=' + segment(p.id);

function navigation(projects, selected, csrf, limit, id) {
  const choices = projects
    .map(
      (p) => `
    <a href="${projectLink(p)}" ${p.id === selected?.id ? 'aria-current="page"' : ''}
       class="${p.enabled ? '' : 'paused'}" title="${esc(p.name)}">
       <span>${esc(p.name)}</span>
    </a>`,
    )
    .join('');
  return `<nav aria-label="我的项目" class="card projects stack">
    <div class="between"><h2>我的项目</h2><small>${projects.length} / ${esc(limit)}</small></div>
    ${choices ? `<div class="projectList">${choices}</div>` : '<p class="small">还没有项目。创建后可在这里切换。</p>'}
    ${
      projects.length >= limit
        ? '<p class="small">已达到当前套餐的项目上限。<a href="#plan">查看套餐</a></p>'
        : selected
          ? `<details class="new"><summary>新建项目</summary>${createForm(csrf)}</details>`
          : ''
    }
    ${id ? `<details><summary>开发者 ID</summary><code>${esc(id)}</code></details>` : ''}
  </nav>`;
}

function paymentLink(plan, origin) {
  // Only link back to this portal's pending mock receipt or a Creem-hosted checkout.
  try {
    const target = new URL(plan.pending.url);
    if (target.username || target.password) return '';
    if (plan.mode === 'mock') {
      if (
        target.origin !== new URL(origin).origin ||
        target.pathname !== '/portal/purchases/' + encodeURIComponent(plan.pending.id)
      )
        return '';
    } else {
      if (target.protocol !== 'https:' || target.port || target.search || target.hash) return '';
      if (target.hostname === 'checkout.creem.io') {
        if (plan.mode !== 'live' || !/^\/ch(?:k)?_[a-zA-Z0-9_-]{1,120}$/.test(target.pathname))
          return '';
      } else if (
        !['creem.io', 'www.creem.io'].includes(target.hostname) ||
        !target.pathname.startsWith(plan.mode === 'test' ? '/test/checkout/' : '/checkout/')
      )
        return '';
    }
    return esc(target.href);
  } catch {
    return '';
  }
}

const planStatuses = {
  creating: '创建中',
  pending: '待确认',
  paid: '已支付',
  cancelled: '已取消',
  refunded: '已退款',
};

function planTime(iso) {
  if (!iso) return '尚未核对';
  const display = String(iso).slice(0, 16).replace('T', ' ');
  return `<time datetime="${esc(iso)}">${esc(display)}</time>`;
}

function planOrder(order) {
  const status = Object.hasOwn(planStatuses, order.status) ? order.status : '';
  const id = String(order.id);
  return `<article class="planOrder">
    <div class="between">
      <b>${money('USD', order.amount)}</b>
      <span class="planStatus ${status}">${planStatuses[status] ?? '未知'}</span>
    </div>
    <details>
      <summary title="展开完整订单号">订单号 · ${esc(id.slice(0, 8))}…${esc(id.slice(-5))}</summary>
      <code>${esc(id)}</code>
    </details>
    <dl>
      <div class="between"><dt>下单</dt><dd>${planTime(order.createdAt)}</dd></div>
      <div class="between"><dt>上次核对</dt><dd>${planTime(order.lastCheckedAt)}</dd></div>
    </dl>
    ${order.checkFailed ? '<p class="warning">上次核对失败，显示的是此前记录。请稍后再查询。</p>' : ''}
  </article>`;
}

function planHistory(history) {
  if (!history.length) return '';
  return `<section class="history" aria-label="套餐订单">
    <div class="between"><h3>套餐订单</h3><small>最近 ${history.length} 笔 · UTC</small></div>
    ${planOrder(history[0])}
    ${
      history.length > 1
        ? `<details class="earlier">
      <summary>更早的 ${history.length - 1} 笔订单</summary>
      ${history.slice(1).map(planOrder).join('')}
    </details>`
        : ''
    }
  </section>`;
}

function planCard(plan, csrf, origin) {
  const live = plan.mode === 'live';
  const mock = plan.mode === 'mock';
  const history = (plan.history ?? []).slice(0, 5);
  const mode = live ? '正式支付' : mock ? '模拟环境' : 'Creem 测试';
  const amount = money('USD', plan.amount);
  const cost = `<div class="cost">
    <strong>Pro · ${amount}</strong>
    <p>一次购买，可创建 10 个项目。无自动续费。</p>
  </div>
  <p class="${live ? 'msg danger' : ''}">${
    live
      ? '这是平台套餐费，确认付款后将真实扣款。请核对 Creem 收银台上的最终金额和税费。'
      : mock
        ? '仅模拟升级，不收取套餐费。'
        : '仅用 Creem 测试卡，不会真实扣款。'
  }</p>`;
  const summary = `<div class="between">
    <h2 id="plan">平台套餐</h2><span class="mode${live ? ' live' : ''}">${mode}</span>
  </div>
  <p><strong>${plan.tier === 'pro' ? 'Pro' : '免费版'}</strong> · 最多 ${esc(plan.limit)} 个项目</p>`;
  let purchase = '';
  if (plan.pending) {
    const url = paymentLink(plan, origin);
    purchase = `${cost}
      ${url ? `<a class="btn primary full" href="${url}" target="_blank" rel="noopener noreferrer">${mock ? '打开模拟收银台' : live ? '前往 Creem 付款' : '打开 Creem 测试收银台'} ↗</a>` : ''}
      <p>${plan.autoSync && !mock ? '已开启自动核对，刷新页面可查看最新记录。' : '仅手动核对，付款后请在此查询。'}请勿重复付款。</p>
      ${post('/portal/purchases/' + segment(plan.pending.id) + '/sync', csrf, '<button class="full" type="submit">查询付款结果</button>')}`;
  } else if (history[0]?.status === 'creating') {
    purchase =
      '<p class="msg">正在确认收银台创建结果。请稍后刷新，若状态不变，请提供下方订单号给运营者核对。请勿重复付款。</p>';
  } else if (plan.tier === 'free') {
    const label = mock ? '模拟升级 Pro' : live ? '创建 Pro 付款订单' : '测试升级 Pro';
    purchase =
      cost +
      post('/portal/upgrade', csrf, `<button class="primary full" type="submit">${label}</button>`);
  } else if (!mock) {
    const paid = history.find((order) => order.status === 'paid');
    if (paid) {
      purchase = post(
        '/portal/purchases/' + segment(paid.id) + '/sync',
        csrf,
        '<button class="full" type="submit">刷新套餐订单状态</button>',
      );
    }
  }
  return `<aside aria-labelledby="plan" class="card stack billing">${summary}${purchase}${planHistory(history)}</aside>`;
}

function welcome(csrf) {
  return `<section class="card stack intro">
    <h1>创建第一个测试项目</h1>
    <p class="big">用一句话设置试用次数和两地价格。创建后，保存项目密钥，再用模拟收银台检查到账和服务费。</p>
    ${createForm(csrf)}
    <small>支付宝与 Creem 均为模拟渠道，不产生真实交易。</small>
  </section>`;
}

function credential(project, apiKey, origin) {
  if (!apiKey) return '';
  return `<section class="card stack key" aria-label="新密钥">
    <div class="between"><h2>请立即保存新密钥</h2><a href="${projectLink(project)}">已保存，隐藏密钥</a></div>
    <p>密钥仅显示这一次。将两行配置保存到生成副本的 <code>.env.local</code> 后重启。切勿提交到 Git 或发送到聊天窗口。</p>
    <pre id="project-config">ONEPAY_CLOUD_URL=${esc(origin)}
ONEPAY_CLOUD_KEY=${esc(apiKey)}</pre>
    <p class="small">在 SDK 或 MCP 中使用时，将变量名分别改为 <code>ONEPAY_BASE_URL</code> 和 <code>ONEPAY_API_KEY</code>。</p>
  </section>`;
}

function projectCard(p, csrf) {
  const path = '/portal/projects/' + segment(p.id);
  const offer = p.offer;
  const channels = [
    ['alipay', '支付宝', money('CNY', offer.cny)],
    ['creem', 'Creem', money('USD', offer.usd)],
  ].filter(([id]) => p.channels.includes(id));
  const prices = channels
    .map(([, name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`)
    .join('');
  const simulate = channels
    .map(
      ([id, name]) =>
        `<button type="submit" name="channel" value="${id}">${id === 'creem' ? '模拟 Creem 支付' : '模拟' + name + '支付'}</button>`,
    )
    .join('');
  const enabled = post(
    path + '/status',
    csrf,
    `
    <input type="hidden" name="enabled" value="${!p.enabled}">
    <button type="submit">${p.enabled ? '暂停项目' : '恢复项目'}</button>`,
  );
  const rotate = post(
    path + '/rotate',
    csrf,
    `
    <p>轮换后旧密钥立即失效。请先确认能及时更新使用它的应用和开发工具。</p>
    <label>当前账号密码
      <input name="password" type="password" required minlength="12" maxlength="128" autocomplete="current-password">
    </label>
    <button class="danger" type="submit">确认轮换</button>`,
    ' class="stack"',
  );
  return `<section class="card stack">
    <div class="between">
      <div>
        <div class="row"><h1><bdi>${esc(p.name)}</bdi></h1>
          <span class="pill${p.enabled ? '' : ' paused'}">${p.enabled ? '运行中' : '已暂停'}</span>
        </div>
        <code class="id">${esc(p.id)}</code>
      </div>
      ${enabled}
    </div>
    <dl class="offer">
      <div><dt>每人终身免费</dt><dd>${esc(offer.free)} 次</dd></div>
      <div><dt>每包次数</dt><dd>${esc(offer.pack)} 次</dd></div>
      ${prices}
    </dl>
    ${
      p.enabled && channels.length === 2
        ? `<details><summary>让 AI 接入已有项目</summary>
      <p class="small">将下方指令复制给已配置 <a href="https://github.com/EthanAlgoX/onepay/blob/main/packages/mcp/README.md" rel="noreferrer">OnePay Connect</a> 的编程助手。无需粘贴密钥。</p>
      <p class="msg" style="user-select:all">请先调用 onepay_check_connect，仅在检查通过后调用 onepay_connect，给现有 Next.js 项目的新副本接入模拟收费，保留原项目。按以下报价接入，每人终身免费 ${Number(offer.free)} 次，每包 ${Number(offer.pack)} 次，国内支付宝 ${(offer.cny / 100).toFixed(2)} 元，海外 Creem ${(offer.usd / 100).toFixed(2)} 美元。</p></details>`
        : ''
    }
    ${
      p.enabled
        ? `<div class="stack">
          ${post(path + '/demo', csrf, simulate, ' class="row" target="_blank" rel="noopener"')}
          <p class="help">新窗口打开模拟收银台，不会扣款。确认后返回这里刷新订单。</p>
        </div>`
        : '<p>已暂停新建订单、确认购买和新任务预留。已有订单仍可查看。</p>'
    }
    <details class="rotate actions">
      <summary>轮换密钥</summary>
      ${rotate}
    </details>
  </section>`;
}

function totalsCard(currency, total) {
  return `<article class="card">
    <div class="between"><h3>${currency === 'CNY' ? '支付宝 · CNY' : 'Creem · USD'}</h3>
      <small>已支付 ${esc(total.count)} 笔</small>
    </div>
    <strong class="amount">${money(currency, total.amount)}</strong>
    <dl>
      <div><dt>服务费试算</dt><dd>${money(currency, total.fee)}</dd></div>
      <div><dt>预计净额</dt><dd>${money(currency, total.net)}</dd></div>
    </dl>
  </article>`;
}

const statuses = { paid: '已支付', pending: '待支付', refunded: '已退款', cancelled: '已取消' };

function ordersCard(project, orders) {
  const rows = orders
    .slice(0, 20)
    .map((o) => {
      const date = String(o.createdAt).slice(0, 19).replace('T', ' ');
      const status = Object.hasOwn(statuses, o.status) ? o.status : '';
      return `<tr>
      <td><code>${esc(o.id)}</code><small>${esc(date)} UTC</small></td>
      <td>${o.channel === 'alipay' ? '支付宝' : 'Creem'}</td>
      <td>${money(o.currency, o.amount)}</td>
      <td>余 ${esc(o.remaining)} 次</td>
      <td><span class="badge ${status}">${statuses[status] ?? '未知'}</span></td>
    </tr>`;
    })
    .join('');
  return `<section class="card stack">
    <div class="between">
      <h2>最近订单</h2>
      <div class="row">
        <a class="btn" href="${projectLink(project)}">刷新订单</a>
        <a class="btn" href="/portal/projects/${segment(project.id)}/export.csv">导出 CSV</a>
      </div>
    </div>
    ${
      rows
        ? `<table aria-label="最近 20 笔模拟订单">
      <thead><tr><th>订单号与时间</th><th>渠道</th><th>金额</th><th>剩余次数</th><th>状态</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`
        : '<p class="empty">还没有订单。模拟购买后，可在这里核对金额、状态和剩余次数。</p>'
    }
  </section>`;
}

function statementCard(project, csrf, statement) {
  if (!statement) return '';
  const path = '/portal/projects/' + segment(project.id) + '/settlements';
  const figures = (totals) =>
    ['CNY', 'USD']
      .map((unit) => {
        const b = totals[unit];
        if (!b.sales && !b.refunds) return '';
        return `<div class="planOrder">
      <div class="between"><strong>${unit} · 收款 ${esc(b.sales)} 笔，退款 ${esc(b.refunds)} 笔</strong>
      <b>净额 ${money(unit, b.net)}</b></div>
      <p class="help">收款 ${money(unit, b.gross)}　退款 ${money(unit, b.reversed)}　服务费 ${money(unit, b.fee)}</p></div>`;
      })
      .join('');
  const history = statement.batches
    .map(
      (batch) => `<article class="history">
    <div class="between"><strong>${esc(batch.createdAt.slice(0, 19).replace('T', ' '))} UTC</strong>
      <a href="${path}/${segment(batch.id)}.csv">下载明细 CSV</a></div>
    ${figures(batch.totals)}
    <details><summary>批次编号</summary><code>${esc(batch.id)}</code></details></article>`,
    )
    .join('');
  const close = statement.revision
    ? post(
        path,
        csrf,
        `<input type="hidden" name="revision" value="${esc(statement.revision)}"><button type="submit" class="primary">生成对账单</button>`,
      )
    : '';
  return `<section id="statements" class="card stack" aria-label="模拟对账">
    <div class="between"><h2>模拟对账</h2>${close}</div>
    <p class="help">按币种生成固定批次，后续退款在下一批冲销。仅记录模拟交易，不会转账。</p>
    ${statement.revision ? `<div><h3>待对账</h3>${figures(statement.pending)}</div>` : '<p>当前没有待对账的交易。</p>'}
    ${history ? `<h3>最近对账单</h3>${history}` : ''}</section>`;
}

function directCard(direct, orders = [], estimate) {
  if (!direct)
    return `<details class="card"><summary>商户直连 · 未启用</summary><p>可由运营者对接自己的 Creem 店铺。直连使用独立密钥和订单，默认关闭。</p>
    <a href="https://github.com/EthanAlgoX/onepay/blob/main/docs/direct.md" rel="noreferrer">查看接入文档</a></details>`;
  const live = direct.mode === 'live';
  const label = { ...statuses, creating: '创建中' };
  return `<section class="card stack" aria-label="商户直连">
    <div class="between"><h2>商户直连 · Creem</h2><span class="mode${live ? ' live' : ''}">${live ? '正式店铺 · 真实收款' : '官方测试店铺'}</span></div>
    <p>商品 <code>${esc(direct.productId)}</code></p>
    ${
      estimate
        ? `<div class="planOrder">
      <div class="between"><strong>已核验 ${esc(estimate.sales)} 笔 · 商品金额 ${money('USD', estimate.gross)}</strong><b>服务费试算 ${money('USD', estimate.fee)}</b></div>
      <p class="help">按项目当前费率 ${Number(estimate.bps) / 100}% 试算。仅统计已核实为 paid 的订单，不计税费、支付渠道费用或已冲销的订单，不会代扣。</p>
    </div>`
        : ''
    }
    <p class="help">仅展示当前店铺配置下最近 20 笔直连订单。由商户应用核验并交付。直连不增加模拟次数，不计入模拟对账。</p>
    ${
      orders.length
        ? orders
            .map(
              (o) => `<article class="history">
      <div class="between"><strong>${money('USD', o.amount)} · ${esc(label[o.status] ?? '未知')}</strong><span>${esc(o.createdAt.slice(0, 19).replace('T', ' '))} UTC</span></div>
      <code>${esc(o.id)}</code></article>`,
            )
            .join('')
        : '<p>暂无直连订单。</p>'
    }
  </section>`;
}

export { page, esc, post, money };

export function dashboardPage({
  id,
  operator,
  setupEnabled,
  username,
  csrf,
  projects,
  selected,
  orders = [],
  statement,
  direct,
  merchantOrders,
  merchantEstimate,
  totals,
  plan,
  apiKey,
  error,
  notice,
  origin,
}) {
  const header = `<div class="row">
    ${operator ? '<a class="btn" href="/portal/ops">运营中心</a>' : ''}
    <a class="api-link" href="/openapi.json">OpenAPI</a>
    <span class="user" title="${esc(username)}">${esc(username)}</span>
    ${post('/portal/logout', csrf, '<button class="logout" type="submit">退出登录</button>')}
  </div>`;
  const project = selected
    ? `
    ${credential(selected, apiKey, origin)}
    ${projectCard(selected, csrf)}
    ${
      direct || (setupEnabled && !operator && selected.channels.includes('creem'))
        ? `<div class="card between">
    <div><h2>Creem 商户直连</h2><p class="small">${direct ? '查看收款配置、服务费和账单明细。' : '核对测试商品并提交申请。'}</p></div>
    <a class="btn" href="/portal/merchant/${segment(selected.id)}">商户接入与账单</a></div>`
        : ''
    }
    <div class="between">
      <h2>模拟交易汇总</h2>
      <small>仅统计已支付订单 · 试算费率 ${Number(selected.feeBps) / 100}%</small>
    </div>
    <div class="stats">
      ${totalsCard('CNY', totals.CNY)}
      ${totalsCard('USD', totals.USD)}
    </div>
    ${ordersCard(selected, orders)}
    ${statementCard(selected, csrf, statement)}
    ${!direct && setupEnabled && !operator ? '' : directCard(direct, merchantOrders, merchantEstimate)}`
    : welcome(csrf);
  return page(
    '开发者控制台',
    dashboardStyle,
    header,
    `
  <main>
    ${navigation(projects, selected, csrf, plan.limit, id)}
    <div class="workspace stack">
      ${feedback(error, notice)}
      ${project}
    </div>
    ${planCard(plan, csrf, origin)}
  </main>`,
  );
}
