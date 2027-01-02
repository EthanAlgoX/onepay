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
                    ELSE 0 END) AS fee,
           SUM(CASE WHEN status = 'refunded' THEN CAST((amount * bps + 5000) / 10000 AS INTEGER)
                    ELSE 0 END) AS reversedFee
    FROM purchases
    WHERE channel IN ('alipay','wechat','creem','stripe')
      AND status IN ('pending','cancelled','paid','refunded')
    GROUP BY utcDay, channel
  ), firstSales AS (
    -- As in referrals.mjs, only the first conversion qualifies, even if it
    -- was outside both comparison windows and has since been refunded.
    SELECT owner, min(rowid) AS sale FROM merchant_plan_orders
    WHERE id NOT GLOB 'pln_30d_*' AND status IN ('paid','refunded') GROUP BY owner
  ), plans AS (
    SELECT CAST(p.created / 86400000 AS INTEGER) AS utcDay,
           SUM(p.amount) AS planGross,
           SUM(CASE WHEN p.status='refunded' THEN p.amount ELSE 0 END) AS planRefund,
           SUM(CASE WHEN p.status='paid' AND r.id IS NOT NULL THEN
               COALESCE(s.amount, CAST((p.amount * r.bps + 5000) / 10000 AS INTEGER))
               ELSE 0 END) AS rewards,
           SUM(CASE WHEN p.status='refunded' AND s.recovered IS NULL
               THEN COALESCE(s.amount, 0) ELSE 0 END) AS clawback
    FROM merchant_plan_orders p
    LEFT JOIN firstSales f ON f.owner=p.owner AND f.sale=p.rowid
    LEFT JOIN merchant_referrals r ON r.invitee=f.owner
    LEFT JOIN referral_settlements s ON s.referral=r.id AND s.plan_order=p.id
    WHERE p.status IN ('paid','refunded','expired') AND p.created BETWEEN ? AND ?
    GROUP BY utcDay
  ), activity AS (
    -- Union keeps Pro independent from the number of channels or projects.
    SELECT volume.*, NULL AS planGross, NULL AS planRefund, NULL AS rewards, NULL AS clawback
    FROM volume
    UNION ALL
    SELECT utcDay, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
           planGross, planRefund, rewards, clawback FROM plans
  )
  SELECT overview.*, activity.* FROM overview LEFT JOIN activity ON 1
  ORDER BY utcDay, channel`;

const dayMs = 86400000;
const date = (day) => new Date(day * dayMs).toISOString().slice(0, 10);
const channels = ['alipay', 'wechat', 'creem', 'stripe'];
const unit = (channel) => (['creem', 'stripe'].includes(channel) ? 'USD' : 'CNY');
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
  const start = (today - 59) * dayMs;
  const { results } = await db.prepare(sql).bind(start, now, start, now).all();
  const { merchants, projects, paused, storeReviews, settlementReviews, unposted } = results[0];
  const overview = { merchants, projects, paused, storeReviews, settlementReviews, unposted };
  Object.values(overview).forEach(checkNumber);
  const rows = [],
    earlier = [],
    plans = [];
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
    reversedFee,
    planGross,
    planRefund,
    rewards,
    clawback,
  } of results) {
    if (utcDay === null) continue;
    if (!Number.isInteger(utcDay) || utcDay < today - 59 || utcDay > today)
      throw Error('Invalid dashboard day');
    const day = date(utcDay);
    if (channel === null) {
      plans.push({ day, planGross, planRefund, rewards, clawback });
      continue;
    }
    if (checkNumber(reversedFee) > refunded) throw Error('Invalid reversed commission');
    const row = {
      day,
      reversedFee,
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
    if (utcDay < today - 29) earlier.push({ day, channel, fee, reversedFee });
    else {
      add(totals[unit(channel)], row);
      rows.push(row);
    }
  }
  const report = { asOf: new Date(now).toISOString(), overview, rows, earlier, plans };
  // Never hand the client a report containing invalid or unsafe aggregates.
  for (const currency of ['CNY', 'USD']) revenueView(report, 30, currency);
  return report;
}

function add(bucket, row) {
  for (const field of metrics) bucket[field] = checkNumber(bucket[field] + row[field]);
}

// All chart, channel and CSV values come from the same validated rows.
// Include zero days in the chart and export, with no cross-currency sums.
function windowEnd(report, range, currency) {
  if (![7, 30].includes(range) || !['CNY', 'USD'].includes(currency))
    throw Error('Invalid dashboard filter');
  return Math.floor(checkNumber(Date.parse(report.asOf)) / dayMs);
}

export function dashboardView(report, range, currency) {
  const today = windowEnd(report, range, currency);
  const days = Array.from({ length: range }, (_, i) => ({
    day: date(today - range + i + 1),
    ...empty(),
  }));
  const breakdown = channels
    .filter((channel) => unit(channel) === currency)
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

// Order-date snapshot, not cash flow. A settlement of an earned fee does
// not count twice, and a refund restates the original day in both periods.
const income = () => ({
  grossFee: 0,
  reversedFee: 0,
  fee: 0,
  planGross: 0,
  planRefund: 0,
  plans: 0,
  rewards: 0,
  clawback: 0,
  net: 0,
});
const amounts = Object.keys(income());

export function revenueView(report, range, currency) {
  const today = windowEnd(report, range, currency);
  const dates = Array.from({ length: range * 2 }, (_, i) => ({
    day: date(today - range * 2 + i + 1),
    ...income(),
  }));
  const byDate = new Map(dates.map((d) => [d.day, d]));
  for (const row of [...report.earlier, ...report.rows]) {
    if (!channels.includes(row.channel)) throw Error('Invalid revenue channel');
    const day = byDate.get(row.day);
    if (!day || unit(row.channel) !== currency) continue;
    day.fee += checkNumber(row.fee);
    day.reversedFee += checkNumber(row.reversedFee);
  }
  if (currency === 'USD') {
    for (const row of report.plans) {
      const day = byDate.get(row.day);
      if (!day) continue;
      day.planGross += checkNumber(row.planGross);
      day.planRefund += checkNumber(row.planRefund);
      day.rewards += checkNumber(row.rewards);
      day.clawback += checkNumber(row.clawback);
      if (day.rewards + day.planRefund > day.planGross || day.clawback > day.planRefund)
        throw Error('Invalid plan revenue');
    }
  }
  function summarize(days) {
    const total = income();
    for (const d of days) {
      d.grossFee = d.fee + d.reversedFee;
      d.plans = d.planGross - d.planRefund;
      d.net = d.fee + (d.plans - d.rewards);
      for (const k of amounts) total[k] = checkNumber(total[k] + d[k]);
    }
    return total;
  }
  const days = dates.slice(range);
  const prior = dates.slice(0, range);
  return { days, prior, totals: summarize(days), previous: summarize(prior) };
}

export function revenueCSV(report, range, currency) {
  const { days, prior } = revenueView(report, range, currency);
  const header = ['period', 'dayUTC', 'currency', ...amounts.map((k) => k + 'Cents')];
  const rows = (label, entries) =>
    entries.map((d) => [label, d.day, currency, ...amounts.map((k) => d[k])]);
  return (
    '\uFEFF' +
    [header, ...rows('previous', prior), ...rows('current', days)].map((r) => r.join(',')).join('\r\n') +
    '\r\n'
  );
}
