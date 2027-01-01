// Only run against a disposable, local Vinext preview with its synthetic developer identity.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { OnePay } from '../packages/sdk/index.js';

const publicBeta = process.argv.includes('--public-beta');
const port = Number(process.argv.slice(2).find((arg) => !arg.startsWith('--')) ?? '5184');
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const origin = 'http://127.0.0.1:' + port;
const workspace = origin + (publicBeta ? '/merchant' : '/');
const health = await fetch(origin + '/healthz', { redirect: 'error' }).then((r) => r.json());
assert.ok(health.ok && health.storage === 'd1' && health.mode === 'test');
assert.equal(health.version, '0.8.0');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
  });
  ctx.setDefaultTimeout(9500);
  await ctx.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  );
  const page = await ctx.newPage();
  let declineFee = false;
  page.on('dialog', (d) => (declineFee ? d.dismiss() : d.accept()));
  page.on('response', (r) => {
    if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname.split('/')[1]);
  });
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const click = (name) => button(name).click();
  const show = (text) => page.getByText(text, { exact: true }).waitFor();
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  const picture = async (file) => {
    await fits();
    if (!process.argv.includes('--screenshots')) return;
    assert.equal(await page.locator('pre').count(), 0);
    assert.ok(!/op_(test|admin)_/.test(await page.locator('body').innerText()));
    const viewport = page.viewportSize();
    // Capture one viewport to avoid repeated tiles after mobile-to-desktop reflow.
    await page.evaluate(() => window.scrollTo(0, 0));
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: viewport.width, height });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await page.screenshot({ path: 'docs/images/' + file + '.png' });
    await page.setViewportSize(viewport);
  };
  const expectSignedOut = async () => {
    const res = await ctx.request.get(origin + '/console/projects', { maxRedirects: 0 });
    assert.equal(res.status(), 401);
  };
  await page.goto(origin + (publicBeta ? '/demo' : '/'));
  if (publicBeta) {
    // The anonymous home is server rendered before the interactive preview hydrates.
    await page.waitForLoadState('networkidle');
    await show('收银台预览');
    await expectSignedOut();
    await fits();
    const mobile = page.viewportSize();
    for (const [channel, price] of [
      ['国内 · 支付宝', '¥19.90'],
      ['海外 · Creem', '$4.99'],
    ]) {
      await click('使用 1 次');
      await show('次数已用完，请选择次数包继续。');
      assert.ok(await button('使用 1 次').isDisabled());
      await page.getByRole('button', { name: channel }).click();
      await show(price);
      await fits();
      await click('确认模拟支付');
      await show(channel + ' 模拟支付成功，已增加 20 次。');
      await click('使用 1 次');
      await show('19');
      await click('重置');
      await page.setViewportSize({ width: 1340, height: 980 });
    }
    await page.getByLabel('一句话定价').fill('每年订阅');
    await show('等待完整定价');
    await page.locator('#op-hint').filter({ hasText: '暂不支持订阅' }).waitFor();
    assert.equal(await button('使用 1 次').count(), 0);
    await click('50 次包');
    await show('50 次使用包');
    await fits();
    await page.setViewportSize(mobile);
    await fits();
    await expectSignedOut();
    await page.getByRole('link', { name: '免费创建项目' }).click();
    await page.waitForURL((url) => url.origin === origin && url.pathname === '/signup');
    await fits();
    await page.getByRole('link', { name: '用 ChatGPT 继续' }).click();
    await page.waitForURL((url) => url.origin === origin && url.pathname === '/merchant');
  }
  await button('新建项目').or(button('创建项目')).first().waitFor();
  const existing = await page.getByLabel('切换项目').locator('option').allTextContents();
  if (await button('新建项目').isVisible()) await click('新建项目');
  if (publicBeta) {
    assert.match(await page.getByLabel('收费指令').inputValue(), /每包\s*50\s*次/);
  }
  let name = 'CopyLab · ' + Date.now();
  if (process.argv.includes('--screenshots')) {
    name = 'CopyLab 轻写';
    for (let i = 2; existing.includes(name); i++) name = 'CopyLab 轻写 ' + i;
  }
  await page.getByLabel('项目名').fill(name);
  await page
    .getByLabel('收费指令')
    .fill(
      '这段测试备注不应复制。每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
    );
  await click('创建项目');
  await show('保存项目密钥');
  const key = (await page.locator('pre').textContent()).match(
    /ONEPAY_CLOUD_KEY=(op_test_[a-f0-9]{64})/,
  )?.[1];
  assert.ok(key);
  const sdk = new OnePay({ baseUrl: origin, apiKey: key });
  const current = await sdk.project();
  assert.equal(current.name, name);
  await click('已保存，隐藏密钥');
  await show('经营概览');
  const promptText = page.locator('.agent .instruction');
  const safePrompt =
    '请先调用 onepay_check_connect，仅在检查通过后调用 onepay_connect，给现有 Next.js 项目的新副本接入模拟收费，保留原项目。按以下报价接入，每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
  // Keep clipboard writes inside this page even on hosts with clipboard access.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value) {
          if (window.copiedPrompt) throw new Error('Clipboard denied');
          window.copiedPrompt = value;
        },
      },
    });
  });
  assert.ok((await promptText.innerText()) === safePrompt);
  await click('复制接入指令');
  await show('已复制，可粘贴到编程助手。');
  assert.ok(await page.evaluate((value) => window.copiedPrompt === value, safePrompt));
  await click('复制接入指令');
  await show('浏览器未允许复制，请手动复制上方指令。');
  assert.ok(await page.evaluate((value) => getSelection()?.toString() === value, safePrompt));
  await fits();
  // Exercise a changed offer in a single response without writing a second project.
  await page.route(
    origin + '/console/projects/' + current.id,
    async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      json.data.project.offer = { free: 0, pack: 31, cny: 2050, usd: 903 };
      await route.fulfill({ response, json });
    },
    { times: 1 },
  );
  await click('刷新订单');
  await promptText
    .filter({ hasText: '每人终身免费 0 次，每包 31 次，国内支付宝 20.50 元，海外 Creem 9.03 美元。' })
    .waitFor();
  await click('刷新订单');
  await show(safePrompt);
  const guide = page.locator('.onboarding:not(.sdk-guide) summary');
  await guide.click();
  await show(publicBeta ? '首页' : '自托管版');
  await fits();
  await guide.click();
  if (publicBeta) {
    const sdkGuide = page.locator('.sdk-guide summary');
    await sdkGuide.click();
    await show('安装说明');
    await fits();
    await sdkGuide.click();
  }
  const expectReadOnlyFees = async () => {
    assert.equal(await button(/^模拟收款/).count(), 0);
    assert.equal(await page.locator('#fees .receipt').count(), 0);
  };
  if (publicBeta) await expectReadOnlyFees();
  else assert.ok(await button('模拟收款 USD').isDisabled());
  await click('精简文案');
  await show('剩余 0 次');
  await click('精简文案');
  await show('次数用完了。模拟购买后将继续这段文案。');
  await fits();
  await click(/^Creem/);
  await click('确认模拟支付');
  await show('任务已完成，剩余 19 次。');
  await fits();
  assert.equal((await sdk.balance('demo-buyer')).available, 19);
  await page.reload();
  await show('剩余 19 次');
  assert.equal(await page.locator('pre').count(), 0);
  await click('生成对账单');
  await show('当前没有待对账的交易。');
  const prior = await sdk.settlements();
  assert.equal(prior.batches[0].totals.USD.net, 494);
  assert.equal(prior.batches[0].totals.USD.fee, 5);
  await show('USD 应收 $0.05');
  if (publicBeta) {
    await expectReadOnlyFees();
  } else {
    declineFee = true;
    const [prompt] = await Promise.all([page.waitForEvent('dialog'), click('模拟收款 USD')]);
    assert.match(prompt.message(), /USD 服务费 \$0\.05/);
    declineFee = false;
    assert.equal(await page.locator('#fees .receipt').count(), 0);
    await click('模拟收款 USD');
    await page.locator('#fees summary').filter({ hasText: '模拟收讫 $0.05' }).waitFor();
    assert.ok(await button('模拟收款 USD').isDisabled());
  }
  assert.deepEqual(await sdk.settlements(), prior);
  await fits();
  await click('模拟退款');
  await show('已退款');
  await show('剩余 0 次');
  await click('购买次数包');
  await click(/^支付宝/);
  await click('取消订单');
  await show('已取消');
  await click('购买次数包');
  await click(/^支付宝/);
  await click('确认模拟支付');
  await show('剩余 20 次');
  await click('精简文案');
  await show('任务已完成，剩余 19 次。');
  const pending = await sdk.settlements();
  assert.equal(pending.pending.USD.net, -494);
  assert.equal(pending.pending.CNY.net, 1970);
  await click('生成对账单');
  await show('当前没有待对账的交易。');
  await show('CNY 应收 ¥0.20');
  if (publicBeta) {
    // No operator receipt was issued. The refund clears the USD fee without creating credit.
    await show('USD 应收 $0.00');
    await expectReadOnlyFees();
    assert.equal(await page.locator('#fees small').count(), 0);
  } else {
    await page.locator('#fees small').filter({ hasText: '可抵扣 $0.05' }).waitFor();
  }
  await picture('sites-mobile');
  await page.setViewportSize({ width: 1340, height: 980 });
  await picture('sites-console');
  if (publicBeta) {
    await page.reload();
    await show('CNY 应收 ¥0.20');
    await show('USD 应收 $0.00');
    await expectReadOnlyFees();
  } else {
    await click('模拟收款 CNY');
    const yuanReceipt = page.locator('#fees summary').filter({ hasText: '模拟收讫 ¥0.20' });
    await yuanReceipt.waitFor();
    await page.reload();
    await yuanReceipt.waitFor();
    assert.equal(await page.locator('#fees .receipt').count(), 2);
    assert.ok(await button('模拟收款 CNY').isDisabled());
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByText('下载明细 CSV').first().click(),
  ]);
  const { readFileSync } = await import('node:fs');
  const csv = readFileSync(await download.path(), 'utf8');
  assert.ok(csv.includes('sale,CNY,1990,20,1970') && csv.includes('refund,USD,-499,-5,-494'));
  assert.ok(!csv.includes(key) && !csv.includes('demo-buyer'));
  await download.delete();
  await page.getByText('项目设置与 API 密钥').click();
  await click('暂停项目');
  await button('恢复项目').waitFor();
  assert.equal((await sdk.project()).enabled, false);
  await click('恢复项目');
  await button('暂停项目').waitFor();
  const checkout = await sdk.createCheckout({
    customerId: 'sdk-demo',
    channel: 'creem',
    idempotencyKey: 'test-1',
  });
  assert.equal(new URL(checkout.checkoutUrl).origin, origin);
  await page.goto(checkout.checkoutUrl);
  await click('确认模拟支付');
  await page.getByRole('heading', { name: '模拟支付成功' }).waitFor();
  assert.equal((await sdk.getOrder(checkout.id)).status, 'paid');
  await page.goto(workspace);
  await page.getByText('项目设置与 API 密钥').click();
  await click('轮换项目密钥');
  await show('保存项目密钥');
  await assert.rejects(sdk.project(), (e) => e.status === 401);
  if (publicBeta) {
    await page.getByRole('link', { name: '退出登录' }).click();
    await page.waitForURL(origin + '/');
    await page.locator('a[href="/demo"]').first().waitFor();
    await expectSignedOut();
    console.log(
      'Passed anonymous preview, signup handoff, local sign-in, merchant preset, read-only fees and sign-out.',
    );
  } else {
    console.log('Passed private fee confirmation, credits and receipts.');
  }
  console.log(
    'Passed copy-safe agent prompt, manual selection, mobile and desktop onboarding, checkout, refunds, statements, SDK, pause and rotation.',
  );
} finally {
  await browser.close();
}
