// Read-only browser checks. The home checkout and pricing calculator run locally.
import assert from 'node:assert/strict';
import { isPublicPreview, watchPreview } from './read-only-preview.mjs';
import { chromium } from 'playwright-core';

const base = process.argv[2];
const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(base);
assert.ok(local || isPublicPreview(base));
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
  const verifyPreview = await watchPreview(page, base);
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
  for (const channel of ['支付宝', '微信支付', 'Creem', 'Stripe']) {
    await page.locator('.mk-methods button').filter({ hasText: channel }).click();
    await click(['Creem', 'Stripe'].includes(channel) ? '模拟支付 $4.99' : '模拟支付 ¥19.90');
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
  await page.waitForLoadState('networkidle');
  await page.getByText('收银台预览', { exact: true }).waitFor();
  await click('使用 1 次');
  await page.getByText('次数已用完，请选择次数包继续。', { exact: true }).waitFor();
  await page.getByRole('button', { name: '海外 · Creem' }).click();
  await click('确认模拟支付');
  await page.getByText('海外 · Creem 模拟支付成功，已增加 20 次。', { exact: true }).waitFor();
  await click('使用 1 次');
  await page.getByText('19', { exact: true }).waitFor();
  verifyPreview();

  // Inspect server-rendered auth links before hydration. Disabling JS also avoids
  // the signup form's mail-options POST. No credentials or OAuth requests.
  const anon = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: 'block' });
  const access = await anon.newPage();
  access.setDefaultTimeout(15000);
  const verifyAccess = await watchPreview(access, base);
  const sample = 'prj_' + '0'.repeat(32);
  for (const slug of ['plans', 'usage']) {
    const query = '?next=' + slug + (slug === 'usage' ? '&project=' + sample : '');
    const destination = '/' + slug + (slug === 'usage' ? '?project=' + sample : '');
    await access.goto(base + destination, { waitUntil: 'domcontentloaded' });
    for (const intent of ['login', 'signup']) {
      assert.equal(access.url(), base + '/' + intent + query);
      const href = await access.locator('a.op-chat').getAttribute('href');
      assert.equal(href, '/signin-with-chatgpt?return_to=' + encodeURIComponent(destination));
      const flip = access.getByRole('link', {
        name: intent === 'login' ? '免费注册' : '邮箱登录',
        exact: true,
      });
      const alternate = (intent === 'login' ? '/signup' : '/login') + query;
      assert.equal(await flip.getAttribute('href'), alternate);
      if (intent === 'login') {
        await flip.click();
        await access.waitForURL(base + alternate, { waitUntil: 'domcontentloaded' });
      }
    }
  }
  verifyAccess();
  await anon.close();
  console.log('PASS interactive demo and project-specific login/registration links without signing in');
  console.log(
    'PASS public product site, responsive nav, four mock methods, pricing, rounding, validation, demo link and zero writes',
  );
} finally {
  await browser.close();
}
