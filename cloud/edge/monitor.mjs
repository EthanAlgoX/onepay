// The ledger timestamps creation, not the moment of payment or refund.
// Count current outcomes of orders placed in each rolling window. A refund
// remains a payment in both the denominator and the repeat-purchase rule.
const rules = Object.freeze({
  recentMinutes: 10,
  burstOrders: 10,
  repeatPayments: 3,
  refundHours: 24,
  minPayments: 4,
  refundPercent: 50,
});

// D1 groups by customer within a single project. Only project IDs, two
// switches and aggregate counts leave the database. A link, token, merchant
// label or buyer ID must never appear in this response.
const sql = `
  WITH records AS (
    SELECT p.id, p.enabled, COALESCE(json_extract(p.state, '$.operatorBlocked'),0) AS blocked,
           json_extract(o.value, '$.customerId') AS buyer,
           json_extract(o.value, '$.created') >= ? AS recent,
           json_extract(o.value, '$.status') AS status
    FROM projects AS p CROSS JOIN json_each(p.state, '$.orders') AS o
    WHERE json_extract(p.state, '$.projectId') = p.id
      AND json_type(o.value,'$.created') = 'integer'
      AND json_extract(o.value, '$.created') BETWEEN ? AND ?
      AND json_extract(o.value, '$.channel') IN ('alipay','wechat','creem','stripe')
  ), byBuyer AS (
    SELECT id, enabled, blocked, SUM(recent) AS orders,
           COUNT(CASE WHEN recent AND status IN ('paid','refunded')
                    AND typeof(buyer) = 'text' AND length(buyer) > 0 THEN 1 END) AS repeated,
           COUNT(CASE WHEN status IN ('paid','refunded') THEN 1 END) AS paid,
           COUNT(CASE WHEN status = 'refunded' THEN 1 END) AS refunds
    FROM records
    WHERE status IN ('pending','cancelled','paid','refunded')
    GROUP BY id,buyer
  )
  SELECT id, enabled, blocked, SUM(orders) AS volume, MAX(repeated) AS peak,
         SUM(paid) AS payments, SUM(refunds) AS refunded
  FROM byBuyer
  GROUP BY id
  HAVING volume >= ? OR peak >= ? OR (payments >= ? AND refunded * 100 >= payments * ?)`;

// The endpoint is observational. It never creates a book, changes the
// project, contacts a payment provider or triggers automatic enforcement.
export async function monitor(db, now = Date.now()) {
  if (!Number.isSafeInteger(now) || now < 0) throw Error('Invalid monitor time');
  const { results } = await db
    .prepare(sql)
    .bind(
      now - rules.recentMinutes * 60000,
      now - rules.refundHours * 3600000,
      now,
      rules.burstOrders,
      rules.repeatPayments,
      rules.minPayments,
      rules.refundPercent,
    )
    .all();
  const items = results.map(({ id, enabled, blocked, volume, peak, payments, refunded }) => {
    if (
      typeof id !== 'string' ||
      !/^prj_[0-9a-f]{32}$/.test(id) ||
      ![0, 1].includes(enabled) ||
      ![0, 1].includes(blocked) ||
      [volume, peak, payments, refunded].some((n) => !Number.isSafeInteger(n) || n < 0) ||
      peak > Math.min(volume, payments) ||
      refunded > payments
    )
      throw Error('Invalid monitor row');
    const flags = {
      burst: volume >= rules.burstOrders,
      repeat: peak >= rules.repeatPayments,
      refunds: payments >= rules.minPayments && refunded * 100 >= payments * rules.refundPercent,
    };
    return {
      id,
      enabled: !!enabled && !blocked,
      blocked: !!blocked,
      volume,
      peak,
      payments,
      refunded,
      flags,
    };
  });
  const count = (row) => Object.values(row.flags).filter(Boolean).length;
  items.sort(
    (a, b) =>
      Number(b.enabled) - Number(a.enabled) ||
      count(b) - count(a) ||
      b.volume - a.volume ||
      a.id.localeCompare(b.id),
  );
  return { asOf: new Date(now).toISOString(), rules, items };
}
