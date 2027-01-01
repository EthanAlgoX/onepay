// Exercise the deployment commands on disposable volumes. No Docker daemon,
// operator's own credentials, public DNS records or outbound HTTP are needed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { betaDomain, loadBetaOperator } from '../cloud/beta-init.mjs';
import { createAccounts } from '../cloud/accounts.mjs';
import { createInvites } from '../cloud/invites.mjs';

const configure = fileURLToPath(new URL('../deploy/beta/configure.mjs', import.meta.url));
const init = fileURLToPath(new URL('../cloud/beta-init.mjs', import.meta.url));
const random = () => randomBytes(32).toString('hex');
const domain = 'billing.example.org';
const secretMode = (path) => {
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
};
function temp(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'onepay-beta-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
function generate(cwd, name = domain) {
  return spawnSync(process.execPath, [configure, name], { cwd, env: {}, encoding: 'utf8' });
}
function fixture(t) {
  const cwd = temp(t);
  const first = generate(cwd);
  assert.equal(first.status, 0);
  const settings = join(cwd, '.data/beta.env'),
    credentials = join(cwd, '.data/beta-operator.json');
  const env = parseEnv(readFileSync(settings, 'utf8'));
  const input = readFileSync(credentials, 'utf8');
  const account = JSON.parse(input);
  const file = join(cwd, 'cloud.sqlite');
  const config = {
    ...env,
    ONEPAY_PUBLIC_BETA: '1',
    ONEPAY_REGISTRATION: 'invite',
    ONEPAY_PLAN_MODE: 'mock',
    ONEPAY_DB: file,
    ONEPAY_ENABLE_LIVE: '0',
    ONEPAY_DIRECT_ENABLE_LIVE: '0',
  };
  function verifyRedacted({ stdout, stderr }) {
    for (const secret of [
      account.username,
      account.password,
      env.ONEPAY_API_KEY,
      env.ONEPAY_VAULT_KEY,
    ]) {
      assert.ok(!(stdout + stderr).includes(secret), 'sensitive output');
    }
  }
  verifyRedacted(first);
  function setup(overrides = {}, credentials = input) {
    const result = spawnSync(process.execPath, [init], {
      cwd,
      env: { ...config, ...overrides },
      encoding: 'utf8',
      input: credentials,
    });
    verifyRedacted(result);
    return result.status;
  }
  const load = (changes = {}) => {
    const v = { ...config, ...changes };
    return loadBetaOperator(v.ONEPAY_DB, v.ONEPAY_VAULT_KEY, v.ONEPAY_API_KEY, v.ONEPAY_PUBLIC_URL);
  };
  return { cwd, settings, credentials, env, account, file, setup, load };
}

test('beta requires one plain DNS name and creates separate private files without replacement', (t) => {
  for (const name of [
    'localhost',
    '127.0.0.1',
    'x.localhost',
    'site.invalid',
    'a.site:443',
    'https://a.com',
    'example.org/',
    'x.com\\a',
    '-x.com',
    'a..com',
    'a.com\nPORT=1',
    '%s',
    '{host}.org',
    '*.example.org',
    'x'.repeat(64) + '.com',
  ])
    assert.throws(() => betaDomain(name));
  const tmp = temp(t);
  assert.equal(generate(tmp, 'bad domain').status, 1);
  assert.equal(readdirSync(tmp).length, 0);
  const { cwd, settings, credentials, env, account } = fixture(t);
  secretMode(settings);
  secretMode(credentials);
  assert.equal(env.ONEPAY_PUBLIC_URL, 'https://' + domain);
  assert.equal(env.ONEPAY_BETA_DOMAIN, domain);
  assert.ok(/^op_test_[a-f0-9]{64}$/.test(env.ONEPAY_API_KEY));
  assert.ok(/^[a-f0-9]{64}$/.test(env.ONEPAY_VAULT_KEY));
  assert.ok(!readFileSync(settings, 'utf8').includes(account.password));
  assert.equal(generate(cwd).status, 1);
  assert.ok(JSON.parse(readFileSync(credentials, 'utf8')).password === account.password);
  rmSync(credentials);
  assert.equal(generate(cwd).status, 1);
  assert.ok(!existsSync(credentials));
  assert.ok(parseEnv(readFileSync(settings, 'utf8')).ONEPAY_VAULT_KEY === env.ONEPAY_VAULT_KEY);
});

test('fail closed on a missing, unsafe or pre-existing beta installation', (t) => {
  const { cwd, file, env, load, setup } = fixture(t);
  assert.throws(() => load());
  assert.equal(existsSync(file), false);
  for (const changes of [
    { ONEPAY_REGISTRATION: '1' },
    { ONEPAY_PUBLIC_BETA: '0' },
    { ONEPAY_DIRECT_ENABLE_LIVE: '1' },
    { ONEPAY_ENABLE_LIVE: '1' },
    { ONEPAY_OPERATOR_ID: 'dev_' + random().slice(0, 32) },
    { ONEPAY_PUBLIC_URL: 'http://' + domain },
    { ONEPAY_API_KEY: 'op_test_' + env.ONEPAY_VAULT_KEY },
    { ONEPAY_DB: 'relative.sqlite' },
  ])
    assert.equal(setup(changes), 1);
  for (const data of [
    '{}',
    '',
    'x'.repeat(1025),
    JSON.stringify({ username: 'operator_' + random().slice(0, 16), password: env.ONEPAY_VAULT_KEY }),
  ])
    assert.equal(setup({}, data), 1);
  assert.deepEqual(readdirSync(cwd), ['.data']);
  writeFileSync(file + '-wal', 'stale');
  assert.equal(setup(), 1);
  assert.equal(existsSync(file), false);
  rmSync(file + '-wal');
  const original = random();
  writeFileSync(file, original);
  assert.equal(setup(), 1);
  assert.ok(readFileSync(file, 'utf8') === original);
  assert.throws(() => load());
});

test('bootstrap can be run once, preserves invite-only signup and requires the correct operator binding', async (t) => {
  const { file, load, account, setup, cwd } = fixture(t);
  assert.equal(setup(), 0);
  secretMode(file);
  assert.ok(!readFileSync(file).includes(account.password));
  assert.equal(setup(), 1);
  assert.ok(!readdirSync(cwd).some((s) => s.startsWith('.beta-init-')));
  const operator = load();
  assert.match(operator, /^dev_[a-f0-9]{32}$/);
  assert.throws(() => load({ ONEPAY_PUBLIC_URL: 'https://other.example.org' }));
  assert.throws(() => load({ ONEPAY_API_KEY: 'op_test_' + random() }));
  assert.throws(() => load({ ONEPAY_VAULT_KEY: random() }));
  const db = new DatabaseSync(file);
  try {
    const accounts = createAccounts({ db, registration: 'invite' });
    assert.equal(db.prepare('SELECT count(*) AS n FROM developer_sessions').get().n, 0);
    const { user } = await accounts.login(account.username, account.password, 'loopback');
    assert.equal(user.id, operator);
    await assert.rejects(accounts.register('studio', random(), 'loopback'));
    const ticket = createInvites({ db }).issue();
    const merchant = await accounts.register('studio', random(), 'loopback', ticket.code);
    assert.notEqual(merchant.user.id, operator);
    assert.equal(load(), operator);
    db.prepare("UPDATE meta SET value=replace(value,?,?) WHERE name='onepay-beta-v1'").run(
      operator,
      merchant.user.id,
    );
    assert.throws(() => load());
  } finally {
    db.close();
  }
});
