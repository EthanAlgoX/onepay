// A single consistent, owner-scoped read. The D1 result contains one row per
// project / UTC order date / channel, never the snapshots or individual orders.
// Keep empty projects in the list and use the rate frozen on each order.
const dayMs = 86400000;
const windowDays = 90;
const maxRange = 31;
const sql = `
  SELECT p.id AS projectId, p.name AS projectName,
         CAST(json_extract(o.value, '$.created') / 86400000 AS INTEGER) AS utcDay,
         json_extract(o.value, '$.channel') AS channel,
         COUNT(CASE WHEN json_extract(o.value, '$.status') IN ('paid','refunded') THEN 1 END) AS orders,
         COUNT(CASE WHEN json_extract(o.value, '$.status') = 'pending' THEN 1 END) AS pending,
         COUNT(CASE WHEN json_extract(o.value, '$.status') = 'cancelled' THEN 1 END) AS cancelled,
         SUM(CASE WHEN json_extract(o.value, '$.status') = 'refunded' THEN 1 ELSE 0 END) AS refunds,
         SUM(CASE WHEN json_extract(o.value, '$.status') IN ('paid','refunded')
                  THEN json_extract(o.value, '$.amount') ELSE 0 END) AS gross,
         SUM(CASE WHEN json_extract(o.value, '$.status') = 'refunded'
                  THEN json_extract(o.value, '$.amount') ELSE 0 END) AS refunded,
         SUM(CASE WHEN json_extract(o.value, '$.status') = 'paid'
                  THEN CAST((json_extract(o.value, '$.amount') * json_extract(o.value, '$.bps') + 5000) / 10000 AS INTEGER)
                  ELSE 0 END) AS fee
  FROM projects AS p
  LEFT JOIN json_each(p.state, '$.orders') AS o
    ON json_extract(o.value, '$.created') BETWEEN ? AND ?
    AND json_extract(o.value, '$.status') IN ('paid', 'refunded', 'pending', 'cancelled')
  WHERE p.owner = ? AND (p.state = '{}' OR json_extract(p.state, '$.projectId') = p.id)
  GROUP BY p.id, utcDay, channel
  ORDER BY p.created DESC, p.id DESC, utcDay, channel`;

const units = new Map([
  ['alipay', 'CNY'],
  ['wechat', 'CNY'],
  ['creem', 'USD'],
  ['stripe', 'USD'],
]);
const date = (day) => new Date(day * dayMs).toISOString().slice(0, 10);
const idPattern = /^prj_[a-f0-9]{32}$/;

function dayNumber(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('Invalid UTC day');
  const day = Date.parse(value + 'T00:00:00Z') / dayMs;
  if (!Number.isInteger(day) || date(day) !== value) throw Error('Invalid UTC day');
  return day;
}

function validate(row) {
  dayNumber(row.day);
  if (
    typeof row.projectId !== 'string' ||
    !idPattern.test(row.projectId) ||
    !units.has(row.channel) ||
    ![row.orders, row.refunds, row.gross, row.refunded, row.fee].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    row.refunds > row.orders ||
    row.refunded + row.fee > row.gross
  )
    throw Error('Invalid analytics row');
}

export async function merchantAnalytics(db, owner, now = Date.now()) {
  if (typeof owner !== 'string' || !/^[a-f0-9]{64}$/.test(owner)) throw Error('Invalid merchant');
  // Keep one comparison period behind the selectable window. Both periods
  // come from the same SQL snapshot, even if a refund arrives during review.
  const today = Math.floor(now / dayMs);
  const start = (today - windowDays - maxRange + 1) * dayMs;
  const { results } = await db.prepare(sql).bind(start, now, owner).all();
  const projects = new Map();
  const rows = [];
  const earlier = [];
  const unpaid = [];
  for (const {
    projectId,
    projectName,
    utcDay,
    channel,
    pending,
    cancelled,
    orders,
    refunds,
    gross,
    refunded,
    fee,
  } of results) {
    if (!idPattern.test(projectId)) throw Error('Invalid project');
    if (!projects.has(projectId)) {
      // Project names are merchant input and may contain a pasted checkout capability.
      const name =
        /(?:checkout\/|prj_[a-f0-9]{32}\.|op_[a-z]+_|creem_(?:test|live|claim)_|(?:sk|rk)_(?:test|live)_|oplocal_)/i.test(
          projectName,
        )
          ? projectId
          : projectName;
      projects.set(projectId, { id: projectId, name });
    }
    if (!orders && !pending && !cancelled) continue;
    const key = { projectId, day: date(utcDay), channel };
    const row = { ...key, orders, refunds, gross, refunded, fee };
    validate(row);
    if (pending || cancelled) unpaid.push({ ...key, pending, cancelled });
    // Older clients expect rows to contain only sales in the last 30 days.
    if (orders) (utcDay >= today - 29 ? rows : earlier).push(row);
  }
  return { asOf: new Date(now).toISOString(), projects: [...projects.values()], rows, earlier, unpaid };
}

const empty = () => ({ orders: 0, refunds: 0, gross: 0, refunded: 0, fee: 0, net: 0 });
function add(total, row) {
  total.orders += row.orders;
  total.refunds += row.refunds;
  total.gross += row.gross;
  total.refunded += row.refunded;
  total.fee += row.fee;
  total.net += row.gross - row.refunded - row.fee;
}

export function analyticsBounds(report) {
  const end = Math.floor(Date.parse(report.asOf) / dayMs);
  return { min: date(end - windowDays + 1), max: date(end), maxRange };
}

export function analyticsPeriod(report, range) {
  const { min, max } = analyticsBounds(report);
  const preset = range === 7 || range === 30;
  if (!preset && (!range || typeof range !== 'object')) throw Error('Invalid range');
  const end = dayNumber(preset ? max : range.to);
  const start = preset ? end - range + 1 : dayNumber(range.from);
  const length = end - start + 1;
  if (length < 1 || length > maxRange || date(start) < min || date(end) > max)
    throw Error('Invalid range');
  return {
    from: date(start),
    to: date(end),
    length,
    priorFrom: date(start - length),
    priorTo: date(start - 1),
  };
}

const counts = () => ({ placed: 0, pending: 0, cancelled: 0, paid: 0, refunds: 0 });
const byUnit = (make) => ({ CNY: make(), USD: make() });
function addCounts(bucket, { orders, refunds, pending, cancelled }) {
  bucket.placed += orders + pending + cancelled;
  bucket.pending += pending;
  bucket.cancelled += cancelled;
  bucket.paid += orders;
  bucket.refunds += refunds;
}

function validateCounts({ pending, cancelled, orders }) {
  if (
    ![pending, cancelled, pending + cancelled + orders].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw Error('Invalid checkout counts');
}

// Reuse the same report for range and project changes. Never convert or sum currencies.
export function analyticsView(report, range, projectId = '') {
  const period = analyticsPeriod(report, range);
  const start = dayNumber(period.from);
  const totals = byUnit(empty);
  const channels = { alipay: empty(), wechat: empty(), creem: empty(), stripe: empty() };
  const conversion = byUnit(counts);
  const previous = { totals: byUnit(empty), conversion: byUnit(counts) };
  const byChannel = { alipay: counts(), wechat: counts(), creem: counts(), stripe: counts() };
  const days = Array.from({ length: period.length }, (_, i) => ({
    day: date(start + i),
    ...byUnit(empty),
  }));
  const projects = new Map();
  for (const project of report.projects) {
    if (!projectId || project.id === projectId)
      projects.set(project.id, { ...project, ...byUnit(empty), conversion: byUnit(counts) });
  }
  const rows = [];
  const grouped = new Map();
  // The only join keys here are bounded, generated project IDs, UTC dates,
  // and an enum. An unpaid-only group is visible in the funnel, never in sales.
  const include = (r) => projects.has(r.projectId) && r.day >= period.priorFrom && r.day <= period.to;
  const key = (r) => [r.projectId, r.day, r.channel].join('/');
  for (const row of [...report.rows, ...(report.earlier ?? [])]) {
    if (!include(row)) continue;
    validate(row);
    grouped.set(key(row), { ...row, pending: 0, cancelled: 0 });
    if (row.day >= period.from) rows.push(row);
  }
  for (const entry of report.unpaid ?? []) {
    if (!include(entry)) continue;
    const id = key(entry);
    const row = grouped.get(id) ?? {
      ...empty(),
      projectId: entry.projectId,
      day: entry.day,
      channel: entry.channel,
    };
    validate(row);
    row.pending = entry.pending;
    row.cancelled = entry.cancelled;
    validateCounts(row);
    grouped.set(id, row);
  }
  const details = [];
  for (const row of grouped.values()) {
    const unit = units.get(row.channel);
    if (row.day < period.from) {
      add(previous.totals[unit], row);
      addCounts(previous.conversion[unit], row);
      continue;
    }
    const project = projects.get(row.projectId);
    add(totals[unit], row);
    add(channels[row.channel], row);
    add(days[dayNumber(row.day) - start][unit], row);
    add(project[unit], row);
    addCounts(conversion[unit], row);
    addCounts(byChannel[row.channel], row);
    addCounts(project.conversion[unit], row);
    details.push(row);
  }
  details.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.projectId.localeCompare(b.projectId) ||
      a.channel.localeCompare(b.channel),
  );
  return {
    period,
    totals,
    channels,
    days,
    projects: [...projects.values()],
    rows,
    conversion,
    previous,
    byChannel,
    details,
  };
}

// A blank ratio means no denominator. It must not be read as a zero rate.
export function rate(value, base) {
  return base ? ((100 * value) / base).toFixed(1) : '';
}

export function conversionCSV(rows) {
  const lines = [
    'dateUTC,projectId,channel,currency,placed,pending,cancelled,paid,refunds,paymentRatePct,refundRatePct,grossCents,refundedCents,feeCents,netCents',
  ];
  for (const row of rows) {
    validate(row);
    validateCounts(row);
    const { day, projectId, channel, orders, refunds, pending, cancelled, gross, refunded, fee } = row;
    const placed = orders + pending + cancelled;
    lines.push(
      [
        day,
        projectId,
        channel,
        units.get(channel),
        placed,
        pending,
        cancelled,
        orders,
        refunds,
        rate(orders, placed),
        rate(refunds, orders),
        gross,
        refunded,
        fee,
        gross - refunded - fee,
      ].join(','),
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

// Deliberately exclude display names and arbitrary text to avoid formula injection.
export function analyticsCSV(rows) {
  const lines = [
    'dateUTC,projectId,channel,currency,orders,refunds,grossCents,refundedCents,feeCents,netCents',
  ];
  for (const row of rows) {
    validate(row);
    const { day, projectId, channel, orders, refunds, gross, refunded, fee } = row;
    lines.push(
      [
        day,
        projectId,
        channel,
        units.get(channel),
        orders,
        refunds,
        gross,
        refunded,
        fee,
        gross - refunded - fee,
      ].join(','),
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
