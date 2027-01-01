import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ApiError, check, fail, fields, openLedger } from './ledger.mjs';
import { checkoutPage, errorPage, landingPage } from './pages.mjs';

import { createPortal } from './portal.mjs';

export const version = '0.5.1';
const isLocal = (host) => ['localhost', '127.0.0.1', '[::1]'].includes(host);
export function serviceOrigin(input) {
  const url = new URL(input);
  if (
    !/^https?:\/\/[^/?#@\s\\]+\/?$/.test(input) ||
    (url.protocol !== 'https:' && !isLocal(url.hostname))
  )
    throw Error('Set ONEPAY_PUBLIC_URL to an HTTPS origin, or HTTP on loopback');
  return url.origin;
}
async function read(req, mime, asBytes = false) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== mime)
    fail(415, 'content_type', 'Expected ' + mime);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > (asBytes ? 262144 : 16384)) fail(413, 'payload_too_large', 'Request body too large');
    chunks.push(chunk);
  }
  if (asBytes) return Buffer.concat(chunks);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (mime === 'application/json') {
    try {
      return JSON.parse(raw);
    } catch {
      fail(400, 'invalid_json', 'Invalid JSON body');
    }
  }
  const params = new URLSearchParams(raw);
  const form = Object.fromEntries(params);
  check(Object.keys(form).length === params.size, 'Duplicate form fields');
  return form;
}
function route(ledger, method, url, bearer, data, key) {
  const path = url.pathname;
  const post = method === 'POST',
    get = method === 'GET';
  if (!get && !post) fail(405, 'method_not_allowed', 'Use GET or POST');
  if (path !== '/v1/orders' || !get) check(!url.search, 'Query parameters are not supported');
  if (path.startsWith('/v1/admin/')) {
    ledger.authenticate(bearer, true);
    if (post && path === '/v1/admin/projects') return ledger.provision(data);
    const op = path.match(/^\/v1\/admin\/projects\/(prj_[a-z0-9]+)\/(rotate|status)$/);
    if (post && op) {
      if (op[2] === 'rotate') {
        fields(data, []);
        return ledger.rotate(op[1]);
      }
      fields(data, ['enabled']);
      return ledger.enable(op[1], data.enabled);
    }
    fail(404, 'not_found', 'Admin endpoint not found');
  }
  const p = ledger.authenticate(bearer);
  ledger.sweep(p);
  return ledger.transact(() => {
    if (get && path === '/v1/project') return p;
    const customer = path.match(/^\/v1\/customers\/([^/]+)\/balance$/);
    if (get && customer) return ledger.balance(p, customer[1]);
    if (post && path === '/v1/checkouts') return ledger.checkout(p, data, key);
    if (get && path === '/v1/orders') {
      const query = Object.fromEntries(url.searchParams);
      check(url.searchParams.size === Object.keys(query).length, 'Duplicate query parameters');
      return ledger.listOrders(p, query);
    }
    const order = path.match(/^\/v1\/orders\/([^/]+)(\/refund)?$/);
    if (get && order && !order[2]) return ledger.order(p, order[1]);
    if (post && order?.[2]) {
      fields(data, []);
      return ledger.refund(p, order[1]);
    }
    if (post && path === '/v1/reservations') return ledger.reserve(p, data);
    const hold = path.match(/^\/v1\/reservations\/([^/]+)(?:\/(commit|release))?$/);
    if (hold && ((post && hold[2]) || (get && !hold[2]))) {
      if (post) fields(data, []);
      return ledger.settle(p, hold[1], hold[2]);
    }
    fail(404, 'not_found', 'Endpoint not found');
  });
}

// Project orders always use the simulator. Only developer plans can use Creem.
export function createCloud(options) {
  const origin = serviceOrigin(options.origin);
  const publicURL = new URL(origin);
  const ledger = openLedger({ ...options, origin });
  let portal;
  try {
    portal = createPortal(ledger, { ...options, origin });
  } catch (error) {
    ledger.close();
    throw error;
  }
  const counters = new Map();
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 16384 },
    async (req, res) => {
      const requestId = randomUUID();
      const send = (code, type, body) => {
        res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' });
        res.end(body);
      };
      const json = (code, obj) => send(code, 'application/json', JSON.stringify(obj));
      const html = (status, body) => send(status, 'text/html', body);
      res.setHeader('X-Request-Id', requestId);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'strict-origin');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      );
      let browser = false;
      try {
        check(
          req.url.startsWith('/') && !req.url.startsWith('//') && !req.url.includes('\\'),
          'Invalid URL',
        );
        const url = new URL(req.url, origin);
        check(url.origin === origin, 'Invalid URL');
        if (req.method === 'GET' && url.pathname === '/healthz')
          return json(200, {
            ok: true,
            version,
            mode: 'test',
            planMode: options.billing?.mode ?? 'mock',
          });
        if (isLocal(publicURL.hostname) && req.headers.host !== publicURL.host)
          fail(403, 'invalid_host', 'Use the configured service origin');
        const now = Date.now(),
          address = req.socket.remoteAddress;
        if (counters.size > 4096) for (const [k, v] of counters) if (v.until < now) counters.delete(k);
        const limit = options.requestsPerMinute ?? 600;
        let count = counters.get(address);
        if (!count || count.until <= now) {
          count = { until: now + 60000, n: 0 };
          counters.set(address, count);
        }
        if (++count.n > limit) {
          res.setHeader('Retry-After', String(Math.ceil((count.until - now) / 1000)));
          fail(429, 'rate_limited', 'Too many requests');
        }
        if (req.method === 'GET' && url.pathname === '/') return html(200, landingPage());
        if (req.method === 'GET' && url.pathname === '/openapi.json')
          return send(200, 'application/json', readFileSync(new URL('./openapi.json', import.meta.url)));
        if (req.method === 'GET' && url.pathname === '/favicon.ico') return send(204, 'text/plain', '');
        if (url.pathname === '/portal' || url.pathname.startsWith('/portal/')) {
          browser = true;
          return await portal.handle({ req, res, url, read, html });
        }
        if (req.method === 'POST' && url.pathname === '/webhooks/creem') {
          const raw = await read(req, 'application/json', true);
          await portal.webhook(raw, req.headers['creem-signature']);
          return json(200, { received: true });
        }
        const checkout = url.pathname.match(/^\/checkout\/([^/]+)$/);
        if (checkout) {
          browser = true;
          if (req.method === 'GET') return html(200, checkoutPage(ledger.page(checkout[1])));
          if (req.method !== 'POST') fail(405, 'method_not_allowed', 'Use GET or POST');
          if (req.headers.origin !== origin) fail(403, 'invalid_origin', 'Checkout origin mismatch');
          const form = await read(req, 'application/x-www-form-urlencoded');
          fields(form, ['action', 'nonce']);
          check(
            typeof form.action === 'string' && typeof form.nonce === 'string',
            'Missing action or nonce',
          );
          ledger.transact(() => ledger.page(checkout[1], form.action, form.nonce));
          res.writeHead(303, { Location: url.pathname });
          return res.end();
        }
        if (!url.pathname.startsWith('/v1/')) fail(404, 'not_found', 'Unknown endpoint');
        if (req.headers.origin) fail(403, 'server_only', 'The developer API is server-to-server only');
        const bearer = req.headers.authorization?.match(/^Bearer ([a-zA-Z0-9_]+)$/)?.[1];
        const data = req.method === 'POST' ? await read(req, 'application/json') : undefined;
        const result = route(ledger, req.method, url, bearer, data, req.headers['idempotency-key']);
        return json(200, { data: result });
      } catch (e) {
        const fault = e instanceof ApiError ? e : new ApiError(500, 'internal_error', 'Request failed');
        if (fault.status === 500) console.error('OnePay internal error', requestId);
        if (browser) return html(fault.status, errorPage(fault.message));
        return json(fault.status, { error: { code: fault.code, message: fault.message }, requestId });
      }
    },
  );
  server.on('listening', portal.start);
  server.on('close', () => portal.stop().then(() => ledger.close()));
  return server;
}
