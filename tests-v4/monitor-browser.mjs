// Local Worker preview only. A disposable project generates all three signals.
// Only the exact project created in this run may receive an operator command.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const [base, keyPath] = process.argv.slice(2);
assert.ok(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base) && new URL(base).origin === base);
const health = await (
  await fetch(base + '/healthz', { redirect: 'error', signal: AbortSignal.timeout(15000) })
).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1');
const token = readFileSync(keyPath, 'utf8').trim();
assert.ok(/^op_ops_[0-9a-f]{64}$/.test(token));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const merchant = await browser.newContext({ serviceWorkers: 'block' });
const ops = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
const post = (path, data) =>
  merchant.request.post(base + path, { headers: { origin: base }, data, maxRedirects: 0 });
const read = async (response) => {
  assert.ok(response.ok(), 'Unexpected response status ' + response.status());
  return (await response.json()).data;
};
let projectId;
let errors = 0;
let writes = 0;
try {
  assert.ok(
    (
      await post('/account/signup', {
        email: 'monitor-' + randomUUID() + '@example.test',
        password: randomBytes(24).toString('hex'),
      })
    ).ok(),
  );
  const issued = await read(
    await post('/console/projects', {
      name: 'CopyLab · 监控测试',
      prompt: '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
    }),
  );
  assert.match(issued.project.id, /^prj_[a-f0-9]{32}$/);
  projectId = issued.project.id;
  const project = '/console/projects/' + projectId;
  const endpoint = base + '/ops-api/monitor';
  const review = base + '/ops-api/projects/' + projectId;
  assert.equal((await merchant.request.get(endpoint)).status(), 401);
  assert.equal((await merchant.request.get(review)).status(), 401);
  for (let n = 0; n < 10; n++) {
    const { selectedId: id } = await read(
      await post(project + '/checkout', {
        requestId: randomUUID(),
        channel: n % 2 ? 'creem' : 'alipay',
      }),
    );
    await read(await post(project + (n < 4 ? '/pay' : '/cancel'), { id }));
    if (n < 2) await read(await post(project + '/refund', { id }));
  }
  const orders = async () => (await read(await merchant.request.get(base + project))).orders;
  const initial = await orders();
  assert.equal(initial.length, 10);
  ops.setDefaultTimeout(18000);
  ops.on('pageerror', () => errors++);
  await ops.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== base) return route.abort();
    if (request.method() === 'POST') {
      if (url.href === review + '/status') writes++;
      else if (!['/ops-api/login', '/ops-api/logout'].includes(url.pathname)) return route.abort();
    }
    return route.continue();
  });
  // Advance only the minute poll. Keep auth deadlines and all other timers real.
  await ops.addInitScript(() => {
    const callbacks = new Map();
    const interval = window.setInterval.bind(window);
    const clear = window.clearInterval.bind(window);
    let id = -1;
    window.setInterval = (fn, delay, ...args) => {
      if (delay !== 60000) return interval(fn, delay, ...args);
      callbacks.set(--id, () => fn(...args));
      return id;
    };
    window.clearInterval = (key) => {
      if (!callbacks.delete(key)) clear(key);
    };
    window.monitorPoll = callbacks;
  });
  const button = (name) => ops.getByRole('button', { name, exact: true });
  await ops.goto(base + '/ops', { waitUntil: 'networkidle' });
  await ops.getByLabel('运营口令').fill(token);
  await button('登录运营后台').click();
  const [response] = await Promise.all([ops.waitForResponse(endpoint), button('异常监控').click()]);
  const report = await read(response);
  assert.doesNotMatch(
    JSON.stringify(report),
    /op_(test|ops|live|hook|service)_|ord_|customerId|buyer|token|checkoutUrl|@|CopyLab|merchantId|lnk_|cpn_|secret/i,
  );
  const entry = report.items.find((item) => item.id === projectId);
  assert.deepEqual(entry.flags, { burst: true, repeat: true, refunds: true });
  assert.deepEqual([entry.volume, entry.peak, entry.payments, entry.refunded], [10, 4, 4, 2]);
  assert.equal(entry.enabled, true);
  await ops.getByRole('heading', { name: '异常监控' }).waitFor();
  const search = ops.getByLabel('搜索监控项目');
  await search.fill(projectId);
  const item = ops.locator('.ops-monitor-item[data-project="' + projectId + '"]');
  await item.waitFor();
  assert.equal(await item.locator('li').count(), 3);
  assert.match(await item.innerText(), /50\.0%/);
  const automatic = button('每分钟自动刷新');
  assert.equal(await automatic.getAttribute('aria-pressed'), 'false');
  const tick = async () => {
    await ops.waitForFunction(() => window.monitorPoll.size === 1);
    const [result] = await Promise.all([
      ops.waitForResponse(endpoint),
      ops.evaluate(() => window.monitorPoll.forEach((fn) => fn())),
    ]);
    assert.equal(result.request().method(), 'GET');
  };
  await automatic.click();
  // Simulate one expired project window, then read the unmodified local Worker.
  await ops.route(
    endpoint,
    (route) =>
      route.fulfill({
        json: { data: { ...report, items: report.items.filter((i) => i.id !== projectId) } },
      }),
    { times: 1 },
  );
  await tick();
  const changes = ops.locator('.ops-monitor-watch summary');
  await changes.filter({ hasText: /新增 0 条 · 解除 3 条/ }).waitFor();
  await item.waitFor({ state: 'hidden' });
  await tick();
  await changes.filter({ hasText: /新增 3 条 · 解除 0 条/ }).click();
  await ops.locator('.ops-monitor-watch details').getByText('新增 · 退款率偏高').waitFor();
  await item.waitFor();
  assert.equal(await search.inputValue(), projectId);
  assert.equal(writes, 0);
  for (const signal of ['短时集中下单', '同一买家多次付款', '退款率偏高']) {
    const card = ops.locator('.ops-monitor-signals button').filter({ hasText: signal });
    await card.click();
    assert.equal(await card.getAttribute('aria-pressed'), 'true');
    await item.waitFor();
  }
  await ops.getByLabel('监控项目状态').selectOption('paused');
  await item.waitFor({ state: 'hidden' });
  await ops.getByLabel('监控项目状态').selectOption('all');
  await Promise.all([ops.waitForResponse(review), button('复核项目').click()]);
  await item.getByText('CopyLab · 监控测试', { exact: true }).waitFor();
  await ops.getByText('复核期间暂停刷新，收起后继续。').waitFor();
  await ops.waitForFunction(() => window.monitorPoll.size === 0);
  assert.equal(writes, 0);
  for (const width of [1280, 768, 390, 320]) {
    await ops.setViewportSize({ width, height: 880 });
    assert.ok(
      await ops.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Overflow at ' + width,
    );
  }
  let confirm = false;
  let dialogs = 0;
  ops.on('dialog', async (dialog) => {
    dialogs++;
    if (confirm && dialog.message().includes(projectId)) await dialog.accept();
    else await dialog.dismiss();
  });
  await button('暂停项目').click();
  assert.equal(dialogs, 1);
  assert.equal(writes, 0);
  confirm = true;
  await button('暂停项目').click();
  await item.getByText('平台暂停', { exact: true }).waitFor();
  assert.equal(
    (await post(project + '/checkout', { requestId: randomUUID(), channel: 'creem' })).status(),
    403,
  );
  assert.equal(writes, 1);
  await button('恢复项目').click();
  await item.getByText('运行中', { exact: true }).waitFor();
  assert.equal(writes, 2);
  await item.getByText(/最近操作 · 恢复项目/).waitFor();
  assert.deepEqual(await orders(), initial);
  await Promise.all([ops.waitForResponse(endpoint), button('刷新监控').click()]);
  await item.getByRole('button', { name: '复核项目' }).waitFor();
  await ops.getByText('本次刷新无告警变化。').waitFor();
  await ops.waitForFunction(() => window.monitorPoll.size === 1);
  await button('返回运营概览').click();
  await ops.waitForFunction(() => window.monitorPoll.size === 0);
  await button('退出登录').click();
  await ops.getByLabel('运营口令').waitFor();
  assert.equal((await ops.request.get(endpoint)).status(), 401);
  assert.equal(errors, 0);
  console.log(
    'PASS isolated monitor thresholds, privacy, automatic alerts, filters, mobile, pause confirmation, recovery, audit and logout',
  );
} finally {
  if (projectId)
    await post('/console/projects/' + projectId + '/status', { enabled: false }).catch(() => {});
  await post('/account/logout', {}).catch(() => {});
  await browser.close();
}
