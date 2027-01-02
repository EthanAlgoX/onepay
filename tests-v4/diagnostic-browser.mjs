// Local Sites preview only. Creates one disposable email merchant and project.
// The only project write after creation is a pause during cleanup.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base, ...flags] = process.argv.slice(2);
assert.ok(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base) && new URL(base).origin === base);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await fetch(base + '/healthz', {
  redirect: 'error',
  signal: AbortSignal.timeout(15000),
}).then((r) => r.json());
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
const email = 'diagnostics-' + randomBytes(14).toString('hex') + '@example.test';
const password = randomBytes(24).toString('hex');
const name = 'Private-' + randomBytes(8).toString('hex');
let page,
  project,
  registered = false,
  stage = 'setup';
function sanitized(text) {
  assert.ok(!text.includes(name) && !text.includes(password));
  assert.ok(
    !/@|op_(?:test|ops|service|admin|direct|live|hook|recovery)_|creem_test_|whsec_|prj_|ord_|rsv_|evt_|stl_|msr_|\/checkout\/|[0-9a-f]{64}/i.test(
      text,
    ),
  );
}
const post = (path, data = {}) =>
  page.request.post(base + path, { data, headers: { origin: base }, maxRedirects: 0 });
async function cleanup() {
  if (!registered) return;
  try {
    if (project) assert.ok((await post(project + '/status', { enabled: false })).ok());
  } finally {
    assert.ok((await post('/account/logout')).ok());
  }
}

try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 1050 },
    serviceWorkers: 'block',
  });
  page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  let errors = 0;
  page.on('pageerror', () => errors++);
  await ctx.route('**/*', (route) => {
    const request = route.request(),
      u = new URL(request.url());
    if (
      u.origin !== base ||
      /^\/(checkout|v1|ops-api)\//.test(u.pathname) ||
      (request.method() !== 'GET' &&
        u.pathname.startsWith('/console/') &&
        u.pathname !== '/console/projects' &&
        u.pathname !== project + '/diagnostics')
    )
      return route.abort();
    return route.continue();
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  stage = 'email signup';
  await page.goto(base + '/signup', { waitUntil: 'networkidle' });
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(password);
  await click('注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  registered = true;
  stage = 'project setup';
  await page.getByLabel('项目名').fill(name);
  await page
    .getByLabel('收费指令')
    .fill('每人终身免费 1 次，每包 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。');
  await click('创建项目');
  await click('已保存，隐藏密钥');
  const id = await page.getByLabel('切换项目').inputValue();
  assert.match(id, /^prj_[0-9a-f]{32}$/);
  project = '/console/projects/' + id;
  const snapshot = async () => {
    const get = async (path) => {
      const response = await page.request.get(base + project + path, { maxRedirects: 0 });
      assert.ok(response.ok());
      return (await response.json()).data;
    };
    return { ledger: await get(''), hooks: await get('/webhooks') };
  };
  const before = await snapshot();
  assert.equal(before.ledger.orders.length, 0);
  const card = page.locator('#diagnostics');
  const run = async (label) => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === base + project + '/diagnostics' && r.request().method() === 'POST',
      ),
      card.getByRole('button', { name: label, exact: true }).click(),
    ]);
    assert.equal(response.status(), 200);
    assert.match(response.headers()['cache-control'], /no-store/);
    const report = (await response.json()).data;
    sanitized(JSON.stringify(report));
    assert.equal(report.mode, 'test');
    assert.equal(report.scope, 'isolated');
    assert.equal(report.testReady, true);
    assert.equal(report.productionReady, false);
    assert.ok(report.blockers.length > 0);
    for (const id of ['alipay', 'wechat', 'creem'])
      assert.ok(report.checks.some((c) => c.id === id && c.status === 'passed'));
    await card.getByText('模拟接入通过', { exact: true }).waitFor();
    await card.getByText('生产环境未放行', { exact: true }).waitFor();
    sanitized(await card.innerText());
    return report;
  };
  stage = 'three-channel diagnostics';
  const report = await run('运行接入诊断');
  if (flags.includes('--screenshots')) {
    await page.mouse.move(1, 1);
    await card.screenshot({ path: 'docs/images/merchant-diagnostics.png', animations: 'disabled' });
  }
  stage = 'redacted JSON download';
  const [download] = await Promise.all([page.waitForEvent('download'), click('导出脱敏报告')]);
  try {
    const raw = readFileSync(await download.path(), 'utf8');
    sanitized(raw);
    assert.deepEqual(JSON.parse(raw), report);
  } finally {
    await download.delete();
  }
  stage = 'mobile recheck';
  await page.setViewportSize({ width: 390, height: 844 });
  await run('重新诊断');
  assert.ok(
    await card.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= window.innerWidth,
    ),
  );
  stage = 'read-only project checks';
  assert.deepEqual(await snapshot(), before);
  assert.equal(errors, 0);
} catch {
  console.error('FAIL diagnostics at ' + stage);
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } catch {
    console.error('FAIL local diagnostics cleanup');
    process.exitCode = 1;
  }
  await browser.close();
}
if (!process.exitCode)
  console.log(
    'PASS isolated diagnostics, mobile retry, redacted export, unchanged ledger and webhook queue, paused and signed out',
  );
