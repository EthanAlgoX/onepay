// Every database and credential in this file is ephemeral. No provider traffic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaults, fail, openLedger } from './ledger.mjs';
import { createAccounts } from './accounts.mjs';
import { createDirect } from './direct.mjs';
import { createMerchantSetup } from './merchant-setup.mjs';

const random = () => randomBytes(32).toString('hex');
const origin = 'https://test.example';
const input = () => ({ apiKey: 'creem_test_' + random(), productId: 'prod_demo' });
const product = {
  object: 'product',
  id: 'prod_demo',
  mode: 'test',
  status: 'active',
  billing_type: 'onetime',
  price: 499,
  currency: 'USD',
};
function fixture(t) {
  const ledger = openLedger({ file: ':memory:', origin, apiKey: 'op_test_' + random() });
  t.after(() => ledger.close());
  const project = ledger.provision(defaults).project.id;
  const vaultKey = random();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return Response.json(product);
  };
  const open = (options = {}) =>
    createMerchantSetup(ledger, { vaultKey, fetchImpl, now: () => 0, ...options });
  const setup = open();
  const row = () =>
    ledger.db.prepare('SELECT * FROM merchant_requests ORDER BY rowid DESC LIMIT 1').get();
  return { ledger, project, calls, fetchImpl, setup, open, row };
}

test('verified test product enters review, and only approved projects can use direct keys', async (t) => {
  const { ledger, project, calls, fetchImpl, setup, open, row } = fixture(t);
  const data = input();
  assert.equal(setup.describe(project), null);
  assert.equal(setup.enabled, true);
  const pending = await setup.submit(project, data);
  assert.equal(calls.length, 1);
  const [{ url, opts }] = calls;
  assert.equal(url, 'https://test-api.creem.io/v1/products/prod_demo');
  assert.equal(opts.method, 'GET');
  assert.equal(opts.headers['x-api-key'], data.apiKey);
  assert.equal(opts.redirect, 'error');
  assert.equal(opts.credentials, 'omit');
  assert.match(pending.id, /^msr_[0-9a-f]{32}$/);
  assert.deepEqual(pending, {
    id: pending.id,
    projectId: project,
    productId: data.productId,
    status: 'pending',
    createdAt: new Date(0).toISOString(),
  });
  assert.deepEqual(open().describe(project), pending);
  assert.deepEqual(setup.list(), [pending]);
  assert.deepEqual(setup.bindings(), []);
  assert.ok(!Buffer.from(row().sealed).includes(data.apiKey));
  assert.throws(() => setup.rotate(project), { status: 409 });
  assert.throws(() => setup.review('prj_default', pending.id, 'approve'), { status: 409 });
  assert.throws(() => setup.review(project, pending.id, 'auto'), { status: 400 });
  const approved = ledger.transact(() => setup.review(project, pending.id, 'approve'));
  assert.deepEqual(approved, { ...pending, status: 'approved' });
  assert.throws(() => setup.review(project, pending.id, 'reject'), { status: 409 });
  const { key } = ledger.transact(() => setup.rotate(project));
  assert.match(key, /^op_direct_[a-f0-9]{64}$/);
  assert.deepEqual(open().bindings(), [{ ...data, projectId: project, key, mode: 'test' }]);
  assert.deepEqual(open().list(), [approved]);
  for (const s of [data.apiKey, key]) assert.ok(!Buffer.from(row().sealed).includes(s));
  const reload = () => createDirect(ledger, { origin, merchants: setup.bindings(), fetchImpl });
  const direct = reload();
  assert.deepEqual(direct.describe(project), { mode: 'test', productId: data.productId });
  const path = '/v1/direct/orders/dir_' + '0'.repeat(32);
  await assert.rejects(direct.request(key, 'GET', path), { status: 404 });
  const next = setup.rotate(project);
  const fresh = reload();
  await assert.rejects(direct.request(key, 'GET', path), { status: 401 });
  await assert.rejects(fresh.request(key, 'GET', path), { status: 401 });
  await assert.rejects(fresh.request(next.key, 'GET', path), { status: 404 });
  assert.equal(calls.length, 1);
});

test('rejection clears stored credentials and a stale approval cannot accept a resubmission', async (t) => {
  const { ledger, project, setup, row, open } = fixture(t);
  const data = input();
  const first = await setup.submit(project, data);
  ledger.enable(project, false);
  assert.throws(() => setup.review(project, first.id, 'approve'), { status: 403 });
  const rejected = setup.review(project, first.id, 'reject');
  assert.deepEqual(rejected, { ...first, status: 'rejected' });
  assert.equal(row().sealed, null);
  assert.equal(row().fingerprint, null);
  assert.deepEqual(open({ vaultKey: undefined }).list(), [rejected]);
  ledger.enable(project, true);
  const next = await setup.submit(project, data);
  assert.notEqual(first.id, next.id);
  assert.throws(() => setup.review(project, first.id, 'approve'), { status: 409 });
  assert.deepEqual(setup.list(), [next, rejected]);
  assert.deepEqual(setup.describe(project), next);
});

test('approval and rotation roll back if activating the new binding fails', async (t) => {
  const { ledger, project, setup } = fixture(t);
  const pending = await setup.submit(project, input());
  const approve = () => setup.review(project, pending.id, 'approve');
  const rollback = (fn) => {
    assert.throws(
      () =>
        ledger.transact(() => {
          fn();
          assert.equal(setup.bindings().length, 1);
          throw Error('reload failed');
        }),
      /reload failed/,
    );
  };
  rollback(approve);
  assert.deepEqual(setup.describe(project), pending);
  approve();
  const old = setup.bindings();
  rollback(() => setup.rotate(project));
  assert.deepEqual(setup.bindings(), old);
});

test('disabled vault, malformed input, static projects and reserved credentials never reach Creem', async (t) => {
  const { open, project, calls, ledger, setup } = fixture(t);
  const data = input();
  const disabled = open({ vaultKey: undefined });
  assert.equal(disabled.enabled, false);
  assert.deepEqual(disabled.bindings(), []);
  await assert.rejects(disabled.submit(project, data), { status: 403 });
  for (const bad of [
    null,
    {},
    { ...data, mode: 'live' },
    { ...data, apiKey: 'creem_live_' + random() },
    { ...data, productId: 'prod_../bad' },
    { ...data, apiKey: data.apiKey + '\n' },
  ])
    await assert.rejects(setup.submit(project, bad), { status: 400 });
  const staticMerchants = [{ projectId: 'prj_default', ...data, webhookSecret: input().apiKey }];
  const billing = { ...input(), webhookSecret: input().apiKey };
  const service = open({ staticMerchants, billing });
  await assert.rejects(service.submit('prj_default', input()), { status: 409 });
  for (const apiKey of [
    data.apiKey,
    staticMerchants[0].webhookSecret,
    billing.apiKey,
    billing.webhookSecret,
  ])
    await assert.rejects(service.submit(project, { ...data, apiKey }), { status: 409 });
  const other = ledger.provision({ ...defaults, channels: ['alipay'] }).project.id;
  await assert.rejects(service.submit(other, input()), { status: 409 });
  assert.equal(calls.length, 0);
});

test('preflight fails closed on an invalid product, upstream failure or redirect without reflecting secrets', async (t) => {
  const { open, project, setup } = fixture(t);
  const data = input();
  for (const patch of [
    { object: 'order' },
    { mode: 'prod' },
    { id: 'prod_other' },
    { price: 500 },
    { price: '499' },
    { currency: 'EUR' },
    { status: 'archived' },
    { pay_what_you_want: true },
    { billing_type: 'recurring' },
  ]) {
    const service = open({ fetchImpl: async () => Response.json({ ...product, ...patch }) });
    await assert.rejects(service.submit(project, data), { code: 'product_mismatch' });
  }
  for (const fetchImpl of [
    async () => {
      throw Error(data.apiKey);
    },
    async () => new Response(data.apiKey, { status: 403 }),
    async () => ({ ok: true, redirected: true, json: async () => product }),
  ]) {
    await assert.rejects(
      open({ fetchImpl }).submit(project, data),
      (err) => err.status === 502 && !String(err).includes(data.apiKey),
    );
  }
  assert.deepEqual(setup.list(), []);
});

test('concurrent checks revalidate project eligibility and credential ownership after the network wait', async (t) => {
  const { open, project, setup, ledger } = fixture(t);
  const data = input();
  const paused = open({
    fetchImpl: async () => {
      ledger.enable(project, false);
      return Response.json(product);
    },
  });
  await assert.rejects(paused.submit(project, data), { status: 403 });
  ledger.enable(project, true);
  const results = await Promise.allSettled([
    setup.submit(project, data),
    setup.submit('prj_default', data),
    setup.submit(project, input()),
  ]);
  assert.deepEqual(
    results.map((r) => r.reason?.status),
    [undefined, 409, 409],
  );
  const pending = setup.describe(project);
  setup.review(project, pending.id, 'approve');
  await assert.rejects(setup.submit('prj_default', data), { status: 409 });
  assert.equal(setup.list().length, 1);
});

test('missing or incorrect vault, conflicting restart configuration and altered metadata are refused', async (t) => {
  const { open, project, setup, ledger } = fixture(t);
  const data = input();
  const error = { code: 'merchant_config' };
  assert.throws(() => open({ vaultKey: 'F'.repeat(64) }), error);
  const pending = await setup.submit(project, data);
  for (const options of [
    { vaultKey: undefined },
    { vaultKey: random() },
    { billing: data },
    { staticMerchants: [{ projectId: project, ...input() }] },
  ])
    assert.throws(() => open(options), error);
  ledger.db.exec("UPDATE merchant_requests SET status='approved'");
  assert.throws(() => setup.bindings(), error);
  ledger.db.exec("UPDATE merchant_requests SET status='pending'");
  setup.review(project, pending.id, 'approve');
  ledger.db.exec("UPDATE merchant_requests SET project='prj_default'");
  assert.throws(() => open(), error);
});

test('a session invalidated during the product check cannot commit an application', async (t) => {
  const { project, setup, calls } = fixture(t);
  await assert.rejects(
    setup.submit(project, input(), () => {
      assert.equal(calls.length, 1);
      fail(401, 'session_expired', 'Session expired');
    }),
    { status: 401 },
  );
  assert.deepEqual(setup.list(), []);
  assert.equal((await setup.submit(project, input())).status, 'pending');
});

test('operator command only bootstraps a known local developer in a new private file', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'onepay-operator-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const id = 'dev_' + random().slice(0, 32);
  const output = join(cwd, '.data/operator.env');
  const config = join(cwd, '.data/cloud.env');
  const command = fileURLToPath(new URL('./operator.mjs', import.meta.url));
  const run = (developer, env = {}) =>
    spawnSync(process.execPath, [command, developer], { cwd, env, encoding: 'utf8' });
  const refuse = (developer, env) => {
    assert.equal(run(developer, env).status, 1);
    assert.equal(existsSync(output), false);
  };
  refuse(id);
  mkdirSync(join(cwd, '.data'));
  const settings = 'ONEPAY_DB=test.sqlite\n';
  writeFileSync(config, settings);
  const db = openLedger({ file: join(cwd, 'test.sqlite'), origin, apiKey: 'op_test_' + random() });
  t.after(() => db.close());
  createAccounts(db);
  refuse(id);
  db.db
    .prepare("INSERT INTO developers VALUES(?,'operator',?,?,0)")
    .run(id, Buffer.alloc(16), Buffer.alloc(32));
  refuse('operator');
  refuse(id, { ONEPAY_OPERATOR_ID: id });
  refuse(id, { ONEPAY_VAULT_KEY: random() });
  writeFileSync(config, settings + 'ONEPAY_VAULT_KEY=' + random() + '\n');
  refuse(id);
  writeFileSync(config, settings);
  const result = run(id);
  assert.equal(result.status, 0, result.stderr);
  const file = readFileSync(output, 'utf8');
  const [, vault] = file.match(/^ONEPAY_VAULT_KEY=([a-f0-9]{64})$/m);
  assert.equal(file, 'ONEPAY_OPERATOR_ID=' + id + '\nONEPAY_VAULT_KEY=' + vault + '\n');
  if (process.platform !== 'win32') assert.equal(statSync(output).mode & 0o777, 0o600);
  assert.ok(!(result.stdout + result.stderr).includes(vault));
  assert.equal(run(id).status, 1);
  assert.equal(readFileSync(output, 'utf8'), file);
  assert.equal(readFileSync(config, 'utf8'), settings);
  const merchant = createMerchantSetup(db, {
    vaultKey: vault,
    fetchImpl: async () => Response.json(product),
  });
  await merchant.submit('prj_default', input());
  rmSync(output);
  refuse(id);
});
