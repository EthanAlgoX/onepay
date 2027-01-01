import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAccounts } from './accounts.mjs';
import { createInvites } from './invites.mjs';
import { createCloud } from './server.mjs';

const password = randomBytes(18).toString('hex');
const address = '192.0.2.68';
const invalid = { status: 403, code: 'invalid_invite' };

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let clock = 0;
  const now = () => clock;
  const invites = createInvites({ db, now });
  const accounts = createAccounts({ db, now, registration: 'invite' });
  const register = (username, code) => accounts.register(username, password, address, code);
  return { db, invites, register, advance: (ms) => (clock += ms) };
}

test('invite secrets are never stored, listed or accepted after expiry or revocation', async (t) => {
  const { db, invites, register, advance } = setup(t);
  for (const ttl of [0, 1.5, 721, null, '24'])
    assert.throws(() => invites.issue(ttl), { code: 'invalid_duration' });
  const first = invites.issue(1);
  const next = invites.issue();
  const stored = db.prepare('SELECT * FROM developer_invites WHERE id=?').get(first.id);
  assert.equal(stored.code_hash, createHash('sha256').update(first.code).digest('hex'));
  assert.ok(!JSON.stringify(stored).includes(first.code));
  assert.ok(!JSON.stringify(invites.list()).includes(stored.code_hash));
  assert.ok(!JSON.stringify(invites.list()).includes(first.code));
  assert.notEqual(first.code, next.code);
  assert.equal(invites.revoke(next.id).status, 'revoked');
  await assert.rejects(register('blocked', next.code), invalid);
  advance(3600000);
  await assert.rejects(register('expired', first.code), invalid);
  assert.deepEqual(
    invites.list().map((r) => r.status),
    ['revoked', 'expired'],
  );
  assert.throws(() => invites.revoke(first.id), { code: 'invite_inactive' });
  assert.equal(db.prepare('SELECT count(*) n FROM developers').get().n, 0);
});

test('competing invite claims create exactly one account and session', async (t) => {
  const { db, invites, register } = setup(t);
  const { code, id } = invites.issue();
  const claims = await Promise.allSettled([register('team_a', code), register('team_b', code)]);
  assert.equal(claims.filter((v) => v.status === 'fulfilled').length, 1);
  assert.equal(claims.find((v) => v.status === 'rejected').reason.code, 'invalid_invite');
  assert.equal(db.prepare('SELECT count(*) n FROM developers').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) n FROM developer_sessions').get().n, 1);
  assert.equal(invites.list()[0].status, 'used');
  assert.throws(() => invites.revoke(id), { code: 'invite_inactive' });
});

test('invite claims roll back on username or session errors, including concurrent revocation', async (t) => {
  const { db, invites, register, advance } = setup(t);
  await register('demo', invites.issue().code);
  const { code } = invites.issue();
  await assert.rejects(register('DEMO', code), { code: 'username_taken' });
  assert.equal(invites.list()[0].status, 'active');
  db.exec(
    "CREATE TRIGGER stop_issue BEFORE INSERT ON developer_sessions BEGIN SELECT RAISE(ABORT,'stop'); END;",
  );
  await assert.rejects(register('another', code), /stop/);
  assert.equal(invites.list()[0].status, 'active');
  db.exec('DROP TRIGGER stop_issue');
  await register('another', code);
  const active = invites.issue();
  const pending = register('revoked', active.code);
  invites.revoke(active.id);
  await assert.rejects(pending, invalid);
  const soonExpired = register('expires', invites.issue(1).code);
  advance(3600000);
  await assert.rejects(soonExpired, invalid);
  assert.equal(db.prepare('SELECT count(*) n FROM developers').get().n, 2);
});

test('operator CLI issues local invites and the portal accepts one registration per secret', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'onepay-invites-'));
  const file = join(folder, 'test.sqlite');
  const cli = fileURLToPath(new URL('./invite.mjs', import.meta.url));
  function run(ok, ...args) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: folder,
      encoding: 'utf8',
      env: { ONEPAY_DB: file },
    });
    assert.equal(result.status, ok ? 0 : 1);
    assert.doesNotMatch(result.stderr, /op_invite_/);
    if (!ok) {
      assert.equal(result.stdout, '');
      return;
    }
    return JSON.parse(result.stdout);
  }
  const origin = 'https://invite.example.test';
  let server;
  t.after(async () => {
    if (server?.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    rmSync(folder, { recursive: true, force: true });
  });
  run(false, 'create');
  assert.equal(existsSync(file), false);
  const apiKey = 'op_test_' + randomBytes(32).toString('hex');
  server = createCloud({ file, apiKey, origin, registration: 'invite' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const local = 'http://127.0.0.1:' + server.address().port;
  run(false, 'create', '0');
  run(false, 'create', '721');
  run(false, 'list', 'extra');
  const issued = run(true, 'create', '2');
  assert.equal(Date.parse(issued.expiresAt) - Date.parse(issued.createdAt), 7200000);
  const revoked = run(true, 'create');
  assert.equal(run(true, 'revoke', revoked.id).status, 'revoked');
  run(false, 'revoke', revoked.id);
  const auth = { username: 'invited', password };
  const signup = '/portal/signup',
    login = '/portal/login';
  const request = async (path, data, source = origin) => {
    const res = await fetch(local + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'manual',
      body: data ? new URLSearchParams(data) : undefined,
      headers: { Origin: source },
    });
    const text = await res.text();
    for (const secret of [password, issued.code, revoked.code, apiKey])
      assert.ok(!text.includes(secret) && !JSON.stringify([...res.headers]).includes(secret));
    if (res.status !== 303) assert.equal(res.headers.get('set-cookie'), null);
    return { status: res.status, text, headers: res.headers };
  };
  assert.match((await request(signup)).text, /name="invite"[^>]*required/);
  assert.doesNotMatch((await request(login)).text, /name="invite"/);
  const data = { ...auth, invite: issued.code };
  assert.equal((await request(signup, data, 'https://invalid.example.test')).status, 403);
  assert.equal((await request(signup, auth)).status, 403);
  assert.equal((await request(signup, { ...auth, invite: revoked.code })).status, 403);
  assert.equal((await request(login, data)).status, 400);
  const created = await request(signup, data);
  assert.equal(created.status, 303);
  assert.equal(created.headers.get('location'), '/portal');
  assert.match(created.headers.get('set-cookie'), /HttpOnly/);
  assert.equal((await request(signup, { ...data, username: 'third' })).status, 403);
  assert.equal((await request(login, auth)).status, 303);
  const listing = run(true, 'list');
  assert.deepEqual(
    listing.map((entry) => entry.status),
    ['revoked', 'used'],
  );
  assert.doesNotMatch(JSON.stringify(listing), /code|hash|invited|op_invite_/i);
  run(false, 'revoke', issued.id);
});
