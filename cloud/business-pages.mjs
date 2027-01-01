import { page, esc, post, money } from './portal-pages.mjs';
const styles = `
main{width:min(1000px,92%);margin:34px auto 68px}
h3{font-size:15px}
.banner{padding:24px 26px;border-radius:19px;background:#211d42;color:white}
.banner p,.banner small{color:#d5cffd}
.eyebrow{font-size:12px;font-weight:650;letter-spacing:.12em;color:#b9acff}
.eyebrow+h1{margin:7px 0}
.grid,.metrics{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(0,1fr);gap:16px;align-items:start}
.metrics{grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.metrics div{padding:14px 17px;border-radius:13px;background:#f6f7fb}
.metrics b{display:block;font-size:22px;font-variant-numeric:tabular-nums}
small,code{display:block}
code{user-select:all}
.rule{padding-top:15px;border-top:1px solid var(--line)}
.badge{color:var(--purple);background:var(--lavender);padding:4px 10px;border-radius:99px;font-size:13px;font-weight:600}
.ok{color:#0b6a53;background:#e0f7ee}
.warn{color:#925700;background:#fff3d9}
input[type=checkbox]{display:inline;width:auto;vertical-align:middle;margin:0 6px 2px 0}
.step{display:flex;gap:12px;align-items:start}
.step b{display:grid;place-items:center;flex:0 0 28px;height:28px;background:var(--lavender);color:var(--purple);border-radius:50%}
.step.done b{color:var(--green);background:#dbf6ed}
.step strong{display:block;margin-bottom:3px}
pre{padding:14px;background:#242239;color:#fff;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:10px;user-select:all}
details summary+*{margin-top:15px}
@media(max-width:760px){.grid{grid-template-columns:minmax(0,1fr)}.metrics{gap:6px}.metrics div{padding:10px}.metrics b{font-size:18px}main{margin-top:18px}.banner{padding:18px}}
`;
const usd = (v) => money('USD', v);
const date = (s) => esc(s.slice(0, 16).replace('T', ' ')) + ' UTC';
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${esc(value)}">`;
const password = `<label>当前账号密码<input name="password" type="password" autocomplete="current-password" required></label>`;
const check = (value, text) =>
  `<label><input type="checkbox" required name="confirm" value="${value}">${text}</label>`;
const form = (path, csrf, content) => post(path, csrf, content, ' class="stack"');
const button = (label) => `<button class="primary">${label}</button>`;
const badge = (label, state = '') => `<span class="badge ${state}">${label}</span>`;
const metrics = (items) =>
  `<div class="metrics">${items.map(([name, val]) => `<div><small>${name}</small><b>${val}</b></div>`).join('')}</div>`;
const frame = (user, title, back, error, body) =>
  page(
    title,
    styles,
    `<div class="row"><span>${esc(user.username)}</span><a class="btn" href="${back}">返回控制台</a></div>`,
    `<main class="stack">${error ? `<div class="msg danger" role="alert">${esc(error)}</div>` : ''}${body}</main>`,
  );

function onlineAction(payment, bill, path, user, online) {
  const field = hidden('bill', bill.id);
  if (!payment)
    return bill.status === 'open'
      ? '<p class="msg warn">缺少同价的 Creem 测试商品，请联系运营者配置。</p>'
      : '';
  if (payment.status === 'refunded')
    return '<p class="msg warn">测试缴费已退回，应收金额已恢复。请联系运营者核对，勿重复付款。</p>';
  if (payment.status === 'creating')
    return '<p class="msg warn">正在核对收银台创建结果。请刷新本页，若未更新请联系运营者，勿重复付款。</p>';
  if (!online) return '<p>在线缴费已停用，原记录保留。</p>';
  if (payment.status === 'paid')
    return form(path + '/sync', user.csrf, field + '<button>复查测试缴费</button>');
  if (payment.status === 'pending') {
    const link =
      payment.checkoutUrl &&
      /^https:\/\/(?:www\.)?creem\.io\/test\/checkout\/prod_[\w-]+\/ch(?:k)?_[\w-]+$/.test(
        payment.checkoutUrl,
      )
        ? `<a class="btn primary" href="${esc(payment.checkoutUrl)}" target="_blank" rel="noopener noreferrer">打开 Creem 测试收银台 ↗</a>`
        : '<p>当前配置无法重开收银台，可复查已提交的付款。</p>';
    return `<div class="stack"><p>请仅使用测试卡，完成测试后返回本页查询。回跳不会自动结清账单。</p>${link}
      ${form(path + '/sync', user.csrf, field + '<button>查询缴费结果</button>')}</div>`;
  }
  return form(
    path + '/checkout',
    user.csrf,
    field +
      (payment.status === 'cancelled' ? '<p>上次测试订单已取消，可重新创建。</p>' : '') +
      check('test', '仅向平台测试店铺缴费 ' + usd(bill.amount) + '，不会真实扣款') +
      button('创建测试缴费订单'),
  );
}
function billRows({ project, binding, report, user, developer, payments, online }, ops) {
  const test = binding.mode === 'test';
  const path = '/portal/merchant/' + project.id;
  return report.invoices
    .map((bill) => {
      const payment = payments?.get(bill.id);
      const label =
        payment?.status === 'paid'
          ? badge('测试缴费已核实', 'ok')
          : payment?.status === 'refunded'
            ? badge('缴费已退回', 'warn')
            : payment?.status === 'pending'
              ? badge('等待测试付款', 'warn')
              : bill.status === 'open'
                ? badge('待缴费', 'warn')
                : badge(bill.status === 'credited' ? '已抵扣' : test ? '已模拟缴费' : '已收款', 'ok');
      let action = '';
      if (!ops && test && (online || payment)) action = onlineAction(payment, bill, path, user, online);
      else if (bill.status === 'open' && !ops && test)
        action = form(
          path + '/pay',
          user.csrf,
          hidden('bill', bill.id) + check('simulate', '仅模拟缴费，不会扣款') + button('模拟缴费'),
        );
      if (bill.status === 'open' && ops && !test && developer !== user.id)
        action = `<details><summary>登记外部收款</summary>${form(
          '/portal/ops/collect',
          user.csrf,
          hidden('project', project.id) +
            hidden('bill', bill.id) +
            '<label>唯一外部收款流水号<input required name="reference" minlength="6" maxlength="80" autocomplete="off"><small>仅存储摘要。请勿填写银行卡号或密钥。</small></label>' +
            password +
            check('received', '已核实 ' + usd(bill.amount) + ' 到账，仅登记结果') +
            button('确认登记'),
        )}</details>`;
      return `<article class="stack rule"><div class="between"><strong>应缴 ${usd(bill.amount)}</strong>${label}</div>
    <div><code>${esc(bill.id)}</code><small>${date(bill.createdAt)} · 成交 ${bill.sales} 笔 · 冲销 ${bill.refunds} 笔 · 服务费 ${usd(bill.fee)}</small>
    ${bill.paidAt ? `<small>登记时间 ${date(bill.paidAt)}</small>` : ''}</div>
    ${ops ? '' : `<a href="${path}/${bill.id}.csv">下载账单明细 CSV</a>`}${action}</article>`;
    })
    .join('');
}

function billing(data, ops = false) {
  const {
    project,
    report: { pending, credit, revision, invoices },
    user,
    binding,
  } = data;
  const due = invoices.reduce((sum, b) => sum + (b.status === 'open' ? b.amount : 0), 0);
  return `<section class="stack ${ops ? 'rule' : 'card'}" ${ops ? '' : 'id="fees"'}>
  <div class="between"><h2>直连服务费 · USD</h2>${badge(binding.mode === 'live' ? '正式账单' : '测试账单', binding.mode === 'live' ? 'warn' : '')}</div>
  ${metrics([
    ['待出账', usd(pending.fee)],
    ['可抵扣', usd(credit)],
    ['待缴费', usd(due)],
  ])}
  <p>本期成交 ${pending.sales} 笔 ${usd(pending.gross)}，冲销 ${pending.refunds} 笔 ${usd(pending.reversed)}。费率 ${project.feeBps / 100}%。新账单可抵扣历史余额，已出账金额保持不变。</p>
  ${ops && revision ? form('/portal/ops/issue', user.csrf, hidden('project', project.id) + hidden('revision', revision) + button('生成账单')) : ''}
  ${billRows(data, ops) || '<p>暂无账单。订单核验后，由运营者生成账单。</p>'}
  <small>展示所有待缴账单及最近 20 张已处理账单。${binding.mode === 'test' ? '测试账单不会扣款。' : '线下缴费后请联系运营者核对流水。本页不会自动扣款。'}</small>
  </section>`;
}

export function merchantPage(data) {
  const { project: p, origin, binding, application: a, enabled, user, error, key } = data;
  const path = '/portal/merchant/' + p.id;
  const live = binding?.mode === 'live';
  const label = binding
    ? badge(live ? '正式直连' : '测试直连', 'ok')
    : a?.status === 'pending'
      ? badge('等待审核', 'warn')
      : badge('待接入');
  const step = (n, title, help, done) =>
    `<div class="step ${done ? 'done' : ''}"><b>${done ? '✓' : n}</b><div><strong>${title}</strong><p>${help}</p></div></div>`;
  let body;
  if (binding) {
    body = `<h2>已绑定 Creem 商品</h2><code>${esc(binding.productId)}</code>
      ${
        a?.status === 'approved'
          ? `<p>将直连密钥保存在业务服务端。用 SDK 创建结账，再调用 sync 核验支付，按订单号幂等发货。自助申请的测试店铺需要主动同步订单。</p>
      ${
        key
          ? `<div class="msg">密钥仅显示一次，请立即保存。</div>
        <pre id="direct-config">ONEPAY_BASE_URL=${esc(origin)}
ONEPAY_DIRECT_KEY=${esc(key)}</pre><a href="${path}">已保存，隐藏直连密钥</a>`
          : form(
              path + '/rotate',
              user.csrf,
              password + check('rotate', '我了解旧直连密钥会立即失效') + button('生成或轮换直连密钥'),
            )
      }`
          : '<p>运营者通过配置文件管理此店铺及直连密钥。</p>'
      }
      <a href="https://github.com/EthanAlgoX/onepay/blob/main/docs/direct.md" rel="noreferrer">查看服务端接入示例 ↗</a>`;
  } else if (a?.status === 'pending') {
    body = `<h2>已提交申请</h2><p>测试商品已核对，运营者通过审核后，请刷新此页生成直连密钥。</p><code>${esc(a.productId)}</code><small>${date(a.createdAt)}</small><a class="btn" href="${path}">刷新审核状态</a>`;
  } else if (!enabled || !p.enabled || !p.channels.includes('creem')) {
    body =
      '<h2>当前项目不可提交申请</h2><p>请使用已启用 Creem 的开发者项目，并确认运营者已开放申请。运营账号与申请账号需分开。</p>';
  } else {
    body = `<h2>核对 Creem 测试商品</h2>
    ${a?.status === 'rejected' ? '<p class="msg danger">上次申请未通过。请核对配置后重新提交。</p>' : ''}
    <p>在自己的 Creem 测试店铺创建定价为 ${usd(p.offer.usd)} 的一次性美元商品。只在你信任的实例提交专用测试密钥。</p>
    ${form(
      path + '/submit',
      user.csrf,
      `<label>测试商品 ID<input name="productId" placeholder="prod_…" maxlength="125" autocomplete="off" required></label>
    <label>Creem 测试 API 密钥<input type="password" name="apiKey" placeholder="creem_test_…" autocomplete="off" required>
    <small>用于读取商品、创建测试结账和查单。密钥加密保存，页面不会回显。</small></label>` +
        password +
        button('核对商品并提交申请'),
    )}`;
  }
  return frame(
    user,
    '商户接入与账单',
    '/portal?project=' + p.id,
    error,
    `
    <div class="banner between"><div><div class="eyebrow">MERCHANT　/　${esc(p.name)}</div><h1>商户接入与账单</h1><p>Creem · 一次性商品 · ${usd(p.offer.usd)}</p></div>${label}</div>
    <div class="grid"><section class="stack card">${body}</section>
    <aside class="card stack"><h2>接入进度</h2>
      ${step(1, '设置价格', '项目定价 ' + usd(p.offer.usd), true)}
      ${step(2, '核对商品', '检查模式、状态、币种和单价。', binding || a?.status === 'pending')}
      ${step(3, '启用直连', binding ? '直连订单独立于模拟次数包。' : '审核通过后，从服务端调用 SDK。', binding)}
    </aside></div>${binding ? billing(data) : ''}`,
  );
}

function projectPanel(row, user) {
  const { project: p, application: a, binding: b } = row;
  const status = b
    ? badge(b.mode === 'live' ? '正式直连' : '测试直连', 'ok')
    : a?.status === 'pending'
      ? badge('待审核', 'warn')
      : badge(a?.status === 'rejected' ? '已拒绝' : '未接入');
  return `<section class="stack card">
    <div class="between"><h2>${esc(p.name)}</h2>${status}</div>
    <div><strong>${esc(row.username ?? '服务端项目')} · ${usd(p.offer.usd)}</strong>${p.enabled ? '' : ' · 已暂停'}
    <small>${esc(p.id)}</small></div>
    ${a || b ? `<div><code>${esc(b?.productId ?? a.productId)}</code>${a ? `<small>申请于 ${date(a.createdAt)}</small>` : ''}</div>` : ''}
    ${
      a?.status === 'pending' && row.developer !== user.id
        ? post(
            '/portal/ops/review',
            user.csrf,
            hidden('project', p.id) +
              hidden('request', a.id) +
              `<button class="primary" name="decision" value="approve">通过申请</button>
        <button name="decision" value="reject">拒绝申请</button>`,
            ' class="row"',
          )
        : ''
    }
    ${b ? billing({ ...row, user }, true) : ''}</section>`;
}
function inviteSection(invites, user, ticket) {
  if (!invites)
    return '<div class="card stack"><h2>开发者邀请</h2><p>当前未使用邀请制。启用邀请制后可发放一次性邀请码。</p></div>';
  const status = { used: '已使用', revoked: '已撤销', active: '待使用', expired: '已到期' };
  return `<section class="card stack"><h2>开发者邀请</h2>
  ${ticket ? `<div class="msg">仅显示一次，请妥善保存。</div><pre id="invite-code">${esc(ticket.code)}</pre><a href="/portal/ops">隐藏邀请码</a>` : ''}
  ${form('/portal/ops/invite', user.csrf, '<label>有效期（小时）<input required type="number" name="hours" value="24" min="1" max="720"></label>' + button('生成一次性邀请码'))}
  ${invites
    .filter((i) => i.status === 'active')
    .concat(invites.filter((i) => i.status !== 'active').slice(0, 5))
    .map(
      (i) => `<div class="stack rule">
  <div><div class="between"><strong>${esc(status[i.status])}</strong>${i.status === 'active' ? post('/portal/ops/revoke', user.csrf, hidden('id', i.id) + '<button>撤销</button>') : ''}</div>
  <small>${esc(i.id)}</small><small>到期 ${date(i.expiresAt)}</small></div></div>`,
    )
    .join('')}</section>`;
}
export function operationsPage({ user, projects, invites, activity, ticket, error, enabled }) {
  const pending = projects.filter((r) => r.application?.status === 'pending');
  const rest = projects
    .filter((r) => r.application?.status !== 'pending')
    .sort((a, b) => Number(!!b.binding) - Number(!!a.binding));
  const labels = {
    invite: '生成邀请',
    revoke: '撤销邀请',
    approve: '通过接入',
    reject: '拒绝接入',
    issue: '生成账单',
    fee_start: '创建测试缴费订单',
    fee_paid: '核实测试缴费',
    fee_refund: '退回测试缴费',
    fee_cancel: '取消测试缴费',
    simulate: '模拟缴费',
    collect: '登记收款',
  };
  return frame(
    user,
    '运营中心',
    '/portal',
    error,
    `
    <div class="banner between"><div><div class="eyebrow">ONEPAY　/　OPERATIONS</div><h1>运营中心</h1>
    <p>审核商户申请，核对直连订单的服务费。</p></div>${badge(enabled ? '测试店铺申请已开放' : '自助申请已关闭')}</div>
    <div class="card">${metrics([
      ['待审核', pending.length],
      ['已接入', projects.filter((p) => p.binding).length],
      ['可出账项目', projects.filter((p) => p.report?.revision).length],
    ])}</div>
    <div class="grid"><div class="stack">
      <div class="between"><h2>项目与账单</h2><small>${projects.length} 个项目 · 待审核优先</small></div>
      ${[...pending, ...rest].map((p) => projectPanel(p, user)).join('') || '<p class="card">暂时没有开发者项目。开发者注册并创建项目后，申请会出现在这里。</p>'}</div>
      <aside class="stack">${inviteSection(invites, user, ticket)}
      <section class="card stack"><h2>近期操作</h2>${activity.map((e) => `<div class="rule"><strong>${esc(labels[e.action])}</strong><small>${date(new Date(e.created).toISOString())}</small><small>${esc(e.target)}</small></div>`).join('') || '<p>暂无操作记录。</p>'}</section>
      </aside></div>`,
  );
}
