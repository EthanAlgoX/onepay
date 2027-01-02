// Node.js server SDK. No credentials in URLs, public properties or transport errors.
export class OnePayError extends Error {
  constructor(status, code, message, requestId) {
    super(message);
    this.name = 'OnePayError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

function serviceOrigin(input) {
  let url;
  try {
    if (typeof input !== 'string' || !/^https?:\/\/[^/?#@\s\\]+\/?$/i.test(input)) throw Error();
    url = new URL(input);
  } catch {
    throw new TypeError('baseUrl must be an origin without a path, credentials, query or fragment.');
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new TypeError('Use HTTPS outside localhost.');
  }
  return url.origin;
}

// Also reject embedded credentials, e.g. a key pasted after a task prefix.
const credentialPattern =
  /(?:op_(?:test|admin|direct|service|ops|recovery|hook_[a-f0-9]{32})|whsec)_[a-f0-9]{64}/gi;

function validateSitesToken(baseUrl, token) {
  if (token === undefined) return;
  // Check the original input before URL normalization can hide a port or encoded label.
  if (!/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2}chatgpt\.site\/?$/i.test(baseUrl)) {
    throw new TypeError('sitesToken requires an HTTPS ChatGPT Site origin with no port.');
  }
  if (
    typeof token !== 'string' ||
    token.length > 8192 ||
    !/^[a-zA-Z0-9._~+/-]+=*$/.test(token) ||
    token.match(credentialPattern)
  ) {
    throw new TypeError('A raw Sites access token is required.');
  }
}

function identifier(name, value) {
  if (
    typeof value !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value) ||
    value.match(credentialPattern)
  ) {
    throw new TypeError(name + ' must be a valid OnePay identifier.');
  }
  return value;
}

function safeText(value, fallback) {
  if (typeof value !== 'string' || !value || value.length > 512) return fallback;
  return value.replace(credentialPattern, '[REDACTED]').replace(/[\u0000-\u001f\u007f]/g, ' ');
}

// The caller cannot supply a different path prefix or swap credential types.
function transport(
  { baseUrl, apiKey, sitesToken, fetch = globalThis.fetch, timeoutMs = 10000 },
  direct,
) {
  const origin = serviceOrigin(baseUrl);
  if (direct) {
    if (typeof apiKey !== 'string' || !/^op_direct_[a-f0-9]{64}$/.test(apiKey))
      throw new TypeError('A valid OnePay direct merchant key is required.');
    if (sitesToken !== undefined)
      throw new TypeError('Merchant orders do not support Sites credentials.');
  } else {
    if (typeof apiKey !== 'string' || !/^op_test_[a-f0-9]{64}$/.test(apiKey))
      throw new TypeError('A valid OnePay project test key is required.');
    validateSitesToken(baseUrl, sitesToken);
  }
  if (typeof fetch !== 'function') throw new TypeError('fetch must be a function.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
    throw new TypeError('timeoutMs must be a positive 32-bit integer.');
  }
  const prefix = origin + (direct ? '/v1/direct' : '/v1');

  // Never implicitly retry a write. A transport failure may follow a successful commit.
  return async function request(path, body, idempotencyKey) {
    const signal = AbortSignal.timeout(timeoutMs);
    const bearer = 'Bearer ' + apiKey;
    const sitesBearer = sitesToken && 'Bearer ' + sitesToken;
    let response, payload;
    try {
      response = await fetch(prefix + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        cache: 'no-store',
        credentials: 'omit',
        headers: {
          Accept: 'application/json',
          Authorization: bearer,
          ...(sitesBearer && { 'OAI-Sites-Authorization': sitesBearer }),
          ...(body && { 'Content-Type': 'application/json' }),
          ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });
      if (response.redirected || (response.status >= 300 && response.status < 400)) throw Error();
      payload = await response.json();
      // Reject reflected merchant or site credentials before exposing a response.
      const credential = direct ? apiKey : sitesToken;
      if (
        credential &&
        (JSON.stringify(payload).includes(credential) ||
          response.headers.get('x-request-id')?.includes(credential))
      )
        throw Error();
    } catch {
      if (signal.aborted) throw new OnePayError(0, 'timeout', 'OnePay request timed out.');
      if (!response) throw new OnePayError(0, 'network_error', 'OnePay connection failed.');
      throw new OnePayError(response.status, 'invalid_response', 'Invalid OnePay response.');
    }
    if (!response.ok) {
      const requestId = payload?.requestId ?? response.headers.get('x-request-id');
      // Operational reports never expose provider messages, event IDs or callback data.
      if (direct && (path.startsWith('/events?') || path.startsWith('/recovery'))) {
        const code = payload?.error?.code;
        throw new OnePayError(
          response.status,
          railErrors.includes(code) ? code : 'api_error',
          'OnePay direct event or recovery request failed.',
          typeof requestId === 'string' &&
            /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId)
            ? requestId
            : undefined,
        );
      }
      throw new OnePayError(
        response.status,
        safeText(payload?.error?.code, 'api_error'),
        safeText(payload?.error?.message, 'OnePay request failed.'),
        safeText(requestId, undefined),
      );
    }
    if (!payload?.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) {
      throw new OnePayError(response.status, 'invalid_response', 'Missing OnePay response data.');
    }
    return payload.data;
  };
}

export class OnePay {
  #request;

  constructor(options = {}) {
    this.#request = transport(options, false);
  }

  async project() {
    return this.#request('/project');
  }

  async balance(customerId) {
    return this.#request('/customers/' + identifier('customerId', customerId) + '/balance');
  }

  async apiMeter() {
    return this.#request('/meter');
  }
  async usage() {
    return this.#request('/usage');
  }

  async subscription(customerId) {
    return this.#request('/customers/' + identifier('customerId', customerId) + '/subscription');
  }

  async cancelSubscription(customerId, orderId) {
    return this.#request('/customers/' + identifier('customerId', customerId) + '/subscription/cancel', {
      orderId: identifier('orderId', orderId),
    });
  }

  async createCheckout({ customerId, channel, idempotencyKey }) {
    if (channel !== 'alipay' && channel !== 'creem' && channel !== 'wechat' && channel !== 'stripe')
      throw new TypeError('Invalid channel.');
    return this.#request(
      '/checkouts',
      { customerId: identifier('customerId', customerId), channel },
      identifier('idempotencyKey', idempotencyKey),
    );
  }

  async getOrder(orderId) {
    return this.#request('/orders/' + identifier('orderId', orderId));
  }

  async listOrders({ customerId, limit, cursor } = {}) {
    const query = new URLSearchParams();
    if (customerId !== undefined) query.set('customerId', identifier('customerId', customerId));
    if (limit !== undefined) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw new TypeError('Invalid page size.');
      query.set('limit', String(limit));
    }
    if (cursor !== undefined && cursor !== null) {
      if (typeof cursor !== 'string' || !cursor) throw new TypeError('Invalid cursor.');
      query.set('cursor', cursor);
    }
    return this.#request('/orders' + (query.size ? '?' + query : ''));
  }

  async settlements() {
    return this.#request('/settlements');
  }

  async refund(orderId) {
    return this.#request('/orders/' + identifier('orderId', orderId) + '/refund', {});
  }

  async reserve({ customerId, taskId }) {
    return this.#request('/reservations', {
      customerId: identifier('customerId', customerId),
      taskId: identifier('taskId', taskId),
    });
  }

  async getReservation(id) {
    return this.#request('/reservations/' + identifier('reservationId', id));
  }

  async commit(id) {
    return this.#request('/reservations/' + identifier('reservationId', id) + '/commit', {});
  }

  async release(id) {
    return this.#request('/reservations/' + identifier('reservationId', id) + '/release', {});
  }
}

const directId = (id) => typeof id === 'string' && /^dir_[a-f0-9]{32}$/.test(id);
function directPath(id) {
  if (!directId(id)) throw new TypeError('A valid direct order ID is required.');
  return '/orders/' + id;
}

// Validate the direct receipt before the caller can treat it as a paid order.
function receipt(order, expected) {
  const { id, customerId, amount, currency, mode, status, createdAt, checkoutUrl } = order;
  if (
    !directId(id) ||
    (expected.id && id !== expected.id) ||
    (expected.customerId && customerId !== expected.customerId) ||
    typeof customerId !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(customerId) ||
    customerId.match(credentialPattern) ||
    !Number.isSafeInteger(amount) ||
    amount < 1 ||
    currency !== 'USD' ||
    !['test', 'live'].includes(mode) ||
    !['creating', 'pending', 'paid', 'cancelled', 'refunded'].includes(status) ||
    typeof createdAt !== 'string' ||
    !Number.isFinite(Date.parse(createdAt)) ||
    (checkoutUrl !== undefined &&
      (status !== 'pending' ||
        typeof checkoutUrl !== 'string' ||
        !(
          mode === 'test'
            ? /^https:\/\/(?:www\.)?creem\.io\/test\/checkout\/prod_[\w-]+\/ch(?:k)?_[\w-]+$/
            : /^https:\/\/(?:(?:www\.)?creem\.io\/checkout\/prod_[\w-]+\/|checkout\.creem\.io\/)ch(?:k)?_[\w-]+$/
        ).test(checkoutUrl)))
  )
    throw new OnePayError(200, 'invalid_response', 'Invalid OnePay direct order.');
  return {
    id,
    customerId,
    amount,
    currency,
    mode,
    status,
    createdAt,
    ...(checkoutUrl && { checkoutUrl }),
  };
}

// Keep private reconciliation fields out of the merchant-facing result.
function invalidFees() {
  throw new OnePayError(200, 'invalid_response', 'Invalid OnePay direct fee report.');
}
const nonnegative = (n) => Number.isSafeInteger(n) && n >= 0;
const timestamp = (s) => typeof s === 'string' && Number.isFinite(Date.parse(s));
function feeTotals(row) {
  const { sales, refunds, gross, reversed, fee } = row ?? {};
  if (
    ![sales, refunds, gross, reversed].every(nonnegative) ||
    !Number.isSafeInteger(fee) ||
    fee < -reversed ||
    fee > gross
  )
    invalidFees();
  return { sales, refunds, gross, reversed, fee };
}

function feeReport({ pending, revision, credit, invoices }) {
  const totals = feeTotals(pending);
  if (
    !nonnegative(credit) ||
    !Array.isArray(invoices) ||
    (totals.sales || totals.refunds
      ? typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)
      : revision !== null)
  )
    invalidFees();
  return {
    pending: totals,
    revision,
    credit,
    invoices: invoices.map((row) => {
      const totals = feeTotals(row);
      const { id, createdAt, amount, status, paidAt } = row;
      if (
        typeof id !== 'string' ||
        !/^fee_[a-f0-9]{32}$/.test(id) ||
        !timestamp(createdAt) ||
        !nonnegative(amount) ||
        amount > Math.max(0, totals.fee) ||
        !['open', 'paid', 'credited'].includes(status) ||
        (amount === 0) !== (status === 'credited') ||
        (status === 'paid' ? !timestamp(paidAt) : paidAt !== null)
      )
        invalidFees();
      return { id, createdAt, ...totals, amount, status, paidAt };
    }),
  };
}

const reasons = ['receipt_conflict', 'verification_failed', 'offer_changed', 'not_ready'];
const railErrors = [
  ...reasons,
  'unauthorized',
  'not_retryable',
  'invalid_request',
  'rate_limited',
  'project_paused',
  'not_found',
  'environment_mismatch',
  'disabled',
  'server_only',
];
const jobId = (value) => typeof value === 'string' && /^job_[a-f0-9]{32}$/.test(value);
const instant = (value) => timestamp(value) && new Date(value).toISOString() === value;
function validReport(ok) {
  if (!ok)
    throw new OnePayError(200, 'invalid_response', 'Invalid OnePay direct event or recovery report.');
}
function eventPage({ mode, items, hasMore, cursor }, after) {
  validReport(
    ['test', 'live'].includes(mode) &&
      Array.isArray(items) &&
      items.length <= 50 &&
      typeof hasMore === 'boolean' &&
      (!hasMore || items.length === 50) &&
      nonnegative(cursor),
  );
  let last = after;
  const events = [];
  for (const row of items) {
    const { sequence, orderId, status, amount, currency, recordedAt } = row ?? {};
    validReport(
      nonnegative(sequence) &&
        sequence === last + 1 &&
        directId(orderId) &&
        ['paid', 'refunded', 'cancelled'].includes(status) &&
        nonnegative(amount) &&
        amount > 0 &&
        currency === 'USD' &&
        instant(recordedAt),
    );
    last = sequence;
    events.push({ sequence, orderId, status, amount, currency, recordedAt });
  }
  validReport(last === cursor);
  return { mode, items: events, hasMore, cursor };
}
function recoveryReport({ mode, counts, items }) {
  const { running, waiting, failed, done } = counts ?? {};
  validReport(
    ['test', 'live'].includes(mode) &&
      [running, waiting, failed, done].every(nonnegative) &&
      Array.isArray(items) &&
      items.length === Math.min(50, running + waiting + failed),
  );
  const seen = new Set(),
    remaining = { running, waiting, failed },
    jobs = [];
  for (const row of items) {
    const { id, event, state, attempts, reason, createdAt, updatedAt, nextAttemptAt } = row ?? {};
    validReport(
      jobId(id) &&
        !seen.has(id) &&
        ['checkout.completed', 'refund.created', 'dispute.created'].includes(event) &&
        ['running', 'waiting', 'failed'].includes(state) &&
        remaining[state] > 0 &&
        nonnegative(attempts) &&
        (state === 'waiting' || attempts > 0) &&
        (reason === null ? state !== 'failed' : reasons.includes(reason)) &&
        instant(createdAt) &&
        instant(updatedAt) &&
        Date.parse(updatedAt) >= Date.parse(createdAt) &&
        (state === 'waiting'
          ? instant(nextAttemptAt) && Date.parse(nextAttemptAt) >= Date.parse(updatedAt)
          : nextAttemptAt === null),
    );
    seen.add(id);
    remaining[state]--;
    jobs.push({ id, event, state, attempts, reason, createdAt, updatedAt, nextAttemptAt });
  }
  return { mode, counts: { running, waiting, failed, done }, items: jobs };
}

export class OnePayDirect {
  #request;

  constructor(options = {}) {
    this.#request = transport(options, true);
  }

  async createCheckout({ customerId, idempotencyKey }) {
    const order = await this.#request(
      '/checkouts',
      { customerId: identifier('customerId', customerId) },
      identifier('idempotencyKey', idempotencyKey),
    );
    return receipt(order, { customerId });
  }

  async getOrder(id) {
    return receipt(await this.#request(directPath(id)), { id });
  }

  async events(after = 0) {
    if (!nonnegative(after)) throw new TypeError('A nonnegative safe integer event cursor is required.');
    return eventPage(await this.#request('/events?after=' + after), after);
  }

  async recovery() {
    return recoveryReport(await this.#request('/recovery'));
  }

  async retryRecovery(id) {
    if (!jobId(id)) throw new TypeError('A valid OnePay recovery job ID is required.');
    return recoveryReport(await this.#request('/recovery/' + id + '/retry', {}));
  }

  async fees() {
    return feeReport(await this.#request('/fees'));
  }

  async sync(id) {
    return receipt(await this.#request(directPath(id) + '/sync', {}), { id });
  }
}
