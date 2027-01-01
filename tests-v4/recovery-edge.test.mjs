// Real SQLite transactions, synthetic identities and an in-memory mail outbox only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { emailRoute, emailUser } from '../cloud/edge/email.mjs';

const origin = 'https://onepay.example.test';
const secret = () => randomBytes(24).toString('hex');

function fixture(t, mail = false, defer) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys=ON');
  sql.exec(readFileSync(new URL('../cloud/edge/email-schema.sql', import.meta.url), 'utf8'));
  const prepare = (statement, args = []) => ({
    bind: (...params) => prepare(statement, params),
    first: () => sql.prepare(statement).get(...args) ?? null,
    all: () => ({ results: sql.prepare(statement).all(...args) }),
    run: () => ({ meta: sql.prepare(statement).run(...args) }),
  });
  let beforeBatch;
  const db = {
    prepare,
    async batch(ops) {
      if (beforeBatch) {
        const pause = beforeBatch;
        beforeBatch = undefined;
        await pause();
      }
      sql.exec('BEGIN IMMEDIATE');
      try {
        const results = ops.map((op) => op.run());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const advance = (minutes) => {
    now += minutes * 60000;
  };
  const blocked = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('No network in account tests');
  });
  t.after(() => assert.equal(blocked.mock.callCount(), 0));
  const outbox = [];
  const provider = { fail: false, wait: undefined };
  const config = mail
    ? {
        mailKey: 're_' + randomBytes(16).toString('hex'),
        mailFrom: 'security@onepay.example',
        defer,
        mailFetch: async (_url, options) => {
          const message = JSON.parse(options.body);
          outbox.push({ to: message.to, code: message.text.match(/\b\d{8}\b/)?.[0] });
          if (provider.wait) await provider.wait();
          if (provider.fail) throw Error('hidden provider failure ' + config.mailKey);
          return Response.json({ id: randomUUID() });
        },
      }
    : undefined;
  async function call(action, data = {}, cookie = '', source = origin) {
    const response = await emailRoute(
      new Request(origin + '/account/' + action, {
        method: 'POST',
        headers: {
          origin: source,
          cookie,
          'content-type': 'application/json',
          'cf-connecting-ip': '192.0.2.20',
        },
        body: JSON.stringify(data),
      }),
      db,
      config,
    );
    assert.match(response.headers.get('cache-control') ?? '', /no-store/);
    const raw = await response.text();
    for (const value of [
      data.password,
      data.newPassword,
      data.code,
      config?.mailKey,
      'hidden provider failure',
    ]) {
      if (value) assert.ok(!raw.includes(value), 'credential or provider detail in response');
    }
    return {
      status: response.status,
      ok: response.ok,
      cookie: response.headers.get('set-cookie')?.split(';')[0],
      body: JSON.parse(raw),
    };
  }
  async function register(email = 'alice@example.test') {
    const password = secret();
    const signed = await call('signup', { email, password });
    const { userId } = success(signed);
    assert.ok(signed.cookie);
    return { email, password, userId, cookie: signed.cookie };
  }
  const user = (cookie) => emailUser(new Request(origin, { headers: { cookie } }), db);
  const security = async (cookie) => success(await call('security', {}, cookie));
  const issue = async ({ password, cookie }) => {
    const { code } = success(await call('recovery-code', { password }, cookie));
    assert.ok(/^op_recovery_[a-f0-9]{64}$/.test(code));
    return code;
  };
  const login = async ({ email, password }) => {
    const result = await call('login', { email, password });
    success(result);
    assert.ok(result.cookie);
    return result.cookie;
  };
  async function verify(account) {
    const { email, password, cookie } = account;
    const before = outbox.length;
    success(await call('verify-request', { password }, cookie));
    assert.equal(outbox.length, before + 1);
    const { code, to } = outbox.at(-1);
    assert.deepEqual(to, [email]);
    assert.match(code, /^\d{8}$/);
    success(await call('verify-confirm', { code }, cookie));
    assert.equal((await security(cookie)).verified, true);
  }
  function assertNotStored(...values) {
    for (const { name } of sql.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()) {
      const rows = sql.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all();
      for (const row of rows)
        for (const value of Object.values(row)) {
          if (typeof value === 'string')
            assert.ok(!values.includes(value), 'plain credential persisted');
        }
    }
  }
  return {
    call,
    register,
    security,
    user,
    issue,
    login,
    verify,
    advance,
    outbox,
    provider,
    assertNotStored,
    beforeNextBatch(pause) {
      beforeBatch = pause;
    },
  };
}
function success(response) {
  assert.ok(response.ok, 'unexpected status ' + response.status);
  return response.body.data;
}
function rejected(response) {
  assert.ok(response.status >= 400 && response.status < 500, 'unexpected status ' + response.status);
  assert.ok(response.body.error && !response.body.data);
}

test('offline recovery is password-gated, bound to one account and rotated on demand', async (t) => {
  const f = fixture(t);
  assert.equal(success(await f.call('options')).mailEnabled, false);
  const a = await f.register();
  const b = await f.register('bob@example.test');
  const state = await f.security(a.cookie);
  assert.equal(state.email, a.email);
  assert.equal(state.mailEnabled, false);
  assert.equal(state.hasRecovery, false);
  assert.equal(state.verified, false);
  rejected(await f.call('recovery-code', { password: secret() }, a.cookie));
  const first = await f.issue(a);
  const code = await f.issue(a);
  assert.ok(first !== code);
  const updated = await f.security(a.cookie);
  assert.equal(updated.hasRecovery, true);
  assert.ok(!JSON.stringify(updated).includes(code));
  const newPassword = secret();
  rejected(await f.call('reset', { email: a.email, code: first, newPassword }));
  rejected(await f.call('reset', { email: b.email, code, newPassword }));
  rejected(await f.call('reset', { email: a.email, code, newPassword: 'short' }));
  f.assertNotStored(first, code, a.password);
  const reset = await f.call('reset', { email: a.email, code, newPassword }, b.cookie);
  success(reset);
  assert.equal(reset.cookie, undefined, 'do not clear another merchant’s session cookie');
  assert.equal(await f.user(a.cookie), null);
  assert.equal((await f.user(b.cookie)).userId, b.userId);
  rejected(await f.call('reset', { email: a.email, code, newPassword: secret() }));
  rejected(await f.call('login', { email: a.email, password: a.password }));
  const next = await f.login({ email: a.email, password: newPassword });
  assert.equal((await f.user(next)).userId, a.userId);
  assert.equal((await f.security(next)).hasRecovery, false);
  assert.equal(f.outbox.length, 0);
});

test('only one simultaneous reset consumes a recovery code and all preceding sessions end', async (t) => {
  const f = fixture(t);
  const a = await f.register();
  const second = await f.login(a);
  assert.equal((await f.security(second)).sessions, 2);
  const code = await f.issue(a);
  const passwords = [secret(), secret()];
  const results = await Promise.all(
    passwords.map((newPassword) => f.call('reset', { email: a.email, code, newPassword })),
  );
  assert.equal(results.filter((r) => r.ok).length, 1);
  const index = results.findIndex((r) => r.ok);
  rejected(results[1 - index]);
  for (const cookie of [a.cookie, second]) assert.equal(await f.user(cookie), null);
  rejected(await f.call('login', { email: a.email, password: passwords[1 - index] }));
  await f.login({ email: a.email, password: passwords[index] });
});

test('password changes require reauthentication, revoke existing sessions and invalidate recovery codes', async (t) => {
  const f = fixture(t);
  const a = await f.register();
  const second = await f.login(a);
  const code = await f.issue(a);
  const newPassword = secret();
  rejected(await f.call('password', { password: secret(), newPassword }, a.cookie));
  rejected(await f.call('password', { password: a.password, newPassword: 'short' }, a.cookie));
  assert.equal((await f.security(a.cookie)).sessions, 2);
  assert.equal(
    success(await f.call('password', { password: a.password, newPassword }, a.cookie)).signedOut,
    true,
  );
  for (const cookie of [a.cookie, second]) assert.equal(await f.user(cookie), null);
  rejected(await f.call('login', { email: a.email, password: a.password }));
  rejected(await f.call('reset', { email: a.email, code, newPassword: secret() }));
  await f.login({ email: a.email, password: newPassword });
});

test('signing out all devices revokes only the requesting merchant and preserves the password', async (t) => {
  const f = fixture(t);
  const a = await f.register();
  const b = await f.register('b@example.test');
  const second = await f.login(a);
  rejected(await f.call('logout-all', { password: b.password }, a.cookie));
  assert.equal((await f.security(second)).sessions, 2);
  assert.equal(success(await f.call('logout-all', { password: a.password }, second)).signedOut, true);
  for (const cookie of [a.cookie, second]) rejected(await f.call('security', {}, cookie));
  assert.equal((await f.user(b.cookie)).userId, b.userId);
  await f.login(a);
});

test('mailbox verification requires account ownership and an authenticated same-origin request', async (t) => {
  const f = fixture(t, true);
  assert.equal(success(await f.call('options')).mailEnabled, true);
  const a = await f.register();
  const b = await f.register('b@example.test');
  rejected(await f.call('verify-request', { password: b.password }, a.cookie));
  assert.equal(f.outbox.length, 0);
  success(await f.call('verify-request', { password: a.password }, a.cookie));
  const { code, to } = f.outbox[0];
  assert.match(code, /^\d{8}$/);
  assert.deepEqual(to, [a.email]);
  f.assertNotStored(code);
  rejected(await f.call('verify-confirm', { code }, b.cookie));
  rejected(await f.call('verify-confirm', { code }, await f.login(a)));
  rejected(await f.call('reset', { email: a.email, code, newPassword: secret() }));
  rejected(await f.call('verify-confirm', { code }, a.cookie, 'https://other.example.test'));
  assert.equal((await f.security(b.cookie)).verified, false);
  success(await f.call('verify-confirm', { code }, a.cookie));
  assert.equal((await f.security(a.cookie)).verified, true);
  assert.equal((await f.security(b.cookie)).verified, false);
});

test('reset by email reveals no account status and only a verified mailbox receives a one-use code', async (t) => {
  const f = fixture(t, true);
  const a = await f.register();
  const b = await f.register('b@example.test');
  const recovery = await f.issue(a);
  const absent = await f.call('reset-request', { email: 'missing@example.test' });
  const unknown = await f.call('reset-request', { email: b.email });
  success(absent);
  success(unknown);
  assert.equal(f.outbox.length, 0);
  await f.verify(a);
  const verified = await f.call('reset-request', { email: a.email });
  success(verified);
  for (const response of [absent, unknown]) {
    assert.equal(response.status, verified.status);
    assert.deepEqual(response.body, verified.body);
  }
  assert.equal(f.outbox.length, 2);
  const { code, to } = f.outbox.at(-1);
  assert.match(code, /^\d{8}$/);
  assert.deepEqual(to, [a.email]);
  f.assertNotStored(code, recovery);
  const newPassword = secret();
  success(await f.call('reset', { email: a.email, code, newPassword }));
  assert.equal(await f.user(a.cookie), null);
  assert.equal((await f.user(b.cookie)).userId, b.userId);
  for (const used of [code, recovery])
    rejected(await f.call('reset', { email: a.email, code: used, newPassword: secret() }));
  await f.login({ email: a.email, password: newPassword });
});

test('expired mailbox challenges cannot verify an email or change a password', async (t) => {
  const f = fixture(t, true);
  const a = await f.register();
  success(await f.call('verify-request', { password: a.password }, a.cookie));
  f.advance(16);
  rejected(await f.call('verify-confirm', { code: f.outbox[0].code }, a.cookie));
  assert.equal((await f.security(a.cookie)).verified, false);
  await f.verify(a);
  success(await f.call('reset-request', { email: a.email }));
  f.advance(16);
  rejected(await f.call('reset', { email: a.email, code: f.outbox.at(-1).code, newPassword: secret() }));
  await f.login(a);
});

test('mail delivery failures leave no usable challenge or provider diagnostics', async (t) => {
  const f = fixture(t, true);
  const a = await f.register();
  f.provider.fail = true;
  const failed = await f.call('verify-request', { password: a.password }, a.cookie);
  assert.equal(failed.ok, false);
  assert.equal(f.outbox.length, 1);
  rejected(await f.call('verify-confirm', { code: f.outbox[0].code }, a.cookie));
  assert.equal((await f.security(a.cookie)).verified, false);
  f.provider.fail = false;
  f.advance(16);
  await f.verify(a);
  f.provider.fail = true;
  const undelivered = await f.call('reset-request', { email: a.email });
  const absent = await f.call('reset-request', { email: 'missing@example.test' });
  assert.equal(undelivered.status, absent.status);
  assert.deepEqual(undelivered.body, absent.body);
  assert.equal(f.outbox.length, 3);
  rejected(await f.call('reset', { email: a.email, code: f.outbox.at(-1).code, newPassword: secret() }));
  await f.login(a);
});

test('account administration rejects untrusted origins and unauthenticated callers', async (t) => {
  const f = fixture(t, true);
  const a = await f.register();
  const data = { password: a.password };
  for (const [action, payload] of [
    ['security', {}],
    ['password', { ...data, newPassword: secret() }],
    ['recovery-code', data],
    ['logout-all', data],
    ['verify-request', data],
    ['verify-confirm', { code: '12345678' }],
  ]) {
    rejected(await f.call(action, payload));
    rejected(await f.call(action, payload, a.cookie, 'https://other.example.test'));
  }
  rejected(await f.call('reset-request', { email: a.email }, '', 'null'));
  rejected(await f.call('reset', { email: a.email, code: secret(), newPassword: secret() }, '', 'null'));
  assert.equal(f.outbox.length, 0);
  assert.equal((await f.user(a.cookie)).userId, a.userId);
});

test('a mailbox challenge cannot be consumed until the provider accepts delivery', async (t) => {
  const f = fixture(t, true);
  const a = await f.register();
  const reached = Promise.withResolvers(),
    sent = Promise.withResolvers();
  f.provider.wait = () => {
    reached.resolve(true);
    return sent.promise;
  };
  const delivery = f.call('verify-request', { password: a.password }, a.cookie);
  try {
    assert.ok(await Promise.race([reached.promise, delivery.then(() => false)]));
    rejected(await f.call('verify-confirm', { code: f.outbox[0].code }, a.cookie));
    assert.equal((await f.security(a.cookie)).verified, false);
  } finally {
    sent.resolve();
  }
  success(await delivery);
  success(await f.call('verify-confirm', { code: f.outbox[0].code }, a.cookie));
});

test('mail resend cooldown is scoped to the account and purpose, including public resets', async (t) => {
  const f = fixture(t, true);
  const a = await f.register();
  const b = await f.register('b@example.test');
  await f.call('verify-request', { password: a.password }, a.cookie);
  await f.call('verify-request', { password: a.password }, a.cookie);
  assert.equal(f.outbox.length, 1);
  await f.verify(b);
  f.advance(1.1);
  await f.verify(a);
  assert.equal(f.outbox.length, 3);
  const request = () => f.call('reset-request', { email: a.email });
  await request();
  assert.equal(f.outbox.length, 4);
  await request();
  assert.equal(f.outbox.length, 4);
  f.advance(1.1);
  await request();
  assert.equal(f.outbox.length, 5);
});

test('changes to credentials and logout-all invalidate outstanding email reset messages', async (t) => {
  const f = fixture(t, true);
  const a = await f.register();
  await f.verify(a);
  const { email, password } = a;
  const request = async () => {
    const count = f.outbox.length;
    success(await f.call('reset-request', { email }));
    assert.equal(f.outbox.length, count + 1);
    return f.outbox.at(-1).code;
  };
  const first = await request();
  success(await f.call('logout-all', { password }, a.cookie));
  rejected(await f.call('reset', { email, code: first, newPassword: secret() }));
  f.advance(2);
  const cookie = await f.login(a);
  const second = await request();
  const newPassword = secret();
  success(await f.call('password', { password, newPassword }, cookie));
  rejected(await f.call('reset', { email, code: second, newPassword: secret() }));
  await f.login({ email, password: newPassword });
});

test('logout-all fences a previously authenticated login paused before committing its session', async (t) => {
  const f = fixture(t);
  const a = await f.register();
  const reached = Promise.withResolvers(),
    release = Promise.withResolvers();
  f.beforeNextBatch(() => {
    reached.resolve(true);
    return release.promise;
  });
  const login = f.call('login', { email: a.email, password: a.password });
  try {
    assert.ok(await Promise.race([reached.promise, login.then(() => false)]));
    success(await f.call('logout-all', { password: a.password }, a.cookie));
  } finally {
    release.resolve();
  }
  const result = await login;
  rejected(result);
  assert.ok(!result.cookie);
  assert.equal(await f.user(a.cookie), null);
  const fresh = await f.login(a);
  assert.equal((await f.security(fresh)).sessions, 1);
});

test('deferred reset requests schedule the same work boundary for known and unknown accounts', async (t) => {
  const deferred = [];
  const f = fixture(t, true, (task) => deferred.push(task));
  const a = await f.register();
  await f.verify(a);
  const b = await f.register('b@example.test');
  const responses = await Promise.all(
    [a.email, b.email, 'missing@example.test'].map((email) => f.call('reset-request', { email })),
  );
  assert.equal(deferred.length, 3);
  for (const response of responses) assert.deepEqual(success(response), { accepted: true });
  await Promise.all(deferred);
  assert.equal(f.outbox.length, 2);
  const { to, code } = f.outbox.at(-1);
  assert.deepEqual(to, [a.email]);
  const newPassword = secret();
  success(await f.call('reset', { email: a.email, code, newPassword }));
  await f.login({ email: a.email, password: newPassword });
});
