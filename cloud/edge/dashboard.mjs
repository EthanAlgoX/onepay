// One D1 snapshot for the whole platform, independent of the operator's project
// pagination. No names, IDs, checkout links or ledger snapshots leave the DB.
// The current review queues are intentionally not limited to the sales period.
const sql = `
  WITH overview AS (
    SELECT COUNT(DISTINCT p.owner) AS merchants, COUNT(*) AS projects,
           COUNT(CASE WHEN p.enabled = 0 OR json_extract(p.state, '$.operatorBlocked') = 1
                      THEN 1 END) AS paused,
           COUNT(CASE WHEN s.status = 'pending' THEN 1 END) AS storeReviews,
           COUNT(CASE WHEN json_extract(p.state, '$.settlement.requests.CNY.status') = 'pending' THEN 1 END)
           + COUNT(CASE WHEN json_extract(p.state, '$.settlement.requests.USD.status') = 'pending' THEN 1 END)
             AS settlementReviews,
           COUNT(CASE WHEN EXISTS (
             SELECT 1 FROM json_each(p.state, '$.orders') AS o
             WHERE (json_extract(o.value, '$.status') IN ('paid','refunded')
                     AND json_extract(o.value, '$.saleBatch') IS NULL)
                OR (json_extract(o.value, '$.status') = 'refunded'
                     AND json_extract(o.value, '$.refundBatch') IS NULL)
           ) THEN 1 END) AS unposted
    FROM projects AS p
    LEFT JOIN merchant_stores AS s ON s.project_id = p.id AND s.owner = p.owner
    WHERE p.state = '{}' OR json_extract(p.state, '$.projectId') = p.id
  ), purchases AS (
    SELECT CAST(json_extract(o.value, '$.created') / 86400000 AS INTEGER) AS utcDay,
           json_extract(o.value, '$.channel') AS channel,
           json_extract(o.value, '$.status') AS status,
           json_extract(o.value, '$.amount') AS amount,
           json_extract(o.value, '$.bps') AS bps
    FROM projects AS p CROSS JOIN json_each(p.state, '$.orders') AS o
    WHERE json_extract(p.state, '$.projectId') = p.id
      AND json_extract(o.value, '$.created') BETWEEN ? AND ?
  ), volume AS (
    SELECT utcDay, channel, COUNT(*) AS placed,
           COUNT(CASE WHEN status IN ('paid', 'refunded') THEN 1 END) AS paid,
           COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending,
           COUNT(CASE WHEN status = 'cancelled' THEN 1 END) AS cancelled,
           COUNT(CASE WHEN status = 'refunded' THEN 1 END) AS refunds,
           SUM(CASE WHEN status IN ('paid', 'refunded') THEN amount ELSE 0 END) AS gross,
           SUM(CASE WHEN status = 'refunded' THEN amount ELSE 0 END) AS refunded,
           SUM(CASE WHEN status = 'paid' THEN CAST((amount * bps + 5000) / 10000 AS INTEGER)
                    ELSE 0 END) AS fee
    FROM purchases
    WHERE channel IN ('alipay','wechat','creem')
      AND status IN ('pending','cancelled','paid','refunded')
    GROUP BY utcDay, channel
  )
  SELECT overview.*, volume.* FROM overview LEFT JOIN volume ON 1
  ORDER BY utcDay, channel`;

const dayMs = 86400000;
const date = (day) => new Date(day * dayMs).toISOString().slice(0, 10);
const channels = ['alipay', 'wechat', 'creem'];
const empty = () => ({
  placed: 0,
  paid: 0,
  pending: 0,
  cancelled: 0,
  refunds: 0,
  gross: 0,
  refunded: 0,
  fee: 0,
});
const metrics = Object.keys(empty());
const checkNumber = (n) => {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid dashboard value');
  return n;
};

function checkRow(row) {
  for (const field of metrics) checkNumber(row[field]);
  if (
    !channels.includes(row.channel) ||
    row.placed !== row.paid + row.pending + row.cancelled ||
    row.refunds > row.paid ||
    row.refunded + row.fee > row.gross
  )
    throw Error('Invalid dashboard row');
}

export async function dashboard(db, now = Date.now()) {
  const today = Math.floor(checkNumber(now) / dayMs);
  const { results } = await db
    .prepare(sql)
    .bind((today - 29) * dayMs, now)
    .all();
  const { merchants, projects, paused, storeReviews, settlementReviews, unposted } = results[0];
  const overview = { merchants, projects, paused, storeReviews, settlementReviews, unposted };
  Object.values(overview).forEach(checkNumber);
  const rows = [];
  const totals = { CNY: empty(), USD: empty() };
  for (const {
    utcDay,
    channel,
    placed,
    paid,
    pending,
    cancelled,
    refunds,
    gross,
    refunded,
    fee,
  } of results) {
    if (utcDay === null) continue;
    if (!Number.isInteger(utcDay) || utcDay < today - 29 || utcDay > today)
      throw Error('Invalid dashboard day');
    const row = {
      day: date(utcDay),
      channel,
      placed,
      paid,
      pending,
      cancelled,
      refunds,
      gross,
      refunded,
      fee,
    };
    checkRow(row);
    // Ensure even the full 30-day totals are safe to add in the client.
    add(totals[channel === 'creem' ? 'USD' : 'CNY'], row);
    rows.push(row);
  }
  return { asOf: new Date(now).toISOString(), overview, rows };
}

function add(bucket, row) {
  for (const field of metrics) bucket[field] = checkNumber(bucket[field] + row[field]);
}

// All chart, channel and CSV values come from the same validated rows.
// Include zero days in the chart and export, with no cross-currency sums.
export function dashboardView(report, range, currency) {
  if (![7, 30].includes(range) || !['CNY', 'USD'].includes(currency))
    throw Error('Invalid dashboard filter');
  const today = Math.floor(checkNumber(Date.parse(report.asOf)) / dayMs);
  const days = Array.from({ length: range }, (_, i) => ({
    day: date(today - range + i + 1),
    ...empty(),
  }));
  const breakdown = channels
    .filter((channel) => (channel === 'creem' ? 'USD' : 'CNY') === currency)
    .map((channel) => ({ channel, ...empty() }));
  const totals = empty();
  const rows = days.flatMap(({ day }) => breakdown.map(({ channel }) => ({ day, channel, ...empty() })));
  const groups = new Map(rows.map((row) => [row.day + '/' + row.channel, row]));
  for (const row of report.rows) {
    checkRow(row);
    const group = groups.get(row.day + '/' + row.channel);
    if (group) add(group, row);
  }
  for (const row of rows) {
    add(totals, row);
    add(
      days.find((entry) => entry.day === row.day),
      row,
    );
    add(
      breakdown.find((entry) => entry.channel === row.channel),
      row,
    );
  }
  return { days, breakdown, totals, rows };
}

export function dashboardCSV(report, range, currency) {
  const { rows } = dashboardView(report, range, currency);
  const header =
    'dayUTC,currency,channel,placed,paid,pending,cancelled,refunds,grossCents,refundedCents,feeCents';
  return (
    '\uFEFF' +
    [
      header,
      ...rows.map((row) => [row.day, currency, row.channel, ...metrics.map((k) => row[k])].join(',')),
    ].join('\r\n') +
    '\r\n'
  );
}
