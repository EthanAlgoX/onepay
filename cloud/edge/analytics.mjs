// A single consistent, owner-scoped read. The D1 result contains one row per
// project / UTC order date / channel, never the snapshots or individual orders.
// Keep empty projects in the list and use the rate frozen on each order.
const dayMs = 86400000;
const sql = `
  SELECT p.id AS projectId, p.name AS projectName,
         CAST(json_extract(o.value, '$.created') / 86400000 AS INTEGER) AS utcDay,
         json_extract(o.value, '$.channel') AS channel,
         COUNT(o.key) AS orders,
         SUM(CASE WHEN json_extract(o.value, '$.status') = 'refunded' THEN 1 ELSE 0 END) AS refunds,
         SUM(json_extract(o.value, '$.amount')) AS gross,
         SUM(CASE WHEN json_extract(o.value, '$.status') = 'refunded'
                  THEN json_extract(o.value, '$.amount') ELSE 0 END) AS refunded,
         SUM(CASE WHEN json_extract(o.value, '$.status') = 'paid'
                  THEN CAST((json_extract(o.value, '$.amount') * json_extract(o.value, '$.bps') + 5000) / 10000 AS INTEGER)
                  ELSE 0 END) AS fee
  FROM projects AS p
  LEFT JOIN json_each(p.state, '$.orders') AS o
    ON json_extract(o.value, '$.created') BETWEEN ? AND ?
    AND json_extract(o.value, '$.status') IN ('paid', 'refunded')
  WHERE p.owner = ? AND (p.state = '{}' OR json_extract(p.state, '$.projectId') = p.id)
  GROUP BY p.id, utcDay, channel
  ORDER BY p.created DESC, p.id DESC, utcDay, channel`;

const units = new Map([
  ['alipay', 'CNY'],
  ['wechat', 'CNY'],
  ['creem', 'USD'],
]);
const date = (day) => new Date(day * dayMs).toISOString().slice(0, 10);
const idPattern = /^prj_[a-f0-9]{32}$/;

function validate(row) {
  if (
    !idPattern.test(row.projectId) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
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
  const start = (Math.floor(now / dayMs) - 29) * dayMs;
  const { results } = await db.prepare(sql).bind(start, now, owner).all();
  const projects = new Map();
  const rows = [];
  for (const {
    projectId,
    projectName,
    utcDay,
    channel,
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
        /(?:checkout\/|prj_[a-f0-9]{32}\.|op_[a-z]+_|creem_(?:test|live|claim)_|oplocal_)/i.test(
          projectName,
        )
          ? projectId
          : projectName;
      projects.set(projectId, { id: projectId, name });
    }
    if (!orders) continue;
    const row = { projectId, day: date(utcDay), channel, orders, refunds, gross, refunded, fee };
    validate(row);
    rows.push(row);
  }
  return { asOf: new Date(now).toISOString(), projects: [...projects.values()], rows };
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

// Reuse the same report for range and project changes. Never convert or sum currencies.
export function analyticsView(report, range, projectId = '') {
  if (range !== 7 && range !== 30) throw Error('Invalid range');
  const end = Math.floor(Date.parse(report.asOf) / dayMs);
  const dates = Array.from({ length: range }, (_, i) => date(end - range + 1 + i));
  const totals = { CNY: empty(), USD: empty() };
  const channels = { alipay: empty(), wechat: empty(), creem: empty() };
  const days = dates.map((day) => ({ day, CNY: empty(), USD: empty() }));
  const projects = new Map();
  for (const project of report.projects) {
    if (!projectId || project.id === projectId)
      projects.set(project.id, { ...project, CNY: empty(), USD: empty() });
  }
  const rows = [];
  for (const row of report.rows) {
    const project = projects.get(row.projectId);
    const index = dates.indexOf(row.day);
    if (!project || index < 0) continue;
    validate(row);
    const unit = units.get(row.channel);
    add(totals[unit], row);
    add(channels[row.channel], row);
    add(days[index][unit], row);
    add(project[unit], row);
    rows.push(row);
  }
  return { totals, channels, days, projects: [...projects.values()], rows };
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
