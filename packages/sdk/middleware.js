// Server-only adapters for short, buffered POST tasks. The API can return the
// same reservation to multiple callers. Keep a claim through its expiry, even
// after settlement, so a delayed 'reserved' reply cannot execute a task twice.
import { OnePayError } from './index.js';

const claims = new Set();
const validId = (id) =>
  typeof id === 'string' &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(id) &&
  !/(?:op_(?:test|admin|direct|live|service|ops|invite|recovery|hook)|whsec|oplocal|creem_(?:test|live|claim))_[a-z0-9_-]{10,}/i.test(
    id,
  );
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

function failure(status, code) {
  return Response.json(
    { error: { code } },
    {
      status,
      headers: status === 405 ? { ...headers, Allow: 'POST' } : headers,
    },
  );
}

// Do not send successful output until commit has been confirmed. Only pass
// through the payload, status and canonical media type, never upstream headers.
async function buffer(response, expires) {
  if (!(response instanceof Response) || !response.ok || response.bodyUsed) throw Error();
  if (response.status === 204 || response.status === 205)
    return new Response(null, { status: response.status, headers });
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.body || (type !== 'application/json' && type !== 'text/plain')) throw Error();
  const reader = response.body.getReader();
  const parts = [];
  let size = 0;
  const timer = setTimeout(
    () => void reader.cancel().catch(() => {}),
    Math.max(0, expires - Date.now()),
  );
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1048576) {
        void reader.cancel().catch(() => {});
        throw Error();
      }
      if (value.byteLength) parts.push(value);
    }
  } finally {
    clearTimeout(timer);
  }
  if (Date.now() >= expires) throw Error();
  const body = new Blob(parts);
  if (type === 'application/json') JSON.parse(await body.text());
  return new Response(body, {
    status: response.status,
    headers: { ...headers, 'Content-Type': type + '; charset=utf-8' },
  });
}

function wrap({ client, identify, claim } = {}, run) {
  if (
    ![client?.reserve, client?.commit, client?.release, identify, run].every(
      (fn) => typeof fn === 'function',
    ) ||
    (claim !== undefined && typeof claim !== 'function')
  )
    throw new TypeError(
      'Provide a test billing client, identify and run callbacks, and optionally a claim callback.',
    );

  return async (req) => {
    if (req?.method !== 'POST') return failure(405, 'method_not_allowed');
    let task;
    try {
      const verified = await identify(req);
      if (!verified) return failure(401, 'unauthorized');
      const { customerId, taskId } = verified;
      if (!validId(customerId) || !validId(taskId)) return failure(400, 'invalid_task');
      task = Object.freeze({ customerId, taskId });
    } catch {
      return failure(500, 'identity_failed');
    }
    let hold;
    try {
      hold = await client.reserve(task);
    } catch (error) {
      if (error instanceof OnePayError && error.status === 402 && error.code === 'insufficient_credits')
        return failure(402, 'insufficient_credits');
      if (error instanceof OnePayError && error.status === 409) return failure(409, 'task_conflict');
      return failure(503, 'reservation_failed');
    }
    const matches = (receipt) =>
      receipt?.customerId === task.customerId && receipt.taskId === task.taskId;
    if (!matches(hold) || !validId(hold.id)) return failure(503, 'invalid_reservation');
    if (hold.status === 'committed') return failure(409, 'already_committed');
    if (hold.status === 'released' || hold.status === 'expired')
      return failure(409, 'reservation_closed');
    const { id, expiresAt } = hold;
    const expires = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
    const ttl = expires - Date.now();
    if (hold.status !== 'reserved' || !Number.isFinite(ttl) || ttl > 3660000)
      return failure(503, 'invalid_reservation');
    if (ttl <= 0) return failure(409, 'reservation_closed');
    if (claims.has(id)) return failure(409, 'task_claimed');
    claims.add(id);
    setTimeout(() => claims.delete(id), ttl).unref?.();
    if (claim) {
      // Another process may own this hold. Only the winner may settle it.
      try {
        if ((await claim({ ...task, reservationId: id, expiresAt })) !== true)
          return failure(409, 'task_claimed');
      } catch {
        return failure(503, 'claim_unknown');
      }
    }
    if (Date.now() >= expires) return failure(409, 'reservation_closed');
    let response;
    try {
      const result = await run(req, task);
      if (result instanceof Response && !result.ok) {
        void result.body?.cancel().catch(() => {});
        response = failure(
          result.status >= 400 && result.status < 600 ? result.status : 500,
          'task_failed',
        );
      } else {
        response = await buffer(result, expires);
      }
    } catch {
      response = failure(500, 'task_failed');
    }
    const commit = response.ok;
    try {
      const receipt = commit ? await client.commit(id) : await client.release(id);
      if (
        !matches(receipt) ||
        receipt.id !== id ||
        receipt.status !== (commit ? 'committed' : 'released')
      )
        throw Error();
      return response;
    } catch {
      // A timeout can follow a successful write. Never undo an uncertain
      // commit, leak the result, or run the business callback again.
      return failure(503, commit ? 'commit_unknown' : 'release_unknown');
    }
  };
}

export function billFetch(options, run) {
  return wrap(options, run);
}

export function billExpress(options, run) {
  const handle = wrap(options, run);
  return async function bill(req, res, next) {
    try {
      const result = await handle(req);
      const body = new Uint8Array(await result.arrayBuffer());
      res.statusCode = result.status;
      for (const [name, value] of result.headers) res.setHeader(name, value);
      res.end(body);
    } catch (error) {
      if (typeof next === 'function') return next(error);
      throw error;
    }
  };
}
