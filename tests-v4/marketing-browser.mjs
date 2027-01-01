// Read-only browser checks. The home checkout and pricing calculator run locally.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = process.argv[2];
const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(base);
assert.ok(local || base === 'https://onepay-beta.firmsaffron7.chatgpt.site');
assert.ok(
  process.argv.length === 3 ||
    (local && process.argv.length === 4 && process.argv[3] === '--screenshots'),
);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const ctx = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    serviceWorkers: 'block',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const errors = [],
    writes = [];
  page.on('pageerror', (e) => errors.push(e.name));
  await ctx.route('**/*', (route) => {
    const req = route.request();
    if (req.method() !== 'GET') writes.push(req.method());
    return new URL(req.url()).origin === base && req.method() === 'GET'
      ? route.continue()
      : route.abort();
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const fit = async (width) => {
    await page.setViewportSize({ width, height: width === 1400 ? 900 : 820 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow at ' + width,
    );
  };
  const snap = async (name, selector) => {
    if (!process.argv.includes('--screenshots')) return;
    await page.mouse.move(1, 1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page
      .locator(selector)
      .screenshot({ path: 'docs/images/' + name + '.png', animations: 'disabled' });
  };
  await page.goto(base + '/', { waitUntil: 'networkidle' });
  assert.match(await page.locator('h1').innerText(), /一句话/);
  for (const target of [
    '/demo',
    '/pricing',
    '/signup',
    '/login',
    '/integrations',
    '/referrals',
    '/developer',
  ])
    assert.ok(await page.locator('a[href="' + target + '"]').count(), target);
  await snap('onepay-home', '.mk-sky');
  for (const width of [320, 390, 760, 1024, 1400]) await fit(width);
  for (const channel of ['支付宝', '微信支付', 'Creem']) {
    await page.locator('.mk-methods button').filter({ hasText: channel }).click();
    await click(channel === 'Creem' ? '模拟支付 $4.99' : '模拟支付 ¥19.90');
    await page.getByText(/20 次使用包还剩 19 次/).waitFor();
    await click('重新体验');
  }
  await fit(390);
  await click('打开导航');
  await page.locator('#mk-nav a[href="/pricing"]').click();
  await page.waitForURL(base + '/pricing');
  await page.waitForLoadState('networkidle');
  await page.getByText('按项目数量选套餐', { exact: true }).waitFor();
  await click('比较权益');
  await page.locator('#mk-table').waitFor();
  for (const width of [320, 390, 760, 1024, 1400]) await fit(width);
  await click('比较权益');
  await snap('onepay-pricing', '.mk-price .mk-wrap .mk-plans');
  const net = page.getByTestId('estimated-net');
  assert.equal(await net.innerText(), '¥1,970.00');
  const rate = page.getByLabel('服务费率（%）');
  await rate.fill('2.50');
  assert.equal(await net.innerText(), '¥1,940.00');
  await click('美元');
  assert.equal(await net.innerText(), '$487.00');
  await rate.fill('10.01');
  await page.getByRole('alert').waitFor();
  assert.equal(await net.innerText(), '—');
  await rate.fill('0');
  assert.equal(await net.innerText(), '$499.00');
  await page.getByLabel('订单数量').fill('2');
  await page.getByLabel('订单单价').fill('0.50');
  await rate.fill('1');
  assert.equal(await net.innerText(), '$0.98');
  assert.equal(await page.locator('.mk-pro a').getAttribute('href'), '/plans');
  await page.locator('#mk-nav a[href="/demo"]').click();
  await page.waitForURL(base + '/demo');
  await page.getByText('收银台预览', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  console.log(
    'PASS public product site, responsive nav, three mock methods, pricing, rounding, validation, demo link and zero writes',
  );
} finally {
  await browser.close();
}
