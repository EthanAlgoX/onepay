import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { OnePay } from '../packages/sdk/index.js';
import { options } from '../deploy/self/profile.mjs';

const script = fileURLToPath(new URL('../deploy/self/index.mjs', import.meta.url));
const env = {
  ...process.env,
  ONEPAY_PUBLIC_URL: 'https://unwanted.invalid',
  ONEPAY_PAYMENT_ENV: 'live',
  ONEPAY_ENABLE_LIVE: '1',
  ONEPAY_DIRECT_ENABLE_LIVE: '1',
  ONEPAY_PLAN_MODE: 'live',
  ONEPAY_API_KEY: 'ignored-host-secret',
  ONEPAY_CREEM_API_KEY: 'ignored-host-secret',
  ONEPAY_ADMIN_KEY: 'ignored-host-secret',
  ONEPAY_PUBLIC_BETA: '1',
  COMPOSE_PROJECT_NAME: 'never-used',
  COMPOSE_FILE: 'invalid',
};
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'onepay-self-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (args, success = true) => {
    const child = spawnSync(process.execPath, [script, ...args, '--json'], {
      env,
      cwd,
      encoding: 'utf8',
      timeout: 15000,
    });
    const out = child.stdout;
    assert.doesNotMatch(
      out + child.stderr,
      /op_test_|ignored-host-secret|operator_[0-9a-f]{16}|[0-9a-f]{64}/,
    );
    assert.equal(child.status, success ? 0 : 1, out);
    const value = JSON.parse(out);
    assert.equal(value.ok, success);
    return value;
  };
  return { cwd, run };
}
test('deployment profiles reject non-loopback overrides, unintended publication and snapshot paths', () => {
  for (const args of [
    ['prepare', '--port', '443'],
    ['up', '--port', '65536'],
    ['publish'],
    ['serve', '--domain', 'billing.example.org'],
    ['backup', '--port', '8787', '--port', '8888'],
    ['prepare', '--domain', '127.0.0.1'],
    ['up', '--domain', 'localhost'],
    ['up', '--domain', 'site.example.org; echo test'],
    ['up', '--port', '8000', '--domain', 'site.example.org'],
    ['restore', '--snapshot', '../backup.sqlite'],
    ['status', '--snapshot', '1234567890123-ffbbaa66.sqlite'],
    ['up', '--live'],
    ['prepare', '--domain', 'https://billing.example.org'],
  ])
    assert.throws(() => options(args));
});
test('repeated prepares preserve isolated credentials and reject invalid or missing keys', (t) => {
  const { cwd, run } = fixture(t);
  const created = run(['prepare']);
  const path = join(cwd, created.dir, 'instance.json');
  const original = readFileSync(path, 'utf8');
  assert.ok(created.fresh);
  assert.equal(run(['prepare']).fresh, false);
  assert.equal(readFileSync(path, 'utf8'), original);
  const other = run(['prepare', '--node']);
  assert.notEqual(created.dir, other.dir);
  assert.notEqual(
    JSON.parse(original).apiKey,
    JSON.parse(readFileSync(join(cwd, other.dir, 'instance.json'))).apiKey,
  );
  if (process.platform !== 'win32') {
    assert.equal(statSync(path).mode & 0o777, 0o600);
    chmodSync(path, 0o644);
    run(['prepare'], false);
    chmodSync(path, 0o600);
  }
  writeFileSync(path, '{"origin":"https://bad.invalid"}');
  run(['prepare'], false);
  assert.equal(readFileSync(path, 'utf8'), '{"origin":"https://bad.invalid"}');
  renameSync(path, path + '.prev');
  run(['prepare'], false);
  assert.equal(existsSync(path), false);
  if (process.platform !== 'win32') {
    symlinkSync(path + '.prev', path);
    run(['prepare'], false);
  }
});
const docker = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0;
test(
  'real Docker Compose rendering ignores host flags and accepts both isolated profiles',
  { skip: !docker },
  (t) => {
    const { cwd, run } = fixture(t);
    for (const args of [
      ['--port', '12345'],
      ['--domain', 'billing.example.org'],
    ]) {
      const p = run(['prepare', ...args]);
      if (p.profile === 'invite') assert.ok(existsSync(join(cwd, p.dir, 'operator.json')));
      assert.equal(run(['check', ...args]).mode, 'test');
    }
  },
);
async function freePort() {
  const sock = createServer();
  sock.listen(0, '127.0.0.1');
  await once(sock, 'listening');
  const port = String(sock.address().port);
  await new Promise((resolve) => sock.close(resolve));
  return port;
}
test(
  'Node serves a simulated order, backs up a live WAL, guards restore, and recovers into an empty location',
  { timeout: 45000 },
  async (t) => {
    const { cwd, run } = fixture(t);
    const port = await freePort();
    const args = ['--node', '--port', port];
    const svc = spawn(
      process.execPath,
      ['--experimental-strip-types', script, 'serve', '--port', port, '--json'],
      { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    try {
      const ready = await new Promise((ok, reject) => {
        svc.stdout.once('data', (b) => ok(JSON.parse(String(b))));
        svc.once('exit', (code) => reject(Error('server exit ' + code)));
      });
      assert.ok(ready.healthy);
      const { apiKey } = JSON.parse(readFileSync(join(cwd, ready.dir, 'instance.json'), 'utf8'));
      const client = new OnePay({ baseUrl: ready.origin, apiKey });
      assert.equal((await client.project()).mode, 'test');
      assert.equal(run(['status', ...args]).healthy, true);
      const order = await client.createCheckout({
        customerId: 'first',
        channel: 'creem',
        idempotencyKey: 'test-deploy-001',
      });
      assert.equal(new URL(order.checkoutUrl).origin, ready.origin);
      const { snapshot } = run(['backup', ...args]);
      const dir = join(cwd, ready.dir),
        file = join(dir, 'cloud.sqlite');
      const archived = join(dir, 'backups', snapshot);
      assert.equal(readFileSync(archived).subarray(0, 15).toString(), 'SQLite format 3');
      const stop = once(svc, 'exit');
      svc.kill('SIGTERM');
      await stop;
      run(['restore', ...args, '--snapshot', snapshot], false);
      renameSync(file, file + '.before');
      const config = join(dir, 'instance.json'),
        original = readFileSync(config, 'utf8');
      const mismatch = { ...JSON.parse(original), apiKey: 'op_test_' + 'a'.repeat(64) };
      writeFileSync(config, JSON.stringify(mismatch));
      run(['restore', ...args, '--snapshot', snapshot], false);
      assert.equal(existsSync(file), false);
      writeFileSync(config, original);
      run(['restore', ...args, '--snapshot', snapshot]);
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        assert.equal(db.prepare('SELECT count(*) AS n FROM orders WHERE id=?').get(order.id).n, 1);
      } finally {
        db.close();
      }
    } finally {
      if (svc.exitCode === null && svc.signalCode === null) {
        svc.kill('SIGKILL');
        await once(svc, 'exit').catch(() => {});
      }
    }
  },
);
