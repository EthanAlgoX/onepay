// A generated, single-process Node demo. No provider settings, network
// transports or caller-supplied prices participate in billing.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { framework, offer, route } from './config.mjs';
import { run } from './lib/ledger.mjs';

const hono = framework === 'hono';
const limit = 1024 * 1024;
const hash = (value) => createHash('sha256').update(value).digest('hex');
const json = (value, status = 200) => ({
  status,
  type: 'application/json',
  body: JSON.stringify(value),
});
class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function context(input, headers) {
  const raw = hono ? input.req.raw : input;
  const header = (name) => (hono ? raw.headers.get(name) : raw.headers[name]);
  const host = header('host') ?? (hono ? new URL(raw.url).host : '');
  const origin = header('origin');
  const address = (hono ? input.env?.incoming : raw)?.socket?.remoteAddress;
  if (
    !/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(host) ||
    (address && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)) ||
    (origin != null && !['http://' + host, 'https://' + host].includes(origin)) ||
    (raw.method === 'POST' && header('sec-fetch-site') === 'cross-site')
  )
    throw new Problem(403, '此模拟副本仅允许本机同源访问。');
  const env = process.env;
  if (
    env.ONEPAY_CLOUD_KEY ||
    env.ONEPAY_CLOUD_URL ||
    env.ONEPAY_SITES_TOKEN ||
    env.ONEPAY_LOCAL_KEY ||
    env.ONEPAY_ALLOW_SANDBOX === '1'
  )
    throw new Problem(503, '此副本锁定本地模拟，请移除云端、本机同步和沙箱配置。');
  const name = 'op_guest_' + hash(host + '|' + route).slice(0, 16);
  let guest = (header('cookie') || '')
    .split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(name + '='))
    ?.slice(name.length + 1);
  if (!guest || !/^[a-f0-9]{64}$/.test(guest)) {
    guest = randomBytes(32).toString('hex');
    headers['Set-Cookie'] = name + '=' + guest + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800';
  }
  return { input, raw, header, headers, session: JSON.stringify([route, 'browser', guest]) };
}

function endpoint(handle) {
  return async (input, res) => {
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    let result;
    try {
      result = await handle(context(input, headers));
    } catch (error) {
      // Never expose application exceptions, request bodies or ledger diagnostics.
      result =
        error instanceof Problem
          ? json({ error: error.message }, error.status)
          : json({ error: '请求未完成，请检查参数、任务编号及订单状态。' }, 400);
    }
    const { body, status, type } = result;
    headers['Content-Type'] = type + '; charset=utf-8';
    if (hono) return new Response(body, { status, headers });
    for (const [key, value] of Object.entries(headers)) {
      if (key === 'Set-Cookie') res.append(key, value);
      else res.setHeader(key, value);
    }
    res.status(status).end(body);
  };
}

// Bound the read even for chunked requests. Do not drain the original Hono
// Request because business handlers can call c.req.json() after the gate.
async function readBody({ raw, header, input }, max) {
  const type = (header('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type && !['application/json', 'text/plain'].includes(type))
    throw new Problem(415, '只支持 JSON 或文本请求。');
  const tooLarge = new Problem(413, '请求体过大。');
  if (Number(header('content-length')) > max) throw tooLarge;
  let bytes;
  if (!hono && raw.body !== undefined) {
    // Reuse express.json() or express.text() if already installed.
    bytes = Buffer.from(type === 'application/json' ? JSON.stringify(raw.body) : raw.body);
  } else if (hono && raw.bodyUsed) {
    bytes = Buffer.from(await input.req.arrayBuffer());
  } else {
    // Cancelling just one tee branch can wait on the unconsumed original.
    const stream = hono
      ? raw.clone().body?.values({ preventCancel: true })
      : raw.iterator({ destroyOnReturn: false });
    const chunks = [];
    let size = 0;
    for await (const chunk of stream || []) {
      size += chunk.length;
      if (size > max) throw tooLarge;
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
  }
  if (bytes.length > max) throw tooLarge;
  const value =
    type === 'application/json' && bytes.length ? JSON.parse(bytes.toString()) : bytes.toString();
  if (!hono && raw.body === undefined && bytes.length) raw.body = value;
  return { type, bytes, value };
}

async function billing(ctx) {
  const { session, raw } = ctx;
  let state = await run(session, 'apply', { offer }, 'mock');
  if (raw.method === 'POST') {
    const { type, value } = await readBody(ctx, 4096);
    if (type !== 'application/json') throw new Problem(415, '请提交 JSON。');
    const { action, id, channel, taskId } = value;
    if (!['checkout', 'pay', 'cancel', 'refund'].includes(action))
      throw new Problem(400, '操作不可用。');
    state = await run(session, action, { id, channel, taskId }, 'mock');
  }
  const { free, alipay, creem, orders } = state;
  return json({ route, offer, free, alipay, creem, orders: orders.slice(0, 50) });
}

export function mount(app) {
  const page = readFileSync(new URL('./checkout.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('./bridge.js', import.meta.url), 'utf8');
  app.get(
    '/onepay',
    endpoint(({ headers }) => {
      headers['X-Frame-Options'] = 'SAMEORIGIN';
      headers['Content-Security-Policy'] =
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";
      return { status: 200, type: 'text/html', body: page };
    }),
  );
  app.get(
    '/onepay/bridge.js',
    endpoint(() => ({ status: 200, type: 'text/javascript', body: script })),
  );
  app.get('/api/onepay', endpoint(billing));
  app.post('/api/onepay', endpoint(billing));
}

// Only generated handlers with res.json() / res.status(n).json() reach this
// adapter. Buffer the response until the ledger confirms the debit.
async function capture(handler, input) {
  if (hono) return handler(input);
  let status = 200,
    response;
  const sink = {
    status(code) {
      status = code;
      return sink;
    },
    json(data) {
      if (response) throw Error();
      response = Response.json(data, { status });
      return sink;
    },
  };
  await handler(input, sink);
  return response;
}

export function guard(handler) {
  return endpoint(async (ctx) => {
    const { session, header, headers, input, raw } = ctx;
    const id = header('idempotency-key') ?? header('x-onepay-task-id') ?? randomUUID();
    if (!/^[\w.:-]{1,128}$/.test(id)) throw new Problem(400, '任务编号无效。');
    const { type, bytes } = await readBody(ctx, limit);
    const topic = hash(JSON.stringify([raw.url, type, hash(bytes)]));
    headers['X-OnePay-Task-Id'] = id;
    let failed;
    const deliver = async () => {
      let response;
      try {
        response = await capture(handler, input);
      } catch {
        throw new Problem(502, '原应用执行失败，未扣次。');
      }
      const media = response?.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (!['application/json', 'text/plain'].includes(media))
        throw new Problem(422, '业务响应不是 JSON 或文本，未扣次。');
      const body = await response.text();
      if (!body.trim() || Buffer.byteLength(body) > limit)
        throw new Problem(422, '业务结果为空或超过 1 MiB，未扣次。');
      const result = { status: response.status, type: media, body };
      if (!response.ok) {
        failed = result;
        throw Error();
      }
      if (media === 'application/json') {
        const data = JSON.parse(body);
        if (data == null || data.error || data.success === false || data.ok === false)
          throw new Problem(422, '业务返回错误，未扣次。');
      }
      return JSON.stringify(result);
    };
    await run(session, 'apply', { offer }, 'mock');
    let state;
    try {
      state = await run(session, 'generate', { id, topic, deliver }, 'mock');
    } catch (error) {
      if (failed) return failed;
      throw error;
    }
    headers['X-OnePay-Remaining'] = String(state.free + state.alipay + state.creem);
    if (state.blocked)
      return json(
        { error: '次数用完，请先购买次数包。', code: 'ONEPAY_REQUIRED', taskId: id, payUrl: '/onepay' },
        402,
      );
    return JSON.parse(state.result.result);
  });
}
