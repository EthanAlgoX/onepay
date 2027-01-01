import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NextRequest } from 'next/server';
import { prepareProject, verifyProject } from '../lib/integration';

process.env.DEMO_DB = ':memory:';
process.env.ONEPAY_ALLOW_SANDBOX = '0';
delete process.env.ONEPAY_LOCAL_KEY;
delete process.env.ONEPAY_CLOUD_KEY;
delete process.env.ONEPAY_CLOUD_URL;
type Handler = (req: NextRequest) => Promise<Response>;

// Only load the bundled sample, never a folder selected by the user.
test('生成的 CopyLab 路由在付费前拦截，失败不扣，重复提交只消耗一次，账单不含业务结果', async (t) => {
  mkdirSync('build', { recursive: true });
  const dir = mkdtempSync(resolve('build', 'test-copylab-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'app');
  prepareProject({
    project: resolve('example/copylab'),
    output,
    prompt: '每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  });
  assert.equal(verifyProject(output).verified, true);
  const load = (file: string) => import(pathToFileURL(join(output, file)).href);
  const rewrite: Handler = (await load('app/api/rewrite/route.ts')).POST;
  const billing: Handler = (await load('app/api/onepay/route.ts')).POST;
  const host = '127.0.0.1:3192';
  const origin = 'http://' + host;
  let cookie = '';
  const invoke = async (task: string, body?: object, expected = 200) => {
    const fn = task ? rewrite : billing;
    const req = new NextRequest(origin + (task ? '/api/rewrite' : '/api/onepay'), {
      method: body ? 'POST' : 'GET',
      headers: { host, origin, cookie, 'content-type': 'application/json', 'idempotency-key': task },
      body: body && JSON.stringify(body),
    });
    const res = await fn(req);
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie')!.split(';')[0];
    assert.equal(res.status, expected);
    return res.json();
  };
  assert.equal((await invoke('')).free, 1);
  await invoke('bad', { text: '' }, 400);
  assert.equal((await invoke('')).free, 1);
  const data = { text: '我们将会进行一个详细的说明' };
  assert.equal((await invoke('first', data)).result, '我们会详细说明。');
  assert.equal((await invoke('again', data, 402)).code, 'ONEPAY_REQUIRED');
  await invoke('', { action: 'checkout', id: 'order', taskId: 'again', channel: 'creem', amount: 1 });
  assert.equal((await invoke('', { action: 'pay', id: 'order' })).creem, 20);
  const runs = await Promise.all([invoke('again', data), invoke('again', data)]);
  assert.deepEqual(runs[0], runs[1]);
  await invoke('again', { text: '另一件事' }, 400);
  const state = await invoke('');
  assert.equal(state.creem, 19);
  assert.equal(state.orders[0].amount, 499);
  assert.ok(!('tasks' in state || JSON.stringify(state).includes('详细说明')));
  cookie = '';
  assert.equal((await invoke('')).creem, 0);
});
