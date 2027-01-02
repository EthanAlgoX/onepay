// Local only. Exercise the actual Worker, command, SDK verifier and a loopback receiver.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { verifyWebhook } from '../packages/sdk/webhook.js';

const base = process.argv[2];
assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.equal(new URL(base).origin, base);
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock');
const hex = (n) => randomBytes(n).toString('hex');
const secret = 'whsec_' + hex(32);
const events = [];
let projectId, token;
const receiver = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const event = verifyWebhook({
    body: Buffer.concat(chunks),
    signature: req.headers['x-onepay-signature'],
    timestamp: req.headers['x-onepay-timestamp'],
    secret,
    projectId,
  });
  if (!event || req.headers.authorization || req.headers['x-onepay-event-id'] !== event.id) {
    res.writeHead(400).end();
    return;
  }
  events.push(event);
  res.writeHead(204).end();
});
receiver.listen(0, '127.0.0.1');
await once(receiver, 'listening');
const run = async (demo = false) => {
  const command = process.argv.includes('--bundled')
    ? ['build/cli/bin/onepay.mjs', 'webhook']
    : ['bin/webhook-relay.mjs'];
  const args = [...command, '--once', ...(demo ? ['--demo'] : [])];
  const result = await promisify(execFile)(process.execPath, args, {
    timeout: 25000,
    env: {
      PATH: process.env.PATH,
      ONEPAY_WEBHOOK_SOURCE: base,
      ONEPAY_WEBHOOK_TOKEN: token,
      ONEPAY_WEBHOOK_URL: 'http://127.0.0.1:' + receiver.address().port + '/notice',
      ONEPAY_WEBHOOK_SECRET: secret,
    },
  });
  assert.ok(!result.stdout.includes(token) && !result.stdout.includes(secret) && !result.stderr);
  assert.ok(result.stdout.includes('delivered'));
  if (demo) assert.ok(result.stdout.includes('验签通过'));
};
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1160, height: 900 }, serviceWorkers: 'block' });
page.setDefaultTimeout(15000);
page.on('dialog', (d) => d.accept());
await page.route('**/*', (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
const click = (name) => page.getByRole('button', { name, exact: true }).click();
const post = async (path, data = {}) => {
  const r = await page.request.post(base + path, { data, headers: { origin: base }, maxRedirects: 0 });
  assert.ok(r.ok());
  return (await r.json()).data;
};
let stage = 'signup';
try {
  await page.goto(base + '/signup', { waitUntil: 'networkidle' });
  await page.locator('[name=email]').fill('event-' + hex(14) + '@example.test');
  await page.locator('[name=password]').fill(hex(32));
  await click('注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  await page.getByLabel('项目名').fill('CopyLab');
  await click('创建项目');
  await click('已保存，隐藏密钥');
  projectId = await page.getByLabel('切换项目').inputValue();
  const project = '/console/projects/' + projectId;
  const card = page.locator('#webhooks');
  await card.locator(':scope > summary').click();
  stage = 'enable';
  await click('开启通知');
  await card.locator('aside summary').click();
  token = await card.locator('aside code').innerText();
  assert.ok(/^op_hook_[a-f0-9]{32}_[a-f0-9]{64}$/.test(token));
  await click('隐藏转发令牌');
  assert.ok((await card.innerText()).includes('ONEPAY_WEBHOOK_SOURCE=' + base));
  stage = 'test delivery';
  const { selectedId: id } = await post(project + '/checkout', {
    channel: 'alipay',
    requestId: hex(12),
  });
  await post(project + '/pay', { id });
  await post(project + '/refund', { id });
  await click('发送测试事件');
  await card.getByText('webhook.test', { exact: true }).waitFor();
  await run(true);
  assert.equal(events.length, 0);
  stage = 'actual HTTP receiver';
  for (let i = 0; i < 3; i++) await run();
  assert.deepEqual(
    events.map((e) => e.type),
    ['order.created', 'order.paid', 'order.refunded'],
  );
  assert.ok(events.every((e) => e.data.orderId === id && e.data.amount === 1990));
  await click('刷新通知');
  await card.locator('[data-status=delivered]').nth(3).waitFor();
  assert.ok(!/prj_|op_hook_|whsec_|ord_|@/.test(await card.innerText()));
  if (process.argv.includes('--screenshots'))
    await card.screenshot({ path: 'docs/images/merchant-webhooks.png' });
  await page.setViewportSize({ width: 360, height: 812 });
  await card.locator('.op-hook-row').filter({ hasText: 'order.paid' }).locator('summary').click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  stage = 'manual replay';
  await click('重新投递');
  await card.locator('[data-status=queued]').waitFor();
  await run();
  assert.deepEqual(events[3], events[1]);
  await click('停用通知');
  await card.getByRole('button', { name: '开启通知' }).waitFor();
  await post(project + '/status', { enabled: false });
  await post('/account/logout');
  console.log(
    'PASS local opt-in, test-only demo, verified order/paid/refund POSTs, mobile replay, disable and logout',
  );
} catch {
  console.error('Failed during', stage);
  process.exitCode = 1;
} finally {
  await browser.close();
  receiver.close();
}
