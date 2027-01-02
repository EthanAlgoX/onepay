// Run only on your own dedicated test deployment. Writes a new simulated ledger.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
const base = process.argv[2],
  url = new URL(base);
const local = url.hostname === '127.0.0.1' && url.protocol === 'http:';
assert.ok(
  url.origin === base &&
    (local || (url.protocol === 'https:' && process.argv.includes('--hosted-test'))),
);
const operator = readFileSync(process.argv[3], 'utf8').trim();
assert.ok(/^op_ops_[a-f0-9]{64}$/.test(operator));
const sandbox = process.argv.includes('--local-creem') && local;
const settlement = process.argv.includes('--settlement');
if (settlement) assert.ok(local && !sandbox, 'Settlement rehearsal requires a local simulated ledger');
const password = randomBytes(24).toString('hex');
const tag = randomBytes(6).toString('hex');
const email = 'onepay-' + tag + '@example.test';
const name = 'CopyLab · ' + tag;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
async function openPage(path, width) {
  const context = await browser.newContext({
    viewport: { width, height: 860 },
    serviceWorkers: 'block',
  });
  await context.route('**/*', (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  page.on('dialog', (dialog) => dialog.accept());
  page.on('response', (r) => {
    if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname.split('/')[1]);
  });
  await page.goto(base + path, { waitUntil: 'networkidle', timeout: 30000 });
  return page;
}
const click = (p, name) => p.getByRole('button', { name, exact: typeof name === 'string' }).click();
const show = (p, text) => p.getByText(text, { exact: true }).first().waitFor();
const fits = async (page) =>
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
async function capture(p, name) {
  await fits(p);
  if (local && !sandbox && process.argv.includes('--screenshots')) {
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const visible = await p.locator('body').innerText();
    assert.ok(!/(op_(test|ops|service)_|creem_test_)[0-9a-z_-]{15,}/i.test(visible));
    await p.screenshot({ path: 'docs/images/' + name + '.png', fullPage: true });
  }
}
async function captureFlow(page, selector, name) {
  if (!settlement || !process.argv.includes('--flow-images')) return;
  const card = page.locator(selector);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 1180, height: 980 });
  try {
    await fits(page);
    assert.ok(
      !/@|op_(test|ops|service)_|creem_test_|prj_|ord_|req_|fee_|stl_/.test(await card.innerText()),
    );
    await card.screenshot({ path: 'docs/images/' + name + '.png', animations: 'disabled' });
  } finally {
    await page.setViewportSize(viewport);
  }
}
let stage = 'signup';
try {
  const m = await openPage('/signup', 390);
  const credentials = async () => {
    await m.locator('input[name=email]').fill(email);
    await m.locator('input[name=password]').fill(password);
  };
  await capture(m, 'merchant-registration');
  await credentials();
  await click(m, '注册并进入工作台');
  await m.waitForURL(base + '/merchant');
  if (settlement) {
    stage = 'quote preview';
    const prompt = m.getByLabel('收费指令');
    const initial = await prompt.inputValue();
    await prompt.fill('每人免费 3 次，每包 40 次，支付宝 23.90 元，Creem 6.99 美元。');
    await click(m, '加微信支付');
    await click(m, '月订阅');
    const quote = m.getByRole('status', { name: '项目报价' });
    for (const text of ['终身免费 3 次 · 每月 40 次', '支付宝 / 微信支付', '¥23.90', '$6.99'])
      await quote.getByText(text, { exact: true }).waitFor();
    await click(m, '移除微信支付');
    await click(m, '次数包');
    assert.match(
      await prompt.inputValue(),
      /免费 3 次，每包 40 次，国内支付宝 23.90 元，海外 Creem 6.99 美元/,
    );
    await prompt.fill('每月自动扣费');
    assert.equal(await m.getByRole('button', { name: '创建项目' }).isEnabled(), false);
    await click(m, '使用示例报价');
    assert.equal(await prompt.inputValue(), initial);
    await fits(m);
  }
  await m.getByLabel('项目名').fill(name);
  await click(m, '创建项目');
  await click(m, '已保存，隐藏密钥');
  await fits(m);
  const projectId = await m.getByLabel('切换项目').inputValue();
  assert.ok(/^prj_[a-f0-9]{32}$/.test(projectId));
  assert.equal((await m.request.get(base + '/ops-api/projects')).status(), 401);
  console.log('PASS independent email signup, isolated merchant and operator permissions');
  if (settlement) {
    stage = 'channel rehearsal';
    const readLedger = async () =>
      (await (await m.request.get(base + '/console/projects/' + projectId)).json()).data;
    const before = await readLedger();
    await click(m, '验收支付宝');
    await show(m, '已通过 1 / 2');
    await click(m, '一键验收全部渠道');
    await show(m, '已通过 2 / 2');
    assert.deepEqual(await readLedger(), before);
    await captureFlow(m, '.op-setup', 'merchant-channels');
    await fits(m);
    console.log('PASS isolated channel checks leave project ledger unchanged');
  }
  stage = 'store';
  const openStore = () => m.locator('.op-store summary').click();
  if (settlement) await m.getByRole('link', { name: '查看 Creem 店铺' }).click();
  else await openStore();
  if (sandbox) {
    // Only a loopback Worker may receive the existing test credential.
    const { CREEM_TEST_API_KEY: key, CREEM_TEST_PRODUCT_ID: productId } = JSON.parse(
      readFileSync('.data/sandbox.json', 'utf8'),
    );
    assert.ok(/^creem_test_/.test(key));
    await click(m, '绑定我的测试店铺');
    await m.locator('[name=productId]').fill(productId);
    await m.locator('[name=apiKey]').fill(key);
    await click(m, '核验并提交审核');
  } else await click(m, '提交示例申请');
  await m.locator('.op-bound').filter({ hasText: '待运营审核' }).waitFor();
  await fits(m);
  console.log('PASS', sandbox ? 'Creem test API verification' : 'demo store submission');
  stage = 'checkout';
  await click(m, '精简文案');
  await show(m, '剩余 0 次');
  await click(m, '精简文案');
  await click(m, /^Creem/);
  await click(m, '确认模拟支付');
  await show(m, '任务已完成，剩余 19 次。');
  assert.equal(await m.getByRole('button', { name: '模拟收款 USD' }).count(), 0);
  stage = 'operator';
  const ops = await openPage('/ops', 1350);
  await ops.getByLabel('运营口令').fill(operator);
  await click(ops, '登录运营后台');
  await show(ops, '运营概览');
  await ops.getByLabel('搜索已加载项目').fill(name);
  const select = ops.locator('.ops-select').filter({ hasText: name });
  for (let i = 0; i < 10 && !(await select.count()); i++) {
    const more = ops.getByRole('button', { name: '加载更多' });
    if (!(await more.isVisible())) break;
    await Promise.all([
      ops.waitForResponse((r) => r.url().includes('/ops-api/projects?')),
      more.click(),
    ]);
    await ops.getByLabel('搜索已加载项目').isEnabled();
  }
  await select.click();
  await ops.locator('.ops-detail').getByText(projectId, { exact: false }).first().waitFor();
  await click(ops, '通过申请');
  await show(ops, '店铺状态已更新。');
  stage = 'operator rate and historic fees';
  await show(ops, '开发者套餐 Free');
  await click(ops, '调整费率');
  await ops.getByLabel('新订单费率（%）').fill('2.50');
  const preview = ops.locator('.ops-rate-preview');
  for (const value of ['¥0.20', '¥0.50', '$0.05', '$0.12']) {
    await preview.getByText(value, { exact: true }).waitFor();
  }
  if (local && !sandbox && process.argv.includes('--rate-preview')) {
    await ops.locator('.ops-rate').screenshot({ path: 'docs/images/project-rate.png' });
  }
  await click(ops, '保存费率');
  await show(ops, '新订单模拟费率已更新为 2.50%。');
  await show(ops, '调整费率 · 1.00% 改为 2.50%');
  await click(m, '刷新绑定状态');
  await m.locator('.op-bound').filter({ hasText: '已通过' }).waitFor();
  stage = 'merchant rate and prior order';
  await click(m, '刷新订单');
  await show(m, '新订单按 2.50% 试算服务费。已创建的订单保留下单时的费率。');
  await m.locator('.orders summary').first().click();
  await show(m, '下单费率 1.00% · 服务费 $0.05');
  console.log('PASS project fee preview, audit and original commission retained');
  stage = 'filter outstanding commission';
  const filter = ops.getByLabel('筛选项目');
  await click(ops, /^筛选结果 1$/);
  const usd = ops.locator('.ops-overview [data-currency=USD]');
  const cny = ops.locator('.ops-overview [data-currency=CNY]');
  await filter.selectOption('unposted');
  await ops.getByLabel('项目排序').selectOption('USD');
  assert.equal(await select.count(), 1);
  assert.equal(await usd.locator('dd').nth(1).innerText(), '$0.05');
  assert.equal(await cny.locator('dd').nth(1).innerText(), '¥0.00');
  await filter.selectOption('all');
  await select.click();
  stage = 'commission';
  await click(ops, '生成对账单');
  await show(ops, '已生成对账单。');
  await filter.selectOption('ready');
  assert.equal(await select.count(), 1);
  assert.equal(await usd.locator('.sum').innerText(), '$0.05');
  assert.equal(await usd.locator('dd').first().innerText(), '$0.05');
  await filter.selectOption('all');
  await select.click();
  await capture(ops, 'merchant-operations');
  if (settlement) {
    stage = 'request, withdraw and resubmit';
    await click(m, '刷新订单');
    await click(m, '申请模拟结算 USD');
    await click(m, '撤回申请 USD');
    const history = (text) => m.locator('#fees summary').filter({ hasText: text }).waitFor();
    await history('已撤回');
    await click(m, '申请模拟结算 USD');
    await m.getByRole('button', { name: '撤回申请 USD' }).waitFor();
    await fits(m);
    await captureFlow(m, '#fees', 'merchant-request');
    const refreshPending = async () => {
      await click(ops, '刷新列表');
      await ops.getByRole('button', { name: '通过结算 USD' }).waitFor();
      await filter.selectOption('requests');
      assert.equal(await select.count(), 1);
      assert.equal(await ops.getByRole('button', { name: '模拟收款 USD' }).count(), 0);
    };
    stage = 'operator rejects a request';
    await refreshPending();
    await click(ops, '拒绝结算 USD');
    await show(ops, '已拒绝结算申请 USD $0.05。');
    await click(m, '刷新结算状态');
    await history('已拒绝');
    stage = 'operator approves new request';
    await click(m, '申请模拟结算 USD');
    await m.getByRole('button', { name: '撤回申请 USD' }).waitFor();
    await refreshPending();
    await click(ops, '通过结算 USD');
    await show(ops, '已通过结算并记录模拟收款 USD $0.05。');
    await click(m, '刷新结算状态');
    await history('已模拟结算');
    await click(m, '开启自动对账');
    await show(m, '自动对账已开启');
    await fits(m);
    console.log('PASS withdrawal, rejection, retry, matching operator receipt and opt-in auto-close');
  } else {
    await click(ops, '模拟收款 USD');
    await show(ops, '已记录模拟收款 $0.05。');
  }
  await filter.selectOption('settled');
  assert.equal(await select.count(), 1);
  assert.equal(await usd.locator('dd').nth(2).innerText(), '$0.05');
  assert.equal(await usd.locator('.sum').innerText(), '$0.00');
  const [dl] = await Promise.all([ops.waitForEvent('download'), click(ops, '导出 CSV')]);
  const csv = readFileSync(await dl.path(), 'utf8');
  assert.ok(csv.includes(projectId) && !csv.includes(email) && !csv.includes(operator));
  assert.equal(csv.trim().split(/\r?\n/).length, 3);
  assert.ok(csv.includes('hasUnposted,collectibleCents'));
  await dl.delete();
  await filter.selectOption('all');
  await select.click();
  await ops.setViewportSize({ width: 390, height: 820 });
  await fits(ops);
  console.log('PASS approval, close statement, simulated 5-cent commission, CSV');
  stage = 'refund';
  await click(m, '刷新订单');
  await m.locator('#fees summary').filter({ hasText: '模拟收讫 $0.05' }).waitFor();
  await click(m, '模拟退款');
  await show(m, '已退款');
  if (!settlement) await click(m, '生成对账单');
  else {
    assert.equal(await m.locator('#statements .receipt').count(), 2);
    await show(m, '当前没有待对账的交易。');
  }
  await m.locator('#fees small').filter({ hasText: '可抵扣 $0.05' }).waitFor();
  stage = 'relogin';
  await click(m, '退出登录');
  await m.waitForURL(base + '/login');
  assert.equal((await m.request.get(base + '/console/projects')).status(), 401);
  stage = 'email sign in again';
  await credentials();
  await click(m, '邮箱登录');
  await m.waitForURL(base + '/merchant');
  await m.locator('#fees small').filter({ hasText: '可抵扣 $0.05' }).waitFor();
  stage = 'unlink test store';
  await openStore();
  await click(m, '解除绑定');
  await show(m, '未绑定');
  stage = 'credit after refund';
  await click(ops, '刷新列表');
  await ops.getByLabel('搜索已加载项目').waitFor();
  await usd.locator('dd').last().filter({ hasText: '$0.05' }).waitFor();
  await filter.selectOption('credit');
  assert.equal(await select.count(), 1);
  await select.click();
  stage = 'operator suspension';
  await click(ops, '暂停项目');
  stage = 'check suspension';
  await ops.getByRole('button', { name: '恢复项目', exact: true }).waitFor();
  stage = 'operator logout';
  await click(ops, '退出登录');
  stage = 'check operator logout';
  await ops.getByLabel('运营口令').waitFor();
  assert.equal((await ops.request.get(base + '/ops-api/projects')).status(), 401);
  stage = 'merchant logout';
  await click(m, '退出登录');
  await m.waitForURL(base + '/login');
  console.log('PASS refund offset, persisted login, unbinding, pause and both logouts');
} catch (error) {
  console.log(
    'Failed during',
    stage,
    error.name,
    error.stack
      ?.split('\n')
      .find((s) => s.includes('merchant-browser.mjs:'))
      ?.match(/:\d+:\d+/)?.[0],
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
