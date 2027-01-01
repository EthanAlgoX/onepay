import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { randomBytes } from 'node:crypto';
test('test setup refuses live credentials, separates app and operator secrets, never overwrites', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'onepay-setup-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, '.data');
  mkdirSync(dir);
  const s = randomBytes(20).toString('hex');
  const config = (mode) =>
    writeFileSync(
      join(dir, 'sandbox.json'),
      JSON.stringify({
        CREEM_TEST_PACK: 20,
        CREEM_TEST_PRODUCT_ID: 'prod_demo',
        CREEM_TEST_API_KEY: 'creem_' + mode + '_' + s,
      }),
    );
  const run = () => {
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./direct-sandbox.mjs', import.meta.url))],
      { cwd, env: {}, encoding: 'utf8' },
    );
    assert.ok(!/creem_|op_direct_/.test(r.stdout + r.stderr) && !(r.stdout + r.stderr).includes(s));
    return r.status;
  };
  config('live');
  assert.equal(run(), 1);
  config('test');
  assert.equal(run(), 0);
  const get = (name) => {
    const path = join(dir, 'direct-test', name);
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o077, 0);
    return readFileSync(path, 'utf8');
  };
  const env = parseEnv(get('server.env')),
    client = parseEnv(get('client.env')),
    [binding] = JSON.parse(get('merchants.json'));
  assert.ok(
    binding.mode === 'test' && binding.key === client.ONEPAY_DIRECT_KEY && binding.apiKey.endsWith(s),
  );
  assert.deepEqual(Object.keys(client).sort(), ['ONEPAY_BASE_URL', 'ONEPAY_DIRECT_KEY']);
  assert.equal(env.ONEPAY_HOST, '127.0.0.1');
  assert.equal(env.ONEPAY_DIRECT_ENABLE_LIVE, '0');
  assert.equal(env.ONEPAY_REGISTRATION, '0');
  assert.equal(env.ONEPAY_OPERATOR_ID, '');
  assert.equal(env.ONEPAY_VAULT_KEY, '');
  assert.equal(run(), 1);
  assert.ok(client.ONEPAY_DIRECT_KEY === parseEnv(get('client.env')).ONEPAY_DIRECT_KEY);
});
