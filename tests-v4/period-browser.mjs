// Use a local preview, or opt in explicitly on your own hosted test site.
// Creates one disposable email merchant and a paused monthly project.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

let stage = 'test origin';
let browser,
  page,
  project,
  registered = false;
const base = process.argv[2];
const email = 'period-' + randomBytes(16).toString('hex') + '@example.test';
const password = randomBytes(24).toString('hex');
const headers = { origin: base };
const post = (path, data = {}) => page.request.post(base + path, { headers, data, maxRedirects: 0 });
const detail = async () => {
  const r = await page.request.get(base + '/console/projects/' + project, { maxRedirects: 0 });
  assert.ok(r.ok());
  return (await r.json()).data;
};
const cleanup = async () => {
  if (!registered) return;
  const pause = async () => post('/console/projects/' + project + '/status', { enabled: false });
  try {
    if (project) {
      let response = await pause();
      if (response.status() === 401) {
        assert.ok((await post('/account/login', { email, password })).ok());
        response = await pause();
      }
      assert.ok(response.ok());
      assert.equal((await detail()).project.enabled, false);
      project = undefined;
    }
  } finally {
    assert.ok((await post('/account/logout')).ok());
    assert.equal(
      (await page.request.get(base + '/console/projects', { maxRedirects: 0 })).status(),
      401,
    );
    registered = false;
  }
};

try {
  const url = new URL(base);
  const local = url.protocol === 'http:' && url.hostname === '127.0.0.1';
  assert.ok(
    url.origin === base &&
      (local || (url.protocol === 'https:' && process.argv.includes('--hosted-test'))),
  );
  const health = await fetch(base + '/healthz', {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  }).then((r) => r.json());
  assert.ok(
    health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1',
  );
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  page = await ctx.newPage();
  page.setDefaultTimeout(22000);
  const statuses = [];
  let errors = 0;
  page.on('pageerror', () => errors++);
  page.on('dialog', (dialog) =>
    dialog.type() === 'confirm' && /^(确认期末取消|模拟退款)/.test(dialog.message())
      ? dialog.accept()
      : dialog.dismiss(),
  );
  page.on('response', (response) => {
    if (new URL(response.url()).pathname.endsWith('/run')) statuses.push(response.status());
  });
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (
      u.origin !== base ||
      /^\/(checkout|v1|ops-api)\//.test(u.pathname) ||
      u.pathname.endsWith('/store')
    )
      return route.abort();
    return route.continue();
  });
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const click = (name) => button(name).click();
  const link = (name) => page.getByRole('link', { name, exact: true }).click();
  const show = (text) => page.getByText(text, { exact: true }).first().waitFor();
  const credentials = async () => {
    await page.locator('[name=email]').fill(email);
    await page.locator('[name=password]').fill(password);
  };
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const metrics = async () => {
    await page.locator('.usage-metrics').waitFor();
    for (const [name, expected] of Object.entries({ committed: 3, customers: 1, free: 1, paid: 2 }))
      assert.equal(
        await page.locator('[data-metric=' + name + '] strong').innerText(),
        String(expected),
      );
    assert.equal(await page.locator('[data-source=wechat] b').innerText(), '2 次');
    await show('付费用量中，月订阅 2 次，次数包 0 次。');
  };

  stage = 'home monthly preset';
  await page.goto(base + '/demo', { waitUntil: 'networkidle' });
  await click('月订阅');
  await page.getByRole('button', { name: '月订阅', pressed: true }).waitFor();
  await fits();
  await link('免费创建项目');
  await page.waitForURL(base + '/signup');
  stage = 'email registration and price handoff';
  await credentials();
  await click('注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  registered = true;
  const offer = await page.getByLabel('收费指令').inputValue();
  assert.ok(/每月\s*20\s*次/.test(offer) && offer.includes('微信支付'));
  await page.getByLabel('项目名').fill('CopyLab');
  await click('创建项目');
  await click('已保存，隐藏密钥');
  const pid = await page.getByLabel('切换项目').inputValue();
  assert.ok(/^prj_[a-f0-9]{32}$/.test(pid));
  project = pid;
  const initial = await detail();
  assert.equal(initial.project.billing, 'monthly');
  assert.ok(initial.project.channels.includes('wechat'));
  assert.equal(initial.balance.free, 1);
  await show('尚未开通');
  await click('一键验收全部渠道');
  await show('已通过 3 / 3');
  assert.deepEqual(await detail(), initial);
  await fits();

  stage = 'trial, 402, simulated WeChat and original task retry';
  await click('精简文案');
  await show('任务已完成，剩余 0 次。');
  await click('精简文案');
  await click(/^微信支付/);
  await show('确认模拟订单');
  await fits();
  await click('确认模拟支付');
  await show('任务已完成，剩余 19 次。');
  await show('本期有效');
  assert.deepEqual(statuses, [200, 402, 200]);
  const active = await detail();
  assert.equal(active.orders.length, 1);
  const [order] = active.orders;
  assert.equal(order.channel, 'wechat');
  assert.equal(order.currency, 'CNY');
  assert.equal(order.amount, 1990);
  assert.equal(order.fee, 20);
  assert.equal(order.billing, 'monthly');
  assert.equal(order.status, 'paid');
  assert.equal(active.balance.subscription.status, 'active');
  assert.ok(Date.parse(order.periodEnd) > Date.parse(order.periodStart));
  assert.equal(active.balance.wechat, 19);
  assert.ok(await button('本期已订阅').isDisabled());

  stage = 'end-of-period cancellation keeps remaining allowance';
  await click('期末取消订阅');
  await show('已取消 · 到期失效');
  const cancelled = await detail();
  assert.equal(cancelled.balance.subscription.status, 'cancelled');
  assert.equal(cancelled.balance.subscription.periodEnd, order.periodEnd);
  assert.equal(cancelled.balance.available, 19);
  await click('精简文案');
  await show('任务已完成，剩余 18 次。');
  await fits();
  stage = 'merchant usage';
  await link('用量统计');
  await page.waitForURL(base + '/usage?project=' + project);
  await metrics();
  await fits();
  assert.equal(await page.locator('.usage-bars button').count(), 7);
  await page.setViewportSize({ width: 1280, height: 1050 });
  await fits();
  if (local && process.argv.includes('--screenshots')) {
    assert.equal(new URL(page.url()).pathname, '/usage');
    const text = await page.locator('body').innerText();
    assert.ok(text.includes('CopyLab'));
    assert.ok(
      !/@|op_(test|direct|service|admin|ops|recovery)_|creem_test_|prj_|ord_|rsv_|demo-buyer|\/checkout\//i.test(
        text,
      ),
    );
    assert.ok(!text.includes(password) && !text.includes(email) && !text.includes(project));
    assert.equal(await page.locator('input,textarea').count(), 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: 'docs/images/usage.png', fullPage: true });
  }
  await click('近 30 天');
  assert.equal(await page.locator('.usage-bars button').count(), 30);
  await page.locator('.usage-bars button').first().click();
  await show('完成 0 次');
  await metrics();
  const [download] = await Promise.all([page.waitForEvent('download'), click('导出 CSV')]);
  try {
    const csv = readFileSync(await download.path(), 'utf8').trim();
    const [head, ...rows] = csv.split('\r\n');
    assert.equal(
      head,
      'dateUTC,committed,customers,free,paid,alipay,wechat,creem,monthly,reserved,released,expired',
    );
    assert.equal(rows.length, 30);
    assert.ok(rows.every((row) => /^\d{4}-\d\d-\d\d(,\d+){11}$/.test(row)));
    const total = (index) => rows.reduce((sum, row) => sum + Number(row.split(',')[index]), 0);
    assert.deepEqual([total(1), total(3), total(4), total(6), total(8)], [3, 1, 2, 2, 2]);
  } finally {
    await download.delete();
  }
  stage = 'refund revokes unused credits';
  await link('返回工作台');
  await show('已取消 · 到期失效');
  await click('模拟退款');
  await show('已收回本单未使用的次数。');
  await show('已退款');
  const refunded = await detail();
  assert.equal(refunded.balance.available, 0);
  assert.equal(refunded.balance.subscription.status, 'none');
  assert.equal(refunded.orders[0].fee, 0);
  assert.equal(refunded.orders[0].status, 'refunded');

  stage = 'usage login redirect and aggregate after refund';
  await click('退出登录');
  await page.waitForURL(base + '/login');
  const anonymous = await page.request.get(base + '/console/projects/' + project + '/usage', {
    maxRedirects: 0,
  });
  assert.equal(anonymous.status(), 401);
  await page.goto(base + '/usage', { waitUntil: 'networkidle' });
  await page.waitForURL(base + '/login?next=usage');
  await credentials();
  await click('邮箱登录');
  await page.waitForURL(base + '/usage');
  await metrics();
  await click('刷新用量');
  await metrics();
  assert.equal(errors, 0);
  stage = 'pause project and sign out';
  await cleanup();
  console.log(
    'PASS monthly preset, signup, WeChat 402 retry, period cancellation, usage CSV, refund and login redirect; paused and signed out',
  );
} catch (e) {
  console.error(
    'Period browser check failed at',
    stage,
    e.name,
    e.stack?.match(/period-browser\.mjs:(\d+)/)?.[1] || '',
  );
  process.exitCode = 1;
} finally {
  try {
    await cleanup();
  } catch {
    console.error('Test project cleanup incomplete');
    process.exitCode = 1;
  }
  await browser?.close();
}
