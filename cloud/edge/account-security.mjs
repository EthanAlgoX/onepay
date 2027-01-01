// Account actions for independent email merchants only. A hosted-site identity
// never authorizes changes here. Unverified addresses cannot receive resets.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import {
  utf8,
  random,
  digest,
  fail,
  invalid,
  emailName,
  credentials,
  charge,
  verifier,
  sessionToken,
} from './account-common.mjs';
import { mailEnabled, sendCode } from './mail.mjs';

const routes = {
  options: [],
  security: [],
  'recovery-code': ['password'],
  password: ['password', 'newPassword'],
  'logout-all': ['password'],
  'verify-request': ['password'],
  'verify-confirm': ['code'],
  'reset-request': ['email'],
  reset: ['email', 'code', 'newPassword'],
};
export const securityRoutes = Object.keys(routes).map((route) => '/account/' + route);
const badCode = () =>
  fail(400, 'invalid_code', '恢复码或验证码无效、已使用或已过期。请核对邮箱和代码。');
const expired = () => fail(401, 'session_expired', '登录状态已失效，请重新登录邮箱账号。');
const noMail = () => fail(409, 'mail_disabled', '本站尚未启用邮件服务，请使用已保存的恢复码。');
const offline = (id, code) => digest('onepay/recovery/' + id + '/' + code);
const equal = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  a.length === b.length &&
  timingSafeEqual(utf8.encode(a), utf8.encode(b));
const alive =
  'EXISTS (SELECT 1 FROM merchant_sessions WHERE account=merchant_accounts.id AND digest=? AND expires>?)';
const validProof =
  'EXISTS (SELECT 1 FROM merchant_challenges WHERE account=merchant_accounts.id AND slot=? AND proof=? AND sent=1 AND expires>?)';

async function currentAccount(db, request) {
  const raw = sessionToken(request);
  if (!raw) expired();
  const session = await digest(raw);
  const account = await db
    .prepare(
      'SELECT a.* FROM merchant_accounts a JOIN merchant_sessions s ON a.id=s.account WHERE s.digest=? AND s.expires>?',
    )
    .bind(session, Date.now())
    .first();
  if (!account) expired();
  return { ...account, session };
}

async function confirmPassword(db, account, password, now) {
  await charge(db, 'reauth:' + account.id, 8, 5, now);
  credentials({ email: account.email, password }, false);
  const candidate = await verifier(password, account.salt, account.rounds);
  if (!equal(candidate.value, account.verifier)) fail(403, 'wrong_password', '当前密码不正确。');
}

// The short email code is keyed with a deployment secret, and scoped to the
// purpose, account, credential generation and (for verification) login session.
function proof(config, account, purpose, nonce, code) {
  return createHmac('sha256', config.mailKey)
    .update(
      JSON.stringify([
        'onepay/email-code/v1',
        account.id,
        account.epoch,
        purpose,
        purpose === 'verify' ? account.session : null,
        nonce,
        code,
      ]),
    )
    .digest('hex');
}
async function deliver(db, config, account, purpose) {
  const code = String(randomInt(0, 100000000)).padStart(8, '0');
  const slot = purpose + '/' + account.id,
    nonce = random(16),
    now = Date.now();
  const check = purpose === 'verify' ? alive + ' AND verified IS NULL' : 'verified IS NOT NULL';
  const result = await db
    .prepare(
      `INSERT INTO merchant_challenges(slot,account,nonce,proof,sent,expires)
    SELECT ?,id,?,?,0,? FROM merchant_accounts WHERE id=? AND epoch=? AND ${check}
    ON CONFLICT(slot) DO UPDATE SET nonce=excluded.nonce,proof=excluded.proof,sent=0,expires=excluded.expires
    WHERE merchant_challenges.expires<=?`,
    )
    .bind(
      slot,
      nonce,
      proof(config, account, purpose, nonce, code),
      now + 900000,
      account.id,
      account.epoch,
      ...(purpose === 'verify' ? [account.session, now] : []),
      now + 840000,
    )
    .run();
  if (!result.meta.changes) fail(429, 'cooldown', '请等待 60 秒再试。');
  try {
    await sendCode(config, { email: account.email, code, purpose }, config.mailFetch);
    await db
      .prepare('UPDATE merchant_challenges SET sent=1 WHERE slot=? AND nonce=?')
      .bind(slot, nonce)
      .run();
  } catch {
    await db.prepare('DELETE FROM merchant_challenges WHERE slot=? AND nonce=?').bind(slot, nonce).run();
    fail(503, 'delivery_failed', '邮件发送失败，请稍后再试。');
  }
}
async function readProof(db, config, account, purpose, code) {
  if (!mailEnabled(config) || typeof code !== 'string' || !/^\d{8}$/.test(code)) badCode();
  const slot = purpose + '/' + account.id;
  const row = await db
    .prepare(
      'SELECT nonce,proof FROM merchant_challenges WHERE slot=? AND account=? AND sent=1 AND expires>?',
    )
    .bind(slot, account.id, Date.now())
    .first();
  if (!row || !equal(proof(config, account, purpose, row.nonce, code), row.proof)) badCode();
  return [slot, row.proof];
}
async function requestReset(db, config, email) {
  const account = await db
    .prepare('SELECT id,epoch,email FROM merchant_accounts WHERE email=? AND verified IS NOT NULL')
    .bind(email)
    .first();
  if (account) await deliver(db, config, account, 'reset');
}

// A single atomic D1 batch consumes the authorization, rotates the generation,
// and retires every old session and pending email code. The new random epoch
// also fences the cleanup if another request won the compare-and-swap.
async function transition(db, account, where, args, newPassword) {
  const epoch = random(24);
  const salt = random(16);
  const replacement = newPassword ? await verifier(newPassword, salt) : null;
  const set = replacement ? ', recovery=NULL,salt=?,rounds=?,verifier=?' : '';
  const now = Date.now();
  const cleanup = (table) =>
    db
      .prepare(
        `DELETE FROM ${table} WHERE account=? AND EXISTS (SELECT 1 FROM merchant_accounts WHERE id=? AND epoch=?)`,
      )
      .bind(account.id, account.id, epoch);
  const [write] = await db.batch([
    db
      .prepare(`UPDATE merchant_accounts SET epoch=?${set} WHERE id=? AND epoch=? AND ${where}`)
      .bind(
        epoch,
        ...(replacement ? [salt, replacement.rounds, replacement.value] : []),
        account.id,
        account.epoch,
        ...args(now),
      ),
    cleanup('merchant_sessions'),
    cleanup('merchant_challenges'),
  ]);
  if (!write.meta.changes) badCode();
  return { signedOut: true };
}
async function reset(db, config, data, now) {
  const { email } = credentials({ email: data.email, password: data.newPassword }, true);
  const code = typeof data.code === 'string' ? data.code.trim() : '';
  const recovery = /^op_recovery_[a-f0-9]{64}$/.test(code);
  if (!recovery && !/^\d{8}$/.test(code)) badCode();
  if (code === data.newPassword) invalid();
  await charge(db, (recovery ? 'recover:' : 'reset-check:') + email, 8, 15, now);
  const account = await db
    .prepare('SELECT id,epoch,recovery,verified FROM merchant_accounts WHERE email=?')
    .bind(email)
    .first();
  if (!account) badCode();
  if (recovery) {
    const token = await offline(account.id, code);
    if (!equal(token, account.recovery)) badCode();
    return transition(db, account, 'recovery=?', () => [token], data.newPassword);
  }
  if (!account.verified) badCode();
  const args = await readProof(db, config, account, 'reset', code);
  return transition(
    db,
    account,
    'verified IS NOT NULL AND ' + validProof,
    (time) => [...args, time],
    data.newPassword,
  );
}

export async function securityAction(request, db, action, data, config) {
  const keys = routes[action];
  if (Object.keys(data).length !== keys.length || keys.some((k) => !Object.hasOwn(data, k))) invalid();
  const enabled = mailEnabled(config);
  if (action === 'options') return { mailEnabled: enabled };
  const now = Date.now(),
    ip = request.headers.get('cf-connecting-ip');
  if (action !== 'security')
    await charge(db, 'account-action:' + (ip || 'shared'), ip ? 30 : 100, 1, now);
  if (action === 'reset') return reset(db, config, data, now);
  if (action === 'reset-request') {
    if (!enabled) noMail();
    const email = emailName(data.email);
    await charge(db, 'reset-mail:' + email, 4, 15, now);
    // Schedule for all requests, even unknown accounts. Never reveal mailbox
    // ownership or delivery status in the public response.
    const task = requestReset(db, config, email).catch(() => {});
    if (config.defer) config.defer(task);
    else await task;
    return { accepted: true };
  }
  const account = await currentAccount(db, request);
  if (action === 'security') {
    const row = await db
      .prepare('SELECT count(*) AS total FROM merchant_sessions WHERE account=? AND expires>?')
      .bind(account.id, now)
      .first();
    return {
      email: account.email,
      verified: !!account.verified,
      hasRecovery: !!account.recovery,
      sessions: row.total,
      mailEnabled: enabled,
    };
  }
  if (action === 'verify-confirm') {
    await charge(db, 'verify-check:' + account.id, 8, 15, now);
    const [slot, token] = await readProof(db, config, account, 'verify', data.code);
    const [result] = await db.batch([
      db
        .prepare(
          'UPDATE merchant_accounts SET verified=? WHERE id=? AND epoch=? AND verified IS NULL AND ' +
            alive +
            ' AND ' +
            validProof,
        )
        .bind(now, account.id, account.epoch, account.session, now, slot, token, now),
      db.prepare('DELETE FROM merchant_challenges WHERE slot=? AND proof=?').bind(slot, token),
    ]);
    if (!result.meta.changes) badCode();
    return { verified: true };
  }
  await confirmPassword(db, account, data.password, now);
  if (action === 'verify-request') {
    if (!enabled) noMail();
    if (account.verified) fail(409, 'already_verified', '邮箱已验证。');
    await charge(db, 'verify-mail:' + account.id, 4, 15, now);
    await deliver(db, config, account, 'verify');
    return { accepted: true };
  }
  if (action === 'recovery-code') {
    const code = 'op_recovery_' + random(32);
    const write = await db
      .prepare(
        'UPDATE merchant_accounts SET recovery=? WHERE id=? AND epoch=? AND recovery IS ? AND ' + alive,
      )
      .bind(
        await offline(account.id, code),
        account.id,
        account.epoch,
        account.recovery,
        account.session,
        Date.now(),
      )
      .run();
    if (!write.meta.changes) fail(409, 'changed', '登录状态或恢复码已变化，请刷新页面。');
    return { code };
  }
  if (action === 'password') {
    credentials({ email: account.email, password: data.newPassword }, true);
    if (data.password === data.newPassword) fail(400, 'same_password', '新密码必须与当前密码不同。');
  } else if (action !== 'logout-all') invalid();
  return transition(db, account, alive, (time) => [account.session, time], data.newPassword);
}
