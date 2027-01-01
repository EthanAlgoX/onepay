import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { emailRoute, emailUser } from '../cloud/edge/email.mjs';
import { handle } from '../cloud/edge/api.mjs';
import { parsePrompt } from '../lib/prompt.ts';

const origin = 'https://merchant.example.test';
const pass = () => randomBytes(24).toString('hex');
function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys=ON');
  for (const schema of ['schema', 'email-schema'])
    sql.exec(readFileSync(new URL('../cloud/edge/' + schema + '.sql', import.meta.url), 'utf8'));
  const prepare = (statement, args = []) => ({
    bind: (...params) => prepare(statement, params),
    first: () => sql.prepare(statement).get(...args) ?? null,
    all: () => ({ results: sql.prepare(statement).all(...args) }),
    run: () => ({ meta: sql.prepare(statement).run(...args) }),
  });
  const db = {
    prepare,
    batch: (operations) => {
      sql.exec('BEGIN IMMEDIATE');
      try {
        const result = operations.map((op) => op.run());
        sql.exec('COMMIT');
        return result;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const call = (action, data, options = {}) => {
    const {
      cookie = '',
      url = origin,
      source = url,
      ip = '192.0.2.4',
      method = 'POST',
      type = 'application/json',
    } = options;
    return emailRoute(
      new Request(url + '/account/' + action, {
        method,
        headers: { cookie, origin: source, 'content-type': type, 'cf-connecting-ip': ip },
        body: method === 'POST' ? JSON.stringify(data) : undefined,
      }),
      db,
    );
  };
  const user = (cookie, url = origin) => emailUser(new Request(url, { headers: { cookie } }), db);
  const project = async (cookie, data) => {
    const account = await user(cookie);
    const req = new Request(origin + '/console/projects', {
      method: data ? 'POST' : 'GET',
      headers: { cookie, origin, 'content-type': 'application/json' },
      body: data && JSON.stringify(data),
    });
    const response = await handle(req, db, account?.userId, parsePrompt, (s) => s);
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  return { sql, db, call, user, project };
}
function token(r) {
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}

test('merchant email credentials are salted and the browser has an expiring, revocable opaque session', async (t) => {
  const { call, user, sql, db } = setup(t);
  const email = 'alice+cloud@example.test';
  const password = pass();
  const r = await call('signup', { email: '  Alice+Cloud@EXAMPLE.test ', password });
  const cookie = token(r);
  const value = cookie.split('=')[1];
  assert.match(cookie, /^__Host-onepay-merchant=[0-9a-f]{64}$/);
  for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=43200'])
    assert.ok(r.headers.get('set-cookie').includes(attr));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  const { data } = await r.json();
  assert.match(data.userId, /^em_[a-f0-9]{32}$/);
  assert.deepEqual(data, { userId: data.userId, email });
  assert.deepEqual(await user(cookie), data);
  assert.deepEqual(
    await emailUser({ headers: new Headers({ cookie: 'other=a; ' + cookie }) }, db),
    data,
  );
  assert.equal(await user(cookie + '; ' + cookie), null);
  assert.equal(await user(''), null);
  const persisted = JSON.stringify(
    ['accounts', 'sessions', 'attempts'].map((table) =>
      sql.prepare('SELECT * FROM merchant_' + table).all(),
    ),
  );
  assert.ok(!persisted.includes(value) && !persisted.includes(password));
  const login = await call('login', { email, password }, { cookie });
  const next = token(login);
  assert.notEqual(next, cookie);
  assert.equal(await user(cookie), null);
  assert.deepEqual(await user(next), data);
  const logout = await call('logout', {}, { cookie: next });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal(await user(next), null);
  const last = token(await call('login', { email, password }));
  sql.exec('UPDATE merchant_sessions SET expires=0');
  assert.equal(await user(last), null);
});

test('simultaneous registration claims a normalized email once and cannot log in the losing request', async (t) => {
  const { call, sql } = setup(t);
  const email = 'same@example.test';
  const results = await Promise.all(
    [email, email.toUpperCase()].map((address) => call('signup', { email: address, password: pass() })),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(results.find((r) => r.status === 409).headers.has('set-cookie'), false);
  for (const table of ['accounts', 'sessions'])
    assert.equal(sql.prepare('SELECT count(*) AS n FROM merchant_' + table).get().n, 1);
});
test('two independent email merchants can own projects with the same name and different ledgers', async (t) => {
  const { call, sql, project } = setup(t);
  const password = pass();
  const [a, b] = await Promise.all(
    ['a', 'b'].map(async (name) =>
      token(await call('signup', { email: name + '@example.test', password })),
    ),
  );
  const records = sql.prepare('SELECT salt,verifier FROM merchant_accounts').all();
  assert.notEqual(records[0].salt, records[1].salt);
  assert.notEqual(records[0].verifier, records[1].verifier);
  const input = {
    name: 'CopyLab',
    prompt: '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  };
  const [first, second] = await Promise.all([a, b].map((c) => project(c, input)));
  assert.notEqual(first.project.id, second.project.id);
  assert.deepEqual((await project(a)).projects, [first.project]);
  assert.deepEqual((await project(b)).projects, [second.project]);
});

test('account operations reject cross-origin, oversized or malformed requests and unknown fields', async (t) => {
  const { call } = setup(t);
  const body = { email: 'a@example.test', password: pass() };
  for (const action of ['signup', 'login', 'logout']) {
    for (const source of ['https://other.example.test', 'null', ''])
      assert.equal((await call(action, body, { source })).status, 403);
    assert.equal((await call(action, {}, { method: 'GET' })).status, 405);
    assert.equal((await call(action, {}, { type: 'text/plain' })).status, 415);
    assert.equal((await call(action, null)).status, 400);
    assert.equal((await call(action, { ...body, role: 'operator' })).status, 400);
    assert.equal((await call(action, { ...body, password: 'x'.repeat(4200) })).status, 413);
  }
  for (const email of ['a@example', 'x@@example.test', 'bad..name@example.test', 'a@example-.test'])
    assert.equal((await call('signup', { ...body, email })).status, 400);
  for (const password of ['too short', 'a'.repeat(19), ' '.repeat(22), pass().repeat(3)])
    assert.equal((await call('signup', { ...body, password })).status, 400);
  assert.equal((await call('signup', body, { url: 'http://public.example.test' })).status, 403);
});

test('login responses are indistinguishable, limited across addresses, and independent of account existence', async (t) => {
  const { call, sql } = setup(t);
  const email = 'account@example.test';
  const password = pass();
  assert.equal((await call('signup', { email, password })).status, 200);
  const bad = await call('login', { email, password: pass() });
  const absent = await call('login', { email: 'absent@example.test', password });
  assert.equal(bad.status, 401);
  assert.equal(absent.status, 401);
  assert.deepEqual(await bad.json(), await absent.json());
  sql.exec('UPDATE merchant_attempts SET hits=8 WHERE expires > (unixepoch()+120)*1000');
  assert.equal((await call('login', { email, password }, { ip: '192.0.2.98' })).status, 429);
  sql.exec('UPDATE merchant_attempts SET expires=0');
  assert.equal((await call('login', { email, password })).status, 200);
});

test('only loopback may use a nonsecure development cookie, and database faults are sanitized', async (t) => {
  const { call, user, db } = setup(t);
  const url = 'http://127.0.0.1:5185';
  const creds = { email: 'local@example.test', password: pass() };
  const cookie = token(await call('signup', creds, { url }));
  assert.match(cookie, /^onepay-merchant-dev=/);
  assert.equal((await user(cookie, url)).email, creds.email);
  assert.equal(await user(cookie), null);
  assert.equal(
    (await emailUser({ headers: new Headers({ cookie, host: '127.0.0.1:5185' }) }, db)).email,
    creds.email,
  );
  db.prepare = () => {
    throw Error('private database trace');
  };
  const result = await call('login', creds);
  assert.equal(result.status, 503);
  assert.ok(!(await result.text()).includes('private database trace'));
});
