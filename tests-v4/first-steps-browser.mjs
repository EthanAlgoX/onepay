// Disposable loopback accounts only. A separate browser context plays the guest.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';

const [base, ...flags] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/);
assert.equal(new URL(base).origin, base);
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [];
async function open(width) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(15000);
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => errors.push(e.name));
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  return page;
}
const click = (p, name) => p.getByRole('button', { name, exact: true }).click();
const fit = async (p) =>
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
const hex = () => randomBytes(20).toString('hex');
const merchant = await open(1220);
const guest = await open(390);
let endpoint;
try {
  await merchant.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(s) {
          window.link = s;
        },
      },
    }),
  );
  await merchant.goto(base + '/signup', { waitUntil: 'networkidle' });
  await merchant.locator('[name=email]').fill('link-' + hex() + '@example.test');
  await merchant.locator('[name=password]').fill(hex());
  await click(merchant, '注册并进入工作台');
  await merchant.waitForURL(base + '/merchant');
  await merchant.getByLabel('项目名').fill('Paper Studio');
  for (const [name, text] of [
    ['AI 文案', '每包 20 次'],
    ['会员订阅', '每月 100 次'],
    ['图像生成', '微信支付'],
  ]) {
    await merchant.locator('.op-starters button').filter({ hasText: name }).click();
    assert.ok((await merchant.getByLabel('收费指令').inputValue()).includes(text));
    assert.equal(await merchant.getByLabel('项目名').inputValue(), 'Paper Studio');
  }
  await click(merchant, '创建项目');
  await click(merchant, '已保存，隐藏密钥');
  endpoint = base + '/console/projects/' + (await merchant.getByLabel('切换项目').inputValue());
  const route = merchant.locator('.op-route');
  await route.locator('summary').click();
  await route.getByText(/请指定渠道/).waitFor();
  await route.getByLabel('允许按项目顺序选择').check();
  await route.getByText('按项目顺序选择', { exact: true }).waitFor();
  await route.getByLabel('指定渠道').selectOption('creem');
  await route.getByText(/不支持该币种/).waitFor();
  assert.equal(await route.locator('button').count(), 0);
  await route.getByLabel('结算币种').selectOption('USD');
  await route.getByText('Creem · USD 5.99').waitFor();
  await click(route, '单独验收 · Creem');
  await merchant.getByText('已通过 1 / 3').waitFor();
  await click(merchant, '一键验收全部渠道');
  await merchant.getByText('已通过 3 / 3').waitFor();
  assert.equal((await (await merchant.request.get(endpoint)).json()).data.orders.length, 0);
  await fit(merchant);
  if (flags.length) {
    const section = merchant.locator('.op-setup');
    assert.doesNotMatch(await section.innerText(), /@|prj_|op_test_|ord_/);
    await section.screenshot({ path: 'docs/images/channel-preview.png', animations: 'disabled' });
  }
  await merchant.getByRole('link', { name: '商户通知', exact: true }).click();
  const notices = merchant.locator('#notifications');
  const mode = notices.getByLabel('通知方式');
  await mode.waitFor();
  assert.equal(await mode.inputValue(), 'off');
  assert.equal(await mode.locator('option[value=email]').evaluate((option) => option.disabled), true);
  await mode.selectOption('preview');
  await click(notices, '保存通知设置');
  await click(notices, '生成测试预览');
  await notices.getByText(/测试通知 · 仅预览/).waitFor();
  const links = merchant.locator('#links');
  await links.locator('summary').click();
  await click(links, '创建支付链接');
  await click(links, '复制链接');
  const url = await merchant.evaluate(() => window.link);
  assert.ok(url.startsWith(base + '/pay/'));
  for (const framework of ['react', 'vue', 'html']) {
    await links.getByLabel('组件框架').selectOption(framework);
    await click(links, '复制嵌入代码');
    const code = await merchant.evaluate(() => window.link);
    assert.doesNotMatch(code, /op_test_|apiKey|secret/);
    if (framework === 'html') assert.ok(code.includes(url.replace('/pay/', '/embed/')));
    else {
      assert.ok(code.includes('@onepay-dev/checkout/' + framework + "'"));
      assert.ok(code.includes('link="' + url + '" origin="' + base + '"'));
    }
  }
  await guest.goto(url);
  await guest.getByLabel(/Creem/).check();
  await click(guest, '预览实付金额');
  await click(guest, '确认模拟支付');
  await guest.getByText('模拟支付成功').waitFor();
  await click(notices, '刷新通知');
  const item = notices.locator('.op-mail-item').filter({ hasText: '模拟付款成功' });
  await item.locator('summary').click();
  await item.getByText(/USD 5.99/).waitFor();
  assert.doesNotMatch(await item.innerText(), /prj_|ord_|op_test_|@/);
  for (const width of [768, 390, 320]) {
    await merchant.setViewportSize({ width, height: 830 });
    await fit(merchant);
  }
  await mode.selectOption('off');
  await click(notices, '保存通知设置');
  await notices.getByText('通知设置已保存。').waitFor();
  await merchant.reload({ waitUntil: 'networkidle' });
  await mode.waitFor();
  assert.equal(await mode.inputValue(), 'off');
  await merchant.locator('.op-steps li[data-done=true]').filter({ hasText: '首单' }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS templates, channel choice and verification, both embed adapters, preview alerts and opt-out at 320–1220px',
  );
} finally {
  if (endpoint)
    await merchant.request.post(endpoint + '/status', {
      headers: { origin: base },
      data: { enabled: false },
    });
  await browser.close();
}
