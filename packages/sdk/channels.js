// Keep this module dependency-free. The dashboard also runs it in the browser.
const supported = ['alipay', 'wechat', 'creem', 'stripe'];
const currencyFor = (channel) => (channel === 'creem' || channel === 'stripe' ? 'USD' : 'CNY');
const validPrice = (value) => Number.isInteger(value) && value > 0 && value <= 99_999_999;

/** Preview a test project's base price and channel. Never creates a checkout. */
export function selectChannel(project, request) {
  const { currency, preferred, auto } = request ?? {};
  if (
    !request ||
    typeof request !== 'object' ||
    Array.isArray(request) ||
    Reflect.ownKeys(request).some((key) => !['currency', 'preferred', 'auto'].includes(key)) ||
    !Object.hasOwn(request, 'currency') ||
    !['CNY', 'USD'].includes(currency) ||
    (preferred !== undefined &&
      (!Object.hasOwn(request, 'preferred') || !supported.includes(preferred))) ||
    (auto !== undefined && (!Object.hasOwn(request, 'auto') || typeof auto !== 'boolean'))
  ) {
    throw new TypeError('Invalid channel request.');
  }

  const { mode, enabled, channels, offer } = project ?? {};
  if (
    mode !== 'test' ||
    typeof enabled !== 'boolean' ||
    !Array.isArray(channels) ||
    !channels.length ||
    channels.length > supported.length ||
    new Set(channels).size !== channels.length ||
    !Array.from(channels).every((channel) => supported.includes(channel)) ||
    !validPrice(offer?.cny) ||
    !validPrice(offer?.usd)
  ) {
    throw new TypeError('Invalid test project.');
  }

  const candidates = enabled ? channels.filter((channel) => currencyFor(channel) === currency) : [];
  const unavailable = (reason) => ({
    status: 'unavailable',
    channel: null,
    candidates,
    currency,
    amount: null,
    reason,
  });
  if (!enabled) return unavailable('project_paused');
  if (preferred !== undefined) {
    if (currencyFor(preferred) !== currency) return unavailable('currency_mismatch');
    if (!candidates.includes(preferred)) return unavailable('preference_unavailable');
  }
  if (!candidates.length) return unavailable('no_channel');

  const quote = { candidates, currency, amount: currency === 'USD' ? offer.usd : offer.cny };
  const selected = (channel, reason) => ({ ...quote, status: 'selected', channel, reason });
  if (preferred !== undefined) return selected(preferred, 'preferred');
  if (candidates.length === 1) return selected(candidates[0], 'only_match');
  if (auto === true) return selected(candidates[0], 'project_order');
  return { ...quote, status: 'choose', channel: null, reason: 'choose_channel' };
}
