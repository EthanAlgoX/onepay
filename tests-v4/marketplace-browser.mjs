// Anonymous catalog checks. Intercept clipboard writes without reading or changing the OS clipboard.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isPublicPreview, watchPreview } from './read-only-preview.mjs';

const [base, ...flags] = process.argv.slice(2);
const local =
  /^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(base) && new URL(base).origin === base;
assert.ok(local || isPublicPreview(base));
assert.ok(flags.every((flag) => local && ['--static', '--screenshots'].includes(flag)));
const mirror = flags.includes('--static');
const suffix = mirror ? '/' : '';
const account = mirror ? 'https://onepay-beta.firmsaffron7.chatgpt.site' : '';
const website = 'https://onepay.runs-at.dev';
const repo = 'https://github.com/EthanAlgoX/onepay';
const cli = 'npx ' + website + '/cli.tgz init';
const download = repo + '/releases/download/v2.0.0/';
const checkout = 'npm install ' + download + 'onepay-dev-checkout-0.1.0.tgz';
const commands = {
  copylab: cli + ' --demo',
  express: 'cd example/express && ' + cli + ' --route /api/rewrite',
  hono: 'cd example/hono && ' + cli + ' --route /api/rewrite',
  flask:
    'python3 -m pip install ./packages/python -r packages/python/examples/requirements.txt &&\npython3 packages/python/examples/smoke.py',
  react: checkout,
  vue: checkout,
  cli,
  node: 'npm install ' + download + 'onepay-dev-sdk-0.11.0.tgz',
  python: 'python3 -m pip install ' + download + 'onepay_dev-0.10.0-py3-none-any.whl',
};
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1400, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(local ? 15000 : 30000);
  const verify = await watchPreview(page, base);
  await page.addInitScript(() => {
    window.copies = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          if (window.denyClipboard) throw new Error('clipboard unavailable');
          window.copies.push(text);
        },
      },
    });
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const details = page.locator('dialog.market-details');
  const search = page.getByRole('searchbox');
  const cards = page.locator('.market-grid article');
  const entry = (id) => cards.locator('a[href="#' + id + '"]');
  async function fit(width) {
    await page.setViewportSize({ width, height: width === 1400 ? 900 : 820 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow at ' + width,
    );
  }
  async function checkPage(en) {
    const route = en ? '/en/marketplace' : '/marketplace';
    await page.waitForURL(base + route + suffix);
    await page.waitForLoadState('networkidle');
    const title = en ? 'Developer marketplace' : '开发者应用市场';
    assert.equal(await page.title(), title + ' · OnePay');
    assert.equal(await page.locator('h1').innerText(), title);
    assert.equal(await page.locator('html').getAttribute('lang'), en ? 'en' : 'zh-CN');
    assert.equal(
      await page.locator('#mk-nav a[aria-current=page]').getAttribute('href'),
      route + suffix,
    );
    if (mirror || !local) {
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), website + route);
      for (const [language, slug] of [
        ['zh-CN', '/marketplace'],
        ['en', '/en/marketplace'],
      ]) {
        assert.equal(
          await page.locator('link[rel=alternate][hreflang="' + language + '"]').getAttribute('href'),
          website + slug,
        );
      }
    }
    assert.equal(await cards.count(), 9);
    if (en) assert.doesNotMatch(await page.locator('main').innerText(), /\p{Script=Han}/u);
    for (const width of [320, 390, 768, 960, 1101, 1400]) await fit(width);
  }
  await page.goto(base + '/');
  await page.locator('#mk-nav a[href="/marketplace' + suffix + '"]').click();
  await checkPage(false);
  if (flags.includes('--screenshots')) {
    await page.mouse.move(1, 1);
    await page.screenshot({
      path: 'docs/images/marketplace.png',
      animations: 'disabled',
      clip: { x: 0, y: 0, width: 1400, height: 710 },
    });
  }

  for (const [name, total] of [
    ['示例应用', 4],
    ['收银台组件', 2],
    ['开发工具', 3],
    ['全部', 9],
  ]) {
    await button(name).click();
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
    assert.equal(await cards.count(), total);
  }
  await search.fill('  pYtHon   sdk ');
  assert.equal(await cards.count(), 1);
  await entry('python').waitFor();
  await button('收银台组件').click();
  assert.equal(await cards.count(), 0);
  await button('清除筛选').click();
  assert.equal(await search.inputValue(), '');
  assert.equal(await cards.count(), 9);
  for (const [id, command] of Object.entries(commands)) {
    await entry(id).click();
    await details.waitFor();
    assert.equal(new URL(page.url()).hash, '#' + id);
    assert.equal(await details.locator('code').innerText(), command);
    assert.ok((await details.locator('a').first().getAttribute('href')).startsWith(repo + '/'));
    const target =
      id === 'cli'
        ? '/integrations' + suffix
        : ['react', 'vue'].includes(id)
          ? account + '/merchant#links'
          : ['python', 'node'].includes(id)
            ? account + '/developer'
            : account + '/demo';
    assert.equal(await details.locator('a').last().getAttribute('href'), target);
    await button('复制命令').click();
    await button('已复制').waitFor();
    assert.equal(await page.evaluate(() => window.copies.at(-1)), command);
    await page.keyboard.press('Escape');
    await details.waitFor({ state: 'detached' });
    assert.equal(new URL(page.url()).hash, '');
  }
  await page.locator('.mk-lang').click();
  await checkPage(true);
  await fit(320);
  await search.fill('MCP');
  assert.equal(await cards.count(), 1);
  await entry('cli').click();
  await details.waitFor();
  await page.evaluate(() => {
    window.denyClipboard = true;
  });
  await button('Copy command').click();
  await details.getByText(/copy the command manually/).waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), cli);
  assert.equal(await page.evaluate(() => window.copies.length), 0);
  await button('Close').click();
  await details.waitFor({ state: 'detached' });
  assert.equal(await search.inputValue(), 'MCP');
  await search.clear();
  await page.goto(base + '/en/marketplace' + suffix + '#react', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await details.waitFor();
  assert.match(await details.innerText(), /@onepay-dev\/checkout\/react/);
  assert.doesNotMatch(await details.innerText(), /\p{Script=Han}/u);
  assert.ok(await details.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await button('Close').click();
  await details.waitFor({ state: 'detached' });
  await page.goto(base + '/en/marketplace' + suffix + '#unknown');
  await page.waitForLoadState('networkidle');
  assert.equal(await details.count(), 0);
  assert.equal(await cards.count(), 9);
  await button('Open menu').click();
  await page.locator('#mk-nav a[href="/en/pricing' + suffix + '"]').click();
  await page.waitForLoadState('networkidle');
  assert.match(await page.locator('.mk-pro').innerText(), /US\$9\.90[\s\S]+US\$2\.99 for 30 days/);
  await page.locator('.mk-lang').click();
  await page.waitForLoadState('networkidle');
  assert.match(await page.locator('.mk-pro').innerText(), /US\$9\.90[\s\S]+US\$2\.99 \/ 30 天/);
  verify();
  console.log(
    'Passed bilingual marketplace, all 9 commands, filters, clipboard fallback, deep links, mobile layout and Pro pricing.',
  );
} finally {
  await browser.close();
}
