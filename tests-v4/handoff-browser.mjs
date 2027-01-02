// Isolated merchant on a loopback test Worker. Browser actions must be read-only.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const [base, ...flags] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.equal(new URL(base).origin, base);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 950 }, serviceWorkers: 'block' });
page.setDefaultTimeout(15000);
const projects = [];
const post = (path, data) =>
  page.request.post(base + path, { headers: { origin: base }, maxRedirects: 0, data });
const panel = page.locator('#agent-handoff[open]');
const click = (name) => panel.getByRole('button', { name, exact: true }).click();
const set = (label, value) => panel.getByLabel(label).selectOption(value);
const prompt = panel.locator('.op-handoff-prompt');
const redacted = (text) =>
  assert.doesNotMatch(text, /HiddenTenant|@example\.test|prj_|op_test_|localhost|127\.0\.0\.1/);
const fit = async () => {
  for (const width of [320, 390, 768, 1200]) {
    await page.setViewportSize({ width, height: 950 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Overflow at ' + width,
    );
  }
};
const open = async (pricing) => {
  const created = await post('/console/projects', {
    name: 'HiddenTenant ' + projects.length,
    prompt: pricing,
  });
  assert.ok(created.ok());
  const id = (await created.json()).data.project.id;
  assert.match(id, /^prj_[a-f0-9]{32}$/);
  projects.push(id);
  await page.goto(base + '/merchant?project=' + id + '#agent-handoff', { waitUntil: 'networkidle' });
  await prompt.waitFor();
  return id;
};
const markdown = async () => {
  const pending = page.waitForEvent('download');
  await click('下载任务单');
  const file = await pending;
  assert.equal(file.suggestedFilename(), 'onepay-task.md');
  const body = await readFile(await file.path(), 'utf8');
  await file.delete();
  redacted(body);
  assert.ok(body.includes(await prompt.innerText()));
  return body;
};
let errors = 0,
  writes = 0;
try {
  const signup = await post('/account/signup', {
    email: 'handoff-' + randomUUID() + '@example.test',
    password: randomBytes(24).toString('hex'),
  });
  assert.ok(signup.ok());
  page.on('pageerror', () => errors++);
  await page.route('**/*', (route) => {
    const req = route.request();
    // Workspace reads the recovery-code reminder once per navigation with
    // an empty POST. No application, receipt or task data may be sent.
    if (req.url() === base + '/account/security' && req.method() === 'POST' && req.postData() === '{}')
      return route.continue();
    if (req.method() !== 'GET') writes++;
    return new URL(req.url()).origin === base && req.method() === 'GET'
      ? route.continue()
      : route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(s) {
          if (window.denyCopy) throw Error('denied');
          window.copied = s;
        },
      },
    });
  });
  await open('每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。');
  await set('编程助手', 'codex');
  await set('应用框架', 'express');
  await set('POST 入口', '/api/rewrite');
  await fit();
  redacted(await panel.innerText());
  if (flags.length)
    await panel.screenshot({ path: 'docs/images/agent-handoff.png', animations: 'disabled' });
  await click('复制 AI 任务');
  await panel.getByText(/已复制 AI 任务/).waitFor();
  const task = await page.evaluate(() => window.copied);
  assert.equal(task, await prompt.innerText());
  assert.match(task, /onepay_plan.*Express 5.*\/api\/rewrite.*onepay_integrate/);
  redacted(task);
  const local = await markdown();
  assert.match(local, /\[mcp_servers\.onepay-workflow\.env\]/);
  assert.match(local, /ONEPAY_CONNECT_ROUTE = "\/api\/rewrite"/);
  await panel.getByText('核对 MCP 回执', { exact: true }).click();
  const field = panel.getByLabel('MCP 回执 JSON');
  await field.fill('{"ready":true}');
  await click('在本机核对');
  await panel.getByText(/预检结果不能替代验收/).waitFor();
  assert.equal(await field.inputValue(), '');
  await field.fill(
    JSON.stringify({
      mode: 'local',
      framework: 'express',
      route: '/api/rewrite',
      identity: 'browser',
      bridge: true,
      offer: { free: 1, pack: 20, cny: 1990, usd: 499 },
      verified: true,
      verifiedFiles: 12,
      productionReady: false,
      executedApplication: false,
      simulations: { creem: 'passed', alipay: 'passed' },
      acceptance: { sourceMatched: true },
    }),
  );
  await click('在本机核对');
  await panel.getByText(/回执字段匹配/).waitFor();
  await fit();
  await set('应用框架', 'hono');
  assert.equal(await panel.getByText(/回执字段匹配/).count(), 0);
  await set('POST 入口', 'custom');
  await panel.getByText(/查看 .* 配置示例/).click();
  assert.match(await panel.locator('pre').innerText(), /\/api\/replace-me/);
  await fit();
  await set('接入环境', 'cloud');
  assert.equal(await prompt.count(), 0);
  await click('切换到云端 Next.js');
  await page.evaluate(() => {
    window.denyCopy = true;
  });
  await click('复制 AI 任务');
  await panel.getByText(/浏览器未允许复制/).waitFor();
  assert.equal(await page.evaluate(() => window.getSelection()?.toString()), await prompt.innerText());
  const subscription = await open(
    '每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 和 Stripe 4.99 美元。',
  );
  assert.equal(await panel.getByLabel('接入环境').inputValue(), 'cloud');
  assert.equal(
    await panel.getByRole('link', { name: '配置云端助手' }).getAttribute('href'),
    '/developer?project=' + subscription,
  );
  const cloud = await markdown();
  assert.match(cloud, /onepay_check_connect.*onepay_connect.*每月 20 次.*微信支付.*Stripe/);
  assert.doesNotMatch(cloud, /onepay-workflow|onepay_integrate/);
  await set('接入环境', 'local');
  await panel.getByText(/本机验收只支持/).waitFor();
  assert.equal(await panel.getByRole('button', { name: '下载任务单' }).count(), 0);
  assert.equal(errors, 0);
  assert.equal(writes, 0);
  console.log(
    'PASS AI handoff · local & cloud · redaction · receipt checks · clipboard fallback · 320–1200px',
  );
} finally {
  try {
    for (const id of projects) {
      const paused = await post('/console/projects/' + id + '/status', { enabled: false });
      assert.ok(paused.ok());
    }
  } finally {
    await browser.close();
  }
}
