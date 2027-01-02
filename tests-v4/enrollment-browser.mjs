// Two independent sessions on a loopback test Worker. Browser writes may only
// target the newly created project, plus sign-in and logout.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';

const [base, key, ...flags] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.equal(new URL(base).origin, base);
assert.ok(flags.every((flag) => flag === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1');
const token = readFileSync(key, 'utf8').trim();
assert.match(token, /^op_ops_[a-f0-9]{64}$/);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = () => browser.newPage({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' });
const merchant = await page();
const ops = await page();
const post = (page, path, data) =>
  page.request.post(base + path, { headers: { origin: base }, maxRedirects: 0, data });
const click = (root, name) => root.getByRole('button', { name, exact: true }).click();
const state = (root, value) =>
  root.locator(':scope > summary > span[data-state="' + value + '"]').waitFor();
const narrow = async (page) => {
  for (const width of [390, 320, 1200]) {
    await page.setViewportSize({ width, height: 860 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'layout overflow at ' + width,
    );
  }
};
let project;
let merchantPath, operatorPath;
let errors = 0;
try {
  const signup = await post(merchant, '/account/signup', {
    email: 'enroll-' + randomUUID() + '@example.test',
    password: randomBytes(24).toString('hex'),
  });
  assert.ok(signup.ok());
  const created = await post(merchant, '/console/projects', {
    name: 'CopyLab 入驻演练',
    prompt: '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  });
  assert.ok(created.ok());
  project = (await created.json()).data.project.id;
  assert.match(project, /^prj_[a-f0-9]{32}$/);
  merchantPath = '/console/projects/' + project + '/enrollment';
  operatorPath = '/ops-api/projects/' + project + '/enrollment';
  for (const page of [merchant, ops]) {
    page.setDefaultTimeout(18000);
    page.on('pageerror', () => errors++);
    await page.route('**/*', (route) => {
      const r = route.request();
      const url = new URL(r.url());
      const allowed =
        page === merchant ? [merchantPath] : [operatorPath, '/ops-api/login', '/ops-api/logout'];
      return url.origin === base &&
        (r.method() === 'GET' || (r.method() === 'POST' && allowed.includes(url.pathname)))
        ? route.continue()
        : route.abort();
    });
  }
  assert.equal((await merchant.request.get(base + operatorPath)).status(), 401);
  await merchant.goto(base + '/merchant?project=' + project + '#enrollment', {
    waitUntil: 'networkidle',
  });
  const environment = merchant.locator('#environment');
  const response = merchant.waitForResponse(
    (r) => r.url() === base + '/console/projects/' + project + '/environment',
  );
  await environment.locator('.env-toggle').click();
  const result = await response;
  assert.equal(result.request().headers()['x-onepay-environment'], 'test');
  assert.equal(result.headers()['x-onepay-environment'], 'test');
  await environment.getByText('test · 模拟', { exact: true }).waitFor();
  await environment.getByText('未提交', { exact: true }).waitFor();
  assert.doesNotMatch(await environment.innerText(), /op_test_[a-z0-9]|prj_|enr_|@/);
  if (flags.includes('--screenshots'))
    await environment.screenshot({ path: 'docs/images/environment.png', animations: 'disabled' });
  const application = merchant.locator('#enrollment');
  const review = ops.locator('#enrollment');
  await state(application, 'none');
  await application.getByLabel('业务类目').selectOption('ai');
  const product = application.getByLabel('示例商品或服务');
  await product.fill('CopyLab');
  const consent = async () => {
    await application.getByLabel(/我只交付/).check();
    await application.getByLabel(/我会处理/).check();
  };
  await consent();
  await narrow(merchant);
  await click(application, '提交入驻申请');
  await state(application, 'pending');
  await click(application, '撤回申请');
  await click(application, '取消');
  await click(application, '撤回申请');
  await click(application, '确认撤回申请');
  await state(application, 'withdrawn');
  await consent();
  await click(application, '重新提交申请');
  await state(application, 'pending');

  await ops.goto(base + '/ops', { waitUntil: 'networkidle' });
  await ops.getByLabel('运营口令').fill(token);
  await click(ops, '登录运营后台');
  await ops.getByLabel('搜索已加载项目').fill(project);
  await ops.getByLabel('筛选项目').selectOption('enrollment');
  const target = ops.locator('.ops-select');
  for (let i = 0; i < 100 && !(await target.count()); i++) {
    const more = ops.getByRole('button', { name: '加载更多', exact: true });
    if (!(await more.count())) break;
    await Promise.all([
      ops.waitForResponse((r) => r.url().startsWith(base + '/ops-api/projects?cursor=')),
      more.click(),
    ]);
    await ops.locator('.ops-columns[aria-busy="false"]').waitFor();
  }
  await target.waitFor();
  await target.click();
  await ops.locator('.ops-detail code').filter({ hasText: project }).waitFor();
  await state(review, 'pending');
  await review.locator(':scope > summary').click();
  await click(review, '退回修改');
  await review.getByLabel('退回原因').selectOption('product');
  await click(review, '确认退回修改');
  await state(review, 'rejected');
  await click(application, '刷新入驻状态');
  await state(application, 'rejected');
  await application.getByText(/退回原因 · 请写明/).waitFor();
  await product.fill('CopyLab 文案精简 20 次包');
  await consent();
  await click(application, '重新提交申请');
  await state(application, 'pending');
  await click(review, '刷新入驻状态');
  await state(review, 'pending');
  await review.getByText('CopyLab 文案精简 20 次包', { exact: true }).waitFor();
  await narrow(ops);
  await click(review, '通过申请');
  await click(review, '确认通过申请');
  await state(review, 'approved');
  await ops.getByLabel('筛选项目').selectOption('enrolled');
  await target.getByText('入驻通过', { exact: true }).waitFor();
  await click(application, '刷新入驻状态');
  await state(application, 'approved');
  await environment.getByText('已通过', { exact: true }).waitFor();
  await environment.getByText('test · 模拟', { exact: true }).waitFor();
  await application.locator('.enrollment-history summary').click();
  assert.equal(await application.locator('.enrollment-history article').count(), 2);
  await narrow(merchant);
  assert.doesNotMatch(await application.innerText(), /op_test_|op_ops_|prj_|enr_|@/);
  if (flags.includes('--screenshots'))
    await application.screenshot({ path: 'docs/images/enrollment.png', animations: 'disabled' });
  await click(ops, '退出登录');
  await ops.getByLabel('运营口令').waitFor();
  assert.equal((await ops.request.get(base + operatorPath)).status(), 401);
  assert.equal(errors, 0);
  console.log(
    'PASS merchant enrollment, consent, withdrawal, independent review, resubmission, history, filters and mobile layout',
  );
} finally {
  if (merchantPath) await post(merchant, '/console/projects/' + project + '/status', { enabled: false });
  await post(ops, '/ops-api/logout', {});
  await post(merchant, '/account/logout', {});
  await browser.close();
}
