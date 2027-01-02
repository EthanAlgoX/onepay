// Exercise one disposable merchant. No credentials from the environment or disk.
// Local previews only, unless explicitly opting into the named hosted mock site.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.argv[2];
const flags = process.argv.slice(3);
const email = 'growth-' + randomBytes(16).toString('hex') + '@example.test';
const password = randomBytes(24).toString('hex');
let stage = 'origin check';
let browser, page, project;
let registered = false;
const get = (path) => page.request.get(base + path, { maxRedirects: 0 });
const post = (path, data = {}) =>
  page.request.post(base + path, { data, headers: { origin: base }, maxRedirects: 0 });
async function data(path) {
  const response = await get(path);
  assert.ok(response.ok());
  return (await response.json()).data;
}
const detail = () => data('/console/projects/' + project);
async function cleanup() {
  if (!registered) return;
  try {
    if ((await get('/console/plan')).status() === 401)
      assert.ok((await post('/account/login', { email, password })).ok());
    // Recover a successful creation if the browser lost the response.
    if (!project) project = (await data('/console/projects')).projects[0]?.id;
    if (project) {
      assert.match(project, /^prj_[a-f0-9]{32}$/);
      assert.ok((await post('/console/projects/' + project + '/status', { enabled: false })).ok());
      assert.equal((await detail()).project.enabled, false);
    }
    const active = (await data('/console/plan')).orders.find((o) =>
      ['pending', 'paid'].includes(o.status),
    );
    if (active) {
      const action = active.status === 'pending' ? 'cancel' : 'refund';
      assert.ok((await post('/console/plan/' + action, { orderId: active.id, confirm: true })).ok());
    }
  } finally {
    assert.ok((await post('/account/logout')).ok());
    assert.equal((await get('/console/projects')).status(), 401);
    registered = false;
  }
}

try {
  const url = new URL(base);
  const local = url.protocol === 'http:' && url.hostname === '127.0.0.1' && Number(url.port) >= 1024;
  assert.equal(url.origin, base);
  assert.ok(
    local
      ? flags.length === 0 || (flags.length === 1 && flags[0] === '--screenshots')
      : base === 'https://onepay-beta.firmsaffron7.chatgpt.site' &&
          flags.length === 1 &&
          flags[0] === '--hosted-test',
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
  page = await ctx.newPage();
  page.setDefaultTimeout(22000);
  let errors = 0;
  const statuses = [];
  page.on('pageerror', () => errors++);
  page.on('response', (r) => {
    if (new URL(r.url()).pathname.endsWith('/run')) statuses.push(r.status());
  });
  page.on('dialog', (d) =>
    d.type() === 'confirm' && d.message().startsWith('模拟退款') ? d.accept() : d.dismiss(),
  );
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const click = (name) => button(name).click();
  const show = (text) => page.getByText(text, { exact: true }).first().waitFor();
  const visit = async (name, path) => {
    await page.getByRole('link', { name, exact: true }).click();
    await page.waitForURL(base + path);
  };
  const back = async () => {
    await visit('返回工作台', '/merchant');
    // The sign-out button is server-rendered. Wait for client hydration.
    await page.locator('.op-quota').waitFor();
  };
  const credentials = async () => {
    await page.locator('[name=email]').fill(email);
    await page.locator('[name=password]').fill(password);
  };
  const fits = async (width) => {
    if (width) await page.setViewportSize({ width, height: width > 800 ? 1020 : 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  const capture = async (path, name) => {
    await fits(1280);
    if (!local || !flags.includes('--screenshots')) return;
    assert.equal(page.url(), base + path);
    const text = await page.locator('body').innerText();
    assert.ok(
      !/@|op_(?:test|direct|ops|admin|invite|recovery|service)_|creem_test_|prj_|ord_|pln_|rsv_|demo-buyer|\/checkout\//i.test(
        text,
      ),
    );
    assert.ok(
      !text.includes(password) && !text.includes(email) && (!project || !text.includes(project)),
    );
    assert.equal(await page.locator('input,textarea').count(), 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(1, 1);
    const container = page.locator(path === '/plans' ? '.op-plans' : '.op-analytics');
    assert.equal(await container.locator('header').count(), 1);
    await container.screenshot({
      path: 'docs/images/' + name + '.png',
      animations: 'disabled',
    });
  };

  stage = 'signup';
  await page.goto(base + '/signup', { waitUntil: 'networkidle' });
  await credentials();
  await click('注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  registered = true;
  await show('Free · 项目 0 / 10');
  await fits();
  stage = 'free tier and cancellation';
  await visit('开发者套餐', '/plans');
  await show('当前套餐 · Free');
  await fits(320);
  await capture('/plans', 'developer-plans');
  await fits(390);
  await click('升级到 Pro');
  await show('确认开通 Pro');
  await fits();
  await click('取消订单');
  await show('已取消套餐订单。');
  const plan = () => data('/console/plan');
  const free = await plan();
  assert.equal(free.tier, 'free');
  assert.deepEqual(
    free.orders.map((o) => o.status),
    ['cancelled'],
  );
  stage = 'confirm Pro upgrade and reload';
  await click('升级到 Pro');
  await click('确认模拟开通');
  await show('Pro 已开通');
  await page.reload();
  await show('当前套餐 · Pro');
  await fits(320);
  const pro = await plan();
  assert.equal(pro.limit, 30);
  assert.equal(pro.tier, 'pro');
  assert.deepEqual(
    pro.orders.map((o) => [o.status, o.amount]),
    [
      ['paid', 990],
      ['cancelled', 990],
    ],
  );
  await back();
  await show('Pro · 项目 0 / 30');
  stage = 'create project with WeChat';
  await page.getByLabel('项目名').fill('CopyLab');
  await page
    .getByLabel('收费指令')
    .fill('每人终身免费 1 次，每包 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。');
  await click('创建项目');
  await click('已保存，隐藏密钥');
  const id = await page.getByLabel('切换项目').inputValue();
  assert.match(id, /^prj_[a-f0-9]{32}$/);
  project = id;
  await show('Pro · 项目 1 / 30');
  await fits(390);
  stage = 'trial and simulated checkout';
  await click('精简文案');
  await show('任务已完成，剩余 0 次。');
  await click('精简文案');
  await click(/^微信支付/);
  await click('确认模拟支付');
  await show('任务已完成，剩余 19 次。');
  assert.deepEqual(statuses, [200, 402, 200]);
  const [order] = (await detail()).orders;
  assert.equal(order.status, 'paid');
  assert.equal(order.channel, 'wechat');
  assert.equal(order.amount, 1990);
  assert.equal(order.feeBps, 100);
  assert.equal(order.fee, 20);
  const verifyTotals = async (refunded) => {
    await page.locator('.an-totals').waitFor();
    const expected = {
      CNY: {
        gross: '¥19.90',
        refunded: refunded ? '¥19.90' : '¥0.00',
        fee: refunded ? '¥0.00' : '¥0.20',
        net: refunded ? '¥0.00' : '¥19.70',
      },
      USD: { gross: '$0.00', refunded: '$0.00', fee: '$0.00', net: '$0.00' },
    };
    for (const [unit, metrics] of Object.entries(expected))
      for (const [metric, amount] of Object.entries(metrics))
        assert.equal(
          await page.locator('[data-currency=' + unit + '] [data-metric=' + metric + ']').innerText(),
          amount,
        );
    for (const [metric, expected] of [
      ['placed', '1 笔'],
      ['payment-rate', '100.0%'],
      ['refund-rate', refunded ? '100.0%' : '0.0%'],
    ])
      assert.equal(await page.locator('.an-funnel [data-metric=' + metric + ']').innerText(), expected);
    assert.equal(await page.locator('.an-projects .an-row').count(), 1);
    assert.equal(await page.locator('.an-row a').getAttribute('href'), '/usage?project=' + project);
    assert.equal(await page.locator('[data-channel=wechat] b').last().innerText(), '¥19.90');
    const bar = page.getByRole('button', { name: /成交 ¥19\.90/ });
    await bar.click();
    assert.equal(await bar.locator('.an-reversal').count(), refunded ? 1 : 0);
    assert.ok((await page.locator('.usage-pick').innerText()).includes('净额 ' + expected.CNY.net));
  };
  const csv = async (refunded) => {
    const [file] = await Promise.all([page.waitForEvent('download'), click('导出 CSV')]);
    try {
      const [header, entry, ...rest] = readFileSync(await file.path(), 'utf8')
        .trim()
        .split('\r\n');
      assert.equal(
        header,
        'dateUTC,projectId,channel,currency,orders,refunds,grossCents,refundedCents,feeCents,netCents',
      );
      assert.equal(rest.length, 0);
      const [day, id, channel, unit, ...amounts] = entry.split(',');
      assert.ok(
        id === project && channel === 'wechat' && unit === 'CNY' && day === order.createdAt.slice(0, 10),
      );
      assert.deepEqual(
        amounts.map(Number),
        refunded ? [1, 1, 1990, 1990, 0, 0] : [1, 0, 1990, 0, 20, 1970],
      );
    } finally {
      await file.delete();
    }
  };
  stage = '7 day analytics, separate currencies';
  await visit('经营分析', '/analytics');
  await verifyTotals(false);
  assert.equal(await page.locator('.usage-bars button').count(), 7);
  await fits(320);
  await capture('/analytics', 'merchant-analytics');
  await click('USD');
  await show('项目净额排名 · USD');
  assert.equal(await page.locator('[data-channel=creem] b').last().innerText(), '$0.00');
  await fits(390);
  stage = '30 day project filter and export';
  await click('近 30 天');
  await click('CNY');
  await page.getByLabel('选择项目').selectOption(project);
  assert.equal(await page.locator('.usage-bars button').count(), 30);
  await verifyTotals(false);
  await csv(false);
  await fits(320);
  stage = 'custom UTC dates and conversion CSV';
  await click('自选日期');
  const from = page.getByLabel('起始日期');
  const to = page.getByLabel('结束日期');
  const selected = order.createdAt.slice(0, 10);
  await from.fill(await from.getAttribute('min'));
  assert.equal(await button('应用日期').isDisabled(), true);
  await from.fill(selected);
  await to.fill(selected);
  await fits(320);
  await click('应用日期');
  assert.equal(await page.locator('.usage-bars button').count(), 1);
  await verifyTotals(false);
  const [file] = await Promise.all([page.waitForEvent('download'), click('导出转化明细')]);
  try {
    const [header, row, ...rest] = readFileSync(await file.path(), 'utf8')
      .trim()
      .split('\r\n');
    assert.equal(rest.length, 0);
    assert.ok(header.includes('paymentRatePct,refundRatePct'));
    assert.equal(
      row,
      [selected, project, 'wechat', 'CNY', 1, 0, 0, 1, 0, '100.0', '0.0', 1990, 0, 20, 1970].join(','),
    );
  } finally {
    await file.delete();
  }
  await fits(320);
  stage = 'refund and recheck chart';
  await back();
  await click('模拟退款');
  await show('已收回本单未使用的次数。');
  await visit('经营分析', '/analytics');
  await verifyTotals(true);
  await csv(true);
  await fits();
  stage = 'refund Pro and retain project';
  await back();
  await visit('开发者套餐', '/plans');
  await click('申请模拟退款');
  await click('保留 Pro');
  await click('申请模拟退款');
  await click('确认模拟退款');
  await show('已模拟退款，套餐已恢复为 Free。');
  const after = await plan();
  assert.equal(after.tier, 'free');
  assert.equal(after.limit, 10);
  assert.equal(after.projects, 1);
  assert.deepEqual(
    after.orders.map((o) => o.status),
    ['refunded', 'cancelled'],
  );
  await back();
  await show('Free · 项目 1 / 10');
  assert.equal(await page.getByLabel('切换项目').inputValue(), project);
  const retained = await detail();
  assert.equal(retained.project.enabled, true);
  assert.equal(retained.orders[0].status, 'refunded');
  assert.equal(retained.balance.available, 0);
  for (const target of ['plans', 'analytics']) {
    stage = 'login redirect ' + target;
    await click('退出登录');
    await page.waitForURL(base + '/login');
    assert.equal((await get('/console/' + (target === 'plans' ? 'plan' : 'analytics'))).status(), 401);
    await page.goto(base + '/' + target, { waitUntil: 'networkidle' });
    await page.waitForURL(base + '/login?next=' + target);
    await credentials();
    await click('邮箱登录');
    await page.waitForURL(base + '/' + target);
    if (target === 'plans') {
      await show('当前套餐 · Free');
      await page.locator('li[data-status=refunded]').waitFor();
      await back();
    } else await verifyTotals(true);
  }
  assert.equal(errors, 0);
  stage = 'pause and logout';
  await cleanup();
  console.log(
    'PASS plan cancel, upgrade, quota, simulated WeChat, 7/30 day analytics, custom UTC dates, conversion and revenue CSVs, both refunds, project retention and login redirects; paused and signed out',
  );
} catch (e) {
  console.error(
    'Growth browser check failed at',
    stage,
    e.name,
    e.stack?.match(/growth-browser\.mjs:(\d+)/)?.[1] || '',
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
