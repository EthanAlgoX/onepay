import { EdgeError } from './book.mjs';

// Project-local simulation. Prices are in fen and month boundaries are UTC.
const included = 100,
  unitPrice = 1;
const period = (now) => new Date(now).toISOString().slice(0, 7);
const empty = (month) => ({ month, checkouts: 0, reservations: 0 });
function summary(row) {
  const units = row.checkouts + row.reservations;
  const overage = Math.max(0, units - included);
  return { ...row, units, overage, estimate: overage * unitPrice };
}

export function apiMeter(state, now = Date.now()) {
  const month = period(now);
  const meter = state.apiMeter;
  const limit = meter?.limit ?? null;
  const periods = meter?.periods ?? [];
  const current = summary(periods.find((row) => row.month === month) ?? empty(month));
  const date = new Date(now);
  const resetsAt = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString();
  return {
    mode: 'test',
    revision: meter?.revision ?? 0,
    month,
    resetsAt,
    limit,
    remaining: limit === null ? null : Math.max(0, limit - current.units),
    included,
    unitPrice,
    currency: 'CNY',
    current,
    history: periods.filter((row) => row.month < month).map(summary),
  };
}
export function setLimit(state, input, now = Date.now()) {
  const report = apiMeter(state, now);
  if (input.revision !== report.revision || input.month !== report.month)
    throw new EdgeError(409, 'meter_changed', '账期或额度已变化，请刷新后核对。');
  const { limit } = input;
  if (
    input.confirm !== true ||
    !(limit === null || (Number.isSafeInteger(limit) && limit >= 0 && limit <= 1_000_000))
  )
    throw new EdgeError(400, 'invalid_limit', '请确认每月上限，范围为 0 至 1,000,000。');
  state.apiMeter = { limit, revision: report.revision + 1, periods: state.apiMeter?.periods ?? [] };
  return apiMeter(state, now);
}

// Check after the ledger operation has resolved idempotency, before its CAS.
// A thrown limit error discards the tentative order/hold and any queued events.
export function meteredCall(state, call) {
  const orders = state.orders.length,
    holds = state.holds.length;
  const result = call();
  const order = state.orders.length > orders;
  if (!order && state.holds.length === holds) return result;
  const now = (order ? state.orders : state.holds).at(-1).created;
  const month = period(now);
  const meter = (state.apiMeter ??= { revision: 0, limit: null, periods: [] });
  let row = meter.periods.find((r) => r.month === month);
  if (!row) {
    row = empty(month);
    meter.periods.unshift(row);
    meter.periods = meter.periods.slice(0, 12);
  }
  if (meter.limit !== null && row.checkouts + row.reservations >= meter.limit)
    throw new EdgeError(
      429,
      'api_quota_exceeded',
      '本项目本月 API 额度已用完，请在用量统计中调整上限。',
    );
  if (row.checkouts + row.reservations >= included) debitOverage(state, month);
  row[order ? 'checkouts' : 'reservations']++;
  return result;
}

// Test funds are project-local, independent of sales, buyer credits and payouts.
// Retain every accepted deposit key for the lifetime of this bounded demo ledger.
const depositLimit = 50;
export function apiWallet(state) {
  const { enabled = false, revision = 0, deposits = [], spent = 0, months = [] } = state.apiWallet ?? {};
  const credited = deposits.reduce((total, entry) => total + entry.amount, 0);
  return {
    mode: 'test',
    currency: 'CNY',
    enabled,
    revision,
    credited,
    spent,
    balance: credited - spent,
    depositLimit,
    deposits: deposits.map(({ created, amount }) => ({ created, amount })),
    months,
  };
}

export function changeWallet(state, input, now = Date.now()) {
  const { action, amount, enabled, requestId, revision, confirm } = input;
  const wallet = (state.apiWallet ??= {
    enabled: false,
    revision: 0,
    deposits: [],
    spent: 0,
    months: [],
  });
  const invalid = () => {
    throw new EdgeError(400, 'invalid_wallet', '请核对模拟金额和确认选项。');
  };
  if (confirm !== true || !Number.isSafeInteger(revision) || revision < 0) invalid();
  if (action === 'topup') {
    if (
      ![100, 500, 1000].includes(amount) ||
      typeof requestId !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId)
    )
      invalid();
    const prior = wallet.deposits.find((d) => d.requestId === requestId);
    if (prior) {
      if (prior.amount !== amount)
        throw new EdgeError(409, 'wallet_conflict', '同一笔模拟充值的金额不能更改。');
      return apiWallet(state);
    }
  } else if (action !== 'mode' || typeof enabled !== 'boolean') invalid();
  if (wallet.revision !== revision)
    throw new EdgeError(409, 'wallet_changed', '余额或设置已变化，请刷新核对。');
  if (action === 'topup') {
    if (wallet.deposits.length >= depositLimit)
      throw new EdgeError(409, 'wallet_full', '测试项目已达到模拟充值次数上限。');
    wallet.deposits.unshift({ amount, requestId, created: new Date(now).toISOString() });
  } else wallet.enabled = enabled;
  wallet.revision++;
  return apiWallet(state);
}

function debitOverage(state, month) {
  const wallet = state.apiWallet;
  if (!wallet?.enabled) return;
  if (apiWallet(state).balance < unitPrice)
    throw new EdgeError(
      429,
      'api_prepaid_exhausted',
      '模拟预付余额不足，请在用量统计中充值或关闭预付模式。',
    );
  wallet.spent += unitPrice;
  wallet.revision++;
  let bill = wallet.months.find((m) => m.month === month);
  if (!bill) {
    bill = { month, amount: 0 };
    wallet.months.unshift(bill);
    wallet.months = wallet.months.slice(0, 12);
  }
  bill.amount += unitPrice;
}
