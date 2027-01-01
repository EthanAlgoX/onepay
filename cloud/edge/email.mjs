// Independent merchant accounts. An email is an unverified login name, never
// proof of mailbox ownership, operator status or identity on another provider.
import { timingSafeEqual } from 'node:crypto';

const utf8 = new TextEncoder();
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const digest = async (value) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(value))));
const lifetime = 12 * 60 * 60;
const sessionCookie = '__Host-onepay-merchant';
const localCookie = 'onepay-merchant-dev';
const loopback = (host) => /^(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/.test(host || '');
const rounds = 600000;
const workerLimit = 100000;
class AccountError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function fail(status, code, message) {
  throw new AccountError(status, code, message);
}
const denied = () => fail(401, 'invalid_credentials', '邮箱或密码不正确。');
const invalid = () => fail(400, 'invalid_request', '请检查登录信息。');

async function readBody(request) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    fail(415, 'invalid_content_type', '请提交 JSON 数据。');
  const reader = request.body?.getReader();
  if (!reader) invalid();
  const decoder = new TextDecoder();
  let size = 0,
    raw = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) {
      await reader.cancel();
      fail(413, 'payload_too_large', '请求过大。');
    }
    raw += decoder.decode(value, { stream: true });
  }
  let result;
  try {
    result = JSON.parse(raw + decoder.decode());
  } catch {
    invalid();
  }
  if (!result || typeof result !== 'object' || Array.isArray(result)) invalid();
  return result;
}

function credentials(data, signup) {
  if (Object.keys(data).some((k) => k !== 'email' && k !== 'password')) invalid();
  const { password } = data;
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  const [local, domain, extra] = email.split('@');
  if (
    email.length > 254 ||
    !local ||
    !domain ||
    extra !== undefined ||
    !/^[a-z0-9_+.%'-]{1,64}$/.test(local) ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !domain.includes('.') ||
    !domain.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  ) {
    if (!signup) denied();
    fail(400, 'invalid_email', '请输入有效的邮箱地址。');
  }
  if (
    typeof password !== 'string' ||
    !password.isWellFormed() ||
    [...password].length < 15 ||
    [...password].length > 128 ||
    new Set(password.trim()).size < 2 ||
    password.toLowerCase() === email
  ) {
    if (!signup) denied();
    fail(400, 'invalid_password', '密码需为 15 至 128 个字符，避免重复字符或使用邮箱地址。');
  }
  return { email, password };
}

// All isolates share this quota. Charge before doing expensive password work.
// Use only the infrastructure-provided address, never an X-Forwarded-For list.
async function charge(db, subject, limit, minutes, now) {
  const bucket = await digest('onepay/rate/' + subject);
  const hit = await db
    .prepare(
      'INSERT INTO merchant_attempts(bucket,hits,expires) VALUES(?,1,?) ' +
        'ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN expires<=? THEN 1 ELSE hits+1 END, ' +
        'expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING hits',
    )
    .bind(bucket, now + minutes * 60000, now, now)
    .first();
  if (!hit || hit.hits > limit) fail(429, 'too_many_attempts', '尝试次数过多，请稍后重试。');
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: utf8.encode(salt),
      iterations,
    },
    key,
    256,
  );
  return hex(new Uint8Array(bits));
}

async function verifier(password, salt, stored) {
  if (stored !== undefined && stored !== rounds && stored !== workerLimit)
    throw Error('Unknown work factor');
  try {
    return { rounds: stored ?? rounds, value: await derive(password, salt, stored ?? rounds) };
  } catch (error) {
    // Some hosted Workers impose a lower Web Crypto iteration ceiling.
    // Only handle that explicit runtime limit. Never downgrade a stored verifier.
    if (stored !== undefined || !/iteration counts above 100000 are not supported/i.test(error.message))
      throw error;
    return { rounds: workerLimit, value: await derive(password, salt, workerLimit) };
  }
}

function sessionToken(request) {
  const local = request.url
    ? loopback(new URL(request.url).host)
    : loopback(request.headers.get('host'));
  const cookie = request.headers.get('cookie') || '';
  const values = cookie
    .split(';')
    .map((v) => v.trim())
    .filter((v) => v.startsWith(sessionCookie + '=') || (local && v.startsWith(localCookie + '=')));
  if (values.length !== 1) return null;
  const token = values[0].slice(values[0].indexOf('=') + 1);
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

function cookie(url, token) {
  const dev = url.protocol === 'http:' && loopback(url.host);
  return (
    (dev ? localCookie : sessionCookie) +
    '=' +
    token +
    '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
    (token ? lifetime : 0) +
    (dev ? '' : '; Secure')
  );
}

export async function emailUser(request, db) {
  const token = sessionToken(request);
  if (!token) return null;
  const row = await db
    .prepare(
      'SELECT a.id,a.email FROM merchant_sessions s JOIN merchant_accounts a ON a.id=s.account WHERE s.digest=? AND s.expires>?',
    )
    .bind(await digest(token), Date.now())
    .first();
  return row ? { userId: row.id, email: row.email } : null;
}

export async function emailRoute(request, db) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  const reply = (data, status = 200) => Response.json(data, { status, headers });
  try {
    const url = new URL(request.url);
    if (request.method !== 'POST') fail(405, 'method_not_allowed', '请使用 POST 请求。');
    if (!['/account/signup', '/account/login', '/account/logout'].includes(url.pathname))
      fail(404, 'not_found', '未找到该接口。');
    if (url.search) invalid();
    if (
      request.headers.get('origin') !== url.origin ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url.host)))
    )
      fail(403, 'invalid_origin', '请在本站操作。');
    const data = await readBody(request);
    const prior = sessionToken(request);
    if (url.pathname === '/account/logout') {
      if (Object.keys(data).length) invalid();
      if (prior)
        await db
          .prepare('DELETE FROM merchant_sessions WHERE digest=?')
          .bind(await digest(prior))
          .run();
      headers.set('Set-Cookie', cookie(url, ''));
      return reply({ data: { signedOut: true } });
    }
    const signup = url.pathname === '/account/signup';
    const now = Date.now();
    const ip = request.headers.get('cf-connecting-ip');
    await charge(db, 'ip:' + (ip || 'shared'), ip ? 30 : 100, 1, now);
    const { email, password } = credentials(data, signup);
    if (signup) await charge(db, 'signup:' + (ip || 'shared'), ip ? 10 : 50, 10, now);
    else await charge(db, 'login:' + email, 8, 5, now);
    await db.prepare('DELETE FROM merchant_attempts WHERE expires<=?').bind(now).run();
    const account = signup
      ? null
      : await db
          .prepare('SELECT id,salt,rounds,verifier FROM merchant_accounts WHERE email=?')
          .bind(email)
          .first();
    const salt = account?.salt ?? random(16);
    const result = await verifier(password, salt, account?.rounds);
    if (!signup) {
      const match = timingSafeEqual(
        utf8.encode(result.value),
        utf8.encode(account?.verifier ?? '0'.repeat(64)),
      );
      if (!match || !account) denied();
    }
    const userId = account?.id ?? 'em_' + random(16);
    const token = random(32);
    const ops = [];
    if (signup)
      ops.push(
        db
          .prepare(
            'INSERT INTO merchant_accounts(id,email,salt,rounds,verifier,created) VALUES(?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING',
          )
          .bind(userId, email, salt, result.rounds, result.value, now),
      );
    // Issue only against this exact account ID. A duplicate registration cannot
    // create a session for the existing account, or revoke a prior good session.
    ops.push(
      db
        .prepare(
          'INSERT INTO merchant_sessions(digest,account,expires) SELECT ?,id,? FROM merchant_accounts WHERE id=? AND email=?',
        )
        .bind(await digest(token), now + lifetime * 1000, userId, email),
    );
    if (prior)
      ops.push(
        db
          .prepare(
            'DELETE FROM merchant_sessions WHERE digest=? AND EXISTS (SELECT 1 FROM merchant_accounts WHERE id=?)',
          )
          .bind(await digest(prior), userId),
      );
    ops.push(db.prepare('DELETE FROM merchant_sessions WHERE expires<=?').bind(now));
    ops.push(
      db
        .prepare(
          'DELETE FROM merchant_sessions WHERE rowid IN (SELECT rowid FROM merchant_sessions WHERE account=? ORDER BY rowid DESC LIMIT -1 OFFSET 8)',
        )
        .bind(userId),
    );
    const written = await db.batch(ops);
    if (signup && !written[0].meta.changes)
      fail(409, 'registration_conflict', '无法注册该邮箱，请尝试登录或更换邮箱。');
    if (!written[signup ? 1 : 0].meta.changes) denied();
    headers.set('Set-Cookie', cookie(url, token));
    return reply({ data: { userId, email } });
  } catch (error) {
    if (error instanceof AccountError)
      return reply({ error: { code: error.code, message: error.message } }, error.status);
    return reply({ error: { code: 'unavailable', message: '账号服务暂不可用，请稍后重试。' } }, 503);
  }
}
