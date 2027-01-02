// Standalone HTML for the simulated billing service. No client scripts, cookies,
// third-party assets, or project keys are needed to render these pages.
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => entities[c]);
const repository = 'https://github.com/EthanAlgoX/onepay';
const docs = repository + '/blob/main/docs/cloud.md';
const logo = `<svg width="35" height="35" viewBox="0 0 36 36" aria-hidden="true">
  <rect width="36" height="36" rx="10" fill="#6049ed"/>
  <path d="M16 6h11l-7 10h8L12 31l4-11H8z" fill="white"/>
</svg>`;

const baseStyles = `
*{box-sizing:border-box}
body{margin:0;background:#f6f7fb;color:#1b1c29;font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
h1,h2,p,dl,dd,pre{margin:0}
h1,h2{line-height:1.35}
p,dt{color:#606577}
a{color:#523cdf;text-decoration:none}
a:hover{text-decoration:underline}
:is(a,button):focus-visible{outline:3px solid #987dfa;outline-offset:4px}
header{background:#fff;border-bottom:1px solid #e5e6ee}
.shell{width:min(1110px,91%);margin:auto}
.bar,.brand,.tag,.actions{display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.bar{min-height:74px;justify-content:space-between;padding:14px 0}
.brand{font-weight:760;font-size:24px;letter-spacing:-1px;gap:10px;color:#1b1c29}
.brand:hover{text-decoration:none}
.tag{background:#e7f8ef;color:#106446;padding:4px 11px;border-radius:9px;font-size:13px;font-weight:600;gap:7px}
.tag:before{content:"";width:7px;height:7px;border-radius:50%;background:#198860}
.btn{font:inherit;font-weight:600;display:inline-flex;align-items:center;justify-content:center;padding:12px 21px;cursor:pointer;border-radius:11px;border:1px solid #dcdeeb;color:#353653;background:#fff}
.btn:hover{text-decoration:none;background:#f5f4fe}
.primary{background:#6049ed;color:#fff;border-color:#6049ed;box-shadow:0 3px 7px #4d39c622}
.primary:hover{background:#4d36d5}
.card{background:#fff;border:1px solid #dfe1ef;border-radius:21px;box-shadow:0 6px 18px #24255004}
code,pre{font:14px/1.75 ui-monospace,SFMono-Regular,Consolas,monospace}
@media(max-width:480px){.bar{min-height:65px}.brand{font-size:21px}.brand svg{width:30px}.tag{font-size:12px}.bar{gap:6px}}
`;

function page(title, styles, content, brand) {
  const label = brand?.whiteLabel === true ? escape(brand.name) : null;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="strict-origin">
<title>${escape(title)} · ${label || 'OnePay'}</title>
<style>${baseStyles}${styles}</style>
</head>
<body>
<header><div class="shell bar">
  ${label ? '<span class="brand"><bdi>' + label + '</bdi></span>' : '<a href="/" class="brand" aria-label="OnePay 首页">' + logo + ' OnePay</a>'}
  <span class="tag">模拟环境 · 不会扣款</span>
</div></header>
${content}
</body>
</html>`;
}

const homeStyles = `
main{padding:clamp(36px,6vw,84px) 0 30px}
.hero{display:grid;grid-template-columns:1fr 1.12fr;gap:5%;align-items:center}
.eyebrow{color:#5945dc;font-size:13px;font-weight:700;letter-spacing:1.6px}
h1{font-size:clamp(34px,4.2vw,54px);letter-spacing:-.04em;margin:16px 0}
em{color:#6049ed;font-style:normal}
.intro{font-size:17px;line-height:1.85;max-width:440px}
.actions{margin-top:28px;gap:10px}
.terminal{min-width:0;background:#17172e;color:#f5f4ff;border-radius:18px;box-shadow:0 16px 36px #322a6d18;overflow:hidden}
.terminal h2{font-size:14px;padding:16px 24px;border-bottom:1px solid #ffffff22;color:#e5e3fe;font-weight:500}
.terminal h2:before{content:"❯";margin-right:10px;color:#bbadff}
.steps{padding:22px 24px 25px}
.steps p{color:#d1cde8;font-size:13px;line-height:1.7;overflow-wrap:anywhere}
.steps pre{margin-top:8px;color:#aff5d8;white-space:pre-wrap;overflow-wrap:anywhere}
.steps pre+p{margin-top:20px}
.tools{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin:clamp(42px,6vw,80px) 0 32px}
.tools article{display:flex;flex-direction:column;align-items:start;padding:26px}
.tools b{background:#f0edff;color:#5741dc;border-radius:10px;padding:6px 11px;font:600 15px/1.5 ui-monospace,monospace}
.tools h2{font-size:19px;margin:17px 0 8px}
.tools p{margin-bottom:20px}
.tools a{font-weight:600;margin-top:auto;font-size:14px}
footer{border-top:1px solid #dfe1ef;padding:20px 0;font-size:14px;color:#606577;display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px}
@media(max-width:910px){.hero{grid-template-columns:1fr;gap:30px}.intro{max-width:650px}.tools{grid-template-columns:1fr;gap:14px}.tools article{padding:22px}.steps{padding:18px}.steps pre{font-size:13px}}
`;

export function landingPage() {
  return page(
    '开发者服务',
    homeStyles,
    `
<main class="shell">
  <section class="hero">
    <div>
      <div class="eyebrow">ONEPAY CLOUD　/　V0.8.0</div>
      <h1>给 AI 应用接入<br><em>按次收费</em></h1>
      <p class="intro">用同一套接口管理免费额度、购买次数包和任务扣次。先模拟支付宝与 Creem 收银台，全程无需支付账号。</p>
      <div class="actions"><a class="btn primary" href="/portal">开发者控制台 →</a><a class="btn" href="${docs}">接入指南 ↗</a><a class="btn" href="/openapi.json">OpenAPI JSON</a></div>
    </div>
    <div class="terminal">
      <h2>本机快速开始</h2>
      <div class="steps">
        <p>01　克隆仓库后，在根目录启动服务</p>
        <pre><code>npm run cloud:init
npm run cloud</code></pre>
        <p>02　在仓库根目录另开终端，加载项目密钥，查询示例用户的余额</p>
        <pre><code>ONEPAY_API_KEY=$(node --env-file=.data/cloud.env \\
  -p "process.env.ONEPAY_API_KEY")
curl -H "Authorization: Bearer $ONEPAY_API_KEY" \\
  http://127.0.0.1:8787/v1/customers/demo-user/balance</code></pre>
        <p>仅在可信的本机终端加载自己生成的配置。请勿将密钥发给他人或放进浏览器代码。</p>
      </div>
    </div>
  </section>
  <section class="tools" aria-label="接入方式">
    <article class="card"><b>REST</b><h2>连接业务后端</h2><p>从自己的服务端查询剩余次数，创建模拟订单，并获取收银台链接。</p><a href="/openapi.json">查看接口定义 →</a></article>
    <article class="card"><b>SDK</b><h2>在 Node.js 中调用</h2><p>使用 JavaScript 或 TypeScript 把额度检查和扣次接入现有任务。</p><a href="${repository}/tree/main/packages/sdk">查看 SDK 示例 ↗</a></article>
    <article class="card"><b>MCP</b><h2>让智能助手查账</h2><p>通过 MCP Server 让编程助手读取项目、余额和订单。默认仅开放查询。</p><a href="${repository}/tree/main/packages/mcp">配置 MCP Server ↗</a></article>
  </section>
  <footer><span>模拟交易仅供开发测试，不涉及真实收款。</span><a href="${repository}">GitHub · EthanAlgoX/onepay ↗</a></footer>
</main>`,
  );
}

const checkoutStyles = `
main{width:min(460px,92%);margin:clamp(24px,6vh,70px) auto}
.receipt{padding:clamp(20px,5vw,34px);overflow-wrap:anywhere;text-align:center;box-shadow:0 18px 48px #322a6d0b}
.project{font-size:15px;color:#5441c6;font-weight:600}
.receipt h1{font-size:24px;margin:7px 0 9px}
.price{font-weight:730;font-size:clamp(36px,10vw,46px);letter-spacing:-1px;font-variant-numeric:tabular-nums;line-height:1.35}
dl{margin:23px 0 18px;padding:15px 0;border-block:1px solid #e6e6f2;font-size:14px}
dl div{display:grid;grid-template-columns:auto 1fr;gap:16px;padding:6px 0}
dt{text-align:left}
dd{text-align:right;font-weight:550;font-variant-numeric:tabular-nums}
.order{font:13px/1.65 ui-monospace,monospace}
.note{background:#f3f1ff;color:#4e3cb8;border-radius:10px;padding:12px 14px;text-align:left;font-size:14px}
form{display:grid;gap:10px;margin-top:20px}
.meta{margin-top:16px;text-align:center;font-size:13px}
.help{max-width:340px;margin:12px auto 20px}
`;

export { escape as escapeHtml, page as billingPage, checkoutStyles };

const statuses = {
  pending: ['确认模拟订单', '确认后只会增加测试额度。无需登录支付平台，也不会扣款。'],
  paid: ['模拟支付成功', '次数包已到账。请返回原应用查看余额，或继续刚才的任务。'],
  cancelled: ['订单已取消', '本次订单未发放额度。如需购买，请返回原应用重新下单。'],
  refunded: ['已模拟退款', '本次订单的未用额度已收回，已完成的任务不受影响。'],
};

function monthlyNote(order, expired, superseded, endsAtPeriod) {
  if (order.status === 'pending')
    return '确认后开通一个月的测试额度。不会真实扣款，到期不自动续费，未用次数不结转。';
  if (superseded) return '已通过其他订单开通订阅，本单已关闭。没有重复付款或增加额度。';
  if (order.status !== 'paid') return statuses[order.status][1];
  if (expired) return '本期已结束，未用额度已失效。没有自动续费，如需继续使用请返回原应用手动续订。';
  if (endsAtPeriod) return '已取消订阅，本期剩余额度可用至到期。到期不自动续费。';
  return '模拟月订阅已开通。请返回原应用继续任务。到期不自动续费，未用次数不结转。';
}

// The same palette is used for the merchant preview and the two hosted
// checkout flows. Never interpolate an arbitrary color or merchant HTML.
export const themes = {
  violet: { label: '紫罗兰', color: '#5943da' },
  ocean: { label: '海蓝', color: '#1853bd' },
  pine: { label: '松绿', color: '#087461' },
  coral: { label: '珊瑚红', color: '#ba3450' },
  ink: { label: '墨黑', color: '#212839' },
};
export function checkoutLook(brand) {
  if (!brand || !Object.hasOwn(themes, brand.theme)) return '';
  const color = themes[brand.theme].color;
  return `
  .bar .brand{overflow-wrap:anywhere;max-width:100%;color:${color}}
  .receipt {border-top:4px solid ${color}}
  .primary,.primary:hover,.shop i {background:${color};border-color:${color};box-shadow:none}
  .primary:hover {filter:brightness(.9)}
  .shop {display:grid;gap:5px;justify-items:center;margin-bottom:16px;padding-bottom:16px;border-bottom:1px solid #e6e6f2}
  .shop b {display:flex;align-items:center;gap:9px;font-size:18px}
  .shop i {flex:none;width:34px;line-height:34px;color:white;border-radius:10px;font-style:normal}
  .shop p {font-size:14px}
  .project,.btn:not(.primary) {color:${color}}
  .choices label:has(:checked){border-color:${color};background:${color}0e}
  .choices input{accent-color:${color}}
  `;
}
export function checkoutIdentity(brand) {
  if (!brand || !Object.hasOwn(themes, brand.theme)) return '';
  return `<div class="shop"><b><i aria-hidden="true">${escape(Array.from(brand.name)[0])}</i><bdi>${escape(brand.name)}</bdi></b>
  ${brand.note ? `<p><bdi>${escape(brand.note)}</bdi></p>` : ''}</div>`;
}
export function checkoutPage({
  projectName,
  order,
  token,
  nonce,
  expired,
  superseded,
  endsAtPeriod,
  brand,
}) {
  if (!Object.hasOwn(statuses, order.status)) return errorPage('请返回原应用查看当前订单状态。');
  const [title, message] = statuses[order.status];
  const monthly = order.billing === 'monthly';
  const note = monthly ? monthlyNote(order, expired, superseded, endsAtPeriod) : message;
  const currency = order.currency === 'CNY' ? '¥' : '$';
  const amount = currency + (order.amount / 100).toFixed(2);
  const channel =
    order.channel === 'wechat'
      ? '微信支付'
      : order.channel === 'alipay'
        ? '支付宝'
        : order.channel === 'stripe'
          ? 'Stripe'
          : 'Creem';
  const time = (value) => new Date(value).toISOString().slice(0, 19).replace('T', ' ');
  const period =
    monthly && order.periodEnd
      ? `<div><dt>本期开始</dt><dd>${time(order.periodStart)} UTC</dd></div>
    <div><dt>本期结束</dt><dd>${time(order.periodEnd)} UTC</dd></div>`
      : '';
  const remaining =
    order.status === 'paid' ? `<div><dt>本单剩余</dt><dd>${escape(order.remaining)} 次</dd></div>` : '';
  const controls =
    order.status === 'pending'
      ? `<form method="POST" action="/checkout/${escape(encodeURIComponent(token))}">
        <input type="hidden" name="nonce" value="${escape(nonce)}">
        <button class="btn primary" name="action" value="pay" type="submit">确认模拟支付</button>
        <button class="btn" name="action" value="cancel" type="submit">取消订单</button>
      </form>`
      : '';
  return page(
    title,
    checkoutStyles + checkoutLook(brand),
    `
<main>
  <article class="card receipt">${checkoutIdentity(brand)}
    <div class="project"><bdi>${escape(projectName)}</bdi></div>
    <h1>${title}</h1>
    <div class="price">${escape(amount)}</div>
    <p>${escape(order.pack)} ${monthly ? '次 / 月 · 模拟月订阅' : '次包 · 一次性购买'}</p>
    <dl>
      <div><dt>模拟渠道</dt><dd>${channel} · ${escape(order.currency)}</dd></div>
      ${period}
      ${remaining}
      <div><dt>订单号</dt><dd class="order"><bdi>${escape(order.id)}</bdi></dd></div>
      <div><dt>创建时间</dt><dd>${time(order.createdAt)} UTC</dd></div>
    </dl>
    <p class="note">${note}</p>
    ${controls}
  </article>
  <p class="meta">${brand?.whiteLabel ? '' : 'OnePay '}测试收银台 · 请勿分享订单链接</p>
</main>`,
    brand,
  );
}

export function errorPage(message) {
  return page(
    '无法打开订单',
    checkoutStyles,
    `
<main>
  <section class="card receipt">
    <h1>无法打开订单</h1>
    <p class="help">${escape(message)}</p>
    <p class="note">请先回到原应用核对订单状态。请勿重复购买或分享订单链接。</p>
  </section>
</main>`,
  );
}
