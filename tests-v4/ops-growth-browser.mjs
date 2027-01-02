// Disposable local merchant and an operator session in separate contexts.
// No hosted write is allowed. A Pro order stays pending until cleanup.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base, keyFile, ...flags] = process.argv.slice(2);
const url = new URL(base);
assert.ok(
  url.origin === base &&
    url.hostname === '127.0.0.1' &&
    url.protocol === 'http:' &&
    Number(url.port) >= 1024,
);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1');
const token = readFileSync(keyFile, 'utf8').trim();
assert.ok(/^op_ops_[0-9a-f]{64}$/.test(token));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 940 },
  serviceWorkers: 'block',
});
const merchant = await browser.newContext({ serviceWorkers: 'block' });
const endpoint = base + '/ops-api/growth';
const page = await context.newPage();
page.setDefaultTimeout(15000);
let errors = 0;
page.on('pageerror', () => errors++);
await context.route('**/*', (route) =>
  new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
);
const post = async (path, data = {}) => {
  const response = await merchant.request.post(base + path, {
    headers: { origin: base },
    data,
    maxRedirects: 0,
  });
  assert.ok(response.ok(), path.split('/').pop() + ' returned ' + response.status());
  return (await response.json()).data;
};
const button = (name) => page.getByRole('button', { name, exact: true });
const read = async (query = '') => {
  const response = await page.request.get(endpoint + query, { maxRedirects: 0 });
  assert.equal(response.status(), 200);
  const { data } = await response.json();
  assert.equal(data.mode, 'test');
  assert.doesNotMatch(
    JSON.stringify(data),
    /@|op_(ops|test|live|service)_|pln_|prj_|ord_|customerId|checkoutUrl|PrivateTenant/,
  );
  return data;
};
let project,
  order,
  registered = false;
try {
  const unauthorized = (await page.request.get(endpoint, { maxRedirects: 0 })).status();
  assert.equal(unauthorized, 401);
  const { userId } = await post('/account/signup', {
    email: 'growth-' + randomUUID() + '@example.test',
    password: randomBytes(24).toString('hex'),
  });
  registered = true;
  const id =
    'm_' +
    createHash('sha256')
      .update('onepay-owner/email-account/' + userId)
      .digest('hex')
      .slice(0, 16);
  assert.equal((await merchant.request.get(endpoint, { maxRedirects: 0 })).status(), 401);
  const created = await post('/console/projects', {
    name: 'PrivateTenant',
    prompt: '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  });
  project = created.project.id;
  assert.match(project, /^prj_[a-f0-9]{32}$/);
  const plan = await post('/console/plan/checkout', { requestId: randomUUID() });
  order = plan.orders[0].id;
  assert.match(order, /^pln_[a-f0-9]{32}$/);
  assert.equal(plan.orders[0].status, 'pending');
  await page.goto(base + '/ops');
  await page.getByLabel('运营口令').fill(token);
  await button('登录运营后台').click();
  await button('增长与续费').click();
  const panel = page.locator('.ops-growth');
  await panel.locator('.og-overview').waitFor();
  const summary = await read();
  assert.ok(summary.counts.pending >= 1);
  if (flags.length)
    await panel
      .locator('.og-overview')
      .screenshot({ path: 'docs/images/ops-growth.png', animations: 'disabled' });
  const filter = page.getByLabel('跟进类型');
  const state = page.getByLabel('核对状态');
  await filter.selectOption('pending');
  const target = panel.locator('.og-task').filter({ hasText: id });
  async function find() {
    await page.waitForFunction(() => !document.querySelector('.ops-growth select')?.disabled);
    while (!(await target.count()) && (await button('下一页').isEnabled())) {
      await button('下一页').click();
      await page.waitForFunction(() => !document.querySelector('.ops-growth select')?.disabled);
    }
    await target.waitFor();
  }
  await find();
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 940 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Growth overflow at ' + width,
    );
  }
  const rate = page.getByLabel('假设转化率');
  await rate.press('Home');
  assert.equal(await panel.locator('[data-growth-net]').innerText(), 'US$0.00');
  await rate.press('End');
  const full = await read('?reason=pending');
  assert.equal(
    await panel.locator('[data-growth-net]').innerText(),
    'US$' + ((full.view.revenue - full.view.rewards) / 100).toFixed(2),
  );
  const [download] = await Promise.all([page.waitForEvent('download'), button('导出本页 CSV').click()]);
  assert.match(download.suggestedFilename(), /^onepay-growth-\d{4}-\d{2}-\d{2}-p\d+\.csv$/);
  const csv = readFileSync(await download.path(), 'utf8');
  assert.ok(csv.includes(id + ',pending,1,,990,0,990,open,'));
  assert.doesNotMatch(csv, /@|op_(ops|test|live|service)_|pln_|prj_|ord_|PrivateTenant/);
  await download.delete();
  const entry = await read(
    '?reason=pending&page=' + download.suggestedFilename().split('-p').pop().split('.')[0],
  );
  const task = entry.items.find((item) => item.merchantId === id).task;
  const draft = { task, revision: 0, confirm: true, reviewed: true };
  const write = (data, origin) =>
    page.request.post(endpoint, { headers: { origin }, data, maxRedirects: 0 });
  assert.equal((await write(draft, 'https://different.test')).status(), 403);
  assert.equal((await write({ ...draft, confirm: false }, base)).status(), 400);
  page.once('dialog', (dialog) => dialog.dismiss());
  await target.getByRole('button', { name: '标记已核对' }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await target.getByRole('button', { name: '标记已核对' }).click();
  await panel.getByText(/已标记核对/).waitFor();
  assert.equal((await write(draft, base)).status(), 409);
  await state.selectOption('reviewed');
  await find();
  await button('刷新数据').click();
  await find();
  page.once('dialog', (dialog) => dialog.accept());
  await target.getByRole('button', { name: '重新打开' }).click();
  await panel.getByText(/已重新打开待办/).waitFor();
  const current = (await merchant.request.get(base + '/console/plan')).json();
  assert.equal((await current).data.orders[0].status, 'pending');
  await post('/console/plan/cancel', { orderId: order, confirm: true });
  order = undefined;
  assert.equal((await write({ ...draft, revision: 2 }, base)).status(), 409);
  await state.selectOption('open');
  await filter.selectOption('first');
  await find();
  await button('返回运营概览').click();
  await button('退出登录').click();
  await page.getByLabel('运营口令').waitFor();
  assert.equal((await page.request.get(endpoint, { maxRedirects: 0 })).status(), 401);
  assert.equal(errors, 0);
  console.log(
    'PASS growth queue, simulations, scoped CSV, reversible review, stale task, operator access and mobile layout',
  );
} finally {
  try {
    if (order) await post('/console/plan/cancel', { orderId: order, confirm: true });
    if (project) await post('/console/projects/' + project + '/status', { enabled: false });
    if (registered) await post('/account/logout');
  } finally {
    await browser.close();
  }
}
