// Only synthetic accounts on a fresh in-memory service or the isolated CI Docker volume.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import { createCloud } from '../cloud/server.mjs';
import { OnePay } from '../packages/sdk/index.js';

const docker = process.env.GITHUB_ACTIONS === 'true' && process.argv.includes('--ci-container');
const port = docker ? 8787 : 18787;
const origin = 'http://127.0.0.1:' + port;
const pictures = !docker && process.argv.includes('--screenshots');
const random = () => randomBytes(32).toString('hex');
const password = random();
const server = docker
  ? null
  : createCloud({ file: ':memory:', apiKey: 'op_test_' + random(), origin, registration: true });
let browser;
try {
  if (server) {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1400, height: 950 },
    serviceWorkers: 'block',
  });
  context.setDefaultTimeout(9000);
  await context.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  );
  const page = await context.newPage();
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const link = (name) => page.getByRole('link', { name }).click();
  const picture = async (filename) => {
    assert.equal(await page.locator('#project-config').count(), 0);
    assert.ok(!/op_(?:test|admin)_/.test(await page.locator('body').innerText()));
    if (pictures) await page.screenshot({ path: 'docs/images/' + filename + '.png', fullPage: true });
  };
  await page.goto(origin + '/portal/signup');
  await picture('portal-signup');
  await page.locator('[name=username]').fill('studio_demo');
  await page.locator('[name=password]').fill(password);
  await click('注册账号');
  await page.locator('[name=name]').fill('CopyLab 文案助手');
  await click('创建项目');
  const readKey = async () => {
    const config = await page.locator('#project-config').innerText();
    const apiKey = config.match(/ONEPAY_CLOUD_KEY=(op_test_[a-f0-9]{64})/)?.[1];
    assert.ok(apiKey, 'Project key missing');
    await link('已保存，隐藏密钥');
    assert.equal(await page.locator('#project-config').count(), 0);
    return new OnePay({ baseUrl: origin, apiKey });
  };
  const first = await readKey();
  assert.equal((await first.project()).offer.pack, 20);
  for (const name of ['模拟支付宝支付', '模拟 Creem 支付']) {
    const [popup] = await Promise.all([context.waitForEvent('page'), click(name)]);
    await popup.getByRole('button', { name: '确认模拟支付' }).click();
    await popup.getByRole('heading', { name: '模拟支付成功' }).waitFor();
    await popup.close();
    await link('刷新订单');
  }
  assert.equal((await first.listOrders()).items.length, 2);
  await page.getByText('已支付 1 笔').first().waitFor();
  await picture('portal');
  await click('生成对账单');
  await page.getByText('当前没有待对账的交易。').waitFor();
  const report = await first.settlements();
  assert.equal(report.batches[0].totals.CNY.net, 1970);
  assert.equal(report.batches[0].totals.USD.net, 494);
  const [download] = await Promise.all([page.waitForEvent('download'), link('下载明细 CSV')]);
  const { readFileSync } = await import('node:fs');
  const csv = readFileSync(await download.path(), 'utf8');
  assert.ok(csv.includes('sale,CNY,1990,20,1970') && csv.includes('sale,USD,499,5,494'));
  await download.delete();
  if (pictures) await page.locator('#statements').screenshot({ path: 'docs/images/settlements.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true);
  await page.getByText('轮换密钥', { exact: true }).click();
  await page.locator('[name=password]').fill(password);
  await click('确认轮换');
  const updated = await readKey();
  await assert.rejects(first.project(), { status: 401 });
  await click('暂停项目');
  assert.equal((await updated.project()).enabled, false);
  await click('恢复项目');
  assert.equal((await updated.project()).enabled, true);
  await click('模拟升级 Pro');
  const history = page.getByRole('region', { name: '套餐订单' });
  await history.getByText('待确认', { exact: true }).waitFor();
  const [purchase] = await Promise.all([context.waitForEvent('page'), link('打开模拟收银台')]);
  await purchase.getByRole('button', { name: '确认模拟升级' }).click();
  await purchase.getByRole('heading', { name: '模拟升级成功' }).waitFor();
  await purchase.close();
  await click('查询付款结果');
  await history.getByText('已支付', { exact: true }).waitFor();
  await history.locator('summary').first().click();
  assert.match(await history.locator('code').innerText(), /^pro_[0-9a-f]{32}$/);
  assert.equal(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth), true);
  await history.locator('summary').first().click();
  if (pictures) await page.locator('aside.billing').screenshot({ path: 'docs/images/portal-plan.png' });
  await page.getByText('新建项目', { exact: true }).click();
  await page.locator('[name=name]').fill('Studio');
  await click('创建项目');
  await readKey();
  await click('退出登录');
  await page.getByRole('heading', { name: '登录开发者控制台' }).waitFor();
  console.log(
    'PASS portal signup, two checkouts, project key rotation, pause, mock Pro upgrade, second project and sign-out',
  );
} catch (e) {
  console.error(e.message.replace(/op_test_[a-z0-9]+|\/checkout\/[\w.-]+/gi, '[redacted]'));
  process.exitCode = 1;
} finally {
  await browser?.close();
  server?.close();
  server?.closeAllConnections();
}
