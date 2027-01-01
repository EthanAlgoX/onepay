// Both backends use immutable order amounts and the fee rate captured at checkout.
// A sale and its reversal can be in different statements. Never mutate a closed statement.
export function movements(orders, batchId = null) {
  const rows = [];
  const bucket = () => ({ sales: 0, refunds: 0, gross: 0, reversed: 0, fee: 0, net: 0 });
  const totals = { CNY: bucket(), USD: bucket() };
  for (const order of orders) {
    if (order.status !== 'paid' && order.status !== 'refunded') continue;
    const { id, amount, bps } = order;
    const currency = order.channel === 'alipay' || order.channel === 'wechat' ? 'CNY' : 'USD';
    const fee = Math.floor((amount * bps + 5000) / 10000);
    const add = (kind, sign) => {
      const entry = {
        orderId: id,
        kind,
        currency,
        amount: amount * sign,
        fee: fee * sign || 0,
        net: (amount - fee) * sign || 0,
      };
      const b = totals[currency];
      if (sign === 1) {
        b.sales++;
        b.gross += amount;
      } else {
        b.refunds++;
        b.reversed += amount;
      }
      b.fee += entry.fee;
      b.net += entry.net;
      if (![b.gross, b.reversed, b.fee, b.net].every(Number.isSafeInteger))
        throw Error('Statement exceeds integer range');
      rows.push(entry);
    };
    if ((order.saleBatch ?? null) === batchId) add('sale', 1);
    if (order.status === 'refunded' && (order.refundBatch ?? null) === batchId) add('refund', -1);
  }
  return { totals, rows };
}

// Only generated identifiers, enums and integers are exported. No buyer details, URLs or keys.
export function statementCSV({ id, createdAt }, rows) {
  const header = 'batchId,createdAt,orderId,kind,currency,amount,fee,net';
  return (
    '\uFEFF' +
    [
      header,
      ...rows.map((r) =>
        [id, createdAt, r.orderId, r.kind, r.currency, r.amount, r.fee, r.net].join(','),
      ),
    ].join('\r\n') +
    '\r\n'
  );
}
export function makeBatch(totals, now = Date.now()) {
  return {
    id: 'stl_' + crypto.randomUUID().replaceAll('-', ''),
    createdAt: new Date(now).toISOString(),
    totals,
  };
}
export function sealOrders(orders, id) {
  for (const o of orders) {
    if (o.status === 'paid' || o.status === 'refunded') o.saleBatch ??= id;
    if (o.status === 'refunded') o.refundBatch ??= id;
  }
}
