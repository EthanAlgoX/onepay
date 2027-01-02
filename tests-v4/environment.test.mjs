import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { openLedger } from '../cloud/ledger.mjs';
import { createCloud } from '../cloud/server.mjs';
import { paymentProfile, routeEnvironment, validateBeta } from '../cloud/runtime.mjs';
import { environmentGuard } from '../cloud/edge/environment.mjs';

const origin = 'https://merchant.example.test';
const key = () => 'op_test_' + randomBytes(32).toString('hex');
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'onepay-isolation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { file: join(dir, 'profile.sqlite'), apiKey: key(), origin };
}
function inspect(file, fn) {
  const db = new DatabaseSync(file);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

test('Sites refuses conflicting gateway bindings before any payment handler runs', async () => {
  const req = new Request(origin + '/healthz');
  assert.equal(environmentGuard(req), null);
  assert.equal(
    environmentGuard(req, {
      ONEPAY_PAYMENT_ENV: 'test',
      ONEPAY_PLAN_MODE: 'mock',
      ONEPAY_DIRECT_ENABLE_LIVE: '0',
      ONEPAY_ENABLE_LIVE: '0',
    }),
    null,
  );
  for (const binding of [
    'ONEPAY_PAYMENT_ENV',
    'ONEPAY_PLAN_MODE',
    'ONEPAY_ENABLE_LIVE',
    'ONEPAY_DIRECT_ENABLE_LIVE',
    'ALIPAY_PRIVATE_KEY',
    'CREEM_API_KEY',
    'ONEPAY_CREEM_API_KEY',
    'STRIPE_SECRET_KEY',
    'ONEPAY_MERCHANTS_FILE',
  ]) {
    const res = environmentGuard(req, { [binding]: 'forbidden-value' });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('X-OnePay-Environment'), 'test');
    assert.match(res.headers.get('Cache-Control'), /no-store/);
    const body = await res.text();
    assert.ok(!body.includes(binding) && !body.includes('forbidden-value'));
    assert.equal(JSON.parse(body).error.code, 'environment_locked');
  }
  for (const mode of ['', 'test, live', 'prod', 'LIVE', 'sandbox']) {
    const res = environmentGuard(
      new Request(origin + '/v1/checkouts', { headers: { 'X-OnePay-Environment': mode } }),
    );
    assert.equal(res.status, 409);
  }
});

test('invalid or mixed self-hosted configurations fail before creating a database', (t) => {
  const cfg = temporary(t);
  const live = { paymentEnvironment: 'live', allowDirectLive: true };
  assert.equal(paymentProfile({}), 'test');
  assert.equal(paymentProfile({ billing: { mode: 'test' } }), 'test');
  assert.throws(() => validateBeta({ ONEPAY_PUBLIC_BETA: '1', ONEPAY_PAYMENT_ENV: 'live' }));
  for (const conflict of [
    { paymentEnvironment: 'unknown' },
    { allowDirectLive: true },
    { billing: { mode: 'live' } },
    { merchants: [{ mode: 'live' }] },
    { billing: { mode: 'mock', apiKey: 'creem_live_invalid' } },
    live,
    { ...live, merchants: [{ mode: 'test' }] },
    { ...live, betaProxy: true },
    { ...live, vaultKey: 'unusable' },
    { ...live, feeTest: {} },
    { ...live, billing: { mode: 'live', allowLive: true } },
    { ...live, merchants: [{ mode: 'live', apiKey: 'creem_test_invalid' }] },
  ]) {
    assert.throws(() => createCloud({ ...cfg, ...conflict }), /Conflicting OnePay payment environment/);
    assert.equal(existsSync(cfg.file), false);
  }
});

test('a ledger cannot be repurposed or rotate its project key when a different environment is requested', (t) => {
  const config = temporary(t);
  openLedger(config).close();
  const snapshot = () =>
    inspect(config.file, (db) => ({
      project: db.prepare('SELECT * FROM projects').all(),
      meta: db.prepare('SELECT * FROM meta ORDER BY name').all(),
    }));
  const before = snapshot();
  assert.ok(before.meta.some((r) => r.name === 'payment_environment' && r.value === 'test'));
  assert.throws(
    () => openLedger({ ...config, apiKey: key(), paymentEnvironment: 'live' }),
    /environment mismatch/,
  );
  assert.deepEqual(snapshot(), before);
  inspect(config.file, (db) => db.exec("UPDATE meta SET value='live' WHERE name='payment_environment'"));
  assert.throws(() => openLedger(config), /environment mismatch/);
});

test('only a recognized, test-only legacy OnePay ledger can be adopted in place', (t) => {
  const config = temporary(t);
  openLedger(config).close();
  const removeMarker = "DELETE FROM meta WHERE name='payment_environment'";
  const getSigning = "SELECT value FROM meta WHERE name='signing'";
  const signing = inspect(config.file, (db) => {
    db.exec(removeMarker);
    return db.prepare(getSigning).get().value;
  });
  assert.throws(() => openLedger({ ...config, paymentEnvironment: 'live' }), /environment mismatch/);
  openLedger(config).close();
  inspect(config.file, (db) => {
    assert.equal(db.prepare(getSigning).get().value, signing);
    db.exec(
      removeMarker + "; CREATE TABLE direct_orders(mode TEXT); INSERT INTO direct_orders VALUES('live')",
    );
  });
  assert.throws(() => openLedger(config), /environment mismatch/);
  const other = temporary(t);
  inspect(other.file, (db) => db.exec('CREATE TABLE unrelated(id TEXT)'));
  assert.throws(() => openLedger(other), /environment mismatch/);
  inspect(other.file, (db) =>
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name='meta'").get().n, 0),
  );
});

test('simulation routes never advertise themselves as production orders', () => {
  for (const path of [
    '/v1/orders',
    '/v1/checkouts',
    '/checkout/id',
    '/v1/project',
    '/portal/projects/prj_1/demo',
  ])
    assert.equal(routeEnvironment(path, 'live', 'live'), 'test');
  assert.equal(routeEnvironment('/portal/upgrade', 'live', 'mock'), 'test');
  assert.equal(routeEnvironment('/healthz', 'test'), 'test');
  assert.equal(routeEnvironment('/v1/direct/checkouts', 'test'), 'test');
});
