// GitHub Actions only. Create a random, disposable Compose project in a fresh directory.
// No admin key, simulator login or public port is needed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OnePay } from '../../packages/sdk/index.js';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Run the isolated Docker check only in CI.');
const cwd = mkdtempSync(join(tmpdir(), 'onepay-compose-check-'));
const command = fileURLToPath(new URL('./index.mjs', import.meta.url));
const port = '18787';
const run = (action) => {
  const r = spawnSync(process.execPath, [command, action, '--port', port, '--json'], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, 'Deployment command failed: ' + action);
  const value = JSON.parse(r.stdout);
  assert.equal(value.mode, 'test');
  assert.equal(value.planMode, 'mock');
  return value;
};
let dispose;
try {
  const ready = run('prepare');
  assert.equal(ready.fresh, true);
  const { project, apiKey } = JSON.parse(readFileSync(join(cwd, ready.dir, 'instance.json'), 'utf8'));
  assert.match(project, /^onepay-self-[a-f0-9]{16}$/);
  dispose = () => {
    const file = fileURLToPath(new URL('./compose.yaml', import.meta.url));
    const result = spawnSync(
      'docker',
      ['compose', '--env-file', '/dev/null', '-f', file, '-p', project, 'down', '--volumes'],
      {
        cwd,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, SELF_PORT: port, ONEPAY_API_KEY: apiKey },
        stdio: 'ignore',
      },
    );
    assert.equal(result.status, 0, 'Could not clean up isolated CI project');
  };
  run('check');
  assert.ok(run('up').healthy);
  const client = new OnePay({ baseUrl: ready.origin, apiKey });
  const created = await client.createCheckout({
    customerId: 'ci-test',
    idempotencyKey: 'ci-deployment-001',
    channel: 'alipay',
  });
  const { snapshot } = run('backup');
  assert.equal(
    readFileSync(join(cwd, ready.dir, 'backups', snapshot))
      .subarray(0, 15)
      .toString(),
    'SQLite format 3',
  );
  run('stop');
  assert.ok(run('up').healthy);
  assert.equal(run('status').healthy, true);
  assert.equal((await client.getOrder(created.id)).id, created.id);
  console.log('PASS isolated Docker self-deployment, backup, restart and persisted simulated order');
} finally {
  try {
    dispose?.();
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
