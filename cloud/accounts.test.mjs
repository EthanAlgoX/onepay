import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createAccounts } from './accounts.mjs';

const pass = randomBytes(18).toString('hex');
const address = '192.0.2.42';
const wrong = { status: 401, code: 'invalid_credentials' };
const limited = { status: 429, code: 'too_many_attempts' };

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let time = 1000000;
  const open = () => createAccounts({ db, now: () => time });
  return { db, accounts: open(), open, advance: (ms) => (time += ms) };
}

test('case-insensitive logins preserve display names, salted credentials and isolated sessions', async (t) => {
  const { accounts, db, open, advance } = setup(t);
  const a = await accounts.register('Alice-001', pass, address);
  const b = await accounts.register('bob_002', pass, address);
  assert.match(a.user.id, /^dev_[0-9a-f]{32}$/);
  assert.match(a.token, /^[0-9a-f]{64}$/);
  assert.match(a.user.csrf, /^[0-9a-f]{64}$/);
  assert.notEqual(a.user.id, b.user.id);
  assert.notEqual(a.token, a.user.csrf);
  assert.deepEqual(accounts.session(a.token), a.user);

  const rows = db.prepare('SELECT * FROM developers').all();
  assert.equal(rows.length, 2);
  assert.notDeepEqual(rows[0].salt, rows[1].salt);
  assert.notDeepEqual(rows[0].password_hash, rows[1].password_hash);
  assert.equal(rows[0].password_hash.length, 32);
  const sessions = db.prepare('SELECT * FROM developer_sessions').all();
  const stored = JSON.stringify([...rows, ...sessions]);
  for (const secret of [pass, a.token, b.token, a.user.csrf, b.user.csrf])
    assert.equal(stored.includes(secret), false);

  const reopened = open();
  assert.deepEqual(reopened.session(a.token), a.user);
  await assert.rejects(reopened.login('Alice-001', pass + 'x', address), wrong);
  await assert.rejects(reopened.login('unknown_user', pass, address), wrong);
  await assert.rejects(reopened.verifyPassword(a.user.id, pass + 'x', address), wrong);
  await assert.rejects(reopened.verifyPassword('dev_unknown', pass, address), wrong);
  assert.equal(await reopened.verifyPassword(a.user.id, pass, address), true);
  assert.equal(db.prepare('SELECT count(*) AS n FROM developer_sessions').get().n, 2);
  advance(2000);
  const again = await reopened.login('aLICE-001', pass, address);
  assert.equal(again.user.id, a.user.id);
  assert.equal(again.user.username, 'Alice-001');
  assert.notEqual(again.user.csrf, a.user.csrf);
  assert.notEqual(again.token, a.token);
  reopened.logout(a.token);
  reopened.logout(a.token);
  assert.equal(reopened.session(a.token), null);
  assert.deepEqual(reopened.session(again.token), again.user);

  advance(12 * 3600000 - 2001);
  assert.deepEqual(reopened.session(b.token), b.user);
  advance(1);
  assert.equal(reopened.session(b.token), null);
  assert.deepEqual(reopened.session(again.token), again.user);
  advance(2000);
  assert.equal(reopened.session(again.token), null);
  for (const token of [undefined, null, {}, [], 'a'.repeat(64), b.token + 'x']) {
    assert.equal(reopened.session(token), null);
    reopened.logout(token);
  }
});

test('username and password limits are enforced and concurrent registrations are atomic', async (t) => {
  const { accounts, db } = setup(t);
  for (const name of ['ab', 'a'.repeat(41), 'alice\n', '中文名', ' x ', 'x@domain', {}, undefined])
    await assert.rejects(accounts.register(name, pass, address), { status: 400, code: 'invalid_username' });
  for (const value of ['a'.repeat(11), '🔒'.repeat(11), 'x'.repeat(129), {}, null, pass + '\ud800'])
    await assert.rejects(accounts.register('test', value, address), {
      status: 400,
      code: 'invalid_password',
    });
  const attempts = await Promise.allSettled([
    accounts.register('AbC', '🔒'.repeat(12), address),
    accounts.register('abc', 'a'.repeat(128), address),
  ]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  const conflict = attempts.find((r) => r.status === 'rejected');
  assert.equal(conflict.reason.status, 409);
  assert.equal(conflict.reason.code, 'username_taken');
  assert.equal(db.prepare('SELECT count(*) AS n FROM developers').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM developer_sessions').get().n, 1);
  db.exec(`CREATE TRIGGER force_failure BEFORE INSERT ON developer_sessions
           BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
  await assert.rejects(accounts.register('another_user', pass, address), /fixture failure/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM developers').get().n, 1);
});

test('limited password work and throttling apply across mixed-case attempts and recover', async (t) => {
  const { accounts, advance } = setup(t);
  const work = await Promise.allSettled(
    ['alpha', 'beta', 'gamma'].map((name) => accounts.register(name, pass, address)),
  );
  assert.equal(work.filter((r) => r.status === 'fulfilled').length, 2);
  assert.equal(work[2].reason.status, 429);
  for (let i = 0; i < 8; i++) {
    await assert.rejects(accounts.login(i % 2 ? 'alpha' : 'ALPHA', 'wrong', '192.0.2.' + i), wrong);
  }
  await assert.rejects(accounts.login('Alpha', pass, address), limited);
  assert.equal((await accounts.login('beta', pass, address)).user.username, 'beta');
  advance(300000);
  assert.equal((await accounts.login('alpha', pass, address)).user.username, 'alpha');
  for (let i = 0; i < 30; i++) {
    await assert.rejects(accounts.login('guest' + i, 'wrong', '192.0.2.99'), wrong);
  }
  await assert.rejects(accounts.login('alpha', pass, '192.0.2.99'), limited);
  advance(60000);
  assert.equal((await accounts.login('alpha', pass, '192.0.2.99')).user.username, 'alpha');
});
