// Use only with disposable local D1. Creates a synthetic merchant and two test
// projects. Inspect the ChatGPT return path without following the sign-in link.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';

const base = process.argv[2];
let browser;
let stage = 'local test site';
try {
  assert.equal(process.argv.length, 3);
  const url = new URL(base);
  assert.ok(
    url.origin === base &&
      url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' &&
      Number(url.port) >= 1024,
  );
  const health = await fetch(base + '/healthz', {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  }).then((r) => r.json());
  assert.ok(
    health.ok && health.storage === 'd1' && health.mode === 'test' && health.planMode === 'mock',
  );

  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
  const ctx = await browser.newContext({
    viewport: { width: 320, height: 844 },
    serviceWorkers: 'block',
  });
  ctx.setDefaultTimeout(18000);
  let errors = 0;
  const accountPosts = new Set([
    '/account/login',
    '/account/signup',
    '/account/options',
    '/account/security',
  ]);
  await ctx.route('**/*', (route) => {
    const req = route.request(),
      u = new URL(req.url());
    const allowed = req.method() === 'GET' || (req.method() === 'POST' && accountPosts.has(u.pathname));
    if (
      !allowed ||
      u.origin !== base ||
      /^\/(?:checkout|v1|ops-api)\//.test(u.pathname) ||
      u.pathname === '/signin-with-chatgpt'
    ) {
      errors++;
      return route.abort();
    }
    return route.continue();
  });
  const page = await ctx.newPage();
  page.on('pageerror', () => errors++);
  const email = 'handoff-' + randomBytes(12).toString('hex') + '@example.test';
  const password = randomBytes(24).toString('hex');
  const getProjects = () => ctx.request.get(base + '/console/projects', { maxRedirects: 0 });
  const post = (path, data = {}) =>
    ctx.request.post(base + path, { headers: { origin: base }, data, maxRedirects: 0 });
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const link = (name) => page.getByRole('link', { name, exact: true });
  async function authPage(path, target) {
    await page.waitForURL(base + path, { waitUntil: 'networkidle' });
    const chat = new URL(await link('用 ChatGPT 继续').getAttribute('href'), base);
    assert.equal(chat.origin, base);
    assert.equal(chat.pathname, '/signin-with-chatgpt');
    assert.deepEqual(chat.searchParams.getAll('return_to'), [target]);
    await fits();
  }
  async function submit(button, target) {
    await page.locator('input[name=email]').fill(email);
    await page.locator('input[name=password]').fill(password);
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.waitForURL(base + target);
  }
  async function logout() {
    assert.ok((await post('/account/logout')).ok());
    assert.equal((await getProjects()).status(), 401);
  }

  try {
    stage = 'sign up from plans';
    await page.goto(base + '/plans');
    await authPage('/login?next=plans', '/plans');
    await link('免费注册').click();
    await authPage('/signup?next=plans', '/plans');
    await submit('注册并进入开发者套餐', '/plans');
    await page.getByText('当前套餐 · Free', { exact: true }).waitFor();
    await fits();

    stage = 'two projects';
    const prompt = '每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
    for (const name of ['CopyLab A', 'CopyLab B']) {
      const created = await post('/console/projects', { name, prompt });
      assert.ok(created.ok());
      await created.dispose();
    }
    const {
      data: { projects },
    } = await (await getProjects()).json();
    assert.equal(projects.length, 2);
    // A default selection of the first project would conceal a lost deep link.
    const project = projects[1].id;
    assert.match(project, /^prj_[a-f0-9]{32}$/);
    assert.notEqual(project, projects[0].id);
    const select = page.getByLabel('切换项目', { exact: true });
    for (const slug of ['developer', 'usage', 'merchant']) {
      stage = slug + ' return path';
      await logout();
      const target = '/' + slug + '?project=' + project;
      const query = '?next=' + slug + '&project=' + project;
      await page.goto(base + target);
      await authPage('/login' + query, target);
      await link('免费注册').click();
      await authPage('/signup' + query, target);
      await link('邮箱登录').click();
      await authPage('/login' + query, target);
      await submit('邮箱登录', target);
      await select.waitFor();
      assert.equal(await select.inputValue(), project);
      await fits();
    }

    stage = 'unavailable project';
    await page.goto(base + '/merchant?project=prj_' + randomBytes(16).toString('hex'));
    await page.getByText('该项目不可用，请从列表选择自己的项目。').waitFor();
    assert.equal(await select.inputValue(), '');
    assert.equal(await page.getByText('经营概览', { exact: true }).count(), 0);
    await select.selectOption(project);
    await page.getByText('经营概览', { exact: true }).waitFor();
    assert.equal(await select.inputValue(), project);
    await fits();
    assert.equal(errors, 0);
  } finally {
    if ((await getProjects()).ok()) await logout();
  }
  console.log(
    'PASS signup to plans, project links across login and signup, ChatGPT return paths, missing project, mobile layout and sign-out',
  );
} catch (e) {
  console.error(
    'Local handoff failed at',
    stage,
    e.name,
    e.stack?.match(/login-handoff-browser\.mjs:(\d+)/)?.[1] || '',
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
}
