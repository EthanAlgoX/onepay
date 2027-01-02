// One invocation per cron tick. Keep the operator credential and alert history
// off the Worker. The only writes to the operator API create/revoke our session.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { monitorKeys } from '../cloud/edge/monitor.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const cooldown = 30 * 60000;
const maxAge = 5 * 60000;
const historyLimit = 500;

function checkPrivate(stat, directory = false) {
  if (
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) ||
    (typeof process.getuid === 'function' && (stat.uid !== process.getuid() || stat.mode & 0o077))
  )
    throw Error('Expected a private file or directory');
}

function secret(path) {
  if (!isAbsolute(path)) throw Error('Expected an absolute path');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    checkPrivate(stat);
    if (stat.size > 2048) throw Error('Invalid file size');
    return readFileSync(fd, 'utf8').trim();
  } finally {
    closeSync(fd);
  }
}

function endpoint(raw, receiver = false) {
  const url = typeof raw === 'string' && URL.parse(raw);
  if (
    !url ||
    !/^https?:\/\/[^/]/.test(raw) ||
    /[\s\\@?#]/.test(raw) ||
    (!receiver && url.origin !== raw.replace(/\/$/, '')) ||
    (url.protocol !== 'https:' &&
      (receiver ||
        url.protocol !== 'http:' ||
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    throw Error('Invalid endpoint');
  return receiver ? url.href : url.origin;
}

function openStore(origin, directory = join(homedir(), '.onepay', 'alerts')) {
  if (!isAbsolute(directory)) throw Error('Expected an absolute path');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  checkPrivate(lstatSync(directory), true);
  const file = join(directory, digest(origin) + '.sqlite');
  const fd = openSync(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  try {
    checkPrivate(fstatSync(fd));
  } finally {
    closeSync(fd);
  }
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS active(key TEXT PRIMARY KEY, reminded INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshot(id INTEGER PRIMARY KEY, asOf INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS history(
        id TEXT NOT NULL UNIQUE, at TEXT NOT NULL, key TEXT NOT NULL,
        type TEXT NOT NULL, stage TEXT, pending TEXT
      );
    `);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

async function sample(origin, keyPath, transport, previous, now) {
  let stage = 'credentials';
  let cookie;
  async function call(path, body) {
    const res = await transport(origin + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
      headers: {
        ...(body ? { 'Content-Type': 'application/json', Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status !== 200) {
      await res.body?.cancel();
      throw Error();
    }
    return res;
  }

  try {
    const token = secret(keyPath);
    if (!/^op_ops_[a-f0-9]{64}$/.test(token)) throw Error();
    stage = 'health';
    const health = await (await call('/healthz')).json();
    if (
      health.ok !== true ||
      health.mode !== 'test' ||
      health.planMode !== 'mock' ||
      health.storage !== 'd1'
    )
      throw Error();

    stage = 'login';
    const login = await call('/ops-api/login', { token });
    const name = origin.startsWith('https:') ? '__Host-onepay-ops=' : 'onepay-ops-dev=';
    const cookies = login.headers.getSetCookie().filter((value) => value.startsWith(name));
    if (cookies.length !== 1 || !/^[a-f0-9]{64}$/.test(cookies[0].split(';')[0].slice(name.length))) {
      await login.body?.cancel();
      throw Error();
    }
    cookie = cookies[0].split(';')[0];
    try {
      if ((await login.json()).data?.ok !== true) throw Error();
      stage = 'monitor';
      const { data } = await (await call('/ops-api/monitor')).json();
      const keys = monitorKeys(data);
      const asOf = Date.parse(data.asOf);
      if (Math.abs(now - asOf) > maxAge || asOf <= previous) throw Error();
      return { keys, asOf };
    } finally {
      const prior = stage;
      stage = 'logout';
      if ((await (await call('/ops-api/logout', {})).json()).data?.ok !== true) throw Error();
      stage = prior;
    }
  } catch {
    // Never echo a response, transport error, credential, cookie or URL.
    return { stage };
  }
}

function record(db, sample, now, destination) {
  const events = [];
  const emit = (key, type) => {
    const event = {
      id: randomUUID(),
      at: new Date(now).toISOString(),
      key,
      type,
      stage: sample.stage ?? null,
    };
    db.prepare('INSERT INTO history VALUES(?,?,?,?,?,?)').run(
      event.id,
      event.at,
      key,
      type,
      event.stage,
      destination,
    );
    events.push(event);
  };
  const active = new Map(
    db
      .prepare('SELECT * FROM active')
      .all()
      .map((row) => [row.key, row.reminded]),
  );
  if (sample.keys) {
    db.prepare('INSERT OR REPLACE INTO snapshot VALUES(1,?)').run(sample.asOf);
    for (const key of active.keys()) {
      if (!sample.keys.has(key)) {
        emit(key, 'resolved');
        db.prepare('DELETE FROM active WHERE key=?').run(key);
      }
    }
  }
  // A failed sample can neither resolve nor re-announce stale project alerts.
  for (const key of sample.keys ?? ['scanner']) {
    if (active.has(key) && now - active.get(key) < cooldown) continue;
    emit(key, active.has(key) ? 'reminder' : 'opened');
    db.prepare('INSERT OR REPLACE INTO active VALUES(?,?)').run(key, now);
  }
  db.prepare(
    'DELETE FROM history WHERE rowid IN (SELECT rowid FROM history ORDER BY rowid DESC LIMIT -1 OFFSET ?)',
  ).run(historyLimit);
  return events;
}

const columns = 'id,at,key,type,stage';

// Commit before sending. Failed or interrupted deliveries keep their event IDs
// and can only retry to the same explicitly selected receiver.
async function deliver(db, target, destination, transport) {
  db.exec('BEGIN IMMEDIATE');
  const events = db
    .prepare('SELECT ' + columns + ' FROM history WHERE pending=? ORDER BY rowid LIMIT 100')
    .all(destination);
  let accepted = 0;
  if (events.length) {
    try {
      const response = await transport(target, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events }),
      });
      await response.body?.cancel();
      if (response.ok) accepted = events.length;
    } catch {
      // Keep the outbox pending without exposing the receiver's address.
    }
    if (accepted) {
      const mark = db.prepare('UPDATE history SET pending=NULL WHERE id=?');
      for (const event of events) mark.run(event.id);
    }
  }
  db.exec('COMMIT');
  return { ok: accepted === events.length, accepted };
}

export async function scanAlerts(
  env,
  { transport = fetch, now = Date.now(), notify = false, history = false } = {},
) {
  const origin = endpoint(env.ONEPAY_ALERT_ORIGIN);
  const target = notify && !history ? endpoint(secret(env.ONEPAY_ALERT_NOTIFY_FILE), true) : null;
  const destination = target && digest(target);
  const db = openStore(origin, env.ONEPAY_ALERT_DIR);
  try {
    if (history)
      return {
        ok: true,
        events: db.prepare('SELECT ' + columns + ' FROM history ORDER BY rowid DESC').all(),
      };
    // BEGIN IMMEDIATE rejects a concurrent scan for this origin. When a process
    // exits abruptly SQLite rolls back the entire unfinished scan.
    db.exec('BEGIN IMMEDIATE');
    const previous = db.prepare('SELECT asOf FROM snapshot WHERE id=1').get()?.asOf ?? 0;
    const report = await sample(origin, env.ONEPAY_OPS_KEY_FILE, transport, previous, now);
    const events = record(db, report, now, destination);
    db.exec('COMMIT');
    const delivery = target ? await deliver(db, target, destination, transport) : null;
    return { ok: !report.stage && delivery?.ok !== false, scan: report.stage ?? 'ok', events, delivery };
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length && !['--history', '--notify'].includes(args[0]))) throw Error();
    const result = await scanAlerts(process.env, {
      notify: args[0] === '--notify',
      history: args[0] === '--history',
    });
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } catch {
    console.error('告警扫描未完成，请检查站点、私有文件权限、参数和并发任务。参见 docs/alerts.md。');
    process.exitCode = 2;
  }
}
