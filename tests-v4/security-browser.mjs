// Opt in to a hosted test on your own instance. Only creates a disposable
// example.test account. No mail requests, payment operations or stored secrets.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const base = process.argv[2];
const secret = () => randomBytes(24).toString('hex');
const email = 'onepay-qa-' + randomBytes(14).toString('hex') + '@example.test';
const initial = secret(),
  replacement = secret(),
  changed = secret();
let browser,
  stage = 'origin check';

async function session(width) {
  const context = await browser.newContext({
    viewport: { width, height: 860 },
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (
      url.origin !== base ||
      ['/account/verify-request', '/account/reset-request'].includes(url.pathname)
    )
      return route.abort();
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(22000);
  return page;
}
const open = (page, path) => page.goto(base + path, { waitUntil: 'networkidle', timeout: 30000 });
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
const field = (page, name, value) => page.locator('input[name=' + name + ']').fill(value);
const fits = async (page) =>
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
const loginResult = (page, reason) => page.waitForURL(base + '/login?status=' + reason);
const sessionCheck = async (page, active) => {
  const result = await page.request.get(base + '/console/projects', { maxRedirects: 0, timeout: 20000 });
  assert.equal(result.status(), active ? 200 : 401);
};
async function login(page, password, signup = false) {
  await open(page, signup ? '/signup' : '/login');
  await field(page, 'email', email);
  await field(page, 'password', password);
  await click(page, signup ? '注册并进入工作台' : '邮箱登录');
  await page.waitForURL(base + '/merchant');
  await page.getByRole('link', { name: '账号安全', exact: true }).waitFor();
  await page.getByLabel('项目名').waitFor();
  await fits(page);
}
async function security(page) {
  await page.getByRole('link', { name: '账号安全', exact: true }).click();
  await page.waitForURL(base + '/security');
  await page.locator('#op-generate').waitFor();
  assert.ok((await page.locator('.op-profile').innerText()).includes(email));
  await fits(page);
}
async function submitReset(page, code, next) {
  await open(page, '/recover');
  const form = page.locator('#op-reset');
  await field(form, 'email', email);
  await field(form, 'code', code);
  await field(form, 'newPassword', next);
  await fits(page);
  await click(form, '重设密码');
}
try {
  const url = new URL(base);
  const local = url.hostname === '127.0.0.1' && url.protocol === 'http:';
  assert.ok(
    base === url.origin &&
      (local || (url.protocol === 'https:' && process.argv.includes('--hosted-test'))),
  );
  stage = 'launch';
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const first = await session(1280),
    second = await session(390);
  const allRevoked = async () => {
    await sessionCheck(first, false);
    await sessionCheck(second, false);
  };
  stage = 'new account';
  await login(first, initial, true);
  stage = 'second session';
  await login(second, initial);
  await sessionCheck(first, true);
  await sessionCheck(second, true);
  stage = 'account security';
  await security(first);
  if (local && process.argv.includes('--screenshots')) {
    stage = 'local preview capture';
    const label = first.locator('.op-profile p');
    await label.evaluate((p) => {
      p.textContent = 'merchant@example.test';
    });
    const text = await first.locator('body').innerText();
    assert.ok(
      !text.includes(email) &&
        !text.includes(initial) &&
        !/op_(test|ops|recovery|service)_|creem_test_/i.test(text),
    );
    assert.ok(
      await first.locator('input').evaluateAll((inputs) => inputs.every((input) => !input.value)),
    );
    await first.screenshot({ path: 'docs/images/merchant-security.png', fullPage: true });
  }
  stage = 'generate recovery code';
  await field(first.locator('#op-generate'), 'password', initial);
  await click(first, '生成恢复码');
  const code = await first.locator('#op-recovery-code').textContent();
  assert.ok(/^op_recovery_[a-f0-9]{64}$/.test(code));
  await fits(first);
  await click(first, '已保存，隐藏恢复码');
  await first.locator('#op-recovery-code').waitFor({ state: 'detached' });
  stage = 'reset password';
  await submitReset(second, code, replacement);
  await loginResult(second, 'reset');
  stage = 'reset revokes both sessions';
  await allRevoked();
  stage = 'used recovery code';
  await submitReset(second, code, secret());
  await second.locator('#op-reset [role=alert]').filter({ hasText: '无效' }).waitFor();
  stage = 'sign in after reset';
  await login(first, replacement);
  await login(second, replacement);
  stage = 'change password';
  await security(second);
  await second.locator('summary').filter({ hasText: '修改密码' }).click();
  const change = second.locator('#op-change');
  await field(change, 'password', replacement);
  await field(change, 'newPassword', changed);
  await click(change, '保存新密码');
  await loginResult(second, 'password');
  stage = 'password change revokes both sessions';
  await allRevoked();
  stage = 'sign in after password change';
  await login(first, changed);
  await login(second, changed);
  stage = 'sign out everywhere';
  await security(first);
  await first.locator('summary').filter({ hasText: '退出所有设备' }).click();
  await field(first.locator('#op-signout'), 'password', changed);
  await click(first, '确认全部退出');
  await loginResult(first, 'logout');
  stage = 'all sessions revoked';
  await allRevoked();
  stage = 'final login and logout';
  await login(second, changed);
  await click(second, '退出登录');
  await second.waitForURL(base + '/login');
  await sessionCheck(second, false);
  console.log(
    'PASS two independent sessions, single-use recovery, password change, global sign-out and fresh login',
  );
} catch {
  console.error('Account security browser check failed at', stage);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
