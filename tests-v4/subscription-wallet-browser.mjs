// Local-only QA. Does not request a DNS lookup or contact a payment gateway.
import assert from 'node:assert/strict';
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
  await page.goto(base + '/plans', { waitUntil: 'networkidle' });
  await click(page, '30 天');
  await page.getByText('US$2.99', { exact: true }).waitFor();
  for (const w of [768, 390, 320, 1200]) await fit(w);
  if (flags.includes('--screenshots'))
    await page
      .locator('.plan-grid')
      .screenshot({ path: 'docs/images/term-plan.png', animations: 'disabled' });
  await click(page, '升级到 Pro');
  await page.getByText(/从确认时起生效/).waitFor();
  await click(page, '确认模拟开通');
  await page.getByText('Pro 已开通', { exact: true }).waitFor();
  await page.reload({ waitUntil: 'networkidle' });
  await page
    .getByText(/有效至/)
    .first()
    .waitFor();
  await fit(320);
  await click(page, '申请模拟退款');
  await click(page, '确认模拟退款');
  await page.getByText('当前套餐 · Free').waitFor();
  await fit(1200);
  await page.goto(base + '/usage?project=' + project.id, { waitUntil: 'networkidle' });
  const wallet = page.locator('#api-wallet');
  await click(wallet, '开启预付模式');
  await click(wallet, '确认变更');
  await wallet.getByText(/余额为零/).waitFor();
  await click(wallet, '模拟充值 ¥5.00');
  await click(wallet, '取消');
  await wallet.getByText(/余额为零/).waitFor();
  await click(wallet, '模拟充值 ¥1.00');
  await click(wallet, '确认模拟充值');
  await wallet.getByText('已模拟充值 ¥1.00。').waitFor();
  const order = async (key) => {
    const r = await fetch(base + '/v1/checkouts', {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify({ customerId: 'local', channel: 'creem' }),
    });
    assert.ok(r.ok, 'mock checkout status ' + r.status);
    return (await r.json()).data.id;
  };
  for (let i = 0; i < 100; i++) await order('order-' + i);
  assert.equal(await order('extra'), await order('extra'));
  await page.reload({ waitUntil: 'networkidle' });
  await wallet.getByText('¥0.99', { exact: true }).waitFor();
  for (const w of [768, 390, 320, 1200]) await fit(w);
  if (flags.includes('--screenshots')) {
    assert.doesNotMatch(await wallet.innerText(), /@|prj_|op_test_|ord_/);
    await wallet.screenshot({ path: 'docs/images/api-wallet.png', animations: 'disabled' });
  }
  await wallet.locator('summary').click();
  await wallet.getByText('−¥0.01').waitFor();
  await wallet.getByText('+¥1.00').waitFor();
  await click(wallet, '关闭预付模式');
  await click(wallet, '确认变更');
  await wallet.getByText('已关闭预付模式，余额保留。').waitFor();
  await fit(320);
  assert.deepEqual(errors, []);
  console.log(
    'PASS 30-day upgrade, refund, low balance, deposit, 101 mock checkouts, replay, ledger and mobile view',
  );
} finally {
  if (endpoint)
    await page.request.post(endpoint + '/status', {
      headers: { origin: base },
      data: { enabled: false },
    });
  await browser.close();
}
