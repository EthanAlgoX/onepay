// Run only a trusted local CLI against a fresh demo. Never execute clipboard or page contents.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { isPublicPreview, watchPreview } from './read-only-preview.mjs';

const [base, ...flags] = process.argv.slice(2);
const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(base);
assert.ok(local || isPublicPreview(base));
assert.ok(flags.every((f) => local && ['--screenshots', '--static'].includes(f)));
const slash = flags.includes('--static') ? '/' : '';
const zh = '每人终身免费 3 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const en = 'Give each user 3 free uses, then 20 credits for CNY 19.90 via Alipay or USD 4.99 via Creem.';
const folder = mkdtempSync(join(tmpdir(), 'onepay-start-'));
const run = (...args) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [resolve('build/cli/bin/onepay.mjs'), 'integrate', '--demo', '--prompt', zh, '--json', ...args],
      { cwd: folder, encoding: 'utf8', env: { PATH: process.env.PATH } },
    ),
  );
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    viewport: { width: 1360, height: 1050 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const verify = await watchPreview(page, base);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          if (window.deny) throw Error();
          window.copy = text;
        },
      },
    }),
  );
  const button = (name) => page.getByRole('button', { name, exact: true });
  const command = page.locator('.qs-terminal code'),
    status = page.getByRole('status').filter({ hasText: /./ });
  const receipt = page.locator('#qs-result');
  const submit = async (report, message) => {
    await receipt.fill(JSON.stringify(report));
    await page.locator('.qs-feedback p').filter({ hasText: message }).waitFor();
  };
  const preview = run('--check'),
    generated = run(),
    verified = run('--verify');
  assert.ok(!preview.written && generated.written && !verified.written);
  for (const english of [false, true]) {
    const url = base + (english ? '/en/start' : '/start') + slash;
    await page.goto(url, { waitUntil: 'networkidle' });
    assert.equal(await page.title(), english ? 'Quick start · OnePay' : '一句话接入 · OnePay');
    assert.equal(
      await page.locator('.mk-bar a[href="' + (english ? '/start' : '/en/start') + slash + '"]').count(),
      1,
    );
    const quote = english ? en : zh;
    const expected =
      'npx https://onepay.runs-at.dev/cli.tgz integrate --demo --prompt "' + quote + '" --json';
    assert.equal(await command.textContent(), expected);
    if (flags.includes('--screenshots'))
      await page.locator('.qs').screenshot({
        path: 'docs/images/quick-start' + (english ? '.en' : '') + '.png',
        animations: 'disabled',
      });
    await button(english ? 'Copy command' : '复制命令').click();
    await button(english ? 'Copied' : '已复制').waitFor();
    assert.equal(await page.evaluate(() => window.copy), expected);
    await submit(preview, english ? 'This is a preflight' : '只是预检');
    await submit(generated, english ? 'both simulations passed' : '双渠道模拟均通过');
    await page.locator('#qs-action').selectOption('verify');
    assert.match(await command.textContent(), /--verify --json$/);
    await submit(generated, english ? 'does not match' : '操作不一致');
    await submit(verified, english ? 'both simulations passed' : '双渠道模拟均通过');
    await page.locator('#qs-action').selectOption('check');
    await submit(preview, english ? 'Preflight matches' : '预检结果匹配');
    await button(english ? 'Images' : '图片生成').click();
    await status.filter({ hasText: english ? 'Pricing differs' : '定价与上方不一致' }).waitFor();
    await button(english ? 'My project' : '我的项目').click();
    await page.locator('#qs-route').fill('/api/rewrite&&echo');
    await page.locator('.qs-issue').waitFor();
    assert.equal(await command.count(), 0);
    await page.locator('#qs-route').fill('/api/rewrite');
    await page.locator('#qs-name').fill('demo2');
    assert.match(await command.textContent(), /integrate --route \/api\/rewrite --name demo2 --prompt/);
    await page.evaluate(() => (window.deny = true));
    await button(english ? 'Copy command' : '复制命令').click();
    await button(english ? 'Copy manually' : '请手动复制').waitFor();
    await page.evaluate(() => (window.deny = false));
    for (const width of [320, 390, 768, 1024, 1360]) {
      await page.setViewportSize({ width, height: width === 1360 ? 1050 : 820 });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'overflow at ' + width,
      );
    }
    await page.locator('#qs-text').fill(quote + ' token=example');
    await page.locator('.qs-issue').waitFor();
    assert.equal(await command.count(), 0);
    await page.locator('#qs-text').fill('订阅');
    assert.equal(await command.count(), 0);
    assert.equal(page.url(), url);
    verify();
  }
  console.log(
    'PASS quick start, bilingual commands, real local demo receipts, clipboard fallback, mobile and desktop, no writes',
  );
} finally {
  rmSync(folder, { recursive: true, force: true });
  await browser.close();
}
