// The operator's one-time Pro purchase is separate from all simulated project orders.
// https://docs.creem.io/api-reference/endpoint/get-checkout
// https://docs.creem.io/api-reference/endpoint/get-transaction
import { createHmac, timingSafeEqual } from 'node:crypto';

const valid = (pattern, value) => typeof value === 'string' && pattern.test(value);
const checkoutIdOK = (value) => valid(/^ch(?:k)?_[a-zA-Z0-9_-]{1,120}$/, value);
const orderIdOK = (value) => valid(/^ord_[a-zA-Z0-9_-]{1,120}$/, value);
const refOK = (value) => valid(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/, value);
const local = (host) => ['127.0.0.1', 'localhost', '[::1]'].includes(host);
const idOf = (obj) => (typeof obj === 'string' ? obj : obj?.id);
const reversed = (status) => ['refunded', 'partialRefund', 'chargedBack', 'chargeback'].includes(status);

// Only preflight failures guarantee that this call never submitted a checkout.
export class CreemPreflightError extends Error {}

function requireMatch(ok) {
  if (!ok) throw Error('Creem checkout or receipt mismatch');
}

// https://docs.creem.io/code/webhooks
// Return only a locator for a fresh API read, never a payment decision.
function webhookLocator(raw, signature, secret, matchesMode) {
  const invalid = () => {
    throw Error('Invalid Creem webhook');
  };
  if (
    !secret?.trim() ||
    (!Buffer.isBuffer(raw) && typeof raw !== 'string') ||
    !valid(/^[a-fA-F0-9]{64}$/, signature)
  )
    invalid();
  const mac = createHmac('sha256', secret).update(raw).digest();
  if (!timingSafeEqual(mac, Buffer.from(signature, 'hex'))) invalid();
  let event;
  try {
    event = JSON.parse(raw.toString());
  } catch {
    invalid();
  }
  if (!event?.id || typeof event.eventType !== 'string') invalid();
  const obj = event.object;
  if (!['checkout.completed', 'refund.created', 'dispute.created'].includes(event.eventType))
    return null;
  if (!obj || !matchesMode(obj.mode)) invalid();
  if (event.eventType === 'checkout.completed') {
    if (obj.object !== 'checkout' || obj.status !== 'completed' || !checkoutIdOK(obj.id)) invalid();
    return obj.id;
  }
  if (obj.object !== event.eventType.split('.')[0]) invalid();
  const checkout = idOf(obj.checkout);
  if (checkoutIdOK(checkout)) return checkout;
  const orderId = idOf(obj.order) || idOf(obj.transaction?.order);
  return orderIdOK(orderId) ? { orderId } : null;
}

export function createCreem(config, fetchImpl = globalThis.fetch) {
  const { mode, apiKey, productId, amount, origin, allowLive, webhookSecret } = config;
  const live = mode === 'live';
  const base = live ? 'https://api.creem.io/v1' : 'https://test-api.creem.io/v1';
  const matchesMode = (value) => (live ? value === 'prod' : value === 'test' || value === 'sandbox');
  const site = typeof origin === 'string' && URL.parse(origin);
  if (
    (!live && mode !== 'test') ||
    !site ||
    site.origin !== origin ||
    (site.protocol !== 'https:' && !(site.protocol === 'http:' && local(site.hostname))) ||
    (live && (allowLive !== true || site.protocol !== 'https:' || local(site.hostname))) ||
    !valid(live ? /^creem_live_[A-Za-z0-9_-]+$/ : /^creem_test_[A-Za-z0-9_-]+$/, apiKey) ||
    !valid(/^prod_[A-Za-z0-9_-]{1,120}$/, productId) ||
    !Number.isSafeInteger(amount) ||
    amount < 1 ||
    amount > 99_999_999 ||
    (webhookSecret != null && typeof webhookSecret !== 'string')
  )
    throw Error('Invalid Creem Pro checkout configuration');

  // Do not replay a POST or relay provider errors, which can include shopper data.
  async function request(path, body) {
    try {
      const response = await fetchImpl(base + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        signal: AbortSignal.timeout(10000),
        headers: {
          'x-api-key': apiKey,
          Accept: 'application/json',
          ...(body && { 'Content-Type': 'application/json' }),
        },
        ...(body && { body: JSON.stringify(body) }),
      });
      if (!response.ok || response.redirected) throw Error();
      return await response.json();
    } catch {
      throw Error('Creem request failed');
    }
  }

  function matchProduct(p) {
    requireMatch(
      p?.object === 'product' &&
        matchesMode(p.mode) &&
        p.id === productId &&
        p.billing_type === 'onetime' &&
        !p.pay_what_you_want &&
        p.currency === 'USD' &&
        p.price === amount,
    );
  }
  function matchCheckout(c, reference) {
    requireMatch(
      c?.object === 'checkout' &&
        matchesMode(c.mode) &&
        checkoutIdOK(c.id) &&
        c.request_id === reference &&
        (c.units ?? 1) === 1 &&
        c.custom_price == null &&
        !c.discount &&
        !c.subscription &&
        idOf(c.product) === productId,
    );
    if (typeof c.product !== 'string') matchProduct(c.product);
  }

  async function create({ reference, returnUrl }) {
    const target = typeof returnUrl === 'string' && URL.parse(returnUrl);
    try {
      requireMatch(
        refOK(reference) &&
          target &&
          target.origin === origin &&
          !target.username &&
          !target.password &&
          !target.hash,
      );
      const product = await request('/products/' + productId);
      matchProduct(product);
      requireMatch(product.status === 'active');
    } catch (error) {
      throw new CreemPreflightError(error.message);
    }
    const c = await request('/checkouts', {
      request_id: reference,
      product_id: productId,
      units: 1,
      // Creem rejects loopback IP return URLs. The local buyer returns to the portal manually.
      ...(!local(target.hostname) && { success_url: target.href }),
    });
    matchCheckout(c, reference);
    const path = (live ? '' : '/test') + '/checkout/' + productId + '/' + c.id;
    requireMatch(
      c.status === 'pending' &&
        (c.checkout_url === 'https://creem.io' + path ||
          c.checkout_url === 'https://www.creem.io' + path ||
          (live && c.checkout_url === 'https://checkout.creem.io/' + c.id)),
    );
    return { checkoutId: c.id, url: c.checkout_url };
  }

  async function verify({ reference, checkoutId, onOrder }) {
    requireMatch(refOK(reference) && checkoutIdOK(checkoutId));
    const c = await request('/checkouts?checkout_id=' + checkoutId);
    matchCheckout(c, reference);
    requireMatch(c.id === checkoutId);
    if (c.status === 'pending' || c.status === 'processing') return { status: 'pending' };
    if (c.status === 'expired') return { status: 'cancelled' };
    const o = c.order;
    requireMatch(
      c.status === 'completed' &&
        o?.object === 'order' &&
        orderIdOK(o.id) &&
        matchesMode(o.mode) &&
        o.type === 'onetime' &&
        o.product === productId &&
        o.currency === 'USD' &&
        o.amount === amount &&
        !o.discount &&
        (o.discount_amount ?? 0) === 0 &&
        (o.status === 'paid' || reversed(o.status)) &&
        valid(/^(?:tran|tx)_[a-zA-Z0-9_-]{1,120}$/, o.transaction),
    );
    const tax = o.tax_amount ?? 0;
    requireMatch(
      Number.isSafeInteger(tax) &&
        tax >= 0 &&
        Number.isSafeInteger(o.amount_paid) &&
        (o.amount_due === undefined || o.amount_due === o.amount_paid) &&
        (o.amount_paid === amount || o.amount_paid === amount + tax),
    );

    // A Creem refund can leave the original order marked paid. Re-read the
    // transaction and suspend the upgrade even on partial refunds/chargebacks.
    onOrder?.(o.id);
    const tx = await request('/transactions?transaction_id=' + o.transaction);
    requireMatch(
      tx?.object === 'transaction' &&
        matchesMode(tx.mode) &&
        tx.id === o.transaction &&
        tx.type === 'payment' &&
        !tx.subscription &&
        tx.order === o.id,
    );
    const returned = tx.refunded_amount ?? 0;
    requireMatch(Number.isSafeInteger(returned) && returned >= 0);
    if (reversed(tx.status) || reversed(o.status) || returned > 0)
      return { status: 'refunded', orderId: o.id };
    if (tx.status === 'pending') return { status: 'pending' };
    // Orders are denominated in USD even when the transaction is in a local currency.
    const paid = tx.currency === 'USD' ? o.amount_paid : o.fx_amount_paid;
    requireMatch(
      tx.status === 'paid' &&
        valid(/^[A-Z]{3}$/, tx.currency) &&
        (tx.currency === 'USD' || tx.currency === o.fx_currency) &&
        Number.isSafeInteger(paid) &&
        paid > 0 &&
        tx.amount_paid === paid,
    );
    return { status: 'paid', orderId: o.id };
  }

  const webhook = (raw, signature) => webhookLocator(raw, signature, webhookSecret, matchesMode);
  return Object.freeze({ mode, productId, amount, create, verify, webhook });
}
