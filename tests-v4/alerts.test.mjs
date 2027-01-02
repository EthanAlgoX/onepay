import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { scanAlerts } from '../bin/alerts.mjs';
import { publicApi } from '../cloud/edge/platform.mjs';

const origin = 'https://onepay.example.test';
const receiver = 'https://alerts.example.test/receiver-secret';
const id = 'prj_' + 'a'.repeat(32);
const row = {
  id,
  enabled: true,
  blocked: false,
  volume: 10,
  peak: 3,
  payments: 4,
  refunded: 2,
  flags: { burst: true, repeat: true, refunds: true },
};
const rules = {
  recentMinutes: 10,
  burstOrders: 10,
  repeatPayments: 3,
  refundHours: 24,
  minPayments: 4,
  refundPercent: 50,
};
const health = { ok: true, mode: 'test', planMode: 'mock', storage: 'd1' };
const ack = { data: { ok: true } };
const start = Date.UTC(2027, 0, 2);
const events = (result) => result.events.map(({ type, key }) => type + ' ' + key);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'onepay-alerts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const token = 'op_ops_' + randomBytes(32).toString('hex');
  const cookie = '__Host-onepay-ops=' + randomBytes(32).toString('hex');
  const env = {
    ONEPAY_ALERT_ORIGIN: origin,
    ONEPAY_OPS_KEY_FILE: join(root, 'ops.key'),
    ONEPAY_ALERT_DIR: join(root, 'alerts'),
    ONEPAY_ALERT_NOTIFY_FILE: join(root, 'receiver'),
  };
  writeFileSync(env.ONEPAY_OPS_KEY_FILE, token + '\n', { mode: 0o600 });
  writeFileSync(env.ONEPAY_ALERT_NOTIFY_FILE, receiver, { mode: 0o600 });
  const calls = [];
  const run = async (minute, options = {}) => {
    const now = start + minute * 60000;
    const data = { asOf: new Date(now).toISOString(), rules, items: [row], ...options.report };
    return scanAlerts(env, {
      now,
      notify: options.notify,
      transport: async (url, request) => {
        calls.push({ url, ...request });
        const page = new URL(url);
        if (page.origin !== env.ONEPAY_ALERT_ORIGIN)
          return new Response(null, { status: options.status ?? 204 });
        if (page.pathname === options.fail) throw Error(token + cookie);
        if (page.pathname === '/healthz') return Response.json(options.health ?? health);
        if (page.pathname === '/ops-api/login')
          return Response.json(ack, { headers: { 'Set-Cookie': cookie + '; HttpOnly' } });
        if (page.pathname === '/ops-api/monitor') return Response.json({ data });
        if (page.pathname === '/ops-api/logout') return Response.json(ack);
        throw Error('Unexpected route');
      },
    });
  };
  return { env, token, cookie, calls, run };
}

test('an operator scan uses the actual API, revokes its session, and writes no project data', async (t) => {
  const { env, token } = fixture(t);
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const schema of ['schema', 'ops-schema', 'email-schema'])
    sql.exec(readFileSync(new URL('../cloud/edge/' + schema + '.sql', import.meta.url), 'utf8'));
  const state = JSON.stringify({
    projectId: id,
    orders: Array.from({ length: 10 }, () => ({
      created: Date.now(),
      channel: 'creem',
      status: 'paid',
      customerId: 'private',
    })),
  });
  sql
    .prepare(
      'INSERT INTO projects(id,owner,name,enabled,offer,auth,state,created) VALUES(?,?,?,?,?,?,?,?)',
    )
    .run(id, 'owner', 'project', 1, '{}', 'private', state, Date.now());
  const prepare = (query, args = []) => ({
    bind: (...params) => prepare(query, params),
    first: () => sql.prepare(query).get(...args),
    all: () => ({ results: sql.prepare(query).all(...args) }),
    run: () => ({ meta: sql.prepare(query).run(...args) }),
  });
  const db = { prepare, batch: (ops) => ops.map((op) => op.run()) };
  const operatorHash = createHash('sha256').update(token).digest('hex');
  const routes = [];
  const result = await scanAlerts(env, {
    transport(url, options) {
      const request = new Request(url, options);
      routes.push(request.method + ' ' + new URL(url).pathname);
      if (url === origin + '/healthz') return Response.json(health);
      return publicApi(request, db, undefined, undefined, undefined, { operatorHash });
    },
  });
  assert.deepEqual(routes, [
    'GET /healthz',
    'POST /ops-api/login',
    'GET /ops-api/monitor',
    'POST /ops-api/logout',
  ]);
  assert.equal(result.ok, true);
  assert.deepEqual(events(result), ['opened ' + id + ':burst', 'opened ' + id + ':repeat']);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM operator_sessions').get().n, 0);
  assert.equal(sql.prepare('SELECT state FROM projects').get().state, state);
});

test('independent cron ticks deduplicate by rule, remind after 30 minutes and resolve once', async (t) => {
  const { run, calls, env, token, cookie } = fixture(t);
  const first = await run(0);
  assert.deepEqual(events(first), [
    'opened ' + id + ':burst',
    'opened ' + id + ':repeat',
    'opened ' + id + ':refunds',
  ]);
  const partial = {
    report: {
      items: [
        {
          ...row,
          enabled: false,
          blocked: true,
          volume: 12,
          peak: 1,
          flags: { ...row.flags, repeat: false },
        },
      ],
    },
  };
  assert.deepEqual(events(await run(1, partial)), ['resolved ' + id + ':repeat']);
  assert.deepEqual(events(await run(29, partial)), []);
  assert.deepEqual(events(await run(30, partial)), [
    'reminder ' + id + ':burst',
    'reminder ' + id + ':refunds',
  ]);
  assert.equal((await run(31, { report: { items: [] } })).events.length, 2);
  assert.deepEqual((await run(32, { report: { items: [] } })).events, []);
  assert.deepEqual(events(await run(33)), events(first));
  assert.ok(calls.every((c) => c.url.startsWith(origin + '/') && c.redirect === 'error'));
  assert.equal(calls[0].headers.Cookie, undefined);
  assert.equal(calls[2].headers.Cookie, cookie);
  const [filename] = readdirSync(env.ONEPAY_ALERT_DIR);
  const file = join(env.ONEPAY_ALERT_DIR, filename);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);
  const cli = spawnSync(process.execPath, ['bin/alerts.mjs', '--history'], { encoding: 'utf8', env });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).events.length, 11);
  for (const value of [cookie, token, receiver]) {
    assert.ok(!cli.stdout.includes(value));
    assert.ok(!readFileSync(file).includes(value));
  }
  env.ONEPAY_ALERT_ORIGIN = 'https://another.example.test';
  assert.deepEqual((await scanAlerts(env, { history: true })).events, []);
});

test('outages, invalid data, stale reports and logout failures keep all prior project alerts open', async (t) => {
  const { run, calls } = fixture(t);
  await run(0);
  const failure = await run(1, { fail: '/ops-api/monitor' });
  assert.equal(failure.ok, false);
  assert.equal(failure.scan, 'monitor');
  assert.deepEqual(events(failure), ['opened scanner']);
  assert.equal(calls.at(-1).url, origin + '/ops-api/logout');
  assert.doesNotMatch(JSON.stringify(failure), /op_ops_|__Host-/);
  for (const report of [
    { items: null },
    { items: [{ ...row, id: 'op_ops_private' }] },
    { items: [{ ...row, flags: {} }] },
    { items: [row, row] },
    { rules: {} },
    { items: [], asOf: new Date(start).toISOString() },
    { items: [], asOf: new Date(start + 3600000).toISOString() },
  ]) {
    const invalid = await run(2, { report });
    assert.equal(invalid.scan, 'monitor');
    assert.deepEqual(invalid.events, []);
  }
  assert.equal((await run(3, { fail: '/ops-api/logout', report: { items: [] } })).scan, 'logout');
  assert.deepEqual(events(await run(4)), ['resolved scanner']);
  assert.deepEqual(events(await run(5)), []);
  const before = calls.length;
  assert.equal((await run(6, { health: { ...health, mode: 'live' } })).scan, 'health');
  assert.equal(calls.length, before + 1);
  assert.deepEqual(events(await run(36, { fail: '/ops-api/login' })), ['reminder scanner']);
});

test('receiver requires explicit opt-in, retries by ID only to the original HTTPS target, and gets no credentials', async (t) => {
  const { run, calls, env, cookie, token } = fixture(t);
  await run(0);
  const failure = await run(1, { notify: true, report: { items: [] }, status: 302 });
  assert.equal(failure.ok, false);
  assert.deepEqual(failure.delivery, { ok: false, accepted: 0 });
  const sent = calls.at(-1);
  assert.equal(sent.url, receiver);
  assert.deepEqual(sent.headers, { 'Content-Type': 'application/json' });
  assert.equal(sent.redirect, 'error');
  assert.deepEqual(JSON.parse(sent.body).events, failure.events);
  for (const value of [cookie, token, receiver]) assert.ok(!sent.body.includes(value));
  await run(2, { report: { items: [] } });
  writeFileSync(env.ONEPAY_ALERT_NOTIFY_FILE, receiver + '-other');
  await run(3, { report: { items: [] }, notify: true });
  assert.equal(calls.filter((c) => !c.url.startsWith(origin)).length, 1);
  writeFileSync(env.ONEPAY_ALERT_NOTIFY_FILE, receiver);
  const retry = await run(4, { notify: true, report: { items: [] } });
  assert.deepEqual(retry.delivery, { ok: true, accepted: 3 });
  assert.deepEqual(JSON.parse(calls.at(-1).body).events, failure.events);
  assert.equal((await run(5, { notify: true, report: { items: [] } })).delivery.accepted, 0);
  for (const bad of [
    'http://localhost/insecure',
    'https:ambiguous',
    'https:///ambiguous',
    'https://example.test/?secret',
  ]) {
    writeFileSync(env.ONEPAY_ALERT_NOTIFY_FILE, bad);
    await assert.rejects(run(6, { notify: true }));
  }
});

test('invalid origins, unsafe key files and concurrent scans fail closed before authentication', async (t) => {
  const { env, calls, run } = fixture(t);
  for (const bad of [
    'http://external.test',
    'https://onepay.example.test/path',
    'https://user@example.test',
    'https://example.test?key=private',
    'file:///tmp',
  ]) {
    await assert.rejects(
      scanAlerts({ ...env, ONEPAY_ALERT_ORIGIN: bad }, { transport: () => calls.push('unexpected') }),
    );
  }
  if (process.platform !== 'win32') {
    chmodSync(env.ONEPAY_OPS_KEY_FILE, 0o644);
    assert.equal((await run(0)).scan, 'credentials');
    chmodSync(env.ONEPAY_OPS_KEY_FILE, 0o600);
    const file = env.ONEPAY_OPS_KEY_FILE;
    symlinkSync(file, file + '.link');
    env.ONEPAY_OPS_KEY_FILE += '.link';
    assert.equal((await run(1)).scan, 'credentials');
    env.ONEPAY_OPS_KEY_FILE = file;
  }
  assert.equal(calls.length, 0);
  const results = await Promise.allSettled([run(2), run(2)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled' && r.value.ok).length, 1);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  assert.equal(calls.length, 4);
});
