import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fail } from './ledger.mjs';
import { createInvites } from './invites.mjs';

const derive = promisify(scrypt);
// Keep the cost stable for existing hashes. A cost change needs a new stored version.
const cost = { N: 2 ** 15, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
const lifetime = 12 * 60 * 60 * 1000;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const csrf = (token) => createHmac('sha256', token).update('onepay/portal/csrf').digest('hex');
const validToken = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const validName = (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{3,40}$/.test(v);
function validPassword(v) {
  if (typeof v !== 'string' || v.length > 256 || !v.isWellFormed()) return false;
  const length = [...v].length;
  return length >= 12 && length <= 128;
}
const denied = () => fail(401, 'invalid_credentials', '用户名或密码不正确。');
const limited = () => fail(429, 'too_many_attempts', '尝试次数过多，请稍后重试。');

export function createAccounts({ db, now = Date.now, registration = true }) {
  if (![true, false, 'invite'].includes(registration)) throw Error('Invalid registration mode');
  const invites = createInvites({ db, now });
  db.exec(`
    CREATE TABLE IF NOT EXISTS developers (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      salt BLOB NOT NULL,
      password_hash BLOB NOT NULL,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS developer_sessions (
      token_hash TEXT PRIMARY KEY,
      developer TEXT NOT NULL REFERENCES developers(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS developer_session_expiry ON developer_sessions(expires);
    CREATE INDEX IF NOT EXISTS sessions_by_developer ON developer_sessions(developer);
  `);
  const byName = db.prepare('SELECT * FROM developers WHERE username=?');
  const byId = db.prepare('SELECT * FROM developers WHERE id=?');
  const revoke = db.prepare('DELETE FROM developer_sessions WHERE token_hash=?');
  const active = db.prepare(`
    SELECT d.id, d.username FROM developer_sessions s JOIN developers d ON d.id=s.developer
    WHERE s.token_hash=? AND s.expires>?
  `);
  const expire = db.prepare('DELETE FROM developer_sessions WHERE expires<=?');
  const attempts = new Map();
  let busy = 0;

  // Charge an attempt before waiting on scrypt. Keep rate-limiter memory bounded even
  // with arbitrary unknown names. The caller supplies the socket address, never XFF.
  function charge(key, limit, minutes) {
    const time = now();
    let bucket = attempts.get(key);
    if (!bucket || time >= bucket.until) {
      if (attempts.size >= 4096) {
        for (const [k, value] of attempts) if (time >= value.until) attempts.delete(k);
        if (attempts.size >= 4096) limited();
      }
      bucket = { count: 0, until: time + minutes * 60000 };
      attempts.set(key, bucket);
    }
    if (++bucket.count > limit) limited();
  }
  async function hash(password, salt) {
    // Two jobs consume about 64 MiB in total. Do not queue unbounded password work.
    if (busy >= 2) limited();
    busy++;
    try {
      return await derive(password, salt, 32, cost);
    } finally {
      busy--;
    }
  }

  function issue(id, username) {
    const token = randomBytes(32).toString('hex');
    const time = now();
    expire.run(time);
    db.prepare('INSERT INTO developer_sessions(token_hash,developer,expires) VALUES(?,?,?)').run(
      digest(token),
      id,
      time + lifetime,
    );
    db.prepare(
      `
      DELETE FROM developer_sessions WHERE rowid IN (
        SELECT rowid FROM developer_sessions WHERE developer=? ORDER BY rowid DESC LIMIT -1 OFFSET 8
      )
    `,
    ).run(id);
    return { token, user: { id, username, csrf: csrf(token) } };
  }

  async function register(username, password, address, invite) {
    if (!registration) fail(403, 'registration_closed', '暂未开放注册。');
    charge('address:' + address, 30, 1);
    if (!validName(username))
      fail(400, 'invalid_username', '用户名需为 3 至 40 位英文字母、数字、下划线或短横线。');
    if (!validPassword(password)) fail(400, 'invalid_password', '密码需为 12 至 128 个字符。');
    charge('signup:' + address, 10, 10);
    const salt = randomBytes(16);
    const verifier = await hash(password, salt);
    const id = 'dev_' + randomBytes(16).toString('hex');
    // No open transaction spans asynchronous password derivation.
    db.exec('SAVEPOINT register_developer');
    try {
      // One write claims an unused, unexpired invite under the same lock as signup.
      // A name collision or failed session creation also rolls that claim back.
      if (registration === 'invite') invites.consume(invite);
      const inserted = db
        .prepare(
          `
        INSERT INTO developers(id,username,salt,password_hash,created) VALUES(?,?,?,?,?)
        ON CONFLICT(username) DO NOTHING
      `,
        )
        .run(id, username, salt, verifier, now());
      if (!inserted.changes) fail(409, 'username_taken', '该用户名已被使用，请换一个用户名。');
      const result = issue(id, username);
      db.exec('RELEASE register_developer');
      return result;
    } catch (error) {
      db.exec('ROLLBACK TO register_developer; RELEASE register_developer');
      throw error;
    }
  }

  async function authenticate(row, name, password) {
    const key = 'name:' + name.toLowerCase();
    charge(key, 8, 5);
    if (!validPassword(password)) denied();
    // Both known and unknown names incur identical scrypt work before rejection.
    const actual = await hash(password, row?.salt ?? randomBytes(16));
    const matches = timingSafeEqual(actual, row?.password_hash ?? Buffer.alloc(32));
    if (!matches || !row) denied();
    attempts.delete(key);
  }
  async function login(username, password, address) {
    charge('address:' + address, 30, 1);
    if (!validName(username)) denied();
    const row = byName.get(username);
    await authenticate(row, username, password);
    return issue(row.id, row.username);
  }
  async function verifyPassword(id, password, address) {
    charge('address:' + address, 30, 1);
    const row = typeof id === 'string' ? byId.get(id) : undefined;
    await authenticate(row, row?.username ?? 'invalid:id', password);
    return true;
  }
  function session(token) {
    if (!validToken(token)) return null;
    const row = active.get(digest(token), now());
    return row ? { id: row.id, username: row.username, csrf: csrf(token) } : null;
  }
  function logout(token) {
    if (validToken(token)) revoke.run(digest(token));
  }
  return { register, login, verifyPassword, session, logout };
}
