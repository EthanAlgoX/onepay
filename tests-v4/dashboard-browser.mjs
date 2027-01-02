// Use a dedicated local simulator and its operator key file. No merchant or
// ledger mutations are needed, including on an empty installation.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dashboardCSV, revenueView, revenueCSV } from '../cloud/edge/dashboard.mjs';
const { chromium } = createRequire(import.meta.url)('playwright-core');

const [base, keyFile] = process.argv.slice(2);
const url = new URL(base);
assert.ok(url.origin === base && url.hostname === '127.0.0.1' && url.protocol === 'http:');
const token = readFileSync(keyFile, 'utf8').trim();
assert.ok(/^op_ops_[0-9a-f]{64}$/.test(token));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const fits = async (width) => {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'Dashboard exceeds ' + width + 'px',
    );
  };
  const endpoint = base + '/ops-api/dashboard';
  const unauthorized = async () =>
    assert.equal((await page.request.get(endpoint, { maxRedirects: 0 })).status(), 401);
  await unauthorized();
  await page.goto(base + '/ops');
  await page.getByLabel('运营口令').fill(token);
  await button('登录运营后台').click();
  await button('全站大盘').waitFor();
  const [response] = await Promise.all([page.waitForResponse(endpoint), button('全站大盘').click()]);
  assert.equal(response.status(), 200);
  const { data } = await response.json();
  assert.ok(
    !/(?:op_(?:ops|test|live|service)_|prj_|ord_|customerId|checkoutUrl|storeLabel|merchantId|@)/i.test(
      JSON.stringify(data),
    ),
  );
  await page.getByRole('heading', { name: '全站大盘' }).waitFor();
  await page.getByRole('heading', { name: '商户与运营待办' }).waitFor();
  const chart = page.locator('.ops-daily button');
  assert.equal(await chart.count(), 7);
  assert.deepEqual(await page.locator('.ops-channel h3').allTextContents(), ['支付宝', '微信支付']);
  await fits(1280);
  await button('近 30 天').click();
  await button('USD').click();
  await page.getByRole('heading', { name: 'Creem' }).waitFor();
  assert.equal(await chart.count(), 30);
  assert.deepEqual(await page.locator('.ops-channel h3').allTextContents(), ['Creem', 'Stripe']);
  await page.getByLabel('趋势指标').selectOption('fee');
  await chart.first().click();
  assert.equal(await chart.first().getAttribute('aria-pressed'), 'true');
  await page.getByLabel('查看日期').selectOption({ index: 2 });
  assert.equal(await chart.nth(2).getAttribute('aria-pressed'), 'true');
  for (const width of [768, 390, 320]) await fits(width);
  const [download] = await Promise.all([page.waitForEvent('download'), button('导出大盘 CSV').click()]);
  assert.match(
    download.suggestedFilename(),
    /^onepay-dashboard-USD-\d{4}-\d\d-\d\d-\d{4}-\d\d-\d\d\.csv$/,
  );
  const csv = readFileSync(await download.path(), 'utf8');
  assert.equal(csv, dashboardCSV(data, 30, 'USD'));
  await download.delete();
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  await button('平台收入').click();
  await page.getByRole('heading', { name: '模拟收入趋势' }).waitFor();
  const number = (value) => '$' + (value / 100).toFixed(2);
  const income = revenueView(data, 30, 'USD');
  const metric = page.getByLabel('收入指标');
  const total = page.getByTestId('ops-income-total');
  const net = page.getByTestId('ops-revenue-net');
  assert.equal(await net.textContent(), number(income.totals.net));
  if (process.argv.includes('--screenshots')) {
    await fits(1280);
    const panel = page.locator('.ops-revenue');
    assert.doesNotMatch(await panel.innerText(), /@|op_(?:test|ops)_|ord_|prj_/);
    await panel.screenshot({ path: 'docs/images/ops-revenue.png', animations: 'disabled' });
  }
  for (const key of ['net', 'grossFee', 'reversedFee', 'plans', 'rewards']) {
    await metric.selectOption(key);
    assert.equal(await total.textContent(), number(income.totals[key]));
  }
  const bars = page.locator('.ops-income-bars button');
  assert.equal(await bars.count(), 30);
  await bars.first().click();
  assert.match(await bars.first().getAttribute('aria-label'), new RegExp(income.prior[0].day));
  assert.equal(await bars.first().getAttribute('aria-pressed'), 'true');
  await page.getByLabel('收入日期').selectOption({ index: 4 });
  assert.equal(await bars.nth(4).getAttribute('aria-pressed'), 'true');
  for (const width of [320, 390, 768, 1280]) await fits(width);
  const [incomeFile] = await Promise.all([
    page.waitForEvent('download'),
    button('导出收入 CSV').click(),
  ]);
  assert.match(
    incomeFile.suggestedFilename(),
    /^onepay-revenue-USD-\d{4}-\d\d-\d\d-\d{4}-\d\d-\d\d\.csv$/,
  );
  assert.equal(readFileSync(await incomeFile.path(), 'utf8'), revenueCSV(data, 30, 'USD'));
  await incomeFile.delete();
  await button('CNY').click();
  await button('近 7 天').click();
  assert.equal(await metric.inputValue(), 'net');
  assert.equal(await metric.locator('option').count(), 3);
  assert.equal(await bars.count(), 7);
  const cny = revenueView(data, 7, 'CNY');
  assert.equal(await net.textContent(), '¥' + (cny.totals.net / 100).toFixed(2));
  await fits(320);
  assert.ok(
    !requests.some((u) => u.includes('/ops-api/')),
    'filtering or exporting must use the original operator snapshot',
  );
  await button('USD').click();
  await Promise.all([page.waitForResponse(endpoint), button('刷新大盘').click()]);
  await button('刷新大盘').waitFor();
  assert.equal(await button('USD').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('平台收入').getAttribute('aria-pressed'), 'true');
  await button('交易概览').click();
  await page.getByRole('heading', { name: '每日趋势' }).waitFor();
  await button('返回运营概览').click();
  await page.getByRole('heading', { name: '运营概览' }).waitFor();
  await button('全站大盘').click();
  await button('近 7 天').waitFor();
  await button('退出登录').click();
  await page.getByLabel('运营口令').waitFor();
  assert.equal(await page.locator('.ops-dashboard').count(), 0);
  await unauthorized();
  console.log(
    'Operator dashboard: auth, scope, daily charts, income comparison, responsive layout, exports and logout passed.',
  );
} finally {
  await browser.close();
}
