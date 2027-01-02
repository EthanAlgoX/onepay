import { paymentProfile, routeEnvironment } from './runtime.mjs';
import { isIP } from 'node:net';
import { createFeeCheckout } from './fee-checkout.mjs';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ApiError, check, fail, fields, openLedger } from './ledger.mjs';
import { checkoutPage, errorPage, landingPage } from './pages.mjs';

import { createMerchantSetup } from './merchant-setup.mjs';
import { createFees } from './fees.mjs';
import { createDirect } from './direct.mjs';
import { createPortal } from './portal.mjs';

export const version = '0.8.0';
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
    if (get && path === '/v1/settlements') return ledger.statements.report(p);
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

// Credit packs, merchant-direct orders and operator plans use independent credentials.
export function createCloud(options) {
  const origin = serviceOrigin(options.origin);
  const publicURL = new URL(origin);
  const paymentEnvironment = paymentProfile(options);
  const ledger = openLedger({ ...options, origin, paymentEnvironment });
  let portal, direct;
  try {
    const staticMerchants = options.merchants ?? [];
    if (!Array.isArray(staticMerchants)) throw Error('Invalid direct merchant settings');
    const platformSecrets = [
      options.billing?.apiKey,
      options.billing?.webhookSecret,
      options.feeTest?.apiKey,
    ].filter(Boolean);
    if (new Set(platformSecrets).size !== platformSecrets.length)
      throw Error('Use dedicated credentials for merchant fees and platform plans');
    const setup = createMerchantSetup(ledger, {
      feeTest: options.feeTest,
      vaultKey: options.vaultKey,
      fetchImpl: options.directFetch,
      now: options.now,
      staticMerchants,
      billing: options.billing,
    });
    const fees = createFees(ledger, { now: options.now });
    // Rebuild the registry under the same SQLite write lock as the approval or
    // key rotation. Never publish an in-memory view of uncommitted credentials.
    function buildDirect() {
      const merchants = [...staticMerchants, ...setup.bindings()];
      const credentials = new Set(platformSecrets);
      for (const merchant of merchants) {
        for (const secret of [merchant?.key, merchant?.apiKey, merchant?.webhookSecret].filter(
          Boolean,
        )) {
          if (credentials.has(secret))
            throw Error('Use distinct credentials for each merchant and platform plan');
          credentials.add(secret);
        }
      }
      return createDirect(ledger, {
        activate: (fn) => fn(),
        fees,
        origin,
        merchants,
        allowLive: options.allowDirectLive === true,
        fetchImpl: options.directFetch,
        now: options.now,
      });
    }

    function reconfigure(mutate) {
      const { result, staged } = ledger.transact(() => ({ result: mutate(), staged: buildDirect() }));
      direct = staged;
      return result;
    }
    ledger.transact(() => {
      direct = buildDirect();
      const feeCheckout = createFeeCheckout(ledger, {
        fees,
        origin,
        config: options.feeTest,
        fetchImpl: options.feeFetch,
        now: options.now,
      });
      portal = createPortal(ledger, {
        ...options,
        origin,
        setup,
        fees,
        reconfigure,
        feeCheckout,
        get direct() {
          return direct;
        },
      });
    });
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
        const scope = routeEnvironment(url.pathname, paymentEnvironment, options.billing?.mode);
        res.setHeader('X-OnePay-Environment', scope);
        const expected = req.headers['x-onepay-environment'];
        if (expected !== undefined && expected !== scope)
          fail(
            409,
            'environment_mismatch',
            'The requested payment environment does not match this deployment.',
          );
        if (req.method === 'GET' && url.pathname === '/healthz')
          return json(200, {
            ok: true,
            version,
            mode: paymentEnvironment,
            planMode: options.billing?.mode ?? 'mock',
          });
        if (isLocal(publicURL.hostname) && req.headers.host !== publicURL.host)
          fail(403, 'invalid_host', 'Use the configured service origin');
        // Only the private beta network terminates at a proxy which overwrites
        // X-Forwarded-For with one address. Ordinary deployments ignore it.
        const via = req.headers['x-forwarded-for'];
        const address =
          options.betaProxy === true && typeof via === 'string' && isIP(via)
            ? via
            : req.socket.remoteAddress;
        const now = Date.now();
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
          return await portal.handle({ req, res, url, read, html, address });
        }
        if (req.method === 'GET' && url.pathname === '/direct/return')
          return html(
            200,
            '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OnePay · 订单查询</title><main style="max-width:34rem;font:17px/1.7 system-ui;margin:12vh auto;padding:24px"><h1>请返回原应用查询订单</h1><p>此页不确认付款，也不会发放额度。请在原应用核对收款结果，避免重复支付。</p></main></html>',
          );
        const hook = url.pathname.match(/^\/webhooks\/direct\/(prj_(?:default|[0-9a-f]{32}))$/);
        if (req.method === 'POST' && hook) {
          check(!url.search, 'Query parameters are not supported');
          const raw = await read(req, 'application/json', true);
          await direct.webhook(hook[1], raw, req.headers['creem-signature']);
          return json(200, { received: true });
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
        if (url.pathname.startsWith('/v1/direct/')) {
          const events = req.method === 'GET' && url.pathname === '/v1/direct/events';
          check(
            !url.search || (events && url.searchParams.size === 1 && url.searchParams.has('after')),
            'Query parameters are not supported',
          );
          const result = await direct.request(
            bearer,
            req.method,
            url.pathname,
            data,
            req.headers['idempotency-key'],
            url.searchParams.get('after') ?? '0',
          );
          return json(200, { data: result });
        }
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
  let ticking, timer;
  server.on('listening', () => {
    timer = setInterval(() => {
      if (ticking) return;
      ticking = direct
        .drain()
        .catch(() => console.error('OnePay receipt recovery unavailable'))
        .finally(() => {
          ticking = undefined;
        });
    }, 15000);
    timer.unref();
  });
  server.on('close', () => {
    clearInterval(timer);
    void Promise.allSettled([portal.stop(), ticking]).then(() => ledger.close());
  });
  return server;
}
