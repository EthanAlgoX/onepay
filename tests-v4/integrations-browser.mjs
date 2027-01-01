// Read-only public guide. Never use the OS clipboard or execute a command.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = process.argv[2];
const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(base);
assert.ok(local || base === 'https://onepay-beta.firmsaffron7.chatgpt.site');
const capture = process.argv[3] === '--screenshots';
assert.ok(process.argv.length === 3 || (local && capture && process.argv.length === 4));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({
    viewport: { width: 1380, height: 1100 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [],
    writes = [];
  page.on('pageerror', (e) => errors.push(e.name));
  page.setDefaultTimeout(15000);
  await context.route('**/*', (route) => {
    const r = route.request();
    if (r.method() !== 'GET') writes.push(r.method());
    return r.method() === 'GET' && new URL(r.url()).origin === base ? route.continue() : route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          if (window.blockCopy) throw new Error('Clipboard denied');
          window.lastCopy = text;
        },
      },
    });
  });
  await page.goto(base + '/integrations', { waitUntil: 'networkidle' });
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const copy = async (name) => {
    await page.evaluate(() => {
      window.lastCopy = '';
    });
    await click(name);
    await page.waitForFunction(() => !!window.lastCopy);
    return page.evaluate(() => window.lastCopy);
  };
  const fits = async (width) => {
    await page.setViewportSize({ width, height: 1100 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow at ' + width,
    );
  };
  await page.getByRole('heading', { level: 1 }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/integrations');
  for (const target of ['/', '/pricing', '/developer', '/demo'])
    assert.ok(await page.locator('a[href="' + target + '"]').count());
  await fits(1380);
  if (capture)
    await page
      .locator('.ai-tools')
      .screenshot({ path: 'docs/images/ai-integrations.png', animations: 'disabled' });
  assert.equal(
    await copy('复制接入命令'),
    'npm ci && npm --prefix packages/mcp ci --ignore-scripts && npm run ai -- cursor',
  );
  assert.match(await copy('复制指令'), /^请先调用 onepay_check_connect，预检通过后调用 onepay_connect/);
  await page.getByLabel('首次安装依赖').uncheck();
  await click('我的项目');
  await page.locator('.ai-extra summary').click();
  for (const [label, key, file, width] of [
    ['Cursor', 'cursor', '.cursor/mcp.json', 990],
    ['Claude Code', 'claude', '.mcp.json', 760],
    ['Codex CLI', 'codex', '.codex/config.toml', 390],
    ['Gemini CLI', 'gemini', '.gemini/settings.json', 320],
  ]) {
    await fits(width);
    await click(label);
    await page.getByText(file, { exact: true }).waitFor();
    assert.equal(await page.locator('.ai-folder code').innerText(), 'build/onepay-' + key);
    assert.equal(await copy('复制接入命令'), 'npm run ai -- ' + key + ' --ask');
    assert.equal(await copy('复制移除命令'), 'npm run ai -- ' + key + ' --remove');
    await fits(width);
  }
  await click('示例项目');
  await page.evaluate(() => {
    window.blockCopy = true;
  });
  await click('复制接入命令');
  await page.getByText('请手动复制', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), 'npm run ai -- gemini');
  for (const id of ['codex', 'gemini', 'claude', 'cursor', 'unrecognized']) {
    await page.goto(base + '/integrations#' + id);
    await page
      .getByText('build/onepay-' + (id === 'unrecognized' ? 'cursor' : id), { exact: true })
      .waitFor();
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(writes, []);
  console.log(
    'PASS 4 client commands, project and dependency choices, prompt, removal, clipboard fallback, mobile and desktop, no writes',
  );
} finally {
  await browser.close();
}
