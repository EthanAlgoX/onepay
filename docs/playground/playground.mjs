import { parsePrompt } from './prompt.mjs';
import { rewrite } from './rewrite.mjs';
import { createSession } from './session.mjs';

const el = (id) => document.getElementById(id);
const initial = el('prompt').value;
const prompts = [
  initial,
  '每人终身免费 3 次，每包 50 次，国内支付宝 29.90 元，海外 Creem 6.99 美元。',
  '每人免费 0 次，每包 10 次，支付宝 9.90 元，Creem 2.49 美元。',
];
const examples = [
  '在目前这个阶段，我们将会对这个问题的解决方案进行一个详细的说明。',
  '在接下来的时间里，我们将会对有关于用户体验的反馈进行整理。',
  '我个人认为，这个事情非常非常重要。与此同时，请大家务必记得按时提交。',
  '基于这个原因，我们将会对这份文案进行优化，从而能够帮助大家理解。',
];
const checkout = el('checkout');
const copyHint = el('copy-status').textContent;
let instruction = '';
let session,
  sample = 0,
  preset = 0,
  original = '';
const method = (c) => (c === 'creem' ? 'Creem' : '支付宝');
const amount = (c, n) => (c === 'creem' ? '$' : '¥') + (n / 100).toFixed(2);
const write = (id, value) => (el(id).textContent = value);
function node(tag, text, kind) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (kind) item.className = kind;
  return item;
}
function trace(title, description, kind = '') {
  const row = node('li', '', 'event ' + kind);
  row.append(node('b', title), node('span', description));
  el('trace').prepend(row);
  while (el('trace').children.length > 4) el('trace').lastElementChild.remove();
}
function render(state = session.snapshot()) {
  write('remaining', state.available);
  write('free', state.free + ' 次');
  write('paid', state.paid + ' 次');
  el('skip').hidden = !state.free;
  el('orders').replaceChildren();
  if (!state.orders.length)
    el('orders').append(node('p', '完成一次模拟购买后，可查看金额和服务费。', 'empty'));
  for (const order of state.orders) {
    const status = { pending: '待确认', paid: '已支付', refunded: '已退款', cancelled: '已取消' }[
      order.status
    ];
    const row = node('div', '', 'order');
    const head = node('div', '', 'spread');
    head.append(
      node('b', method(order.channel) + ' · ' + amount(order.channel, order.amount)),
      node('span', status, 'status ' + order.status),
    );
    row.append(head);
    if (order.status === 'paid') {
      const details = node('div', '', 'spread');
      details.append(
        node('small', '余 ' + order.remaining + ' 次 · 服务费试算 ' + amount(order.channel, order.fee)),
      );
      const button = node('button', '模拟退款', 'link small');
      button.addEventListener(
        'click',
        () => {
          const updated = session.refund(order.id);
          trace('已模拟退款', '收回未用的 ' + order.remaining + ' 次');
          render(updated);
          write('notice', '本单未使用的次数已收回，已生成的文案保留。');
        },
        { once: true },
      );
      details.append(button);
      row.append(details);
    }
    el('orders').append(row);
  }
  if (state.pending) {
    write('why', '模拟购买 ' + state.offer.pack + ' 次后，刚才的任务会自动继续并使用 1 次。');
    el('methods').hidden = !!state.selected;
    el('payment').hidden = !state.selected;
    write('usd', amount('creem', state.offer.usd));
    write('cny', amount('alipay', state.offer.cny));
    if (state.selected) {
      write('method', method(state.selected));
      write('price', amount(state.selected, state.orders[0].amount));
      write('checkout-title', '确认模拟订单');
    } else write('checkout-title', state.offer.free ? '试用次数已用完' : '购买次数包');
    if (!checkout.open) checkout.showModal();
    if (state.selected) el('confirm').focus();
  } else if (checkout.open) checkout.close();
}
function next() {
  sample = (sample + 1) % examples.length;
  el('source').value = examples[sample];
}
function completed(state, afterPayment) {
  if (!state.result) {
    write('notice', '精简失败，未扣次数。请换一段文案。');
    return;
  }
  const saved = original.length - state.result.length;
  write('result', state.result);
  write('saved', saved > 0 ? '减少 ' + saved + ' 字' : '已整理标点');
  el('output').hidden = false;
  trace(
    afterPayment ? '200 · 原任务已完成' : '200 · 精简完成',
    '使用 1 次，剩余 ' + state.available + ' 次',
    'ok',
  );
  write(
    'notice',
    afterPayment
      ? '模拟到账 ' + state.offer.pack + ' 次，原任务已完成，剩余 ' + state.available + ' 次。'
      : !state.available
        ? '已换好下一段，再点一次「精简文案」体验模拟支付。'
        : '已换好下一段，可以继续精简。',
  );
  write('source-label', '下一段原文');
  next();
}
function apply(reset = false) {
  let offer;
  try {
    offer = parsePrompt(el('prompt').value);
  } catch (error) {
    write('error', error.message);
    el('error').hidden = false;
    el('prompt').setAttribute('aria-invalid', 'true');
    return;
  }
  const current = session?.snapshot();
  const same = current && Object.keys(offer).every((k) => offer[k] === current.offer[k]);
  if (
    !reset &&
    !same &&
    current?.orders.length &&
    !window.confirm('应用新报价会清空本次模拟订单和余额，继续吗？')
  )
    return;
  el('prompt').removeAttribute('aria-invalid');
  el('error').hidden = true;
  write('hint', '✓ 已应用');
  // Only the four parsed, bounded integers enter the prompt. Never copy raw
  // pricing input, business text, page URLs or text read back from the DOM.
  instruction = `请先调用 onepay_check_connect，仅在检查通过后调用 onepay_connect，给现有 Next.js 项目的新副本接入模拟收费，保留原项目。按以下报价接入，每人终身免费 ${offer.free} 次，每包 ${offer.pack} 次，国内支付宝 ${(offer.cny / 100).toFixed(2)} 元，海外 Creem ${(offer.usd / 100).toFixed(2)} 美元。`;
  write('instruction', instruction);
  write('copy-status', copyHint);
  el('copy').disabled = false;
  if (same && !reset) return;
  session = createSession(offer, rewrite);
  el('summary').replaceChildren(
    ...[
      '免费 ' + offer.free + ' 次',
      offer.pack + ' 次 / 包',
      '支付宝 ' + amount('alipay', offer.cny),
      'Creem ' + amount('creem', offer.usd),
    ].map((s) => node('span', s)),
  );
  sample = 0;
  original = '';
  el('source').value = examples[sample];
  write('source-label', '原文');
  el('run').disabled = false;
  el('output').hidden = true;
  write('result', '');
  write(
    'notice',
    offer.free ? '点「精简文案」消耗 1 次试用，或直接跳过试用。' : '点「精简文案」体验模拟支付。',
  );
  el('trace').replaceChildren();
  trace('定价已生效', '已为 CopyLab 配置 ' + offer.free + ' 次试用');
  render();
}
el('run').addEventListener('click', () => {
  const text = el('source').value;
  if (!text.trim() || text.length > 1000) {
    write('notice', '请输入 1 至 1000 字的文案。');
    return;
  }
  const before = session.snapshot();
  const state = session.run(text);
  if (!state.pending && state.available === before.available && state.result) {
    write('notice', '已返回相同文案的结果，没有重复扣次。');
    return;
  }
  original = text;
  if (state.pending) {
    el('output').hidden = true;
    trace('402 · 次数不足', '任务已暂停，等待选择模拟渠道', 'hold');
  } else completed(state, false);
  render(state);
});
el('skip').onclick = () => {
  session.skipTrial();
  trace('已跳过试用', '点击精简，查看次数用完后的流程');
  write('notice', '再点「精简文案」，选择模拟渠道。');
  render();
};
for (const channel of ['alipay', 'creem']) {
  el(channel).onclick = () => {
    const state = session.choose(channel);
    trace('已创建模拟订单', method(channel) + ' · ' + amount(channel, state.orders[0].amount));
    render(state);
  };
}
el('confirm').onclick = () => {
  const before = session.snapshot();
  if (!before.selected) return;
  const state = session.confirm();
  render(state);
  trace('已模拟支付', method(before.selected) + ' · 到账 ' + state.offer.pack + ' 次', 'ok');
  completed(state, true);
};
function cancel() {
  render(session.cancel());
  trace('已取消', '没有扣次或扣款');
  write('notice', '已取消。原文还在，可以重新精简。');
}
checkout.oncancel = (e) => {
  e.preventDefault();
  cancel();
};
el('cancel').onclick = cancel;
el('swap').onclick = next;
function draft() {
  write('copy-status', '定价尚未应用，复制的仍是上次生效的报价。');
  write('hint', '待应用');
  el('error').hidden = true;
  el('prompt').removeAttribute('aria-invalid');
}
el('prompt').oninput = draft;
el('preset').onclick = () => {
  preset = (preset + 1) % prompts.length;
  el('prompt').value = prompts[preset];
  draft();
};
el('apply').onclick = () => apply();
el('reset').onclick = () => {
  el('prompt').value = initial;
  preset = 0;
  apply(true);
};
el('copy').onclick = async () => {
  const message = instruction;
  if (!message || el('copy').disabled) return;
  el('copy').disabled = true;
  try {
    await navigator.clipboard.writeText(message);
    if (message === instruction) write('copy-status', '已复制，可粘贴到编程助手。');
  } catch {
    if (message !== instruction) return;
    const paragraph = el('instruction');
    paragraph.focus();
    window.getSelection()?.selectAllChildren(paragraph);
    write('copy-status', '浏览器未允许复制，请手动复制上方指令。');
  } finally {
    el('copy').disabled = false;
  }
};
apply(true);
