// Public-beta only. Reusable links are independent of one-order checkout URLs.
// A quote never writes the ledger. A confirmation competes for the remaining
// coupon and link slots in the same versioned write as the paid order.
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  body,
  check,
  projectSnapshot,
  fields,
  hash,
  missing,
  originCheck,
  projectOp,
  random,
  stateOp,
} from './api.mjs';
import { activeDomain } from './domains.mjs';
import { createBook, EdgeError } from './book.mjs';
import {
  billingPage,
  checkoutStyles,
  checkoutIdentity,
  checkoutLook,
  escapeHtml as esc,
} from '../pages.mjs';

const day = 86400000;
import { channelLabels as labels, usesUsd } from './pricing.mjs';
const money = (channel, cents) => (usesUsd(channel) ? 'US$' : '¥') + (cents / 100).toFixed(2);
const price = (project, channel) => (usesUsd(channel) ? project.offer.usd : project.offer.cny);
function conflict(message) {
  throw new EdgeError(409, 'link_conflict', message);
}
function normalize(code) {
  check(
    typeof code === 'string' && /^[A-Za-z][A-Za-z0-9]{3,19}$/.test(code.trim()),
    '优惠码须以字母开头，使用 4 至 20 位英文字母和数字。',
  );
  return code.trim().toUpperCase();
}
function status(item, now) {
  if (item.disabled) return 'disabled';
  if (item.expiresAt <= now) return 'expired';
  return item.used >= item.limit ? 'full' : 'active';
}
function add(data, project, state, now) {
  if (!project.enabled) conflict('请先恢复项目。');
  const coupon = data.action === 'coupon';
  const keys = ['action', 'days', 'limit', 'revision'];
  fields(data, coupon ? [...keys, 'code', 'percentOff'] : keys);
  check(coupon || data.action === 'link');
  check(
    [1, 7, 30].includes(data.days) &&
      Number.isInteger(data.limit) &&
      data.limit >= 1 &&
      data.limit <= 100,
    '请选择有效期并填写 1 至 100 个名额。',
  );
  const group = coupon ? (state.coupons ??= []) : (state.paymentLinks ??= []);
  if (group.length >= 24) conflict('每个演示项目累计最多创建 24 条链接和 24 个优惠码。');
  const base = { limit: data.limit, used: 0, expiresAt: now + day * data.days };
  if (coupon) {
    const code = normalize(data.code);
    if (group.some((c) => c.code === code)) conflict('此优惠码已使用，请换一个。');
    check(
      Number.isInteger(data.percentOff) && data.percentOff >= 1 && data.percentOff <= 90,
      '优惠比例须为 1 至 90 的整数。',
    );
    group.push({ ...base, id: 'cpn_' + random(16), code, percentOff: data.percentOff });
  } else {
    group.push({ ...base, id: 'lnk_' + random(16), token: random(24), secret: random(32) });
  }
}
export function merchantLinks(db, origin, owner, id, data) {
  return projectOp(db, origin, 'id=? AND owner=?', [id, owner], (_book, project, _row, state) => {
    const now = Date.now();
    const revision = state.linkRevision ?? 0;
    if (data !== undefined) {
      fields(data, ['action', 'revision', 'id', 'days', 'limit', 'code', 'percentOff']);
      if (data.revision !== revision) conflict('链接或优惠码已更新，请刷新后重试。');
      if (data.action === 'disable') {
        fields(data, ['action', 'id', 'revision']);
        const entry = [...(state.paymentLinks ?? []), ...(state.coupons ?? [])].find(
          (item) => item.id === data.id,
        );
        if (!entry) missing();
        entry.disabled = true;
      } else add(data, project, state, now);
      state.linkRevision = revision + 1;
    }
    const summary = (item) => ({
      id: item.id,
      limit: item.limit,
      used: item.used,
      expiresAt: item.expiresAt,
      status: status(item, now),
    });
    return {
      revision: state.linkRevision ?? 0,
      links: (state.paymentLinks ?? [])
        .map((item) => {
          const path = '/pay/' + id + '.' + item.token;
          const shop = activeDomain(state, now);
          return {
            ...summary(item),
            url: origin + path,
            ...(shop ? { customUrl: 'https://' + shop.domain + path } : {}),
          };
        })
        .reverse(),
      coupons: (state.coupons ?? [])
        .map((item) => ({ ...summary(item), code: item.code, percentOff: item.percentOff }))
        .reverse(),
    };
  });
}

function quote(link, project, state, form, now) {
  if (!project.enabled || status(link, now) !== 'active')
    conflict('此支付链接已不可用。请联系商户获取新链接。');
  if (!form) return;
  const { channel } = form;
  check(project.channels.includes(channel), '请选择项目支持的渠道。');
  const listAmount = price(project, channel);
  if (!form.code?.trim()) return { channel, listAmount, discount: 0, code: '' };
  const code = normalize(form.code);
  const coupon = state.coupons?.find((c) => c.code === code);
  if (!coupon || status(coupon, now) !== 'active') conflict('优惠码不可用，请核对后重试。');
  // Round the saving to the nearest minor unit, keeping a positive price.
  const discount = Math.min(listAmount - 1, Math.floor((listAmount * coupon.percentOff + 50) / 100));
  if (!discount) conflict('当前价格过低，无法使用此优惠码。');
  return { channel, listAmount, discount, code, coupon };
}
function signature(link, customer, form, issued, project, state) {
  const coupon = form.code ? state.coupons?.find((c) => c.code === form.code) : null;
  return createHmac('sha256', link.secret)
    .update(
      JSON.stringify([
        customer,
        form.channel,
        form.code,
        issued,
        price(project, form.channel),
        project.billing,
        project.offer.pack,
        coupon?.id,
        coupon?.percentOff,
        ...(project.binding ? [project.binding] : []),
      ]),
    )
    .digest('hex');
}
// An iframe can quote only. No cookies, merchant credentials, or order
// capabilities are needed inside it. The signed handoff opens the top-level
// checkout, where the visitor explicitly confirms the amount as a guest.
function continueQuote(link, project, state, now, input) {
  const parts =
    /^(alipay|wechat|creem|stripe)\.(0|[0-9a-f]{32})\.(\d{13}\.[0-9a-f]{32})\.([0-9a-f]{64})$/.exec(
      input,
    );
  check(parts, '请重新预览报价。');
  const [, channel, ref, issued, proof] = parts;
  const coupon = ref === '0' ? null : state.coupons?.find((c) => c.id === 'cpn_' + ref);
  const form = { channel, code: coupon?.code ?? '' };
  check(
    (ref === '0' || coupon) &&
      timingSafeEqual(
        Buffer.from(proof),
        Buffer.from(signature(link, 'embed', form, issued, project, state)),
      ),
    '报价已变化，请重新预览。',
  );
  if (now >= Number(issued.split('.')[0]) + 600000) conflict('预览已过期，请重新确认价格。');
  return { form, issued };
}
async function purchase(db, url, id, token, guest, form, embed, binding) {
  const customerId = embed
    ? null
    : 'guest_' + (await hash('onepay-guest/' + id + '/' + guest)).slice(0, 32);
  return stateOp(db, 'id=?', [id], (state, row) => {
    const now = Date.now();
    const link = state.paymentLinks?.find((item) => item.token === token);
    if (!link) missing();
    if (binding !== null && (embed || activeDomain(state, now)?.binding !== binding)) missing();
    const project = { ...projectSnapshot(row, state, now), brand: state.checkoutBrand, embed, binding };
    const path = '/pay/' + id + '.' + token;
    if (embed || !form || form.action === 'preview') {
      const handoff = url.search
        ? continueQuote(link, project, state, now, url.searchParams.get('q'))
        : null;
      const q = quote(link, project, state, handoff?.form ?? form, now);
      if (!q) return selection(project);
      const issued = handoff?.issued ?? now + '.' + random(16);
      if (embed) {
        const proof = signature(link, 'embed', q, issued, project, state);
        const next = path + '?q=' + [q.channel, q.coupon?.id.slice(4) ?? '0', issued, proof].join('.');
        return confirmation(project, q, null, url.pathname, next);
      }
      const ticket = issued + '.' + signature(link, customerId, q, issued, project, state);
      return confirmation(project, q, ticket, path);
    }
    const parts = /^(\d{13}\.[a-f0-9]{32})\.([a-f0-9]{64})$/.exec(form.ticket);
    check(
      parts &&
        timingSafeEqual(
          Buffer.from(parts[2]),
          Buffer.from(signature(link, customerId, form, parts[1], project, state)),
        ),
      '确认信息无效，请重新预览。',
    );
    const key = 'link:' + parts[2];
    const prior = state.orders.find((o) => o.idem === key);
    if (prior) {
      check(prior.customerId === customerId && prior.linkId === link.id);
      return receipt(project, prior);
    }
    if (now >= Number(parts[1].split('.')[0]) + 600000) conflict('预览已过期，请重新确认价格。');
    const q = quote(link, project, state, form, now);
    const book = createBook(project, state, url.origin, now);
    book.checkout({ customerId, channel: q.channel }, key, {
      discount: q.discount,
      linkId: link.id,
      couponId: q.coupon?.id,
    });
    const order = state.orders.at(-1);
    book.page(order.token, 'pay', order.nonce);
    link.used++;
    if (q.coupon) q.coupon.used++;
    return receipt(project, order);
  });
}

const styles =
  checkoutStyles +
  `
.choices{display:grid;gap:10px;text-align:left}
.choices label{display:flex;gap:9px;align-items:center;padding:13px 14px;border:1px solid #dbdeef;border-radius:12px;cursor:pointer}
.choices label:has(:checked){border-color:#6049ed;background:#f6f4ff}
.choices b{margin-left:auto;font-variant-numeric:tabular-nums}
input{accent-color:#6049ed;font:inherit}
.code{display:grid;gap:6px;text-align:left;margin:7px 0 10px;font-size:14px}
.code input{padding:12px 14px;border:1px solid #c9cbde;border-radius:10px}
.saving{color:#106446}
`;
const embeddedStyles = `
body {background:transparent;font-size:14px}
header,.meta{display:none}
main{margin:0 auto;width:min(100%,460px)}
.receipt{padding:18px;box-shadow:none}
.receipt h1{font-size:20px}
.shop{margin-bottom:10px;padding-bottom:10px}
.shop p {font-size:13px}
.choices label{padding:10px}
.widget-note{font-size:12px;margin:12px 0 0;color:#575f70}
.widget-note strong{color:#12705b}
`;
function render(title, project, content) {
  return billingPage(
    title,
    styles + checkoutLook(project.brand) + (project.embed ? embeddedStyles : ''),
    `<main><section class="card receipt">${checkoutIdentity(project.brand)}
    <p class="project">${esc(project.name)}</p><h1>${esc(title)}</h1>${content}
    ${project.embed ? `<p class="widget-note"><strong>${project.brand?.whiteLabel ? '' : 'OnePay '}模拟环境</strong> · 不会扣款</p>` : ''}
  </section><p class="meta">仅供测试 · 不会登录支付平台或真实扣款</p></main>`,
    project.brand,
  );
}
function selection(project) {
  const choices = project.channels
    .map(
      (c, i) =>
        `<label><input type="radio" name="channel" value="${c}" ${i ? '' : 'checked'}>${labels[c]}<b>${money(c, price(project, c))}</b></label>`,
    )
    .join('');
  return render(
    '选择模拟支付渠道',
    project,
    `<p>${project.offer.pack} 次 · ${project.billing === 'monthly' ? '有效一个月，到期手动续订' : '一次性购买'}</p>
  <form method="post"><div class="choices">${choices}</div>
  <label class="code">优惠码（选填）<input name="code" maxlength="20" autocomplete="off" placeholder="预览时计算优惠"></label>
  <button class="btn primary" name="action" value="preview">预览实付金额</button></form>
  <p class="meta">使用浏览器 Cookie 区分匿名测试买家。预览不占名额，不关联应用账号。</p>`,
  );
}
function confirmation(project, q, ticket, path, next) {
  const amount = (n) => money(q.channel, n);
  return render(
    '确认模拟订单',
    project,
    `<div class="price">${amount(q.listAmount - q.discount)}</div>
    <dl><div><dt>渠道</dt><dd>${labels[q.channel]}</dd></div>
    <div><dt>测试额度</dt><dd>${project.offer.pack} 次${project.billing === 'monthly' ? ' / 月' : ''}</dd></div>
    <div><dt>原价</dt><dd>${amount(q.listAmount)}</dd></div>
    ${q.coupon ? `<div class="saving"><dt>优惠 ${q.coupon.percentOff}%</dt><dd>−${amount(q.discount)}</dd></div>` : ''}</dl>
    <p class="note">请在 10 分钟内确认，名额以确认时为准。${project.billing === 'monthly' ? '到期不自动续费。' : ''}</p>
    ${
      project.embed
        ? `<form><a class="btn primary" target="_blank" rel="noopener noreferrer" href="${esc(next)}">${project.brand?.whiteLabel ? '前往独立收银页确认' : '前往 OnePay 确认 ↗'}</a>`
        : `<form method="post" action="${esc(path)}">${Object.entries({
            channel: q.channel,
            code: q.code,
            ticket,
          })
            .map(([name, value]) => `<input type="hidden" name="${name}" value="${esc(value)}">`)
            .join('')}
    <button class="btn primary" name="action" value="confirm">确认模拟支付</button>`
    }<a class="btn" href="${esc(path)}">重新选择</a></form>`,
  );
}
function receipt(project, order) {
  return render(
    order.status === 'refunded' ? '该订单已模拟退款' : '模拟支付成功',
    project,
    `<div class="price">${money(order.channel, order.amount)}</div>
  <dl><div><dt>渠道</dt><dd>${labels[order.channel]}</dd></div><div><dt>订单号</dt><dd class="order">${esc(order.id)}</dd></div></dl>
  <p class="note">商户可按订单号核对记录。此订单仅用于测试，不会交付真实商品或服务。</p>`,
  );
}

export async function payLink(request, db, url, headers) {
  const embed = url.pathname.startsWith('/embed/');
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors " +
      (embed
        ? url.protocol === 'https:'
          ? 'https:'
          : 'https: http://127.0.0.1:* http://localhost:*'
        : "'none'"),
  );
  // Preserve Origin on same-site form posts without sending the link path.
  headers.set('Referrer-Policy', 'strict-origin');
  try {
    const route = url.pathname.match(/^\/(?:pay|embed)\/(prj_[a-f0-9]{32})\.([a-f0-9]{48})$/);
    if (!route || !['GET', 'POST'].includes(request.method)) missing();
    if (
      url.search &&
      (embed || request.method !== 'GET' || url.searchParams.size !== 1 || !url.searchParams.has('q'))
    )
      missing();
    const secure = url.protocol === 'https:';
    const name = (secure ? '__Host-' : '') + 'onepay-guest';
    let guest = request.headers
      .get('cookie')
      ?.split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(name + '='))
      ?.slice(name.length + 1);
    let form;
    if (request.method === 'POST') {
      originCheck(request, url.origin);
      if (!embed) check(/^[0-9a-f]{64}$/.test(guest), '请允许浏览器使用 Cookie 后重新打开链接。');
      form = await body(request, true);
      check(form.action === 'preview' || (!embed && form.action === 'confirm'));
      fields(
        form,
        form.action === 'preview'
          ? ['action', 'channel', 'code']
          : ['action', 'channel', 'code', 'ticket'],
      );
    } else if (!embed && !/^[0-9a-f]{64}$/.test(guest)) {
      guest = random(32);
      headers.append(
        'Set-Cookie',
        name +
          '=' +
          guest +
          '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000' +
          (secure ? '; Secure' : ''),
      );
    }
    const binding = request.headers.get('x-onepay-store');
    const html = await purchase(db, url, route[1], route[2], guest, form, embed, binding);
    if (binding) headers.set('X-OnePay-Store', binding);
    return new Response(html, { headers });
  } catch (error) {
    const safe = error instanceof EdgeError;
    const message = safe ? error.message : '暂时无法处理，请稍后重试。';
    return new Response(
      render(
        '暂时无法支付',
        { name: 'OnePay', embed },
        `<p>${esc(message)}</p><p><a href="${esc(url.pathname.startsWith('//') ? '/' : url.pathname)}">重新打开收银页</a></p>`,
      ),
      { headers, status: safe ? error.status : 503 },
    );
  }
}
