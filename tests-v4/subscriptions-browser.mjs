// Local public preview only. Two disposable buyers complete mock checkouts.
// The merchant project is paused and its login cleared even on failure.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright-core');

const [base, ...flags] = process.argv.slice(2);
assert.ok(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base) && new URL(base).origin === base);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await fetch(base + '/healthz', {
  redirect: 'error',
  signal: AbortSignal.timeout(15000),
}).then((r) => r.json());
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1');

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
const merchant = await browser.newContext({
  viewport: { width: 390, height: 844 },
  serviceWorkers: 'block',
});
const buyer = await browser.newContext({ serviceWorkers: 'block' });
const page = await merchant.newPage();
const checkout = await buyer.newPage();
const post = (path, data = {}) =>
  merchant.request.post(base + path, { data, headers: { origin: base }, maxRedirects: 0 });
const read = async (response) => {
  assert.ok(response.ok());
  return (await response.json()).data;
};
function masked(text) {
  assert.ok(
    !/buyer-|@|op_(test|hook|live|recovery)_|creem_test_|prj_|rsv_|evt_|\/checkout\/|[a-f0-9]{64}/i.test(
      text,
    ),
  );
}
const fits = async () =>
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
let project,
  registered = false,
  errors = 0,
  stage = 'local signup';
try {
  for (const tab of [page, checkout]) {
    tab.setDefaultTimeout(20000);
    tab.on('pageerror', () => errors++);
    await tab.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base || /^\/(ops-api|v1)\//.test(url.pathname)) return route.abort();
      return route.continue();
    });
  }
  assert.ok(
    (
      await post('/account/signup', {
        email: 'subscriptions-' + randomUUID() + '@example.test',
        password: randomBytes(24).toString('hex'),
      })
    ).ok(),
  );
  registered = true;
  const issued = await read(
    await post('/console/projects', {
      name: 'CopyLab',
      prompt: '每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。',
    }),
  );
  assert.match(issued.project.id, /^prj_[a-f0-9]{32}$/);
  project = '/console/projects/' + issued.project.id;
  assert.equal(issued.project.billing, 'monthly');
  const list = () =>
    merchant.request.get(base + project + '/subscriptions', { maxRedirects: 0 }).then(read);
  const api = async (path, data) => {
    const response = await fetch(base + '/v1/' + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        authorization: 'Bearer ' + issued.apiKey,
        'Idempotency-Key': randomUUID(),
        'Content-Type': 'application/json',
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    assert.ok(response.ok);
    return (await response.json()).data;
  };
  const purchase = async (customerId, channel) => {
    const order = await api('checkouts', { customerId, channel });
    assert.equal(new URL(order.checkoutUrl).origin, base);
    assert.ok(new URL(order.checkoutUrl).pathname.startsWith('/checkout/'));
    await checkout.goto(order.checkoutUrl);
    await checkout.getByRole('button', { name: '确认模拟支付', exact: true }).click();
    await checkout.getByRole('heading', { name: '模拟支付成功' }).waitFor();
    return order;
  };
  stage = 'two independent mock buyers';
  const first = await purchase('buyer-one', 'creem');
  const second = await purchase('buyer-two', 'wechat');
  const before = await list();
  assert.equal(before.items.length, 2);
  masked(JSON.stringify(before));
  const denied = await merchant.request.post(base + project + '/subscriptions', {
    headers: { origin: 'https://wrong.example.test' },
    maxRedirects: 0,
    data: { action: 'cancel', orderId: first.id },
  });
  assert.equal(denied.status(), 403);
  assert.equal(
    (await buyer.request.get(base + project + '/subscriptions', { maxRedirects: 0 })).status(),
    401,
  );

  stage = 'mobile merchant filters';
  await page.goto(base + '/merchant?project=' + issued.project.id, { waitUntil: 'networkidle' });
  const card = page.locator('#subscriptions');
  const button = (name) => card.getByRole('button', { name, exact: true });
  const status = card.getByLabel('订阅状态');
  const search = card.getByLabel('查找订阅订单');
  const row = (order) => card.locator('article[data-order-id="' + order.id + '"]');
  await button('查看订阅').click();
  await row(first).waitFor();
  await row(second).waitFor();
  masked(await card.innerText());
  await fits();
  await status.selectOption('expiring');
  await card.getByText('没有符合条件的订阅，请检查订单号或切换状态。').waitFor();
  assert.ok(await button('导出订阅 CSV').isDisabled());
  await status.selectOption('active');
  await search.fill(first.id.slice(-10).toUpperCase());
  assert.equal(await card.locator('article').count(), 1);
  await row(first).getByText('剩余 20 次').waitFor();
  stage = 'dismiss then confirm cancellation';
  page.once('dialog', (dialog) => dialog.dismiss());
  await button('期末取消').click();
  assert.deepEqual((await list()).items, before.items);
  let confirmed = false;
  page.once('dialog', (dialog) => {
    confirmed = dialog.type() === 'confirm' && dialog.message().includes(first.id);
    return confirmed ? dialog.accept() : dialog.dismiss();
  });
  await button('期末取消').click();
  await status.selectOption('cancelled');
  await row(first).getByText('期末取消已登记').waitFor();
  assert.ok(confirmed);
  await row(first).getByText('剩余 20 次').waitFor();
  assert.equal(await button('期末取消').count(), 0);
  const subscription = await api('customers/buyer-one/subscription');
  assert.equal(subscription.remaining, 20);
  assert.equal(subscription.status, 'cancelled');
  assert.equal(subscription.periodEnd, before.items.find((item) => item.orderId === first.id).periodEnd);
  assert.equal((await api('customers/buyer-two/subscription')).status, 'active');
  await checkout.goto(first.checkoutUrl);
  await checkout.getByText(/已取消订阅，本期剩余额度可用至到期/).waitFor();

  stage = 'filtered CSV and desktop view';
  const [download] = await Promise.all([page.waitForEvent('download'), button('导出订阅 CSV').click()]);
  try {
    const csv = readFileSync(await download.path(), 'utf8').trim();
    masked(csv);
    const [head, row] = csv.split('\r\n');
    assert.equal(csv.split('\r\n').length, 2);
    assert.ok(head.startsWith('订单编号,渠道,状态,'));
    assert.ok(row.startsWith(first.id + ',Creem,期末取消已登记,') && !csv.includes(second.id));
  } finally {
    await download.delete();
  }
  await search.fill('');
  await status.selectOption('all');
  await row(second).getByText('订阅中').waitFor();
  await page.setViewportSize({ width: 1280, height: 1050 });
  await fits();
  masked(await card.innerText());
  if (flags.includes('--screenshots')) {
    await card.getByRole('heading').click();
    await card.screenshot({ path: 'docs/images/subscriptions.png' });
  }
  assert.equal(errors, 0);
  console.log(
    'PASS local monthly checkouts, subscription privacy, filtering, cancellation, receipt and CSV',
  );
} catch (e) {
  console.error('Subscriptions browser check failed at', stage, e.name);
  process.exitCode = 1;
} finally {
  try {
    if (project) assert.ok((await post(project + '/status', { enabled: false })).ok());
  } finally {
    try {
      if (registered) assert.ok((await post('/account/logout')).ok());
    } finally {
      await browser.close();
    }
  }
}
