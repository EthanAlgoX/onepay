// Disposable loopback site and synthetic identities only. Never call a gateway.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';

const base = process.argv[2];
assert.ok(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base) && new URL(base).origin === base);
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
async function visit() {
  const page = await browser.newPage({ viewport: { width: 360, height: 860 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e.name));
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  return page;
}
const merchant = await visit();
const guest = await visit();
const click = (page, name) =>
  page.getByRole('button', { name, exact: typeof name === 'string' }).click();
const fits = async (page) =>
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
const hex = () => randomBytes(24).toString('hex');
let endpoint;
try {
  await merchant.goto(base + '/demo', { waitUntil: 'networkidle' });
  await click(merchant, '双美元渠道');
  await click(merchant, /海外 · Stripe/);
  await click(merchant, '确认模拟支付');
  await merchant.getByText('海外 · Stripe 模拟支付成功，已增加 20 次。', { exact: true }).waitFor();
  await fits(merchant);
  await merchant.getByRole('link', { name: '免费创建项目' }).click();
  await merchant.waitForURL(base + '/signup');
  await merchant.locator('[name=email]').fill('stripe-' + hex() + '@example.test');
  await merchant.locator('[name=password]').fill(hex());
  await click(merchant, '注册并进入工作台');
  await merchant.waitForURL(base + '/merchant');
  await merchant.getByLabel('项目名').fill('USD test');
  assert.match(await merchant.getByLabel('收费指令').inputValue(), /Creem 和 Stripe/);
  await click(merchant, '移除 Stripe');
  await click(merchant, '加微信支付');
  await click(merchant, '加 Stripe');
  await click(merchant, '创建项目');
  await click(merchant, '已保存，隐藏密钥');
  const pid = await merchant.getByLabel('切换项目').inputValue();
  assert.match(pid, /^prj_[a-f0-9]{32}$/);
  endpoint = base + '/console/projects/' + pid;
  const detail = async () => (await (await merchant.request.get(endpoint)).json()).data;
  assert.deepEqual((await detail()).project.channels, ['alipay', 'wechat', 'creem', 'stripe']);
  await click(merchant, '一键验收全部渠道');
  await merchant.getByText('已通过 4 / 4', { exact: true }).waitFor();
  const route = merchant.locator('.op-route');
  await route.locator('summary').click();
  await route.getByLabel('结算币种').selectOption('USD');
  await route.getByText('Creem / Stripe · USD 4.99').waitFor();
  await route.getByLabel('指定渠道').selectOption('stripe');
  await route.getByText('Stripe · USD 4.99', { exact: true }).waitFor();
  await fits(merchant);
  assert.equal((await detail()).orders.length, 0);
  await click(merchant, '精简文案');
  await merchant.getByText('任务已完成，剩余 0 次。', { exact: true }).waitFor();
  await click(merchant, '精简文案');
  await click(merchant, /^Stripe.*4\.99/);
  await click(merchant, '确认模拟支付');
  await merchant.getByText('任务已完成，剩余 19 次。', { exact: true }).waitFor();
  const data = await detail();
  assert.equal(data.balance.stripe, 19);
  assert.equal(data.balance.creem, 0);
  assert.equal(data.orders.length, 1);
  assert.equal(data.orders[0].fee, 5);
  assert.equal(data.orders[0].currency, 'USD');
  const links = merchant.locator('#links');
  await links.locator('summary').click();
  await click(links, '创建支付链接');
  const url = await links.locator('a[href*="/pay/"]').getAttribute('href');
  assert.ok(url.startsWith(base + '/pay/'));
  await guest.goto(url);
  await guest.getByLabel(/Stripe/).check();
  await click(guest, '预览实付金额');
  await guest.getByText('US$4.99', { exact: true }).first().waitFor();
  assert.equal((await detail()).orders.length, 1);
  await click(guest, '确认模拟支付');
  await guest.getByText('模拟支付成功').waitFor();
  await fits(guest);
  const { orders } = await detail();
  assert.equal(orders.length, 2);
  assert.ok(
    orders.every((row) => row.channel === 'stripe' && row.amount === 499 && row.status === 'paid'),
  );
  await merchant.goto(base + '/usage?project=' + pid, { waitUntil: 'networkidle' });
  assert.equal(await merchant.locator('[data-source=stripe] b').innerText(), '1 次');
  await fits(merchant);
  assert.deepEqual(errors, []);
  console.log(
    'PASS Stripe preview, quote handoff, 4 channels, test purchase, task retry, public link and usage',
  );
} finally {
  if (endpoint)
    await merchant.request
      .post(endpoint + '/status', { headers: { origin: base }, data: { enabled: false } })
      .catch(() => {});
  await browser.close();
}
