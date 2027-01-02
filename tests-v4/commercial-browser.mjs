// Dedicated local simulator only. Restore the original rates even after assertion failures.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base, keyFile, ...flags] = process.argv.slice(2);
assert.equal(base, 'http://127.0.0.1:5185');
assert.ok(!flags.length || (flags.length === 1 && flags[0] === '--screenshots'));
const health = await (await fetch(base + '/healthz', { redirect: 'error' })).json();
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock');
const token = readFileSync(keyFile, 'utf8').trim();
assert.ok(/^op_ops_[0-9a-f]{64}$/.test(token));
const endpoint = base + '/ops-api/commercial';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 960 },
    serviceWorkers: 'block',
  });
  const localOnly = (route) =>
    new URL(route.request().url()).origin === base ? route.continue() : route.abort();
  await context.route('**/*', localOnly);
  const page = await context.newPage();
  page.setDefaultTimeout(18000);
  const errors = [];
  context.on('weberror', (e) => errors.push(e.error().name));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const current = async () => {
    const response = await page.request.get(endpoint, { maxRedirects: 0 });
    assert.equal(response.status(), 200);
    const { data } = await response.json();
    assert.equal(data.mode, 'test');
    assert.ok(Array.isArray(data.history));
    assert.ok(Number.isInteger(data.current.feeBps) && Number.isInteger(data.current.referralBps));
    return data.current;
  };
  assert.equal((await page.request.get(endpoint, { maxRedirects: 0 })).status(), 401);
  await page.goto(base + '/ops');
  await page.getByLabel('运营口令').fill(token);
  await button('登录运营后台').click();
  await button('商业化配置').click();
  const panel = page.locator('.commercial');
  await panel.waitFor();
  const original = await current();
  try {
    await panel.getByLabel('新项目服务费率（%）').fill('2.5');
    await panel.getByLabel('新邀请返佣比例（%）').fill('30');
    await button('预览变更').click();
    await button('确认保存').waitFor();
    assert.match(await panel.innerText(), /US\$2\.97/);
    const preview = await current();
    assert.equal(preview.revision, original.revision);
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 960 });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'Commercial settings overflow at ' + width + 'px',
      );
    }
    if (flags.length) {
      assert.doesNotMatch(await panel.innerText(), /@|op_(?:test|live|service|ops)_|ord_|prj_/i);
      await panel.screenshot({ path: 'docs/images/commercial.png', animations: 'disabled' });
    }
    await button('确认保存').click();
    await page.getByText(/已保存模拟费率/).waitFor();
    const saved = await current();
    assert.equal(saved.feeBps, 250);
    assert.equal(saved.referralBps, 3000);
    assert.notEqual(saved.revision, original.revision);
    await panel.locator('summary').click();
    await panel.locator('.commercial-row').nth(1).getByRole('button', { name: '填入草稿' }).click();
    assert.equal(
      await panel.getByLabel('新项目服务费率（%）').inputValue(),
      String(original.feeBps / 100),
    );
    assert.equal((await current()).revision, saved.revision);

    const visitor = await browser.newPage({ serviceWorkers: 'block' });
    await visitor.route('**/*', localOnly);
    visitor.on('pageerror', (error) => errors.push(error.name));
    assert.equal((await visitor.request.get(endpoint, { maxRedirects: 0 })).status(), 401);
    for (const [path, values] of [
      ['/pricing', ['2.50%']],
      ['/en/pricing', ['2.50%']],
      ['/', ['30%', 'US$2.97']],
      ['/en', ['30%', 'US$2.97']],
    ]) {
      const response = await visitor.goto(base + path, { waitUntil: 'networkidle' });
      assert.equal(response.status(), 200);
      if (path.endsWith('/pricing')) {
        await visitor.locator('[aria-controls="mk-table"]').click();
        assert.match(await visitor.locator('#estimate').innerText(), /2\.5%/);
      }
      const text = await visitor.locator('body').innerText();
      for (const value of values) assert.ok(text.includes(value), path + ' should display ' + value);
    }
    await visitor.close();
    assert.deepEqual(errors, []);
  } finally {
    const { revision, feeBps, referralBps } = await current();
    if (feeBps !== original.feeBps || referralBps !== original.referralBps) {
      const response = await page.request.post(endpoint, {
        maxRedirects: 0,
        headers: { origin: base },
        data: {
          confirm: true,
          revision,
          feeBps: original.feeBps,
          referralBps: original.referralBps,
        },
      });
      assert.equal(response.status(), 200, 'Could not restore local simulator rates');
      const restored = await current();
      assert.equal(restored.feeBps, original.feeBps);
      assert.equal(restored.referralBps, original.referralBps);
    }
  }
  await button('退出登录').click();
  await page.getByLabel('运营口令').waitFor();
  console.log('PASS operator rate preview, save, bilingual prices and referral rewards, restore');
} finally {
  await browser.close();
}
