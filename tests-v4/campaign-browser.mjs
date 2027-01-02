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
  await merchant.locator('[name=email]').fill('campaign-' + hex() + '@example.test');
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
  await click(panel, '优惠活动');
  const local = (hours) => {
    const time = new Date(Date.now() + hours * 3600000);
    return new Date(+time - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  async function create(name, code, start) {
    await panel.getByLabel(/活动名称/).fill(name);
    await panel.getByLabel('优惠码名称').fill(code);
    await panel.getByLabel(/开始时间/).fill(start);
    await panel.getByLabel('结束时间').fill(local(48));
    await click(panel, '创建活动');
    const row = panel.locator('article').filter({ hasText: code });
    await row.getByText(name, { exact: true }).waitFor();
    return row;
  }
  const scheduled = await create('周末预告', 'WEEKEND20', local(24));
  await scheduled.getByText('未开始').waitFor();
  async function preview(code, channel) {
    await guest.goto(url);
    await guest.getByLabel(channel).check();
    await guest.getByLabel(/优惠码/).fill(code);
    await click(guest, '预览实付金额');
  }
  await preview('WEEKEND20', /Creem/);
  await guest.getByText(/优惠码不可用/).waitFor();
  const live = await create('新客限时特惠', 'HELLO20', '');
  await live.getByText('可用', { exact: true }).waitFor();
  await preview('hello20', /Creem/);
  await guest.getByText('新客限时特惠', { exact: true }).waitFor();
  await click(live, '暂停活动');
  await live.getByText('已暂停', { exact: true }).waitFor();
  await click(live, '恢复活动');
  await live.getByText('可用', { exact: true }).waitFor();
  await click(guest, '确认模拟支付');
  await guest.getByText(/请重新预览/).waitFor();
  assert.equal((await (await merchant.request.get(endpoint)).json()).data.orders.length, 0);
  for (const [channel, price] of [
    [/Creem/, 'US$3.99'],
    [/支付宝/, '¥15.92'],
  ]) {
    await preview('HELLO20', channel);
    await guest.getByText(price, { exact: true }).waitFor();
    await fit(guest);
    await click(guest, '确认模拟支付');
    await guest.getByText('模拟支付成功').waitFor();
  }
  await click(panel, '刷新列表');
  await live.getByText(/已用 2 \/ 10/).waitFor();
  const results = await live.innerText();
  assert.match(results, /USD.*实付 US\$3\.99.*减免 US\$1\.00/);
  assert.match(results, /CNY.*实付 ¥15\.92.*减免 ¥3\.98/);
  assert.equal((await guest.request.get(endpoint + '/links')).status(), 401);
  await fit(merchant);
  await merchant.setViewportSize({ width: 375, height: 844 });
  await fit(merchant);
  await merchant.setViewportSize({ width: 1200, height: 1024 });
  if (flags.length) {
    assert.doesNotMatch(await panel.innerText(), /prj_|op_test_|https?:|@/);
    await panel.screenshot({ path: 'docs/images/campaigns.png', animations: 'disabled' });
  }
  await click(live, '停用活动');
  await live.getByText('已停用', { exact: true }).waitFor();
  await preview('HELLO20', /Creem/);
  await guest.getByText(/优惠码不可用/).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS campaign schedule, quote invalidation after resume, CNY/USD mock totals, revocation and mobile layout',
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
