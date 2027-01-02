// Use a throwaway merchant on a loopback-only preview. No provider calls.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const [base, ...flags] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.equal(new URL(base).origin, base);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1');

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' });
const errors = [];
page.on('pageerror', (e) => errors.push(e.name));
await page.route('**/*', (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
page.setDefaultTimeout(15000);
const post = async (path, data = {}) => {
  const response = await page.request.post(base + path, {
    maxRedirects: 0,
    headers: { origin: base },
    data,
  });
  assert.ok(response.ok(), path.split('/').at(-1) + ' ' + response.status());
  return (await response.json()).data;
};
const fit = async (width) => {
  await page.setViewportSize({ width, height: 900 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'overflow at ' + width,
  );
};
const privateFields =
  /buyer-private|@|op_(test|hook|live|recovery)_|prj_|rsv_|evt_|\/checkout\/|[a-f0-9]{64}/i;
let endpoint,
  registered = false;
try {
  await post('/account/signup', {
    email: 'refunds-' + randomUUID() + '@example.test',
    password: randomBytes(24).toString('hex'),
  });
  registered = true;
  const { project, apiKey } = await post('/console/projects', {
    name: 'CopyLab',
    prompt: '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  });
  endpoint = '/console/projects/' + project.id;
  const pay = async (channel) => {
    const { selectedId: id } = await post(endpoint + '/checkout', { channel, requestId: randomUUID() });
    await post(endpoint + '/pay', { id });
    return id;
  };
  const first = await pay('alipay');
  const second = await pay('creem');
  const api = async (path, data) => {
    const response = await fetch(base + '/v1/' + path, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    assert.ok(response.ok);
    return (await response.json()).data;
  };
  const hold = () => api('reservations', { taskId: randomUUID(), customerId: 'demo-buyer' });
  await api('reservations/' + (await hold()).id + '/commit', {});
  const held = await hold();
  await page.goto(base + '/merchant?project=' + project.id + '#refunds', { waitUntil: 'networkidle' });
  const card = page.locator('#refunds');
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const row = (id) => card.locator('article[data-order-id="' + id + '"]');
  const status = card.getByLabel('退款状态');
  const channel = card.getByLabel('退款渠道');
  const query = card.getByLabel('查找退款订单');
  await row(first).getByText('有预留', { exact: true }).waitFor();
  await button(row(first), '预览退款').click();
  await row(first)
    .getByText(/此单仍有任务预留/)
    .waitFor();
  assert.equal(await button(card, '模拟全额退款').count(), 0);
  await status.selectOption('held');
  assert.equal(await card.locator('article').count(), 1);
  await status.selectOption('all');
  await channel.selectOption('creem');
  assert.equal(await row(first).count(), 0);
  await channel.selectOption('all');
  await query.fill(second.slice(-10).toUpperCase());
  assert.equal(await card.locator('article').count(), 1);
  await query.fill('');
  await api('reservations/' + held.id + '/release', {});
  await button(card, '刷新退款列表').click();
  await row(first).getByText('剩余 20 次', { exact: true }).waitFor();
  await button(row(second), '预览退款').click();
  const confirm = button(card, '模拟全额退款');
  assert.ok(await confirm.isDisabled());
  await row(second).getByText('US$0.05', { exact: true }).waitFor();
  await card.getByLabel('退款原因').selectOption('duplicate');
  for (const width of [760, 390, 320, 1200]) await fit(width);
  page.once('dialog', (d) => d.dismiss());
  await confirm.click();
  assert.ok(await confirm.isEnabled());
  let accepted = false;
  page.once('dialog', (d) => {
    accepted =
      d.type() === 'confirm' && d.message().includes(second) && d.message().includes('重复购买');
    return accepted ? d.accept() : d.dismiss();
  });
  await confirm.click();
  assert.ok(accepted);
  await row(second)
    .getByText(/重复购买 · 已收回 20 次/)
    .waitFor();
  await status.selectOption('refunded');
  assert.equal(await card.locator('article').count(), 1);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    button(card, '导出退款 CSV').click(),
  ]);
  const csv = await readFile(await download.path(), 'utf8');
  assert.ok(csv.includes(second) && !csv.includes(first));
  assert.match(csv, /,Creem,USD,499,100,5,20,重复购买,待出账/);
  assert.doesNotMatch(csv, privateFields);
  await status.selectOption('all');
  await button(row(first), '预览退款').click();
  await card.getByLabel('退款原因').selectOption('customer');
  await row(first).getByText('¥0.20', { exact: true }).waitFor();
  assert.doesNotMatch(await card.innerText(), privateFields);
  if (flags.includes('--screenshots')) {
    await card.getByRole('heading').click();
    await card.screenshot({ path: 'docs/images/refunds.png', animations: 'disabled' });
  }
  assert.deepEqual(errors, []);
  console.log('PASS local refund preview, hold, filters, confirmation, history CSV and 320px layout');
} finally {
  try {
    if (endpoint) await post(endpoint + '/status', { enabled: false });
  } finally {
    try {
      if (registered) await post('/account/logout');
    } finally {
      await browser.close();
    }
  }
}
