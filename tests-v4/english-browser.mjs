// Anonymous checks for the bilingual homepage and pricing. All payments stay in browser memory.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isPublicPreview, watchPreview } from './read-only-preview.mjs';

const [base, ...flags] = process.argv.slice(2);
const local =
  /^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(base) && new URL(base).origin === base;
const mirror = flags[0] === '--static';
assert.ok(local || isPublicPreview(base));
assert.ok(!flags.length || (local && flags.length === 1 && mirror));
const suffix = mirror ? '/' : '';
const account = mirror ? 'https://onepay-beta.firmsaffron7.chatgpt.site' : '';
const guide = 'https://github.com/EthanAlgoX/onepay/blob/main/README.en.md';

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(local ? 15000 : 30000);
  const verify = await watchPreview(page, base);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const language = page.locator('.mk-lang');
  async function checkPage(path) {
    const en = path.startsWith('/en');
    const pricing = path.endsWith('/pricing');
    await page.waitForURL(base + path + (path === '/' ? '' : suffix));
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('.mk').getAttribute('lang'), en ? 'en' : 'zh-CN');
    assert.equal(await language.getAttribute('hreflang'), en ? 'zh-CN' : 'en');
    assert.equal(await page.locator('html').getAttribute('lang'), en ? 'en' : 'zh-CN');
    if (!local || mirror) {
      const website = 'https://onepay.runs-at.dev';
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), website + path);
      for (const [lang, slug] of [
        ['en', pricing ? '/en/pricing' : '/en'],
        ['zh-CN', pricing ? '/pricing' : '/'],
      ]) {
        assert.equal(
          await page.locator('link[rel=alternate][hreflang="' + lang + '"]').getAttribute('href'),
          website + slug,
        );
      }
    }
    if (en) {
      assert.equal(await page.title(), pricing ? 'Pricing · OnePay' : 'OnePay · Billing for AI apps');
      assert.match(
        await page.locator('h1').innerText(),
        pricing ? /Choose your project limit/ : /AI app billing\s+in one prompt/,
      );
      assert.match(await page.locator('main').innerText(), /No real charges/);
      assert.doesNotMatch(await page.locator('main').innerText(), /\p{Script=Han}/u);
      for (const target of ['/login', '/signup', '/merchant', '/referrals', '/plans']) {
        assert.ok(await page.locator('a[href="' + account + target + '"]').count(), target);
      }
      assert.equal(await page.locator('#mk-nav a[href="' + guide + '"]').count(), 1);
    }
    verify();
  }

  async function fit() {
    for (const width of [320, 390, 768, 851, 960, 961, 1080, 1440]) {
      await page.setViewportSize({ width, height: width > 960 ? 960 : 844 });
      await page.evaluate(() => document.fonts.ready);
      assert.ok(
        await page.evaluate(() => {
          const logo = document.querySelector('header .mk-logo').getBoundingClientRect();
          const sign = document.querySelector('.mk-sign').getBoundingClientRect();
          return (
            document.documentElement.scrollWidth <= innerWidth &&
            sign.left > logo.right &&
            sign.right <= innerWidth
          );
        }),
        'layout at ' + width,
      );
    }
  }

  await page.goto(base + '/');
  await checkPage('/');
  await language.click();
  await checkPage('/en');
  await fit();
  await page.getByRole('link', { name: 'Try checkout' }).click();
  await page.waitForURL(base + '/en' + suffix + '#checkout');
  for (const [method, price] of [
    ['Alipay', '¥19.90'],
    ['WeChat Pay', '¥19.90'],
    ['Creem', '$4.99'],
    ['Stripe', '$4.99'],
  ]) {
    await button(method).click();
    assert.equal(await button(method).getAttribute('aria-pressed'), 'true');
    await button('Simulate payment ' + price).click();
    const receipt = await page.locator('.mk-confirm').innerText();
    assert.ok(receipt.includes(method + ' · ' + price));
    assert.match(receipt, /19 of 20 credits left/);
    await button('Try again').click();
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await button('Open menu').click();
  await page.locator('#mk-nav').getByRole('link', { name: 'Pricing' }).click();
  await checkPage('/en/pricing');
  await button('Compare plans').click();
  const table = await page.getByRole('table').innerText();
  assert.match(table, /Project limit\s+10\s+30/);
  await fit();
  const net = page.getByTestId('estimated-net');
  const rate = page.getByLabel('Fee rate (%)');
  assert.equal(await net.innerText(), '¥1,970.00');
  await rate.fill('2.50');
  assert.equal(await net.innerText(), '¥1,940.00');
  await button('USD').click();
  assert.equal(await net.innerText(), '$487.00');
  await rate.fill('10.01');
  assert.match(await page.getByRole('alert').innerText(), /0% to 10%/);
  assert.equal(await net.innerText(), '—');
  await page.getByLabel('Unit price').fill('0.50');
  await page.getByLabel('Orders').fill('2');
  await rate.fill('1');
  assert.equal(await net.innerText(), '$0.98');
  await button('CNY').click();
  assert.equal(await page.getByLabel('Unit price').inputValue(), '19.90');

  await language.click();
  await checkPage('/pricing');
  await language.click();
  await checkPage('/en/pricing');
  await page.locator('header .mk-logo').click();
  await checkPage('/en');
  await language.click();
  await checkPage('/');
  console.log('Passed language links, mobile menus, four mock checkouts and CNY/USD estimates.');
} finally {
  await browser.close();
}
