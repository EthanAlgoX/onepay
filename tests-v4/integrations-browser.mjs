// Read-only public guide. Never use the OS clipboard or execute a command.
import assert from 'node:assert/strict';
import { isPublicPreview, watchPreview } from './read-only-preview.mjs';
import { chromium } from 'playwright-core';

const base = process.argv[2];
const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(base);
assert.ok(local || isPublicPreview(base));
const capture = process.argv[3] === '--screenshots';
assert.ok(process.argv.length === 3 || (local && capture && process.argv.length === 4));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
try {
  const context = await browser.newContext({
    viewport: { width: 1380, height: 1100 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const verifyPreview = await watchPreview(page, base);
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
  const cli = 'https://onepay.runs-at.dev/cli.tgz';
  const setup = page.locator('.ai-install');
  const preview = page.locator('.ai-try');
  const extra = page.locator('.ai-extra');
  const installed = page.getByLabel('已安装 CLI');
  const folder = page.locator('.ai-folder code');
  const launch = 'cd copylab-onepay/paid && npm install && npm run dev';
  const command = (key) => 'npx ' + cli + ' init --client ' + key;
  assert.equal(await page.getByRole('button', { name: '我的项目', pressed: true }).count(), 1);
  assert.equal(await installed.isChecked(), false);
  assert.equal(await setup.locator('code').innerText(), command('cursor'));
  for (const phrase of [
    '可信项目的根目录',
    'Next.js',
    'TypeScript App Router',
    'Express 5',
    'Hono 4',
    'Node.js ESM',
    '静态 POST',
  ]) {
    assert.ok((await setup.innerText()).includes(phrase), phrase);
  }
  const prompt = await copy('复制指令');
  assert.match(prompt, /^请先调用 onepay_check_connect，预检通过后调用 onepay_connect/);
  assert.match(prompt, /终身免费 1 次，每包 20 次，国内支付宝 19\.90 元，海外 Creem 4\.99 美元/);
  assert.match(await page.locator('.ai-prompt').innerText(), /预检通过后.*onepay-connect.*授权/);
  await extra.locator('summary').click();
  assert.equal(await copy('复制安装命令'), 'npm install -g ' + cli);
  assert.equal(
    await extra.getByRole('link', { name: 'GitHub v2.1.0 发布包' }).getAttribute('href'),
    'https://github.com/EthanAlgoX/onepay/releases/tag/v2.1.0',
  );
  assert.match(await extra.innerText(), /不改动原项目.*全局配置/);
  assert.match(await extra.innerText(), /将需要保留的副本移到其他目录/);
  assert.doesNotMatch(await extra.innerText(), /--remove/);
  for (const [label, key, file, width] of [
    ['Cursor', 'cursor', '.cursor/mcp.json', 990],
    ['Claude Code', 'claude', '.mcp.json', 760],
    ['Codex CLI', 'codex', '.codex/config.toml', 390],
    ['Gemini CLI', 'gemini', '.gemini/settings.json', 320],
  ]) {
    await fits(width);
    await click(label);
    await extra.getByText(file, { exact: true }).waitFor();
    assert.equal(await folder.innerText(), '<项目名>-onepay/workspace');
    assert.ok((await extra.innerText()).includes('<项目名>-onepay-demo2'));
    assert.equal(await copy('复制接入命令'), command(key));
    assert.equal(await preview.locator('button').count(), 0);
    assert.ok((await preview.innerText()).includes('<项目名>-onepay/paid'));
    assert.match(await preview.innerText(), /自己的脚本.*端口/);
    assert.match(await preview.innerText(), /HTTP 402/);
    assert.doesNotMatch(await preview.innerText(), /npm install|3192/);
    await installed.check();
    assert.equal(await copy('复制接入命令'), 'onepay init --client ' + key);
    await fits(width);
    await click('示例项目');
    assert.match(await setup.innerText(), /空目录/);
    assert.equal(await folder.innerText(), 'copylab-onepay/workspace');
    assert.ok((await extra.innerText()).includes('copylab-onepay-demo2'));
    assert.equal(await copy('复制接入命令'), 'onepay init --client ' + key + ' --demo');
    await installed.uncheck();
    assert.equal(await copy('复制接入命令'), command(key) + ' --demo');
    assert.equal(await copy('复制启动命令'), launch);
    const instructions = await preview.innerText();
    for (const phrase of [
      '运行接入命令的目录',
      'http://127.0.0.1:3192/',
      '精简文案',
      '换个示例',
      '确认模拟支付',
      '剩余 19 次',
    ])
      assert.ok(instructions.includes(phrase), phrase);
    await fits(width);
    await click('我的项目');
  }
  await click('示例项目');
  await page.evaluate(() => {
    window.blockCopy = true;
  });
  await click('复制接入命令');
  await setup.getByText('请手动复制', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), command('gemini') + ' --demo');
  await click('复制启动命令');
  await preview.getByText('请手动复制', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => getSelection().toString()), launch);
  await click('我的项目');
  for (const id of ['codex', 'gemini', 'claude', 'cursor', 'unrecognized']) {
    await page.goto(base + '/integrations#' + id);
    await setup.getByText(command(id === 'unrecognized' ? 'cursor' : id), { exact: true }).waitFor();
    assert.equal(await folder.innerText(), '<项目名>-onepay/workspace');
  }
  verifyPreview();
  console.log(
    'PASS 4 clients, 16 init commands, CopyLab launch, preflight, pricing, installation, cleanup, clipboard fallback, mobile and desktop, no writes',
  );
} finally {
  await browser.close();
}
