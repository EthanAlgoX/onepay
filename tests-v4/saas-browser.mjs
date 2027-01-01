// Two real browser profiles and a disposable SQLite service. No environment
// files, production credentials, external requests or buyer funds are used.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createAccounts } from '../cloud/accounts.mjs';
import { openLedger } from '../cloud/ledger.mjs';
import { createCloud } from '../cloud/server.mjs';
import { OnePayDirect } from '../packages/sdk/index.js';

const show = process.argv.includes('--show');
const pictures = process.argv.includes('--screenshots');
const directory = mkdtempSync(join(tmpdir(), 'onepay-saas-'));
const random = () => randomBytes(32).toString('hex');
const origin = 'http://127.0.0.1:18789';
const options = { file: join(directory, 'demo.sqlite'), origin, apiKey: 'op_test_' + random() };
const operatorPass = random(),
  devPass = random(),
  testKey = 'creem_test_' + random();
const product = 'prod_copylab_demo';
let purchase,
  refunded = false;
async function directFetch(url, opts) {
  const u = new URL(url);
  assert.equal(u.origin, 'https://test-api.creem.io');
  assert.ok(opts.headers['x-api-key'] === testKey);
  const mode = 'test';
  if (u.pathname === '/v1/products/' + product)
    return Response.json({
      object: 'product',
      mode,
      id: product,
      status: 'active',
      currency: 'USD',
      price: 499,
      billing_type: 'onetime',
    });
  if (opts.method === 'POST' && u.pathname === '/v1/checkouts') {
    assert.ok(!purchase);
    const data = JSON.parse(opts.body);
    assert.equal(data.product_id, product);
    purchase = { mode, id: 'ch_demo', object: 'checkout', product, request_id: data.request_id };
    return Response.json({
      ...purchase,
      status: 'pending',
      checkout_url: 'https://creem.io/test/checkout/' + product + '/ch_demo',
    });
  }
  if (u.searchParams.get('checkout_id') === 'ch_demo') {
    return Response.json({
      ...purchase,
      status: 'completed',
      order: {
        mode,
        id: 'ord_demo',
        object: 'order',
        type: 'onetime',
        product,
        status: 'paid',
        amount: 499,
        amount_paid: 499,
        transaction: 'tran_demo',
        currency: 'USD',
      },
    });
  }
  if (u.searchParams.get('transaction_id') === 'tran_demo') {
    return Response.json({
      mode,
      id: 'tran_demo',
      object: 'transaction',
      type: 'payment',
      order: 'ord_demo',
      status: 'paid',
      amount_paid: 499,
      currency: 'USD',
      refunded_amount: refunded ? 499 : 0,
    });
  }
  throw Error('Unexpected request to offline test adapter');
}
const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
const link = (page, name) => page.getByRole('link', { name, exact: true }).click();
const fill = (page, name, value) => page.locator('[name="' + name + '"]').fill(value);
const visible = (page, name) => page.getByText(name, { exact: true }).first().waitFor();
const desktop = { width: 1330, height: 864 },
  phone = { width: 390, height: 844 };
async function picture(page, name) {
  const body = await page.locator('body').innerText();
  assert.ok(!/op_(?:direct|test|invite|admin)_|creem_test_[a-zA-Z0-9]/.test(body));
  assert.equal(
    await page.locator('input[type=password]').evaluateAll((nodes) => nodes.some((n) => !!n.value)),
    false,
  );
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Page has horizontal overflow',
  );
  if (pictures) await page.screenshot({ path: 'docs/images/' + name + '.png', fullPage: true });
}
let server, browser;
try {
  const ledger = openLedger(options);
  const accounts = createAccounts({ db: ledger.db });
  const operator = await accounts.register('ops_demo', operatorPass, '127.0.0.1');
  ledger.close();
  server = createCloud({
    ...options,
    operatorId: operator.user.id,
    vaultKey: random(),
    registration: 'invite',
    directFetch,
  });
  server.listen(18789, '127.0.0.1');
  await once(server, 'listening');
  browser = await chromium.launch({ channel: 'chrome', headless: !show, slowMo: show ? 270 : 0 });
  const profile = async (viewport) => {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    context.setDefaultTimeout(10000);
    await context.route('**/*', (r) =>
      new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
    );
    return context.newPage();
  };
  const admin = await profile(desktop);
  await admin.goto(origin + '/portal/login');
  await fill(admin, 'username', 'ops_demo');
  await fill(admin, 'password', operatorPass);
  await click(admin, '登录');
  await link(admin, '运营中心');
  await click(admin, '生成一次性邀请码');
  const invite = await admin.locator('#invite-code').innerText();
  await link(admin, '隐藏邀请码');
  const dev = await profile(desktop);
  await dev.goto(origin + '/portal/signup');
  await fill(dev, 'username', 'studio_demo');
  await fill(dev, 'password', devPass);
  await fill(dev, 'invite', invite);
  await click(dev, '注册账号');
  await fill(dev, 'name', 'CopyLab 文案助手');
  await click(dev, '创建项目');
  await link(dev, '已保存，隐藏密钥');
  await link(dev, '商户接入与账单');
  await picture(dev, 'merchant-setup');
  await dev.setViewportSize(phone);
  await fill(dev, 'productId', product);
  await fill(dev, 'apiKey', testKey);
  await fill(dev, 'password', devPass);
  await click(dev, '核对商品并提交申请');
  await visible(dev, '已提交申请');
  await admin.reload();
  await visible(admin, '待审核');
  await click(admin, '通过申请');
  await link(dev, '刷新审核状态');
  await fill(dev, 'password', devPass);
  await dev.getByRole('checkbox').check();
  await click(dev, '生成或轮换直连密钥');
  const config = await dev.locator('#direct-config').innerText();
  const key = config.match(/ONEPAY_DIRECT_KEY=(op_direct_[a-f0-9]{64})/)?.[1];
  assert.ok(key);
  await link(dev, '已保存，隐藏直连密钥');
  const client = new OnePayDirect({ baseUrl: origin, apiKey: key });
  const order = await client.createCheckout({ customerId: 'reader', idempotencyKey: 'cart_demo' });
  assert.equal(order.status, 'pending');
  assert.equal((await client.sync(order.id)).status, 'paid');
  assert.equal((await client.fees()).pending.fee, 5);
  await admin.reload();
  await click(admin, '生成账单');
  const report = await client.fees();
  assert.equal(report.invoices[0].amount, 5);
  await dev.reload();
  await visible(dev, '待缴费');
  await picture(dev, 'merchant-mobile');
  await admin.setViewportSize(phone);
  assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await admin.setViewportSize(desktop);
  await picture(admin, 'operations');
  const [download] = await Promise.all([dev.waitForEvent('download'), link(dev, '下载账单明细 CSV')]);
  const content = readFileSync(await download.path(), 'utf8');
  assert.ok(content.includes(order.id + ',sale,499,100,5,'));
  assert.ok(!content.includes(key) && !content.includes('reader'));
  await dev.getByRole('checkbox', { name: /仅模拟缴费/ }).check();
  await click(dev, '模拟缴费');
  await visible(dev, '已模拟缴费');
  assert.equal((await client.fees()).invoices[0].status, 'paid');
  refunded = true;
  assert.equal((await client.sync(order.id)).status, 'refunded');
  await admin.reload();
  await click(admin, '生成账单');
  await dev.reload();
  await visible(dev, '已抵扣');
  const result = await client.fees();
  assert.equal(result.credit, 5);
  assert.deepEqual(
    result.invoices.map((i) => i.status),
    ['credited', 'paid'],
  );
  console.log(
    'Passed invite, mobile onboarding, review, key, SDK checkout, USD fee, CSV, payment simulation and refund credit.',
  );
  if (show) {
    await dev.setViewportSize(desktop);
    console.log('演示完成。两个窗口仅使用本机模拟数据，请勿填写真实凭据。关闭浏览器或按回车结束。');
    await Promise.race([once(browser, 'disconnected'), once(process.stdin, 'data')]);
    process.stdin.pause();
  }
} finally {
  await browser?.close();
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  rmSync(directory, { recursive: true, force: true });
}
