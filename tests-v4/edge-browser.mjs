// Only run against a disposable, local Vinext preview with its synthetic developer identity.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { OnePay } from '../packages/sdk/index.js';

const port = Number(process.argv[2] || '5184');
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const origin = 'http://127.0.0.1:' + port;
const health = await fetch(origin + '/healthz', { redirect: 'error' }).then((r) => r.json());
assert.ok(health.ok && health.storage === 'd1' && health.mode === 'test');
assert.equal(health.version, '0.7.0');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  ctx.setDefaultTimeout(9500);
  await ctx.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  );
  const page = await ctx.newPage();
  let declineFee = false;
  page.on('dialog', (d) => (declineFee ? d.dismiss() : d.accept()));
  page.on('response', (r) => {
    if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname.split('/')[1]);
  });
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const click = (name) => button(name).click();
  const show = (text) => page.getByText(text, { exact: true }).waitFor();
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const picture = async (file) => {
    await fits();
    if (!process.argv.includes('--screenshots')) return;
    assert.equal(await page.locator('pre').count(), 0);
    assert.ok(!/op_(test|admin)_/.test(await page.locator('body').innerText()));
    const viewport = page.viewportSize();
    // Capture one viewport to avoid repeated tiles after mobile-to-desktop reflow.
    await page.evaluate(() => window.scrollTo(0, 0));
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: viewport.width, height });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.screenshot({ path: 'docs/images/' + file + '.png' });
    await page.setViewportSize(viewport);
  };
  await page.goto(origin + '/');
  await button('新建项目').or(button('创建项目')).first().waitFor();
  const existing = await page.getByLabel('切换项目').locator('option').allTextContents();
  if (await button('新建项目').isVisible()) await click('新建项目');
  let name = 'CopyLab · ' + Date.now();
  if (process.argv.includes('--screenshots')) {
    name = 'CopyLab 轻写';
    for (let i = 2; existing.includes(name); i++) name = 'CopyLab 轻写 ' + i;
  }
  await page.getByLabel('项目名').fill(name);
  await click('创建项目');
  await show('保存项目密钥');
  const key = (await page.locator('pre').textContent()).match(
    /ONEPAY_CLOUD_KEY=(op_test_[a-f0-9]{64})/,
  )?.[1];
  assert.ok(key);
  const sdk = new OnePay({ baseUrl: origin, apiKey: key });
  assert.equal((await sdk.project()).name, name);
  await click('已保存，隐藏密钥');
  await show('经营概览');
  const guide = page.locator('.onboarding summary');
  await guide.click();
  await show('自托管版');
  await fits();
  await guide.click();
  assert.ok(await button('模拟收款 USD').isDisabled());
  await click('精简文案');
  await show('剩余 0 次');
  await click('精简文案');
  await show('次数用完了。模拟购买后将继续这段文案。');
  await fits();
  await click(/^Creem/);
  await click('确认模拟支付');
  await show('任务已完成，剩余 19 次。');
  await fits();
  assert.equal((await sdk.balance('demo-buyer')).available, 19);
  await page.reload();
  await show('剩余 19 次');
  assert.equal(await page.locator('pre').count(), 0);
  await click('生成对账单');
  await show('当前没有待对账的交易。');
  const prior = await sdk.settlements();
  assert.equal(prior.batches[0].totals.USD.net, 494);
  assert.equal(prior.batches[0].totals.USD.fee, 5);
  await show('USD 应收 $0.05');
  declineFee = true;
  const [prompt] = await Promise.all([page.waitForEvent('dialog'), click('模拟收款 USD')]);
  assert.match(prompt.message(), /USD 服务费 \$0\.05/);
  declineFee = false;
  assert.equal(await page.locator('#fees .receipt').count(), 0);
  await click('模拟收款 USD');
  await page.locator('#fees summary').filter({ hasText: '模拟收讫 $0.05' }).waitFor();
  assert.ok(await button('模拟收款 USD').isDisabled());
  assert.deepEqual(await sdk.settlements(), prior);
  await fits();
  await click('模拟退款');
  await show('已退款');
  await show('剩余 0 次');
  await click('购买次数包');
  await click(/^支付宝/);
  await click('取消订单');
  await show('已取消');
  await click('购买次数包');
  await click(/^支付宝/);
  await click('确认模拟支付');
  await show('剩余 20 次');
  await click('精简文案');
  await show('任务已完成，剩余 19 次。');
  const pending = await sdk.settlements();
  assert.equal(pending.pending.USD.net, -494);
  assert.equal(pending.pending.CNY.net, 1970);
  await click('生成对账单');
  await show('当前没有待对账的交易。');
  await show('CNY 应收 ¥0.20');
  await page.locator('#fees small').filter({ hasText: '可抵扣 $0.05' }).waitFor();
  await picture('sites-mobile');
  await page.setViewportSize({ width: 1340, height: 980 });
  await picture('sites-console');
  await click('模拟收款 CNY');
  const yuanReceipt = page.locator('#fees summary').filter({ hasText: '模拟收讫 ¥0.20' });
  await yuanReceipt.waitFor();
  await page.reload();
  await yuanReceipt.waitFor();
  assert.equal(await page.locator('#fees .receipt').count(), 2);
  assert.ok(await button('模拟收款 CNY').isDisabled());
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByText('下载明细 CSV').first().click(),
  ]);
  const { readFileSync } = await import('node:fs');
  const csv = readFileSync(await download.path(), 'utf8');
  assert.ok(csv.includes('sale,CNY,1990,20,1970') && csv.includes('refund,USD,-499,-5,-494'));
  assert.ok(!csv.includes(key) && !csv.includes('demo-buyer'));
  await download.delete();
  await page.getByText('项目设置与 API 密钥').click();
  await click('暂停项目');
  await button('恢复项目').waitFor();
  assert.equal((await sdk.project()).enabled, false);
  await click('恢复项目');
  await button('暂停项目').waitFor();
  const checkout = await sdk.createCheckout({
    customerId: 'sdk-demo',
    channel: 'creem',
    idempotencyKey: 'test-1',
  });
  assert.equal(new URL(checkout.checkoutUrl).origin, origin);
  await page.goto(checkout.checkoutUrl);
  await click('确认模拟支付');
  await page.getByRole('heading', { name: '模拟支付成功' }).waitFor();
  assert.equal((await sdk.getOrder(checkout.id)).status, 'paid');
  await page.goto(origin);
  await page.getByText('项目设置与 API 密钥').click();
  await click('轮换项目密钥');
  await show('保存项目密钥');
  await assert.rejects(sdk.project(), (e) => e.status === 401);
  console.log(
    'Passed mobile and desktop onboarding, checkout, refunds, fee confirmation, credits, receipts, SDK, pause and rotation.',
  );
} finally {
  await browser.close();
}
