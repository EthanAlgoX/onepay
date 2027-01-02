// Cross-runtime contract for a provider observation. The adapter must authenticate
// the notification, then fetch the authoritative payment BEFORE calling this.
// Never derive this observation from a return URL or an inbound event body.
const transitions = {
  creating: ['pending', 'paid', 'cancelled', 'refunded'],
  pending: ['paid', 'cancelled', 'refunded'],
  paid: ['refunded'],
  cancelled: [],
  refunded: [],
};
export function paymentDecision(expected, observed) {
  if (
    !expected ||
    !observed ||
    !['test', 'live'].includes(expected.mode) ||
    !Number.isSafeInteger(expected.amount) ||
    expected.amount < 1 ||
    !['CNY', 'USD'].includes(expected.currency) ||
    !['alipay', 'wechat', 'creem', 'stripe'].includes(expected.channel) ||
    typeof expected.reference !== 'string' ||
    !expected.reference ||
    ['channel', 'mode', 'currency', 'amount', 'reference'].some(
      (field) => expected[field] !== observed[field],
    ) ||
    !Object.hasOwn(transitions, expected.status) ||
    !['pending', 'paid', 'cancelled', 'refunded'].includes(observed.status)
  )
    return 'reject';
  if (expected.status === observed.status) return 'duplicate';
  return transitions[expected.status].includes(observed.status) ? 'advance' : 'stale';
}

export function retryDelay(attempt) {
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt >= 8) return null;
  return Math.min(1800000, 15000 * 2 ** (attempt - 1));
}
