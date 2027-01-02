// Disposable, loopback-only merchant. Never reads credentials or follows a checkout link.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base, ...flags] = process.argv.slice(2);
const url = new URL(base);
assert.ok(
  url.origin === base &&
    url.protocol === 'http:' &&
    url.hostname === '127.0.0.1' &&
    Number(url.port) >= 1024,
);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await (
  await fetch(base + '/healthz', { redirect: 'error', signal: AbortSignal.timeout(18000) })
).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock' && health.storage === 'd1');

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 1024 }, serviceWorkers: 'block' });
page.setDefaultTimeout(18000);
let errors = 0;
page.on('pageerror', () => errors++);
const post = async (path, data = {}) => {
  const response = await page.request.post(base + path, {
    headers: { origin: base },
    data,
    maxRedirects: 0,
  });
  assert.ok(response.ok(), 'mock ' + path.split('/').at(-1) + ' returned ' + response.status());
  return response;
};
const projects = [];
async function create(name) {
  const response = await post('/console/projects', {
    name,
    prompt: '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  });
  const { id } = (await response.json()).data.project;
  assert.match(id, /^prj_[a-f0-9]{32}$/);
  projects.push(id);
  return id;
}
async function checkout(project, action = 'pay') {
  const path = '/console/projects/' + project;
  const order = await post(path + '/checkout', { requestId: randomUUID(), channel: 'alipay' });
  const id = (await order.json()).data.selectedId;
  if (action === 'pending') return;
  await post(path + '/pay', { id });
  if (action === 'refund') await post(path + '/refund', { id });
}
const click = (name) => page.getByRole('button', { name, exact: true }).click();
const rows = page.locator('.an-projects .an-row');
const summary = page.locator('.an-insights');
async function csv(unit) {
  const [file] = await Promise.all([page.waitForEvent('download'), click('导出项目对比')]);
  try {
    const text = readFileSync(await file.path(), 'utf8');
    assert.ok(text.startsWith('\uFEFFfromUTC,toUTC,priorFromUTC,priorToUTC,projectId,currency,'));
    assert.ok(!/CopyLab|SketchFlow|@|op_test_|ord_|\/checkout\//i.test(text));
    const [, ...data] = text
      .trim()
      .split('\r\n')
      .map((line) => line.split(','));
    const [[from, to]] = data;
    assert.equal(file.suggestedFilename(), 'onepay-projects-' + unit + '-' + from + '-' + to + '.csv');
    for (const row of data) {
      assert.equal(row.length, 20);
      assert.equal(row[5], unit);
    }
    return data;
  } finally {
    await file.delete();
  }
}
let registered = false;
try {
  await post('/account/signup', {
    email: 'insights-' + randomUUID() + '@example.test',
    password: randomBytes(24).toString('hex'),
  });
  registered = true;
  const a = await create('CopyLab');
  const b = await create('SketchFlow');
  await checkout(a);
  await checkout(a);
  await checkout(b);
  await checkout(b, 'refund');
  await checkout(b, 'pending');
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === base && route.request().method() === 'GET'
      ? route.continue()
      : route.abort(),
  );
  await page.goto(base + '/analytics', { waitUntil: 'networkidle' });
  await summary.waitFor();
  assert.deepEqual(await summary.locator('strong').allInnerTexts(), [
    '+¥39.40',
    '80.0%',
    '1 笔待付 · 1 笔退款',
  ]);
  assert.equal(
    await summary.getByRole('link', { name: '核对退款' }).getAttribute('href'),
    '/merchant?project=' + b + '#refunds',
  );
  assert.equal(await page.locator('#channel-analysis').count(), 1);
  assert.deepEqual(await rows.locator('[data-project-share]').allInnerTexts(), ['66.7%', '33.3%']);
  assert.deepEqual(await rows.locator('[data-change]').allInnerTexts(), ['+¥39.40', '+¥19.70']);
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 1024 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow at ' + width,
    );
  }
  if (flags.includes('--screenshots')) {
    assert.equal(page.url(), base + '/analytics');
    const text = await page.locator('body').innerText();
    assert.ok(
      !/@|op_(?:test|ops|direct|service|admin|live|hook|recovery)_|creem_test_|prj_|ord_|rsv_|demo-buyer|\/checkout\//i.test(
        text,
      ),
    );
    await page.mouse.move(1, 1);
    await page.evaluate(() => window.scrollTo(0, 0));
    const top = await page.locator('.an-totals').boundingBox();
    const bottom = await summary.boundingBox();
    const clip = { x: top.x, y: top.y, width: top.width, height: bottom.y + bottom.height - top.y };
    await page.screenshot({ path: 'docs/images/merchant-insights.png', clip, animations: 'disabled' });
    await page
      .locator('.an-projects')
      .screenshot({ path: 'docs/images/project-comparison.png', animations: 'disabled' });
  }
  await click('只看该项目');
  assert.equal(await page.getByLabel('选择项目').inputValue(), a);
  assert.equal(await rows.count(), 1);
  assert.equal(await rows.locator('[data-project-share]').innerText(), '66.7%');
  assert.equal((await csv('CNY')).length, 1);
  await click('返回全部项目');
  await page.getByLabel('项目对比排序').selectOption('refund');
  assert.equal(await rows.first().getAttribute('data-project'), b);
  const [first, second] = await csv('CNY');
  assert.ok(first[4] === b && second[4] === a);
  assert.deepEqual(first.slice(6), [
    '3',
    '2',
    '1',
    '0',
    '1',
    '66.7',
    '50.0',
    '3980',
    '1990',
    '20',
    '1970',
    '0',
    '1970',
    '33.3',
  ]);
  await click('USD');
  assert.ok((await summary.innerText()).includes('本期暂无 USD 订单'));
  assert.deepEqual(await rows.locator('[data-project-share]').allInnerTexts(), ['—', '—']);
  for (const row of await csv('USD')) assert.deepEqual(row.slice(-4), ['0', '0', '0', '']);
  await click('CNY');
  await click('近 30 天');
  const [[from, to]] = await csv('CNY');
  assert.equal(Date.parse(to) - Date.parse(from), 29 * 86400000);
  assert.equal(errors, 0);
  console.log(
    'Passed merchant reminders, drill-down, separate currencies, ranked CSV and responsive layouts.',
  );
} finally {
  try {
    for (const id of projects) await post('/console/projects/' + id + '/status', { enabled: false });
  } finally {
    try {
      if (registered) await post('/account/logout');
    } finally {
      await browser.close();
    }
  }
}
