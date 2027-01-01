// Black-box test of the generated production application. Both servers are local.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseEnv } from 'node:util';
import { readFileSync } from 'node:fs';
import { OnePay } from '../packages/sdk/index.js';

const app = 'http://127.0.0.1:3193';
const baseUrl = 'http://127.0.0.1:8787';
const client = new OnePay({
  apiKey: parseEnv(readFileSync('.data/cloud.env', 'utf8')).ONEPAY_API_KEY,
  baseUrl,
});
const project = await client.project();
assert.equal(project.mode, 'test');
assert.equal(project.id, 'prj_default');
const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function check(channel) {
  const context = await browser.newContext({
    viewport: channel === 'creem' ? { width: 390, height: 844 } : { width: 1366, height: 900 },
    serviceWorkers: 'block',
  });
  try {
    await context.route('**/*', (route) =>
      [app, baseUrl].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    const statuses = [];
    page.on('response', (r) => {
      if (r.url() === app + '/api/rewrite') statuses.push(r.status());
    });
    await page.goto(app, { waitUntil: 'networkidle' });
    const rewrite = page.getByRole('button', { name: '精简文案' });
    const result = page.getByRole('region', { name: '精简结果' });
    await rewrite.click();
    await result.waitFor();
    await page.getByRole('button', { name: '换个示例' }).click();
    await rewrite.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: channel === 'creem' ? /Creem/ : /支付宝/ }).click();
    const link = dialog.locator('a[target="_blank"]');
    await link.waitFor();
    assert.equal(new URL(await link.getAttribute('href')).origin, baseUrl);
    const [receipt] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await receipt.getByRole('button', { name: '确认模拟支付' }).click();
    await receipt.getByRole('heading', { name: '模拟支付成功' }).waitFor();
    await receipt.close();
    await dialog.getByRole('button', { name: /查询付款结果/ }).click();
    await result.waitFor();
    assert.deepEqual(statuses, [200, 402, 200]);
    await page.goto(app + '/onepay');
    await page
      .getByText(/剩余 19 次/)
      .first()
      .waitFor();
    const [order] = (await client.listOrders()).items;
    assert.equal(order.channel, channel);
    assert.equal(order.remaining, 19);
    assert.equal(order.status, 'paid');
    const cancelled = await client.createCheckout({
      customerId: order.customerId,
      channel,
      idempotencyKey: randomUUID(),
    });
    assert.equal(new URL(cancelled.checkoutUrl).origin, baseUrl);
    await page.goto(cancelled.checkoutUrl);
    await page.getByRole('button', { name: '取消订单' }).click();
    await page.getByRole('heading', { name: '订单已取消' }).waitFor();
    assert.equal((await client.getOrder(cancelled.id)).status, 'cancelled');
    assert.equal((await client.balance(order.customerId)).available, 19);
    console.log('PASS', channel, 'CopyLab → 402 → checkout → retry → 19 credits + cancel');
  } finally {
    await context.close();
  }
}
try {
  for (const channel of ['alipay', 'creem']) await check(channel);
} catch (error) {
  console.error(error.message.replace(/\/checkout\/[\w.-]+/g, '/checkout/[redacted]'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
