// Opt-in. Use two disposable headless merchants on your own mock deployment.
// The script creates real D1 rows. No payment provider, cookies or login is used.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { OnePay } from '../packages/sdk/index.js';

const baseUrl = process.argv[2];
const root = new URL(baseUrl);
assert.ok(root.origin === baseUrl && root.protocol === 'https:');
assert.ok(process.argv[3] === '--create-test-projects');
const credentials = [process.env.ONEPAY_SMOKE_MERCHANT_A, process.env.ONEPAY_SMOKE_MERCHANT_B];
assert.ok(credentials.every((value) => /^op_service_[a-f0-9]{64}$/.test(value)));
assert.ok(credentials[0] !== credentials[1]);
delete process.env.ONEPAY_SMOKE_MERCHANT_A;
delete process.env.ONEPAY_SMOKE_MERCHANT_B;
const testId = randomUUID();
const name = 'Smoke ' + testId;
const customerId = 'buyer-' + testId;
const prompt = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const active = [];
const request = (path, options) =>
  fetch(baseUrl + path, { redirect: 'error', signal: AbortSignal.timeout(20000), ...options });
async function merchant(index, suffix = '', data, expected = 200) {
  const response = await request('/v1/merchant/projects' + suffix, {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + credentials[index],
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data && JSON.stringify(data),
  });
  assert.equal(response.status, expected, 'Merchant ' + index + ' HTTP ' + response.status);
  if (expected === 200) return (await response.json()).data;
}
async function simulate(browser, checkoutUrl) {
  const url = new URL(checkoutUrl);
  assert.ok(
    url.origin === baseUrl && /^\/checkout\/prj_[a-f0-9]{32}\.[a-f0-9-]{36}$/.test(url.pathname),
  );
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === baseUrl ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    await page.goto(checkoutUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: '确认模拟支付', exact: true }).click();
    await page.getByRole('heading', { name: '模拟支付成功' }).waitFor({ timeout: 15000 });
  } finally {
    await context.close();
  }
}
async function verify(browser) {
  const health = await request('/healthz').then((r) => r.json());
  assert.ok(
    health.ok && health.storage === 'd1' && health.mode === 'test' && health.planMode === 'mock',
  );
  for (const path of ['/console/projects', '/v1/project', '/v1/merchant/projects']) {
    assert.equal((await request(path)).status, 401);
  }
  console.log('Mock D1 and anonymous access boundaries verified.');
  for (const index of [0, 1]) {
    const { project, apiKey } = await merchant(index, '', { name, prompt });
    const sdk = new OnePay({ baseUrl, apiKey, timeoutMs: 20000 });
    active.push({ index, id: project.id, sdk });
    assert.ok(project.mode === 'test' && (await sdk.project()).id === project.id);
  }
  assert.notEqual(active[0].id, active[1].id);
  for (const { index, id, sdk } of active) {
    const other = active[1 - index];
    const matches = (await merchant(index)).projects.filter((project) => project.name === name);
    assert.deepEqual(
      matches.map((p) => p.id),
      [id],
    );
    await merchant(index, '/' + other.id, undefined, 404);
    await merchant(index, '/' + other.id + '/rotate', {}, 404);
    const channel = index ? 'creem' : 'alipay';
    const free = await sdk.reserve({ customerId, taskId: 'trial' });
    await sdk.commit(free.id);
    const task = { customerId, taskId: 'paid-task' };
    await assert.rejects(sdk.reserve(task), (e) => e.status === 402);
    const input = { customerId, channel, idempotencyKey: 'purchase' };
    const order = await sdk.createCheckout(input);
    assert.equal(order.status, 'pending');
    assert.equal(order.amount, index ? 499 : 1990);
    assert.equal((await sdk.createCheckout(input)).id, order.id);
    await assert.rejects(other.sdk.getOrder(order.id), (e) => e.status === 404);
    await simulate(browser, order.checkoutUrl);
    assert.equal((await sdk.getOrder(order.id)).status, 'paid');
    const paid = await sdk.reserve(task);
    await sdk.commit(paid.id);
    assert.equal((await sdk.balance(customerId)).available, 19);
    assert.equal((await sdk.listOrders({ customerId })).items.length, 1);
    assert.equal((await merchant(index, '/' + id)).totals[index ? 'USD' : 'CNY'].fee, index ? 5 : 20);
    assert.equal((await sdk.refund(order.id)).status, 'refunded');
    assert.equal((await sdk.balance(customerId)).available, 0);
    console.log(channel, 'trial, 402, retry, checkout, credit use, fees, refund and isolation OK.');
  }
}
async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
  try {
    await verify(browser);
  } finally {
    await browser.close();
    const results = await Promise.allSettled(
      active.map(async ({ index, id, sdk }) => {
        await merchant(index, '/' + id + '/status', { enabled: false });
        await merchant(index, '/' + id + '/rotate', {});
        await assert.rejects(sdk.project(), (e) => e.status === 401);
      }),
    );
    if (results.some((result) => result.status === 'rejected')) throw Error('Cleanup failed');
    if (active.length)
      console.log('Created test projects paused, credentials rotated and old keys rejected.');
  }
}
run().catch((error) => {
  // Never print an HTTP payload, a checkout capability or a credential.
  const location = error.stack
    ?.split('\n')
    .find((line) => line.includes('edge-public-smoke.mjs:'))
    ?.match(/:\d+:\d+/)?.[0];
  console.error(
    'Smoke test failed',
    location,
    error.name,
    error.status || '',
    error.code || '',
    error.message?.match(/Merchant [01] HTTP \d{3}|Cleanup failed/)?.[0] || '',
  );
  process.exitCode = 1;
});
