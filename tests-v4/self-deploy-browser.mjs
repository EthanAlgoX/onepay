// No shell commands, network writes, local network probes or DNS lookups from the UI.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isPublicPreview, watchPreview } from './read-only-preview.mjs';

const [base, flag, ...extra] = process.argv.slice(2);
const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(base);
assert.ok((local || isPublicPreview(base)) && new URL(base).origin === base && !extra.length);
assert.ok(!flag || (local && flag === '--screenshots'));
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
try {
  const page = await browser.newPage({
    viewport: { width: 1300, height: 980 },
    serviceWorkers: 'block',
  });
  const verify = await watchPreview(page, base);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value) {
          if (window.blocked) throw Error();
          window.copied = value;
        },
      },
    }),
  );
  await page.goto(base + '/deploy', { waitUntil: 'networkidle' });
  const command = page.locator('.sd-command code').first();
  const click = (name) => page.getByRole('button', { name }).click();
  const fit = async (width) => {
    await page.setViewportSize({ width, height: 980 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'Deployment overflow ' + width,
    );
  };
  assert.equal(await command.textContent(), 'npm run deploy:self -- serve --port 8787');
  await click('复制启动服务');
  assert.equal(await page.evaluate(() => window.copied), await command.textContent());
  for (const port of ['0', '65536', '8080; echo hi']) {
    await page.getByLabel('本机端口').fill(port);
    assert.equal(await command.count(), 0);
  }
  await page.getByLabel('本机端口').fill('18888');
  await click(/Docker 部署/);
  assert.equal(await command.textContent(), 'npm run deploy:self -- up --port 18888');
  for (const w of [320, 390, 768, 856, 1300]) await fit(w);
  if (flag)
    await page
      .locator('.sd-box')
      .screenshot({ path: 'docs/images/self-deploy.png', animations: 'disabled' });
  await click(/独立域名/);
  for (const invalid of [
    'https://billing.example.org',
    'billing.example.org;pwd',
    'localhost',
    'onepay.test',
  ]) {
    await page.getByLabel('已解析的自有域名').fill(invalid);
    assert.equal(await command.count(), 0);
  }
  await page.getByLabel('已解析的自有域名').fill('billing.example.org');
  assert.equal(await command.textContent(), 'npm run deploy:self -- up --domain billing.example.org');
  const publish = page.getByRole('button', { name: '复制发布网关' });
  assert.equal(await publish.count(), 0);
  await page.getByRole('checkbox').check();
  await page.evaluate(() => (window.blocked = true));
  await click('复制发布网关');
  assert.equal(
    await page.evaluate(() => getSelection().toString()),
    'npm run deploy:self -- publish --domain billing.example.org',
  );
  await fit(320);
  await page.getByLabel('已解析的自有域名').fill('other.example.org');
  assert.equal(await publish.count(), 0);
  assert.doesNotMatch(await page.locator('.sd main').innerText(), /op_(test|ops|live)_/);
  verify();
  console.log(
    'PASS deployment profiles, validation, explicit publication, clipboard fallback, 320–1300px',
  );
} finally {
  await browser.close();
}
