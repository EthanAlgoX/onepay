// Read-only projections over the operator's loaded project snapshots. The ledger
// blocks collections in BOTH currencies while any movement remains unposted.
const currencies = ['CNY', 'USD'];
const unposted = (p) => Boolean(p.statement.revision);
const due = (p) => currencies.some((u) => p.fees.buckets[u].due > 0);
const credit = (p) => currencies.some((u) => p.fees.buckets[u].credit > 0);
const ready = (p) => Boolean(p.fees.batchId) && !unposted(p) && due(p);
const settled = (p) => Boolean(p.fees.batchId) && !unposted(p) && !due(p) && !credit(p);
const idle = (p) => !p.fees.batchId && !unposted(p);

export const feeFilters = { unposted, due, ready, credit, settled, idle };

function collectible(p, currency) {
  return p.fees.batchId && !unposted(p) ? p.fees.buckets[currency].due : 0;
}

function priority(p) {
  if (p.enrollmentStatus === 'pending') return -1;
  if (unposted(p)) return 0;
  if (ready(p)) return 1;
  if (p.store?.status === 'pending') return 2;
  if (credit(p)) return 3;
  return 4;
}

// Use the stable API order for equal priorities. Never rank by a sum of CNY and USD.
export function compareProjects(a, b, sort) {
  if (sort === 'priority') return priority(a) - priority(b);
  if (sort === 'CNY' || sort === 'USD') return b.fees.buckets[sort].due - a.fees.buckets[sort].due;
  return 0;
}

export function portfolio(projects) {
  const bucket = () => ({ unposted: 0, due: 0, ready: 0, collected: 0, credit: 0 });
  const totals = { CNY: bucket(), USD: bucket() };
  let toBill = 0,
    toCollect = 0,
    toReview = 0;
  for (const p of projects) {
    if (unposted(p)) toBill++;
    if (ready(p)) toCollect++;
    if (p.store?.status === 'pending') toReview++;
    for (const unit of currencies) {
      const total = totals[unit];
      const b = p.fees.buckets[unit];
      // A credit only offsets fees in the same project and currency.
      total.unposted += p.statement.pending[unit].fee;
      total.due += b.due;
      total.ready += collectible(p, unit);
      total.collected += b.collected;
      total.credit += b.credit;
    }
  }
  return { toBill, toCollect, toReview, totals };
}

const storeStatuses = new Set(['pending', 'approved', 'rejected', 'suspended']);

// Export only generated identifiers, known enums, flags and integer cents.
// Do not include display names, application labels, revision hashes or tokens.
export function portfolioCSV(projects) {
  const rows = [
    'projectId,merchantId,enabled,blocked,storeStatus,currency,unpostedFeeCents,billedFeeCents,receivedCents,dueCents,creditCents,hasUnposted,collectibleCents',
  ];
  for (const p of projects) {
    if (
      !/^prj_[a-f0-9]{32}$/.test(p.id) ||
      !/^m_[a-f0-9]{16}$/.test(p.merchantId) ||
      typeof p.enabled !== 'boolean' ||
      typeof p.blocked !== 'boolean' ||
      (p.store && !storeStatuses.has(p.store.status))
    )
      throw Error('Invalid operator project');
    for (const unit of currencies) {
      const { fee, collected, due, credit } = p.fees.buckets[unit];
      const amounts = [p.statement.pending[unit].fee, fee, collected, due, credit];
      if (!amounts.every(Number.isSafeInteger)) throw Error('Invalid fee amount');
      rows.push(
        [
          p.id,
          p.merchantId,
          p.enabled,
          p.blocked,
          p.store?.status ?? 'unbound',
          unit,
          ...amounts,
          unposted(p),
          collectible(p, unit),
        ].join(','),
      );
    }
  }
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}
