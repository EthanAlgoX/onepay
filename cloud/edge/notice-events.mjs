// Keep only safe display fields in the ledger. No raw webhook payloads,
// account email, customer input, checkout tokens, merchant names or links.
const events = {
  'order.paid': ['orders', '模拟付款成功'],
  'order.refunded': ['orders', '模拟退款完成'],
  'subscription.cancelled': ['subscriptions', '模拟订阅已取消'],
  'settlement.approved': ['settlements', '模拟结算已通过'],
  'settlement.rejected': ['settlements', '模拟结算未通过'],
  'notification.test': [null, '测试通知'],
};
export const topics = ['orders', 'subscriptions', 'settlements'];
const suffix = (id) => (typeof id === 'string' && /_[a-f0-9]{8,}$/.test(id) ? id.slice(-8) : null);

export function queueNotice(state, type, data, now) {
  const prefs = state.notifications;
  if (!prefs || prefs.mode === 'off' || !Object.hasOwn(events, type)) return;
  const [topic, title] = events[type];
  if (topic && !prefs.topics.includes(topic)) return;
  const lines = ['项目尾号 ' + suffix(state.projectId), title];
  const ref = suffix(data.orderId ?? data.requestId);
  if (ref) lines.push((data.orderId ? '订单' : '申请') + '尾号 ' + ref);
  if (['CNY', 'USD'].includes(data.currency) && Number.isSafeInteger(data.amount))
    lines.push(data.currency + ' ' + (data.amount / 100).toFixed(2));
  lines.push(new Date(now).toISOString(), 'OnePay 测试环境，未发生真实扣款。');
  if (prefs.items.length >= 30) {
    const index = prefs.items.findIndex((item) => !['sending', 'queued'].includes(item.status));
    if (index < 0) {
      prefs.dropped++;
      return;
    }
    prefs.items.splice(index, 1);
  }
  prefs.items.push({
    id: 'ntf_' + crypto.randomUUID(),
    type,
    topic,
    subject: 'OnePay · ' + title,
    text: lines.join('\n'),
    created: now,
    status: prefs.mode === 'email' ? 'queued' : 'preview',
    attempts: 0,
  });
}
