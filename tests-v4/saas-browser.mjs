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

const online = process.argv.includes('--fee-checkout');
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
// A distinct test catalog and API key for operator invoices. Even the hosted
// page is intercepted locally. No browser request is sent to the provider.
const feeKey = 'creem_test_' + random();
const feeProduct = 'prod_platform_fee';
const feeURL = 'https://creem.io/test/checkout/' + feeProduct + '/ch_fee';
let feeSession,
  feeConfirmed = false,
  feeRefunded = false,
  submitted = 0;
async function feeFetch(url, opts) {
  const u = new URL(url);
  assert.equal(u.origin, 'https://test-api.creem.io');
  assert.ok(opts.headers['x-api-key'] === feeKey);
  const mode = 'test';
  if (u.pathname === '/v1/products/' + feeProduct)
    return Response.json({
      id: feeProduct,
      object: 'product',
      mode,
      status: 'active',
      currency: 'USD',
      price: 5,
      billing_type: 'onetime',
    });
  if (opts.method === 'POST' && u.pathname === '/v1/checkouts') {
    assert.equal(++submitted, 1);
    const body = JSON.parse(opts.body);
    assert.equal(body.product_id, feeProduct);
    assert.match(body.request_id, /^fc_[a-f0-9]{32}$/);
    feeSession = {
      mode,
      id: 'ch_fee',
      object: 'checkout',
      product: feeProduct,
      request_id: body.request_id,
    };
    return Response.json({ ...feeSession, status: 'pending', checkout_url: feeURL });
  }
  if (u.searchParams.get('checkout_id') === 'ch_fee') {
    if (!feeConfirmed) return Response.json({ ...feeSession, status: 'pending' });
    return Response.json({
      ...feeSession,
      status: 'completed',
      order: {
        mode,
        id: 'ord_fee',
        object: 'order',
        type: 'onetime',
        product: feeProduct,
        status: 'paid',
        amount: 5,
        amount_paid: 5,
        transaction: 'tran_fee',
        currency: 'USD',
      },
    });
  }
  if (u.searchParams.get('transaction_id') === 'tran_fee')
    return Response.json({
      mode,
      id: 'tran_fee',
      object: 'transaction',
      type: 'payment',
      order: 'ord_fee',
      status: 'paid',
      amount_paid: 5,
      currency: 'USD',
      refunded_amount: feeRefunded ? 5 : 0,
    });
  throw Error('Unexpected offline fee request');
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
    ...(online && {
      feeTest: { apiKey: feeKey, products: [{ amount: 5, productId: feeProduct }] },
      feeFetch,
    }),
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
    if (online)
      await context.route(feeURL, (r) =>
        r.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<h1>本机演示 · 仅测试服务费</h1><p>这是本机测试页面，未连接支付平台。</p>',
        }),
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
  if (!online) await picture(dev, 'merchant-setup');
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
  if (!online) await picture(dev, 'merchant-mobile');
  await admin.setViewportSize(phone);
  assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await admin.setViewportSize(desktop);
  if (!online) await picture(admin, 'operations');
  const [download] = await Promise.all([dev.waitForEvent('download'), link(dev, '下载账单明细 CSV')]);
  const content = readFileSync(await download.path(), 'utf8');
  assert.ok(content.includes(order.id + ',sale,499,100,5,'));
  assert.ok(!content.includes(key) && !content.includes('reader'));
  if (online) {
    await dev.getByRole('checkbox', { name: /仅向平台测试店铺缴费/ }).check();
    await click(dev, '创建测试缴费订单');
    await visible(dev, '等待测试付款');
    assert.equal((await client.fees()).invoices[0].status, 'open');
    await click(dev, '查询缴费结果');
    await visible(dev, '等待测试付款');
    await picture(dev, 'fee-checkout');
    assert.equal((await client.fees()).invoices[0].status, 'open');
    await admin.reload();
    assert.ok(!(await admin.content()).includes(feeURL));
    const [receipt] = await Promise.all([
      dev.context().waitForEvent('page'),
      link(dev, '打开 Creem 测试收银台 ↗'),
    ]);
    await visible(receipt, '本机演示 · 仅测试服务费');
    await receipt.close();
    feeConfirmed = true;
    await click(dev, '查询缴费结果');
    await visible(dev, '测试缴费已核实');
    assert.equal(submitted, 1);
    await dev.setViewportSize(desktop);
    await picture(dev, 'fee-receipt');
  } else {
    await dev.getByRole('checkbox', { name: /仅模拟缴费/ }).check();
    await click(dev, '模拟缴费');
    await visible(dev, '已模拟缴费');
  }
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
  if (online) {
    feeRefunded = true;
    await click(dev, '复查测试缴费');
    await visible(dev, '缴费已退回');
    assert.equal((await client.fees()).invoices[1].status, 'open');
    assert.equal((await client.fees()).credit, 5);
    assert.equal(submitted, 1);
    await admin.reload();
    await visible(admin, '缴费已退回');
  }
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
