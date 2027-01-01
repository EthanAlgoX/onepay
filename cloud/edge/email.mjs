// Email accounts and hosted identities remain separate, including after mailbox verification.
import { timingSafeEqual } from 'node:crypto';
import {
  utf8,
  random,
  digest,
  lifetime,
  loopback,
  AccountError,
  fail,
  denied,
  invalid,
  readBody,
  credentials,
  charge,
  verifier,
  sessionToken,
  cookie,
} from './account-common.mjs';
import { invitation } from './referrals.mjs';
import { securityAction, securityRoutes } from './account-security.mjs';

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

export async function emailRoute(request, db, config = {}) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  const reply = (data, status = 200) => Response.json(data, { status, headers });
  try {
    const url = new URL(request.url);
    if (request.method !== 'POST') fail(405, 'method_not_allowed', '请使用 POST 请求。');
    if (
      !['/account/signup', '/account/login', '/account/logout', ...securityRoutes].includes(url.pathname)
    )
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
    if (securityRoutes.includes(url.pathname)) {
      const result = await securityAction(
        request,
        db,
        url.pathname.slice('/account/'.length),
        data,
        config,
      );
      // Recovery is authorized by a code. This browser may be signed in as
      // someone else. The reset transaction already revokes the target's sessions.
      if (result.signedOut && url.pathname !== '/account/reset')
        headers.set('Set-Cookie', cookie(url, ''));
      return reply({ data: result });
    }
    const signup = url.pathname === '/account/signup';
    const now = Date.now();
    const ip = request.headers.get('cf-connecting-ip');
    await charge(db, 'ip:' + (ip || 'shared'), ip ? 30 : 100, 1, now);
    const { referralCode, ...login } = data;
    if (!signup && referralCode !== undefined) invalid();
    const { email, password } = credentials(login, signup);
    if (signup) await charge(db, 'signup:' + (ip || 'shared'), ip ? 10 : 50, 10, now);
    else await charge(db, 'login:' + email, 8, 5, now);
    await db.prepare('DELETE FROM merchant_attempts WHERE expires<=?').bind(now).run();
    const account = signup
      ? null
      : await db
          .prepare('SELECT id,salt,rounds,verifier,epoch FROM merchant_accounts WHERE email=?')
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
          'INSERT INTO merchant_sessions(digest,account,expires) SELECT ?,id,? FROM merchant_accounts WHERE id=? AND email=? AND epoch=? AND verifier=?',
        )
        .bind(
          await digest(token),
          now + lifetime * 1000,
          userId,
          email,
          account?.epoch ?? '',
          result.value,
        ),
    );
    if (signup && referralCode !== undefined) {
      ops.push(
        await invitation(db, referralCode, userId, await emailUser(request, db), config.hostedId, now),
      );
    }
    if (prior)
      ops.push(
        db
          .prepare(
            'DELETE FROM merchant_sessions WHERE digest=? AND EXISTS (SELECT 1 FROM merchant_sessions WHERE digest=?)',
          )
          .bind(await digest(prior), await digest(token)),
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
