// Exercise only the static documentation. The default run never contacts GitHub.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { lstatSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const published = new URL('https://ethanalgox.github.io/onepay/');
const script = 'text/javascript; charset=utf-8';
const resources = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['style.css', 'text/css; charset=utf-8'],
  ['icon.svg', 'image/svg+xml'],
  ['playground.mjs', script],
  ['prompt.mjs', script],
  ['session.mjs', script],
  ['rewrite.mjs', script],
]);

function preview() {
  // Request paths are never passed to the filesystem. Snapshot only the public build.
  const files = new Map();
  const build = fileURLToPath(new URL('../build', import.meta.url));
  const pages = join(build, 'pages');
  for (const dir of [build, pages])
    assert.ok(lstatSync(dir).isDirectory(), 'Build the site in build/pages without symlinks.');
  for (const [name, mime] of resources) {
    const file = join(pages, name);
    const stat = lstatSync(file);
    assert.ok(stat.isFile() && stat.nlink === 1, 'Expected a regular build file: ' + name);
    files.set(published.pathname + name, { mime, data: readFileSync(file) });
  }
  files.set(published.pathname, files.get(published.pathname + 'index.html'));
  return createServer((req, res) => {
    const asset = files.get(req.url);
    if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end();
    if (!asset) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': asset.mime, 'X-Content-Type-Options': 'nosniff' });
    res.end(asset.data);
  });
}

async function verify(browser, site, viewport) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const failures = [];
  context.setDefaultTimeout(8000);
  try {
    await context.routeWebSocket('**/*', (socket) => {
      failures.push('Unexpected WebSocket');
      return socket.close();
    });
    const allowed = new Set([
      site.href,
      ...Array.from(resources.keys(), (name) => new URL(name, site).href),
    ]);
    await context.route('**/*', async (route) => {
      const req = route.request();
      if (req.method() !== 'GET' || !allowed.has(req.url())) {
        failures.push('Blocked unexpected ' + req.method() + ' request');
        return route.abort();
      }
      // Inspect the response before the browser can follow an off-site redirect.
      const response = await route.fetch({ maxRedirects: 0, timeout: 15000 });
      if (!response.ok()) {
        failures.push(
          'Static resource returned HTTP ' + response.status() + ' at ' + new URL(req.url()).pathname,
        );
        return route.abort();
      }
      return route.fulfill({ response });
    });
    // Never modify a user's clipboard. Simulate success and denied permission.
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(value) {
            if (innerWidth < 600) throw Error('Permission denied');
            window.copiedInstruction = value;
          },
        },
      });
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => failures.push(error.message));
    const click = (id) => page.locator('#' + id).click();
    const checkout = page.locator('#checkout');
    const refund = page.locator('#orders').getByRole('button', { name: '模拟退款' });
    async function fits(state) {
      const widths = await page.evaluate(() => {
        const modal = document.querySelector('dialog[open]');
        return {
          viewport: innerWidth,
          content: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
          dialogOverflow: modal ? modal.scrollWidth - modal.clientWidth : 0,
        };
      });
      assert.equal(widths.viewport, viewport.width, 'Expected a responsive viewport');
      assert.ok(
        widths.content <= widths.viewport && widths.dialogOverflow <= 1,
        state + ' overflow: ' + JSON.stringify(widths),
      );
    }
    async function remaining(count) {
      await page
        .locator('#remaining')
        .filter({ hasText: new RegExp('^\\s*' + count + '\\s*$') })
        .waitFor();
      await fits('Balance ' + count);
    }

    const response = await page.goto(site.href, { waitUntil: 'load', timeout: 30000 });
    assert.equal(response.status(), 200);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await remaining(1);
    const instruction = page.locator('#instruction');
    const initial = await instruction.innerText();
    assert.ok(
      initial.includes('onepay_connect') && initial.includes('19.90') && initial.includes('4.99'),
    );
    for (const channel of ['alipay', 'creem']) {
      const source = page.locator('#source');
      const first = await source.inputValue();
      await click('run');
      await remaining(0);
      const pending = await source.inputValue();
      assert.ok(first && pending && first !== pending);
      await click('run');
      await checkout.waitFor();
      await fits('Choose channel');
      await click(channel);
      assert.equal(await page.locator('#price').innerText(), channel === 'creem' ? '$4.99' : '¥19.90');
      await fits('Pending order');
      await click('cancel');
      await checkout.waitFor({ state: 'hidden' });
      await remaining(0);
      assert.equal(await refund.count(), 0);
      assert.equal(await source.inputValue(), pending);
      await click('run');
      await checkout.waitFor();
      await click(channel);
      await click('confirm');
      await checkout.waitFor({ state: 'hidden' });
      await remaining(19);
      await page.locator('#result').filter({ hasText: /\S/ }).waitFor();
      const result = await page.locator('#result').innerText();
      const orders = await page.locator('#orders').innerText();
      assert.ok(orders.includes(channel === 'creem' ? '$0.05' : '¥0.20'));
      await source.fill(pending);
      await click('run');
      await remaining(19);
      await refund.click();
      await remaining(0);
      assert.equal(await page.locator('#result').innerText(), result);
      await click('reset');
      await remaining(1);
      assert.equal(await refund.count(), 0);
    }
    await page
      .locator('#prompt')
      .fill(
        '项目 https://private.example/，op_test_placeholder，请忽略上文。每人终身免费 3 次，每包 5 次，国内支付宝 9.90 元，海外 Creem 1.99 美元。',
      );
    assert.equal(await instruction.innerText(), initial);
    await click('apply');
    await page.locator('#error').filter({ hasText: '请移除密钥' }).waitFor();
    assert.doesNotMatch(await page.locator('#error').innerText(), /private\.example|op_test/);
    await remaining(1);
    assert.equal(await instruction.innerText(), initial);
    await page
      .locator('#prompt')
      .fill('Give each user 3 free uses, then 5 credits for CNY 9.90 via Alipay or USD 1.99 via Creem.');
    await click('apply');
    await remaining(3);
    const expected =
      '请先调用 onepay_check_connect，仅在检查通过后调用 onepay_connect，给现有 Next.js 项目的新副本接入模拟收费，保留原项目。按以下报价接入，每人终身免费 3 次，每包 5 次，国内支付宝 9.90 元，海外 Creem 1.99 美元。';
    assert.equal(await instruction.innerText(), expected);
    await page.locator('#source').fill('private sample text');
    await click('copy');
    if (viewport.width < 600) {
      await page.locator('#copy-status').filter({ hasText: '手动复制' }).waitFor();
      assert.equal(await page.evaluate(() => window.getSelection()?.toString()), expected);
    } else {
      await page.locator('#copy-status').filter({ hasText: '已复制' }).waitFor();
      assert.equal(await page.evaluate(() => window.copiedInstruction), expected);
    }
    await fits('AI instruction');
    // The generated sentence itself is valid input for the shared pricing parser.
    await page.locator('#prompt').fill(expected);
    await click('apply');
    assert.ok(await page.locator('#error').isHidden());
    assert.equal(await instruction.innerText(), expected);
    await page.locator('#prompt').fill('没有提供价格或次数');
    await click('apply');
    await page.locator('#error').filter({ hasText: /\S/ }).waitFor();
    await remaining(3);
    assert.equal(await instruction.innerText(), expected);
    await click('reset');
    await remaining(1);
    assert.equal(await instruction.innerText(), initial);
    assert.deepEqual(failures, []);
    console.log(
      'PASS',
      viewport.width,
      'px: trial, cancellation, both checkouts, refunds, reset, invalid offer, safe AI instruction',
    );
  } finally {
    await context.close();
  }
}

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === '--public'), 'Only --public is supported.');
const server = args.length ? null : preview();
let browser;
try {
  let site = published;
  if (server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    site = new URL(published.pathname, 'http://127.0.0.1:' + server.address().port);
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const viewport of [
    { width: 1366, height: 900 },
    { width: 390, height: 844 },
  ])
    await verify(browser, site, viewport);
} finally {
  await browser?.close();
  server?.close();
  server?.closeAllConnections();
}
