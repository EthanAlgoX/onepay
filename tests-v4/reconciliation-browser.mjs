// Local-only browser QA with synthetic orders and an in-memory file selection.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
const [base, ...flags] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.equal(new URL(base).origin, base);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.mode === 'test' && health.planMode === 'mock');
const hex = () => randomBytes(24).toString('hex');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 980 }, serviceWorkers: 'block' });
const errors = [],
  writes = [];
let readOnly = false,
  endpoint;
page.on('pageerror', (e) => errors.push(e.name));
page.setDefaultTimeout(15000);
await page.route('**/*', (route) => {
  const req = route.request();
  if (new URL(req.url()).origin !== base) return route.abort();
  if (readOnly && req.method() !== 'GET') {
    writes.push(req.method());
    return route.abort();
  }
  return route.continue();
});
const click = (root, name) => root.getByRole('button', { name, exact: true }).click();
const post = async (action, data) => {
  const res = await page.request.post(endpoint + '/' + action, {
    data,
    headers: { origin: base },
    maxRedirects: 0,
  });
  assert.equal(res.status(), 200, action);
  return (await res.json()).data;
};
const pay = async (channel) => {
  const id = (await post('checkout', { channel, requestId: hex() })).selectedId;
  return { id, detail: await post('pay', { id }) };
};
const fit = async (width) => {
  await page.setViewportSize({ width, height: 920 });
  assert.ok(
    await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth),
    'overflow ' + width,
  );
};
try {
  await page.goto(base + '/signup', { waitUntil: 'networkidle' });
  await page.locator('[name=email]').fill('rc-' + hex() + '@example.test');
  await page.locator('[name=password]').fill(hex());
  await click(page, '注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  await page.getByLabel('项目名').fill('Preview Shop');
  const created = page.waitForResponse(
    (r) => r.url() === base + '/console/projects' && r.request().method() === 'POST',
  );
  await click(page, '创建项目');
  const {
    data: { project },
  } = await (await created).json();
  endpoint = base + '/console/projects/' + project.id;
  await click(page, '已保存，隐藏密钥');
  const usd = await pay('creem');
  const cny = await pay('alipay');
  const first = await post('close', { revision: cny.detail.statement.revision });
  await post('reconcile', { automatic: true, revision: first.settlement.revision, confirm: true });
  await post('refund', { id: usd.id });
  const second = await pay('creem');
  await post('reconcile', {
    automatic: false,
    revision: second.detail.settlement.revision,
    confirm: true,
  });
  await pay('alipay');
  await page.reload({ waitUntil: 'networkidle' });
  const panel = page.locator('#reconciliation');
  const [original] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: '下载明细 CSV', exact: true }).last().click(),
  ]);
  const csv = await readFile(await original.path(), 'utf8');
  assert.ok(csv.includes(cny.id) && csv.includes(usd.id));
  readOnly = true;
  await click(panel, '开始核对');
  await panel.getByText('3 批已核对 · 0 项差异 · 1 条待入账').waitFor();
  const yuan = panel.getByRole('region', { name: 'CNY 核对汇总' });
  await yuan.getByText('¥19.70').first().waitFor();
  const dollars = panel.getByRole('region', { name: 'USD 核对汇总' });
  await dollars.getByText('US$4.94').first().waitFor();
  await dollars.getByText('退款 1 笔').waitFor();
  const [report] = await Promise.all([page.waitForEvent('download'), click(panel, '导出核对结果 CSV')]);
  const exported = await readFile(await report.path(), 'utf8');
  assert.equal(exported.trimEnd().split('\n').length, 6);
  assert.match(exported, /,pending,,,ord_[0-9a-f]{32},sale,CNY,1990,20,1970/);
  assert.match(exported, /,refund,USD,-499,-5,-494/);
  assert.doesNotMatch(exported, /@|op_test_|prj_|customerId/);
  const file = panel.getByLabel('选择单批次明细 CSV');
  const check = async (source) =>
    file.setInputFiles({ name: 'onepay.csv', mimeType: 'text/csv', buffer: Buffer.from(source) });
  await check(csv);
  await panel.getByText(/CSV 一致 2 行 · 差异 0 项/).waitFor();
  if (flags.includes('--screenshots')) {
    assert.doesNotMatch(await panel.innerText(), /@|prj_|op_test_|ord_|stl_/);
    await panel.screenshot({ path: 'docs/images/reconciliation.png', animations: 'disabled' });
  }
  const [header, one, two] = csv.trimEnd().split(/\r?\n/);
  await check([header, one, one].join('\n'));
  await panel.getByText('重复行', { exact: true }).waitFor();
  await panel.getByText('缺少明细', { exact: true }).waitFor();
  await check([header, one, two.replace(/,-?\d+$/, ',123')].join('\n'));
  await panel.getByText('内容不符', { exact: true }).waitFor();
  await check('unrecognized');
  await panel.getByRole('alert').waitFor();
  await panel.locator('.rc-details summary').click();
  await panel.getByLabel('筛选核对明细').selectOption({ label: '退款' });
  assert.equal(await panel.locator('article').count(), 1);
  assert.ok((await panel.locator('article').innerText()).includes(usd.id));
  await panel.getByLabel('搜索订单或批次编号').fill(usd.id.slice(-12));
  for (const w of [780, 390, 320]) await fit(w);
  await click(panel, '重新核对');
  await panel.getByText('3 批已核对 · 0 项差异 · 1 条待入账').waitFor();
  assert.equal(await panel.getByRole('alert').count(), 0);
  await click(panel, '收起核对');
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  console.log(
    'PASS read-only reconciliation, CNY/USD totals, manual and automatic posts, reversal, pending entries, CSV export and local checks, 320px layout',
  );
} finally {
  if (endpoint)
    await page.request.post(endpoint + '/status', {
      headers: { origin: base },
      data: { enabled: false },
      maxRedirects: 0,
    });
  await browser.close();
}
