import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
const [base, flags, ...rest] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.ok(new URL(base).origin === base && (!flags || flags === '--screenshots') && !rest.length);
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 940 }, serviceWorkers: 'block' });
const errors = [];
page.on('pageerror', (e) => errors.push(e.name));
await page.route('**/*', (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
const random = () => randomBytes(20).toString('hex');
async function post(path, data) {
  const r = await page.request.post(base + path, { headers: { origin: base }, data, maxRedirects: 0 });
  assert.equal(r.status(), 200);
  return (await r.json()).data;
}
let endpoint;
try {
  await post('/account/signup', { email: random() + '@example.test', password: random() });
  const { project } = await post('/console/projects', {
    name: 'MockLab',
    prompt:
      '每人终身免费 3 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 和 Stripe 4.99 美元。',
  });
  endpoint = '/console/projects/' + project.id;
  const snapshot = async () => (await (await page.request.get(base + endpoint)).json()).data;
  const before = await snapshot();
  await page.goto(base + '/merchant?project=' + project.id + '#environment', {
    waitUntil: 'networkidle',
  });
  const card = page.locator('.payment-lab');
  for (const [channel, amount] of [
    ['支付宝', 'CNY 19.90'],
    ['微信支付', 'CNY 19.90'],
    ['Stripe', 'USD 4.99'],
    ['Creem', 'USD 4.99'],
  ]) {
    await card.getByRole('button', { name: '演练' + channel, exact: true }).click();
    await card.getByText(channel + ' · ' + amount, { exact: true }).waitFor({ timeout: 8000 });
    await card.getByText('通过 7 / 7').waitFor({ timeout: 3000 });
    assert.equal(await card.locator('li[data-pass=true]').count(), 7);
    assert.deepEqual(
      await card.locator('li span:last-child').allInnerTexts(),
      [0, 0, 0, 0, 20, 20, 0].map((n) => '余额 ' + n + ' 次'),
    );
  }
  for (const width of [320, 390, 768, 1200]) {
    await page.setViewportSize({ width, height: 940 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow at ' + width,
    );
  }
  if (flags) await card.screenshot({ path: 'docs/images/payment-lab.png', animations: 'disabled' });
  const after = await snapshot();
  for (const k of ['balance', 'statement', 'orders', 'fees']) assert.deepEqual(after[k], before[k]);
  assert.deepEqual(errors, []);
  console.log(
    'PASS isolated 4-channel payment lab, 7 checks, dashboard ledger unchanged and phone layout',
  );
} finally {
  try {
    if (endpoint) await post(endpoint + '/status', { enabled: false });
  } finally {
    await browser.close();
  }
}
