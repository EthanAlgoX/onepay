import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { prepareProject, verifyProject } from '../lib/integration';

const entries = {
  express: `import express from 'express';
const app = express();
app.use(express.json());
let count = 0;
app.post('/api/rewrite', (req, res) => {
  if (!req.body.text) return res.status(422).json({ error: 'missing' });
  return res.json({ text: req.body.text, count: ++count });
});
const server = app.listen(0, '127.0.0.1');`,
  hono: `import { Hono } from 'hono';
import { serve } from '@hono/node-server';
const app = new Hono();
let count = 0;
app.post('/api/rewrite', async c => {
  const { text } = await c.req.json();
  if (!text) return c.json({ error: 'missing' }, 422);
  return c.json({ text, count: ++count });
});
const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });`,
};

for (const framework of ['express', 'hono'] as const) {
  test(`${framework} ESM copy enforces local checkout and idempotent delivery`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'onepay-node-'));
    const stop: (() => Promise<void>)[] = [];
    t.after(async () => {
      await Promise.all(stop.map((close) => close()));
      rmSync(root, { recursive: true, force: true });
    });
    const project = join(root, 'original');
    const output = join(root, 'copy');
    mkdirSync(project);
    const dependencies =
      framework === 'express' ? { express: '5' } : { hono: '4', '@hono/node-server': '2' };
    writeFileSync(join(project, 'package.json'), JSON.stringify({ type: 'module', dependencies }));
    const code =
      entries[framework] + "\nserver.once('listening', () => process.send(server.address().port));\n";
    writeFileSync(join(project, 'server.mjs'), code);
    const prompt = '每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
    const plan = prepareProject({ project, output, prompt });
    assert.equal(plan.framework, framework);
    assert.equal(plan.binding, 'local');
    assert.equal(verifyProject(output).verified, true);
    assert.equal(readFileSync(join(project, 'server.mjs'), 'utf8'), code);

    // Resolve the frameworks from the pinned MCP dependencies and the payment
    // SDKs from the root. Run only this test fixture, without inherited keys.
    symlinkSync(resolve('packages/mcp/node_modules'), join(output, 'node_modules'), 'dir');
    symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'dir');
    async function launch(sandbox: string) {
      const child = fork(join(output, 'server.mjs'), [], {
        cwd: output,
        execArgv: [],
        env: { NODE_ENV: 'test', DEMO_DB: ':memory:', ONEPAY_ALLOW_SANDBOX: sandbox },
      });
      const exited = once(child, 'exit');
      stop.push(async () => {
        child.kill();
        await exited;
      });
      const timeout = AbortSignal.timeout(15000);
      const [port] = await Promise.race([
        once(child, 'message', { signal: timeout }),
        exited.then(() => {
          throw Error('Generated app exited during startup');
        }),
      ]);
      return 'http://127.0.0.1:' + port;
    }
    const blocked = await launch('1');
    assert.equal((await fetch(blocked + '/api/onepay')).status, 503);
    const base = await launch('0');
    const page = await fetch(base + '/onepay');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type')!, /text\/html/);
    assert.equal((await fetch(base + '/onepay/bridge.js')).status, 200);
    let delivered = 0;
    for (const channel of ['alipay', 'creem']) {
      let cookie = '';
      async function call(key: string, body?: object, expected = 200, origin = base) {
        const response = await fetch(base + (key ? '/api/rewrite' : '/api/onepay'), {
          signal: AbortSignal.timeout(10000),
          method: body ? 'POST' : 'GET',
          body: body && JSON.stringify(body),
          headers: { cookie, origin, 'content-type': 'application/json', 'idempotency-key': key },
        });
        assert.equal(response.status, expected);
        assert.match(response.headers.get('cache-control')!, /no-store/);
        if (!cookie) cookie = response.headers.get('set-cookie')!.split(';')[0];
        return response.json();
      }
      const task = { text: 'private example' };
      assert.equal((await call('')).free, 1);
      await call('cross-site', task, 403, 'https://other.invalid');
      await call('fail', {}, 422);
      assert.equal((await call('')).free, 1);
      assert.equal((await call('trial', task)).count, ++delivered);
      assert.equal((await call('paid', task, 402)).code, 'ONEPAY_REQUIRED');
      await call('', { action: 'checkout', id: 'order', channel, taskId: 'paid', amount: 1 });
      for (let i = 0; i < 2; i++)
        assert.equal((await call('', { action: 'pay', id: 'order' }))[channel], 20);
      await call('failed-paid', {}, 422);
      assert.equal((await call(''))[channel], 20);
      const [one, two] = await Promise.all([call('paid', task), call('paid', task)]);
      assert.deepEqual(one, { ...task, count: ++delivered });
      assert.deepEqual(one, two);
      await call('paid', { text: 'different' }, 400);
      const state = await call('');
      assert.equal(state[channel], 19);
      assert.equal(state.orders[0].amount, channel === 'alipay' ? 1990 : 499);
      assert.doesNotMatch(JSON.stringify(state), /private example|tasks|events/);
      assert.equal((await call('', { action: 'refund', id: 'order' }))[channel], 0);
      await call('after-refund', task, 402);
    }
  });
}
