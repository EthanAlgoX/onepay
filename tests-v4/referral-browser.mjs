// Two synthetic merchants. Optional operator actions are loopback only.
// The hosted smoke test always refunds its own simulated upgrade.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [base, flag, file, capture] = process.argv.slice(2);
const local = /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}$/.test(base);
assert.ok(new URL(base).origin === base);
assert.ok(
  local
    ? flag === '--operator' && file && (!capture || capture === '--screenshots')
    : base === 'https://onepay-beta.firmsaffron7.chatgpt.site' && flag === '--hosted-test' && !file,
);
const health = await fetch(base + '/healthz', {
  redirect: 'error',
  signal: AbortSignal.timeout(20000),
}).then((r) => r.json());
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
let step = 'prepare',
  a,
  b,
  ops;
const errors = [];
const button = (p, name) => p.getByRole('button', { name, exact: true });
const click = (p, name) => button(p, name).click();
const get = (p, path) => p.request.get(base + path, { maxRedirects: 0 });
const post = (p, path, data = {}) =>
  p.request.post(base + path, { data, headers: { origin: base }, maxRedirects: 0 });
async function createPage() {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 870 },
    serviceWorkers: 'block',
  });
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (
      u.origin !== base ||
      /^\/(checkout|v1)\//.test(u.pathname) ||
      u.pathname.endsWith('/store') ||
      u.pathname.includes('mail') ||
      (!local && u.pathname.startsWith('/ops-api/'))
    )
      return r.abort();
    return r.continue();
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (e) => errors.push(e.name));
  page.on('dialog', (d) =>
    d.type() === 'confirm' && /^确认模拟(发放|冲回) US\$1\.98/.test(d.message())
      ? d.accept()
      : d.dismiss(),
  );
  return page;
}
async function signup(page, code) {
  const email = 'partner-' + randomBytes(10).toString('hex') + '@example.test';
  await page.goto(base + '/signup' + (code ? '?ref=' + code : ''), { waitUntil: 'networkidle' });
  const field = page.locator('input[name=referralCode]');
  assert.ok((await field.inputValue()) === (code || ''));
  await page.locator('input[name=email]').fill(email);
  await page.locator('input[name=password]').fill(randomBytes(22).toString('hex'));
  await click(page, '注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  await page.locator('.op-quota').waitFor();
}
async function fits(p, width) {
  await p.setViewportSize({ width, height: width > 900 ? 1280 : 840 });
  await p.evaluate(() => document.fonts.ready);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
async function refresh(p, status) {
  await click(p, '刷新记录');
  await p
    .locator('.ref-row[data-status="' + status + '"]')
    .first()
    .waitFor();
}
try {
  step = 'inviter signup';
  a = await createPage();
  await signup(a);
  await a.getByRole('link', { name: '邀请返佣', exact: true }).click();
  await a.waitForURL(base + '/referrals');
  await click(a, '生成邀请链接');
  const input = a.getByLabel('邀请码', { exact: true });
  await input.waitFor();
  const code = await input.inputValue();
  assert.ok(/^[A-F0-9]{16}$/.test(code));
  assert.ok(
    (await a.getByLabel('邀请链接', { exact: true }).inputValue()) === base + '/signup?ref=' + code,
  );
  await fits(a, 320);
  step = 'invite signup and first conversion';
  b = await createPage();
  await signup(b, code);
  await refresh(a, 'registered');
  await b.getByRole('link', { name: '开发者套餐', exact: true }).click();
  await b.waitForURL(base + '/plans');
  await click(b, '升级到 Pro');
  await click(b, '确认模拟开通');
  await button(b, '申请模拟退款').waitFor();
  await refresh(a, 'pending');
  assert.equal(await a.locator('[data-ref-total="pending"]').innerText(), 'US$1.98');
  const report = (await (await get(a, '/console/referrals')).json()).data;
  const { id } = report.items[0];
  assert.ok(/^ref_[0-9a-f]{32}$/.test(id));
  assert.equal((await (await get(b, '/console/referrals')).json()).data.items.length, 0);
  await fits(a, 1260);
  if (local && capture) {
    const main = a.locator('.op-referrals');
    assert.ok(!/@|op_(?:ops|test)_|pln_/.test(await main.innerText()));
    // Keep the single-use local QA invitation and identifiers out of docs.
    await main.screenshot({
      path: 'docs/images/merchant-referrals.png',
      animations: 'disabled',
      mask: [a.locator('.ref-link input'), a.locator('.ref-row code')],
      maskColor: '#dcdaf6',
    });
  }
  step = 'report export';
  const [csv] = await Promise.all([a.waitForEvent('download'), click(a, '导出 CSV')]);
  const text = readFileSync(await csv.path(), 'utf8');
  await csv.delete();
  assert.ok(text.includes(id + ',pending,198,') && !text.includes(code) && !text.includes('@'));
  const row = (p, status) => p.locator('.ref-row[data-status="' + status + '"]').filter({ hasText: id });
  if (local) {
    step = 'local operator settlement';
    ops = await createPage();
    const key = readFileSync(file, 'utf8').trim();
    assert.ok(/^op_ops_[0-9a-f]{64}$/.test(key));
    await ops.goto(base + '/ops', { waitUntil: 'networkidle' });
    await ops.getByLabel('运营口令').fill(key);
    await click(ops, '登录运营后台');
    await click(ops, '邀请返佣');
    await click(row(ops, 'pending'), '模拟发放');
    await row(ops, 'settled').waitFor();
    await fits(ops, 390);
    await refresh(a, 'settled');
  }
  step = 'refund';
  await click(b, '申请模拟退款');
  await click(b, '确认模拟退款');
  await button(b, '升级到 Pro').waitFor();
  await refresh(a, local ? 'clawback' : 'reversed');
  if (local) {
    step = 'local operator recovery';
    await refresh(ops, 'clawback');
    await click(row(ops, 'clawback'), '模拟冲回');
    await row(ops, 'recovered').waitFor();
    await refresh(a, 'recovered');
  }
  assert.equal(await a.locator('[data-ref-total="pending"]').innerText(), 'US$0.00');
  assert.deepEqual(errors, []);
  console.log(
    'PASS two merchants, invite attribution, first Pro reward, scoped CSV, refund and ' +
      (local ? 'operator settlement + recovery' : 'automatic reversal'),
  );
} catch (e) {
  console.log('Failed at', step, e.name, e.stack?.match(/referral-browser\.mjs:(\d+):/)?.[1]);
  process.exitCode = 1;
} finally {
  try {
    if (b) {
      const plan = await get(b, '/console/plan');
      if (plan.ok()) {
        const active = (await plan.json()).data.orders.find((o) =>
          ['paid', 'pending'].includes(o.status),
        );
        if (active)
          assert.ok(
            (
              await post(b, '/console/plan/' + (active.status === 'paid' ? 'refund' : 'cancel'), {
                orderId: active.id,
                confirm: true,
              })
            ).ok(),
          );
      }
    }
  } finally {
    try {
      for (const page of [b, a, ops].filter(Boolean)) {
        const op = page === ops;
        assert.ok((await post(page, op ? '/ops-api/logout' : '/account/logout')).ok());
        assert.equal((await get(page, op ? '/ops-api/referrals' : '/console/referrals')).status(), 401);
      }
    } finally {
      await browser.close();
    }
  }
}
