// Public developer docs are read-only. Stub the clipboard and never run a copied example.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isPublicPreview, watchPreview } from './read-only-preview.mjs';

const [base, ...flags] = process.argv.slice(2);
const local =
  /^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(base) && new URL(base).origin === base;
assert.ok(local || isPublicPreview(base));
assert.ok(!flags.length || (local && flags.length === 1 && flags[0] === '--screenshots'));

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(local ? 15000 : 30000);
  const verifyPreview = await watchPreview(page, base);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          if (window.denyClipboard) throw Error('Clipboard denied');
          window.example = text;
        },
      },
    });
  });
  const fit = async (width) => {
    await page.setViewportSize({ width, height: width > 960 ? 960 : 844 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow at ' + width,
    );
  };
  const checkTarget = async (id) => {
    await page.waitForURL(base + '/docs#' + id);
    await page.waitForFunction((id) => {
      const top = document.querySelector('#' + id + ' h2').getBoundingClientRect().top;
      const min =
        innerWidth <= 800 ? document.querySelector('.docs-controls').getBoundingClientRect().bottom : 0;
      return top >= min && top < innerHeight;
    }, id);
  };

  await page.goto(base + '/', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '打开导航' }).click();
  await page.locator('#mk-nav a[href="/docs"]').click();
  await page.waitForURL(base + '/docs');
  await page.waitForLoadState('networkidle');
  await page.locator('#mk-nav a[href="/docs"][aria-current="page"]').waitFor({ state: 'attached' });
  assert.match(await page.locator('h1').innerText(), /开发者文档/);
  assert.match(await page.locator('.docs-hero').innerText(), /不会真实扣款/);
  for (const id of [
    'quickstart',
    'one-command',
    'first-sale',
    'self-deploy',
    'payment-recovery',
    'cli',
    'mcp',
    'api',
    'sdk',
    'webhook',
    'links',
    'embed',
    'workflow',
    'python',
    'operations',
    'merchant-review',
    'subscriptions',
    'readiness',
    'troubleshooting',
  ]) {
    assert.equal(await page.locator('#docs-toc a[href="#' + id + '"]').count(), 1);
    assert.equal(await page.locator('section#' + id).count(), 1);
  }
  assert.match(await page.locator('#links').innerText(), /优惠码/);
  assert.match(await page.locator('#subscriptions').innerText(), /不会自动扣款/);
  assert.match(await page.locator('#api').innerText(), /Idempotency-Key/);
  assert.match(await page.locator('#readiness').innerText(), /readiness --production/);
  for (const [section, filename] of [
    ['sdk', 'onepay-dev-sdk-0.11.0.tgz'],
    ['embed', 'onepay-dev-checkout-0.1.0.tgz'],
    ['python', 'onepay_dev-0.10.0-py3-none-any.whl'],
  ])
    assert.ok(
      (await page.locator('#' + section).innerText()).includes('releases/download/v2.0.0/' + filename),
    );
  const body = await page.locator('.op-docs').innerText();
  assert.doesNotMatch(body, /op_(test|hook|admin|ops|live)_|whsec_[a-f0-9]{64}/i);

  for (const width of [320, 390, 768, 801, 960, 961, 1080, 1380]) await fit(width);
  if (flags.length) {
    await page.mouse.move(1, 1);
    await page.screenshot({ path: 'docs/images/developer-docs.png', animations: 'disabled' });
  }
  const demo = page.locator('#quickstart .docs-copy').first();
  await demo.click();
  await demo.getByText('已复制').waitFor();
  assert.equal(
    await page.evaluate(() => window.example),
    'npx https://onepay.runs-at.dev/cli.tgz init --demo',
  );
  const search = page.locator('#docs-search');
  await page.keyboard.press('/');
  assert.ok(await search.evaluate((input) => input === document.activeElement));
  for (const [keyword, topic] of [
    ['integrate', 'one-command'],
    ['模拟首单', 'first-sale'],
    ['商业化配置', 'operations'],
    ['直连订单', 'payment-recovery'],
    ['AI 自动安装', 'self-deploy'],
    ['iframe', 'embed'],
    ['FastAPI', 'python'],
    ['Vue', 'embed'],
    ['商户通知', 'webhook'],
    ['selectChannel', 'sdk'],
    ['onepay_integrate', 'workflow'],
    ['白标', 'embed'],
    ['onepay_api_meter', 'api'],
    ['onepay_repair', 'workflow'],
    ['阶梯费率', 'operations'],
    ['商户入驻', 'merchant-review'],
    ['X-OnePay-Environment', 'merchant-review'],
  ]) {
    await search.fill(keyword);
    await page.locator('.docs-results a[href="#' + topic + '"]').click();
    await checkTarget(topic);
  }
  await search.fill('onepay_check_connect');
  await page.locator('.docs-results a[href="#mcp"]').click();
  await checkTarget('mcp');
  assert.equal(await search.inputValue(), '');
  await search.fill('not-a-real-topic-8je');
  await page.getByText(/未找到相关章节/).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(), '');
  await search.fill('webhook 验签');
  await search.press('Enter');
  await checkTarget('webhook');
  await page.reload({ waitUntil: 'networkidle' });
  await checkTarget('webhook');
  await page.evaluate(() => {
    window.denyClipboard = true;
  });
  const verify = page.locator('#webhook .docs-copy').last();
  await verify.click();
  await verify.getByText('请手动复制').waitFor();
  assert.match(await page.evaluate(() => getSelection().toString()), /verifyWebhook/);

  await fit(320);
  await page.locator('#docs-menu').click();
  await page.locator('#docs-toc a[href="#sdk"]').click();
  await checkTarget('sdk');
  assert.equal(await page.locator('#docs-toc').isVisible(), false);
  await search.fill('402');
  await page.locator('.docs-results a[href="#troubleshooting"]').click();
  await checkTarget('troubleshooting');
  await fit(390);
  verifyPreview();
  console.log('Docs passed: navigation, deep links, search, clipboard fallback, responsive layout.');
} finally {
  await browser.close();
}
