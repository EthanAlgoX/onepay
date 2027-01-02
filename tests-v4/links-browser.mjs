// Disposable loopback accounts only. A separate browser context plays the guest.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';

const [base, ...flags] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.equal(new URL(base).origin, base);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(15000);
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => errors.push(e.name));
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  return page;
}
const click = (p, name) => p.getByRole('button', { name, exact: true }).click();
const fit = async (p) =>
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
const hex = () => randomBytes(20).toString('hex');
const merchant = await open(1220);
const guest = await open(390);
let endpoint;
try {
  await merchant.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(s) {
          window.link = s;
        },
      },
    }),
  );
  await merchant.goto(base + '/signup', { waitUntil: 'networkidle' });
  await merchant.locator('[name=email]').fill('link-' + hex() + '@example.test');
  await merchant.locator('[name=password]').fill(hex());
  await click(merchant, '注册并进入工作台');
  await merchant.waitForURL(base + '/merchant');
  await merchant.getByLabel('项目名').fill('CopyLab');
  await click(merchant, '创建项目');
  await click(merchant, '已保存，隐藏密钥');
  endpoint = base + '/console/projects/' + (await merchant.getByLabel('切换项目').inputValue());
  const panel = merchant.locator('#links');
  await panel.locator('summary').click();
  await click(panel, '创建支付链接');
  await click(panel, '复制链接');
  const url = await merchant.evaluate(() => window.link);
  assert.ok(url.startsWith(base + '/pay/'));
  await click(panel, '优惠码');
  await panel.getByLabel('优惠码名称').fill('WELCOME20');
  await panel.getByLabel('可用名额').fill('1');
  await click(panel, '创建优惠码');
  await panel.getByText(/WELCOME20 · 减免/).waitFor();
  await fit(merchant);
  await guest.goto(url);
  await fit(guest);
  assert.equal((await guest.request.get(endpoint + '/links')).status(), 401);
  await guest.getByLabel(/Creem/).check();
  await guest.getByLabel(/优惠码/).fill('welcome20');
  await click(guest, '预览实付金额');
  await guest.getByText('US$3.99', { exact: true }).waitFor();
  assert.equal((await (await merchant.request.get(endpoint)).json()).data.orders.length, 0);
  await guest.getByText('重新选择').click();
  await guest.getByLabel(/支付宝/).check();
  await guest.getByLabel(/优惠码/).fill('WELCOME20');
  await click(guest, '预览实付金额');
  await guest.getByText('¥15.92', { exact: true }).waitFor();
  await fit(guest);
  if (flags.length) await guest.screenshot({ path: 'docs/images/link-preview.png' });
  await click(guest, '确认模拟支付');
  await guest.getByText('模拟支付成功').waitFor();
  await fit(guest);
  await click(panel, '刷新列表');
  await panel.getByText('名额已满').waitFor();
  assert.match(await panel.innerText(), /已用 1 \/ 10/);
  await click(merchant, '刷新订单');
  await merchant.getByText(/已优惠.*3\.98/).waitFor();
  await guest.goto(url);
  await guest.getByLabel(/Creem/).check();
  await click(guest, '预览实付金额');
  await guest.getByText('US$4.99', { exact: true }).first().waitFor();
  await click(guest, '确认模拟支付');
  await guest.getByText('模拟支付成功').waitFor();
  await click(panel, '刷新列表');
  await panel.getByText(/已用 2 \/ 10/).waitFor();
  await merchant.setViewportSize({ width: 375, height: 844 });
  await fit(merchant);
  await merchant.setViewportSize({ width: 1120, height: 900 });
  if (flags.length) {
    assert.doesNotMatch(await panel.innerText(), /prj_|op_test_|https?:|@/);
    await panel.screenshot({ path: 'docs/images/merchant-links.png', animations: 'disabled' });
  }
  await click(panel, '停用链接');
  await panel.getByText('已停用', { exact: true }).waitFor();
  assert.equal((await guest.goto(url)).status(), 409);
  assert.equal(await guest.locator('form').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'PASS two isolated browsers, quote correction, discount, Alipay and Creem simulation, revocation and mobile widths',
  );
} finally {
  if (endpoint)
    await merchant.request
      .post(endpoint + '/status', {
        headers: { origin: base },
        data: { enabled: false },
        maxRedirects: 0,
      })
      .catch(() => {});
  await browser.close();
}
