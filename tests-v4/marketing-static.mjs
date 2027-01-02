// Exercise the public mirror, without following any links to the account service.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { watchPreview } from './read-only-preview.mjs';

const base = process.argv[2];
const website = 'https://onepay.runs-at.dev';
const service = 'https://onepay-beta.firmsaffron7.chatgpt.site';
assert.equal(process.argv.length, 3);
// Do not run remote JavaScript after the last verified lease expires.
assert.ok(
  /^http:\/\/127\.0\.0\.1:\d+$/.test(base) ||
    (base === 'https://onepay.sitey.my' && Date.now() < Date.parse('2027-02-01T12:28:00Z')),
);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({
    viewport: { width: 320, height: 820 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const verifyPreview = await watchPreview(page, base);
  const unexpected = [];
  context.on('request', (req) => {
    if (new URL(req.url()).origin !== base) unexpected.push(req.resourceType() + ' off-site');
  });
  context.on('response', (res) => {
    if (res.status() >= 400) unexpected.push(res.status() + ' ' + new URL(res.url()).pathname);
  });

  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  async function checkPage(path) {
    await page.waitForLoadState('networkidle');
    assert.equal(page.url(), base + path);
    await page.locator('h1').waitFor();
    assert.equal(
      await page.locator('link[rel="canonical"]').getAttribute('href'),
      website + (path === '/' ? '/' : path.slice(0, -1)),
    );
    const links = await page
      .locator('a[href]')
      .evaluateAll((anchors) => anchors.map((a) => ({ raw: a.getAttribute('href'), resolved: a.href })));
    const routes = [
      '/',
      '/pricing/',
      '/integrations/',
      '/marketplace/',
      '/start/',
      ...(path === '/integrations/' ? [] : [path === '/' ? '/en/' : '/en/pricing/']),
    ];
    for (const route of routes)
      assert.ok(
        links.some(({ resolved }) => resolved === base + route),
        route,
      );
    const servicePaths = ['/login', '/signup', '/demo', '/referrals', '/developer', '/docs'];
    if (path !== '/integrations/') servicePaths.push('/plans', '/merchant', '/ops');
    for (const route of servicePaths)
      assert.ok(
        links.some(({ raw }) => raw === service + route),
        route,
      );
    for (const { raw, resolved } of links) {
      const url = new URL(resolved);
      if (url.origin === base) assert.ok(routes.includes(url.pathname), raw);
      else if (servicePaths.includes(url.pathname)) assert.equal(raw, service + url.pathname);
    }
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path);
    verifyPreview();
    assert.deepEqual(unexpected, []);
  }

  await page.goto(base + '/');
  await checkPage('/');
  await page.locator('.mk-methods button').filter({ hasText: 'Creem' }).click();
  await click('模拟支付 $4.99');
  await page.getByText(/20 次使用包还剩 19 次/).waitFor();

  await click('打开导航');
  await page.locator('#mk-nav').getByRole('link', { name: '定价' }).click();
  await checkPage('/pricing/');
  await page.getByLabel('服务费率（%）').fill('2.50');
  assert.equal(await page.getByTestId('estimated-net').innerText(), '¥1,940.00');

  await click('打开导航');
  await page.locator('#mk-nav').getByRole('link', { name: 'AI 工具' }).click();
  await checkPage('/integrations/');
  await click('Codex CLI');
  await page.getByText('<项目名>-onepay/workspace', { exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#codex');
  const preview = page.locator('.ai-try');
  await click('示例项目');
  assert.equal(
    await preview.locator('code').filter({ hasText: 'npm install' }).innerText(),
    'cd copylab-onepay/paid && npm install && npm run dev',
  );
  await click('我的项目');
  assert.equal(await preview.locator('button').count(), 0);
  assert.match(await preview.innerText(), /<项目名>-onepay\/paid/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  verifyPreview();
  assert.deepEqual(unexpected, []);
  console.log(
    'PASS static marketing pages, canonical URLs, app links, mobile interactions and local GETs only',
  );
} finally {
  await browser.close();
}
