// Serve a synthetic shop from a different loopback site. Only the project's
// public embed snippet is passed to it. No third-party requests are allowed.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const [base, keyPath, ...options] = process.argv.slice(2);
assert.ok(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(base) && new URL(base).origin === base);
assert.ok(!options.length || (options.length === 1 && options[0] === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.storage === 'd1' && health.mode === 'test' && health.planMode === 'mock');
const token = readFileSync(keyPath, 'utf8').trim();
assert.ok(/^op_ops_[a-f0-9]{64}$/.test(token));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const failures = [];
let snippet = '',
  id = '',
  endpoint = '';
const server = createServer((request, response) => {
  if (request.url !== '/' || request.method !== 'GET' || 'http://' + request.headers.host + '/' !== shop)
    return response.writeHead(404).end();
  response
    .writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    .end(
      '<!doctype html><meta name="viewport" content="width=device-width"><title>示例商店</title><body style="background:#f5f6fb;text-align:center;margin:16px">' +
        snippet +
        '</body>',
    );
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const shop = 'http://localhost:' + server.address().port + '/';
async function visit(width) {
  const page = await browser.newPage({ viewport: { width, height: 860 }, serviceWorkers: 'block' });
  page.context().setDefaultTimeout(15000);
  page.context().on('page', (p) => p.on('pageerror', (e) => failures.push(e.name)));
  page.on('pageerror', (e) => failures.push(e.name));
  await page.context().route('**/*', (r) => {
    const url = r.request().url();
    if (url === shop || new URL(url).origin === base) return r.continue();
    return r.abort();
  });
  return page;
}
const hex = () => randomBytes(20).toString('hex');
const merchant = await visit(1210);
const operator = await visit(1320);
const guest = await visit(390);
const click = (p, name) => p.getByRole('button', { name, exact: true }).click();
const fit = async (page) =>
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
const capture = async (loc, name) => {
  if (options.length)
    await loc.screenshot({ path: 'docs/images/' + name + '.png', animations: 'disabled' });
};
try {
  await merchant.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(s) {
          window.snippet = s;
        },
      },
    }),
  );
  await merchant.goto(base + '/signup', { waitUntil: 'networkidle' });
  await merchant.locator('[name=email]').fill('checkout-' + hex() + '@example.test');
  await merchant.locator('[name=password]').fill(hex());
  await click(merchant, '注册并进入工作台');
  await merchant.waitForURL(base + '/merchant');
  await merchant.getByLabel('项目名').fill('CopyLab');
  await click(merchant, '创建项目');
  await click(merchant, '已保存，隐藏密钥');
  id = await merchant.getByLabel('切换项目').inputValue();
  assert.match(id, /^prj_[a-f0-9]{32}$/);
  endpoint = base + '/console/projects/' + id;

  const brand = merchant.locator('#brand');
  await brand.locator('summary').click();
  await brand.getByLabel('品牌名称').fill('松墨工作室');
  await brand.getByLabel(/简短说明/).fill('把长文变成简洁的产品介绍');
  await click(brand, '松绿');
  await click(brand, '保存品牌');
  await brand.getByText(/已保存，重新打开/).waitFor();
  await capture(brand, 'checkout-brand');
  await merchant.setViewportSize({ width: 360, height: 820 });
  await fit(merchant);
  const panel = merchant.locator('#links');
  await panel.locator('summary').click();
  await click(panel, '创建支付链接');
  await click(panel, '复制嵌入代码');
  snippet = await merchant.evaluate(() => window.snippet);
  assert.ok(snippet.includes('src="' + base + '/embed/' + id + '.'));
  assert.doesNotMatch(snippet, /op_test_|script|<form|customer|WELCOME/i);
  await click(panel, '优惠码');
  await panel.getByLabel('优惠码名称').fill('WELCOME20');
  await click(panel, '创建优惠码');
  await panel.getByText(/WELCOME20 · 减免/).waitFor();
  await fit(merchant);

  await operator.goto(base + '/ops', { waitUntil: 'networkidle' });
  await operator.getByLabel('运营口令').fill(token);
  await click(operator, '登录运营后台');
  const search = operator.getByLabel('搜索已加载项目');
  await search.fill(id);
  const row = operator.locator('.ops-select');
  while (
    !(await row.count()) &&
    (await operator.getByRole('button', { name: '加载更多' }).isVisible())
  ) {
    await Promise.all([
      operator.waitForResponse((r) => r.url().includes('/ops-api/projects?')),
      click(operator, '加载更多'),
    ]);
    await search.isEnabled();
    await operator.waitForFunction(
      () => !document.querySelector('[aria-label="搜索已加载项目"]')?.disabled,
    );
  }
  await row.click();
  await operator.locator('.ops-detail').getByText(id, { exact: true }).waitFor();
  operator.on('dialog', (d) => (d.message().includes(id) ? d.accept() : d.dismiss()));
  const rates = operator.locator('.ops-steps');
  await click(rates, '设置阶梯费率');
  await rates.getByLabel(/第 1 档门槛/).fill('1');
  await click(rates, '添加第二档');
  await rates.getByLabel(/第 2 档费率/).fill('1.20');
  await rates.getByRole('alert').waitFor();
  assert.ok(await rates.getByRole('button', { name: '保存阶梯费率' }).isDisabled());
  await rates.getByLabel(/第 2 档费率/).fill('0.50');
  await capture(rates, 'volume-rates');
  await operator.setViewportSize({ width: 360, height: 820 });
  await fit(operator);
  await click(rates, '保存阶梯费率');
  await rates.getByText('阶梯费率 · 已启用').waitFor();

  await guest.goto(shop, { waitUntil: 'networkidle' });
  const widget = guest.frameLocator('iframe');
  await widget.getByText('松墨工作室', { exact: false }).first().waitFor();
  await fit(guest);
  await widget.getByLabel(/Creem/).check();
  await widget.getByLabel(/优惠码/).fill('WELCOME20');
  await click(widget, '预览实付金额');
  await widget.getByText('US$3.99', { exact: true }).waitFor();
  assert.equal(await widget.getByRole('button', { name: '确认模拟支付' }).count(), 0);
  assert.ok(!(await guest.context().cookies()).some((c) => c.name.includes('onepay-guest')));
  await capture(widget.locator('.receipt'), 'embed-preview');
  const [pay] = await Promise.all([
    guest.waitForEvent('popup'),
    widget.getByRole('link', { name: /前往 OnePay 确认/ }).click(),
  ]);
  await pay.getByText('US$3.99', { exact: true }).waitFor();
  assert.equal(await pay.evaluate(() => window.opener === null), true);
  assert.ok(!pay.url().includes('WELCOME20'));
  const detail = async () => (await (await merchant.request.get(endpoint)).json()).data;
  assert.equal((await detail()).orders.length, 0);
  await click(pay, '确认模拟支付');
  await pay.getByText('模拟支付成功').waitFor();
  const data = await detail();
  assert.equal(data.orders.length, 1);
  assert.equal(data.orders[0].amount, 399);
  assert.equal(data.orders[0].feeBps, 100);
  assert.equal(data.project.feeBps, 80);
  await click(merchant, '刷新订单');
  await merchant
    .getByText(/本月已付未退款 1 笔/)
    .first()
    .waitFor();
  await click(rates, '关闭阶梯费率');
  await rates.getByText('阶梯费率 · 未启用').waitFor();
  await click(operator, '退出登录');
  await operator.getByLabel('运营口令').waitFor();
  merchant.once('dialog', (d) => d.accept());
  await click(brand, '恢复默认');
  await brand.getByText('已恢复默认样式。').waitFor();
  await guest.reload({ waitUntil: 'networkidle' });
  assert.equal(await widget.locator('.shop').count(), 0);
  assert.deepEqual(failures, []);
  console.log(
    'PASS brand, two volume tiers, foreign iframe, signed handoff, simulated confirmation and reset',
  );
} finally {
  if (endpoint)
    await merchant.request
      .post(endpoint + '/status', {
        data: { enabled: false },
        headers: { origin: base },
        maxRedirects: 0,
      })
      .catch(() => {});
  server.close();
  await browser.close();
}
