// Local-only QA. Does not request a DNS lookup or contact a payment gateway.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
const [base, ...flags] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:\d{1,5}$/);
assert.equal(new URL(base).origin, base);
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.mode === 'test' && health.planMode === 'mock');
const hex = () => randomBytes(24).toString('hex');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' });
const errors = [];
page.on('pageerror', (e) => errors.push(e.name));
page.on('dialog', (d) => d.accept());
page.setDefaultTimeout(15000);
await page.route('**/*', (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
const click = (root, name) => root.getByRole('button', { name, exact: true }).click();
const fit = async (width) => {
  await page.setViewportSize({ width, height: 860 });
  assert.ok(
    await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth),
    'overflow at ' + width,
  );
};
let endpoint;
try {
  await page.goto(base + '/signup', { waitUntil: 'networkidle' });
  await page.locator('[name=email]').fill('meter-' + hex() + '@example.test');
  await page.locator('[name=password]').fill(hex());
  await click(page, '注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  await page.getByLabel('项目名').fill('Ink Note');
  const response = page.waitForResponse(
    (r) => r.url() === base + '/console/projects' && r.request().method() === 'POST',
  );
  await click(page, '创建项目');
  const {
    data: { apiKey, project },
  } = await (await response).json();
  endpoint = base + '/console/projects/' + project.id;
  await click(page, '已保存，隐藏密钥');
  const brand = page.locator('#brand');
  await brand.locator('summary').first().click();
  await brand.getByLabel('品牌名称').fill('墨笺工作室');
  await brand.getByLabel(/白标收银台/).check();
  await click(brand, '保存品牌');
  await brand.getByText(/已保存，重新打开/).waitFor();
  const domain = brand.locator('.op-domain');
  await domain.locator('summary').click();
  await domain.getByLabel('收银台子域名').fill('pay.example.com');
  await click(domain, '生成 TXT 记录');
  await domain.getByText('pay.example.com · 待验证').waitFor();
  assert.equal(await domain.getByLabel('记录名称').inputValue(), '_onepay.pay.example.com');
  assert.match(await domain.getByLabel('记录内容').inputValue(), /^onepay-verify=[0-9a-f]{48}$/);
  assert.equal(await domain.getByText('下载收银台 Worker').count(), 0);
  for (const width of [760, 390, 320]) await fit(width);
  await click(domain, '移除域名');
  await domain.getByLabel('收银台子域名').waitFor();
  await fit(1200);
  await page.goto(base + '/usage?project=' + project.id, { waitUntil: 'networkidle' });
  const meter = page.locator('#api-meter');
  const cap = meter.getByLabel(/每月 API 上限/);
  await cap.fill('2');
  await click(meter, '保存上限');
  await meter.getByText('已更新每月上限。').waitFor();
  const call = (path, body, key) =>
    fetch(base + '/v1/' + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      headers: {
        authorization: 'Bearer ' + apiKey,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const reserve = { customerId: 'customerA', taskId: 'task1' };
  const start = await (await call('reservations', reserve)).json();
  const repeat = await (await call('reservations', reserve)).json();
  assert.equal(repeat.data.id, start.data.id);
  const order = await (
    await call('checkouts', { customerId: 'customerA', channel: 'alipay' }, hex())
  ).json();
  const url = new URL(order.data.checkoutUrl);
  assert.equal(url.origin, base);
  const html = await (await fetch(url, { redirect: 'error' })).text();
  assert.ok(html.includes('墨笺工作室') && html.includes('模拟环境'));
  assert.doesNotMatch(html, /OnePay/);
  assert.equal(
    (await call('checkouts', { customerId: 'customerA', channel: 'creem' }, hex())).status,
    429,
  );
  assert.ok((await call('reservations/' + start.data.id + '/release', {})).ok);
  assert.equal((await (await call('meter')).json()).data.current.units, 2);
  await click(meter, '刷新 API 账单');
  await meter.getByText('已停止新下单与预留').waitFor();
  const [exported] = await Promise.all([page.waitForEvent('download'), click(meter, '导出月账单')]);
  assert.match(await readFile(await exported.path(), 'utf8'), /\d{4}-\d\d,1,1,2,0,0/);
  if (flags.includes('--screenshots')) {
    assert.doesNotMatch(await meter.innerText(), /@|prj_|op_test_|ord_/);
    await meter.screenshot({ path: 'docs/images/api-meter.png', animations: 'disabled' });
  }
  for (const width of [768, 390, 320]) await fit(width);
  await cap.fill('');
  await click(meter, '保存上限');
  await meter.getByText('当前未设限').waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS white label, TXT provisioning/removal, metric deduplication, 429, release, statement CSV and 320px layout',
  );
} finally {
  if (endpoint)
    await page.request.post(endpoint + '/status', {
      headers: { origin: base },
      data: { enabled: false },
    });
  await browser.close();
}
