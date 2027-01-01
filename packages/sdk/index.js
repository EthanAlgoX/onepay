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
    /^op_(?:test|admin)_[a-f0-9]{64}$/i.test(token)
  ) {
    throw new TypeError('A raw Sites access token is required.');
  }
}

function identifier(name, value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value)) {
    throw new TypeError(name + ' must be a valid OnePay identifier.');
  }
  return value;
}

function safeText(value, fallback) {
  if (typeof value !== 'string' || !value || value.length > 512) return fallback;
  return value.replace(/op_test_[0-9a-f]{64}/gi, '[REDACTED]').replace(/[\u0000-\u001f\u007f]/g, ' ');
}

export class OnePay {
  #origin;
  #key;
  #sitesToken;
  #fetch;
  #timeout;

  constructor({ baseUrl, apiKey, sitesToken, fetch = globalThis.fetch, timeoutMs = 10000 } = {}) {
    this.#origin = serviceOrigin(baseUrl);
    if (typeof apiKey !== 'string' || !/^op_test_[a-f0-9]{64}$/.test(apiKey)) {
      throw new TypeError('A valid OnePay project test key is required.');
    }
    if (typeof fetch !== 'function') throw new TypeError('fetch must be a function.');
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
      throw new TypeError('timeoutMs must be a positive 32-bit integer.');
    }
    validateSitesToken(baseUrl, sitesToken);
    this.#sitesToken = sitesToken;
    this.#key = apiKey;
    this.#fetch = fetch;
    this.#timeout = timeoutMs;
  }

  // Never implicitly retry a write. A transport failure may follow a successful commit.
  async #request(path, body, idempotencyKey) {
    const signal = AbortSignal.timeout(this.#timeout);
    const bearer = 'Bearer ' + this.#key;
    const sitesBearer = this.#sitesToken && 'Bearer ' + this.#sitesToken;
    let response, payload;
    try {
      response = await this.#fetch(this.#origin + '/v1' + path, {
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
      // Reject echoed site credentials before exposing data, errors or request IDs.
      if (
        this.#sitesToken &&
        (JSON.stringify(payload).includes(this.#sitesToken) ||
          response.headers.get('x-request-id')?.includes(this.#sitesToken))
      ) {
        throw Error();
      }
    } catch {
      if (signal.aborted) throw new OnePayError(0, 'timeout', 'OnePay request timed out.');
      if (!response) throw new OnePayError(0, 'network_error', 'OnePay connection failed.');
      throw new OnePayError(response.status, 'invalid_response', 'Invalid OnePay response.');
    }
    if (!response.ok) {
      const requestId = payload?.requestId ?? response.headers.get('x-request-id');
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
  }

  async project() {
    return this.#request('/project');
  }

  async balance(customerId) {
    return this.#request('/customers/' + identifier('customerId', customerId) + '/balance');
  }

  async createCheckout({ customerId, channel, idempotencyKey }) {
    if (channel !== 'alipay' && channel !== 'creem') throw new TypeError('Invalid channel.');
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
