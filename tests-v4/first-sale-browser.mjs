// Disposable loopback account and simulated ledger only. Never contact a provider.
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
const page = await browser.newPage({ viewport: { width: 1220, height: 940 }, serviceWorkers: 'block' });
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.name));
await page.route('**/*', (route) =>
  new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
);
const click = (name) => page.getByRole('button', { name, exact: true }).click();
const hex = () => randomBytes(24).toString('hex');
async function fits(width) {
  await page.setViewportSize({ width, height: 940 });
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
let endpoint;
async function snapshot() {
  const response = await page.request.get(endpoint, { maxRedirects: 0 });
  assert.ok(response.ok());
  return (await response.json()).data;
}
try {
  await page.goto(base + '/signup', { waitUntil: 'networkidle' });
  await page.locator('.op-signup-path').getByText('模拟首单').waitFor();
  await page.locator('[name=email]').fill(hex() + '@example.test');
  const password = page.locator('[name=password]');
  await password.fill('abcdefghij');
  await page.getByText('密码还需 5 个字符。', { exact: true }).waitFor();
  await fits(320);
  await password.fill(hex());
  await page.getByText('密码长度符合要求。', { exact: true }).waitFor();
  await click('注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  await fits(1220);
  await page.getByLabel('项目名').fill('Paper Studio');
  await page.locator('.op-starters button').filter({ hasText: 'AI 文案' }).click();
  assert.match(await page.getByLabel('收费指令').inputValue(), /每包 20 次/);
  assert.equal(await page.getByLabel('项目名').inputValue(), 'Paper Studio');
  await click('创建项目');
  await click('已保存，隐藏密钥');
  endpoint = base + '/console/projects/' + (await page.getByLabel('切换项目').inputValue());
  await click('一键验收全部渠道');
  await page.getByText('已通过 2 / 2', { exact: true }).waitFor();
  assert.equal((await snapshot()).orders.length, 0);

  // Lose the successful response once. A retry must recover the same pending order.
  const panel = page.locator('#first-sale');
  await page.route(
    endpoint + '/checkout',
    async (route) => {
      await route.fetch({ maxRedirects: 0 });
      await route.abort();
    },
    { times: 1 },
  );
  await click('创建模拟首单');
  await page
    .getByRole('alert')
    .filter({ hasText: /暂时无法连接/ })
    .waitFor();
  const before = await snapshot();
  assert.equal(before.orders.length, 1);
  assert.equal(before.orders[0].status, 'pending');
  assert.equal(before.balance.available, 3);
  await click('创建模拟首单');
  await panel.getByText(/首单待确认 · 支付宝 · ¥19\.90/).waitFor();
  const replay = await snapshot();
  assert.equal(replay.orders.length, 1);
  assert.equal(replay.orders[0].id, before.orders[0].id);
  await page.reload({ waitUntil: 'networkidle' });
  await panel.getByText(/首单待确认 · 支付宝 · ¥19\.90/).waitFor();
  await click('取消这笔首单');
  await panel.getByText(/上一笔已取消/).waitFor();
  const cancelled = await snapshot();
  assert.equal(cancelled.orders[0].status, 'cancelled');
  assert.equal(cancelled.balance.available, 3);

  await panel.getByLabel('模拟首单渠道').selectOption('creem');
  await click('创建模拟首单');
  await panel.getByText(/首单待确认 · Creem · US\$4\.99/).waitFor();
  const pending = await snapshot();
  assert.equal(pending.orders.length, 2);
  assert.equal(pending.balance.available, 3);
  await click('一键验收全部渠道');
  await page.getByText('已通过 2 / 2', { exact: true }).waitFor();
  for (const width of [320, 390, 768, 1220]) await fits(width);
  if (flags.length) {
    const section = page.locator('.op-setup');
    assert.doesNotMatch(await section.innerText(), /@|prj_|op_test_|ord_/);
    await section.screenshot({ path: 'docs/images/first-sale.png', animations: 'disabled' });
  }
  await click('确认模拟首单');
  await panel.getByText('首单演练已完成', { exact: true }).waitFor();
  const paid = await snapshot();
  assert.equal(paid.orders.length, 2);
  const order = paid.orders.find((o) => o.status === 'paid');
  assert.equal(order.channel, 'creem');
  assert.equal(order.amount, 499);
  assert.equal(order.currency, 'USD');
  assert.equal(paid.balance.free, 3);
  assert.equal(paid.balance.available, 23);
  await page.reload({ waitUntil: 'networkidle' });
  await panel.getByText(/CopyLab 当前可用 23 次/).waitFor();
  await page.locator('.op-steps li[data-done=true]').filter({ hasText: '首单' }).waitFor();
  assert.equal(await panel.getByRole('button').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'PASS signup, isolated checks, lost checkout retry, refresh, cancellation and first simulated sale with trial preserved at 320–1220px',
  );
} finally {
  if (endpoint)
    await page.request.post(endpoint + '/status', {
      headers: { origin: base },
      data: { enabled: false },
      maxRedirects: 0,
    });
  await browser.close();
}
