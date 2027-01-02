import { analyticsView, rate } from './analytics.mjs';
import { channelLabels, usesUsd } from './pricing.mjs';

const validId = (id) => typeof id === 'string' && /^prj_[0-9a-f]{32}$/.test(id);
function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid merchant insight');
  return value;
}

function prior() {
  return { net: 0, placed: 0, paid: 0 };
}

// The API already contains the previous interval, even when its first day
// predates the date picker's 90-day window. No additional network request.
export function merchantInsights(report, view, unit) {
  if (unit !== 'CNY' && unit !== 'USD') throw Error('Invalid merchant currency');
  const { period } = view;
  const previous = new Map(view.projects.map((p) => [p.id, prior()]));
  const channels = Object.keys(channelLabels).filter((key) => usesUsd(key) === (unit === 'USD'));
  const sources = new Map(channels.map((key) => [key, prior()]));
  function update(row, paid, placed, net) {
    if (row.day < period.priorFrom || row.day > period.priorTo) return;
    const project = previous.get(row.projectId);
    const source = sources.get(row.channel);
    if (!project || !source) return;
    for (const tally of [project, source]) {
      tally.paid = count(tally.paid + count(paid));
      tally.placed = count(tally.placed + count(placed));
      tally.net = count(tally.net + count(net));
    }
  }
  for (const row of [...report.rows, ...(report.earlier ?? [])])
    update(row, row.orders, row.orders, row.gross - row.refunded - row.fee);
  for (const row of report.unpaid ?? []) update(row, 0, row.pending + row.cancelled, 0);

  // The denominator always covers the merchant. Drilling into one project
  // must not make that project's share jump to 100%.
  const total = count(
    view.projects.length === report.projects.length
      ? view.totals[unit].net
      : analyticsView(report, period).totals[unit].net,
  );
  const projects = view.projects.map((p) => {
    if (!validId(p.id)) throw Error('Invalid project');
    const current = p[unit];
    const orders = p.conversion[unit];
    for (const n of [...Object.values(current), ...Object.values(orders)]) count(n);
    const before = previous.get(p.id);
    return {
      id: p.id,
      name: p.name,
      ...current,
      placed: orders.placed,
      pending: orders.pending,
      cancelled: orders.cancelled,
      previous: before.net,
      change: current.net - before.net,
      share: rate(current.net, total),
    };
  });
  const ranked = [...projects].sort(
    (a, b) => Math.abs(b.change) - Math.abs(a.change) || b.net - a.net || b.placed - a.placed,
  );
  const channel = channels
    .map((key) => {
      const current = view.byChannel[key];
      const before = sources.get(key);
      const delta =
        current.placed && before.placed
          ? 100 * (current.paid / current.placed - before.paid / before.placed)
          : null;
      return { key, ...current, prior: before, delta };
    })
    .filter((c) => c.placed)
    .sort(
      (a, b) => (a.delta ?? 101) - (b.delta ?? 101) || b.pending - a.pending || b.placed - a.placed,
    )[0];
  const byRefunds = [...projects].sort((a, b) => b.refunded - a.refunded || b.refunds - a.refunds);
  return {
    projects,
    total,
    channel,
    movement: ranked[0],
    refunds: byRefunds.find((p) => p.refunds),
    pending: [...projects].sort((a, b) => b.pending - a.pending).find((p) => p.pending),
  };
}

export const insightSorts = {
  net: '净额从高到低',
  gain: '增加额优先',
  loss: '减少额优先',
  refund: '退款额优先',
  pending: '待付款优先',
};

export function sortInsights(rows, order) {
  if (!Object.hasOwn(insightSorts, order)) throw Error('Invalid comparison order');
  const score = (p) =>
    order === 'gain'
      ? p.change
      : order === 'loss'
        ? -p.change
        : order === 'refund'
          ? p.refunded
          : order === 'pending'
            ? p.pending
            : p.net;
  return [...rows].sort((a, b) => score(b) - score(a) || b.net - a.net);
}

// Only bounded generated IDs, enums, ISO dates and numeric fields leave the
// dashboard. Never interpolate project names or other user text into CSV.
export function projectComparisonCSV(period, unit, projects) {
  const dates = [period.from, period.to, period.priorFrom, period.priorTo];
  if (
    !['CNY', 'USD'].includes(unit) ||
    dates.some((d) => typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d))
  )
    throw Error('Invalid comparison scope');
  const lines = [
    'fromUTC,toUTC,priorFromUTC,priorToUTC,projectId,currency,placed,paid,pending,cancelled,refunds,paymentRatePct,refundRatePct,grossCents,refundedCents,feeCents,netCents,priorNetCents,deltaNetCents,shareOfMerchantNetPct',
  ];
  for (const p of projects) {
    if (
      !validId(p.id) ||
      typeof p.share !== 'string' ||
      (p.share !== '' && (!/^\d{1,3}\.\d$/.test(p.share) || Number(p.share) > 100))
    )
      throw Error('Invalid project comparison');
    const orders = [p.placed, p.orders, p.pending, p.cancelled, p.refunds].map(count);
    const money = [p.gross, p.refunded, p.fee, p.net, p.previous].map(count);
    lines.push(
      [
        ...dates,
        p.id,
        unit,
        ...orders,
        rate(p.orders, p.placed),
        rate(p.refunds, p.orders),
        ...money,
        p.net - p.previous,
        p.share,
      ].join(','),
    );
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
