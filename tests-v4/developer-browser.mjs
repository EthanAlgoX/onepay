// Explicit opt-in for your hosted test site. Uses a new synthetic merchant and
// a single test project. No checkout links, real payment calls or stored secrets.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { randomBytes } from 'node:crypto';
const base = process.argv[2],
  url = new URL(base);
const local = url.hostname === '127.0.0.1' && url.protocol === 'http:';
assert.ok(
  base === url.origin &&
    (local || (url.protocol === 'https:' && process.argv.includes('--hosted-test'))),
);
const health = await fetch(base + '/healthz', { redirect: 'error' }).then((r) => r.json());
assert.ok(health.ok && health.mode === 'test' && health.planMode === 'mock');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
let stage = 'setup';
try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 960 },
    serviceWorkers: 'block',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(22000);
  let requests = 0;
  const errors = [];
  // Exercise the copy buttons without sending configuration to the OS clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          window.lastConfig = value;
        },
      },
    });
  });
  page.on('pageerror', () => errors.push('browser error'));
  await ctx.route('**/*', (route) => {
    const r = route.request(),
      u = new URL(r.url());
    if (u.origin !== base || u.pathname.startsWith('/checkout/') || u.pathname.startsWith('/v1/'))
      return route.abort();
    if (u.pathname.endsWith('/explore')) requests++;
    return route.continue();
  });
  const show = (name) => page.getByText(name, { exact: true }).first().waitFor();
  const click = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).click();
  const fits = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const width = async (w) => {
    await page.setViewportSize({ width: w, height: 960 });
    await fits();
  };
  const sample = async (name) => {
    await fits();
    const text = await page.locator('body').innerText();
    assert.ok(
      !/op_(?:test|service|admin|ops|recovery)_[a-z0-9]{20,}|creem_test_|@example\.test|\/checkout\/prj_/i.test(
        text,
      ),
    );
    if (local && process.argv.includes('--screenshots')) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: 'docs/images/' + name + '.png', fullPage: true });
    }
  };
  stage = 'email signup';
  await page.goto(base + '/signup', { waitUntil: 'networkidle' });
  const email = 'developer-' + randomBytes(14).toString('hex') + '@example.test';
  const password = randomBytes(24).toString('hex');
  async function credentials() {
    await page.locator('[name=email]').fill(email);
    await page.locator('[name=password]').fill(password);
  }
  await credentials();
  await click('注册并进入工作台');
  await page.waitForURL(base + '/merchant');
  stage = 'create test project';
  await page.getByLabel('项目名').fill('CopyLab');
  await page
    .getByLabel('收费指令')
    .fill('每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元');
  await click('创建项目');
  await click('已保存，隐藏密钥');
  const pid = await page.getByLabel('切换项目').inputValue();
  assert.ok(/^prj_[a-f0-9]{32}$/.test(pid));
  const snapshot = async () => {
    const r = await page.request.get(base + '/console/projects/' + pid, { maxRedirects: 0 });
    assert.ok(r.ok());
    return (await r.json()).data;
  };
  const before = await snapshot();
  const prompt = await page.locator('.agent .instruction').innerText();
  assert.ok(
    prompt.includes('onepay_check_connect') &&
      prompt.includes('onepay_connect') &&
      !prompt.includes(pid),
  );
  await page.getByRole('link', { name: '接入向导与 API 调试' }).click();
  await page.waitForURL(base + '/developer?project=' + pid);
  stage = 'Alipay isolated exercise';
  await show('模拟购买 1 个次数包');
  await fits();
  await click('运行演练');
  await show('演练通过');
  await show('剩余 19 次');
  assert.equal(await page.locator('.dc-steps button').count(), 7);
  assert.ok((await page.locator('.dc-code pre').innerText()).includes('"alipay": 19'));
  await click(/尝试预留/);
  await show('402');
  assert.ok((await page.locator('.dc-code pre').innerText()).includes('insufficient_credits'));
  await click(/创建订单/);
  await click('请求');
  assert.ok((await page.locator('.dc-code pre').innerText()).includes('Idempotency-Key'));
  await click(/重复请求/);
  assert.ok((await page.locator('.dc-code pre').innerText()).includes('committed'));
  stage = 'Creem isolated exercise';
  await click(/^Creem/);
  assert.equal(await page.locator('.dc-inspect').count(), 0);
  await click('运行演练');
  await show('演练通过');
  assert.ok((await page.locator('.dc-code pre').innerText()).includes('"creem": 19'));
  await sample('developer-flow');
  await width(390);
  await sample('developer-mobile');
  await width(320);
  await click(/创建订单/);
  await fits();
  assert.ok(!(await page.locator('.dc-code pre').innerText()).includes('checkoutUrl'));
  stage = 'query';
  await click('调试 API');
  await click('发送请求');
  await show('查询成功');
  assert.ok((await page.locator('.dc-code pre').innerText()).includes(pid));
  const select = page.getByLabel('选择接口');
  await select.selectOption('balance');
  await click('发送请求');
  await show('查询成功');
  assert.ok((await page.locator('.dc-code pre').innerText()).includes('"available": 1'));
  await page.locator('[name=customer]').fill('not a valid ID');
  assert.ok(await page.getByRole('button', { name: '发送请求' }).isDisabled());
  await fits();
  await select.selectOption('orders');
  await page.locator('[name=limit]').fill('11');
  assert.ok(await page.getByRole('button', { name: '发送请求' }).isDisabled());
  await page.locator('[name=limit]').fill('3');
  await click('发送请求');
  await show('查询成功');
  assert.equal(JSON.parse(await page.locator('.dc-code pre').innerText()).data.items.length, 0);
  assert.equal(requests, 5);
  await fits();
  stage = 'assistant config and server examples';
  await click('选择接入方式');
  assert.equal(await page.locator('.dc-instruction p').innerText(), prompt);
  await page.locator('.dc-recipe summary').click();
  const config = page.locator('.dc-recipe details pre');
  const env = JSON.parse(await config.innerText()).mcpServers['onepay-connect'].env;
  assert.ok(
    env.ONEPAY_CONNECT_PROJECT_ID === pid && env.ONEPAY_CLOUD_URL === base && !env.ONEPAY_CLOUD_KEY,
  );
  await page.getByLabel('新副本目录').fill('/path/to/app/subdir');
  await page.locator('.dc-recipe [role=alert]').waitFor();
  assert.equal(await config.count(), 0);
  await page.getByLabel('新副本目录').fill('/path/to/app-new');
  await config.waitFor();
  stage = 'project routes across four MCP clients';
  const endpoint = page.getByLabel('收费接口（选填）');
  for (const bad of [
    '/api/data?debug=1',
    '/api/users/[id]',
    '/api/x && echo bad',
    '/api/' + 'x'.repeat(40),
  ]) {
    await endpoint.fill(bad);
    await page.getByRole('alert').waitFor();
    assert.equal(await config.count(), 0);
    assert.ok(await page.locator('.dc-instruction .dc-copy').isDisabled());
  }
  await endpoint.fill('/api/tasks/rewrite');
  assert.ok(await page.locator('.dc-instruction .dc-copy').isEnabled());
  for (const [name, file, w] of [
    ['Cursor', '.cursor/mcp.json', 1100],
    ['Claude Code', '.mcp.json', 900],
    ['Gemini CLI', '.gemini/settings.json', 390],
    ['Codex CLI', '.codex/config.toml', 320],
  ]) {
    await click(name);
    await width(w);
    await show(file);
    const value = await config.innerText();
    assert.ok(!value.includes('ONEPAY_CLOUD_KEY') && !value.includes('op_test_'));
    if (name === 'Codex CLI') {
      assert.ok(
        value.startsWith('[mcp_servers.onepay-connect]') &&
          value.includes('[mcp_servers.onepay-connect.env]'),
      );
      assert.ok(value.includes('ONEPAY_CONNECT_ROUTE = "/api/tasks/rewrite"') && value.includes(pid));
    } else {
      const server = JSON.parse(value).mcpServers['onepay-connect'];
      assert.equal(server.type, name === 'Claude Code' ? 'stdio' : undefined);
      assert.deepEqual(server.env, {
        ...env,
        ONEPAY_CONNECT_OUT: '/path/to/app-new',
        ONEPAY_CONNECT_ROUTE: '/api/tasks/rewrite',
      });
    }
    await page.locator('.dc-recipe details .dc-copy').click();
    assert.equal(await page.evaluate(() => window.lastConfig), value);
    assert.equal(await page.locator('.dc-instruction p').innerText(), prompt);
    await fits();
  }
  stage = 'CLI preflight and route validation';
  await click('命令行');
  const snippets = page.locator('.dc-recipe pre');
  assert.equal(await snippets.count(), 2);
  for (const cmd of await snippets.allTextContents())
    assert.ok(cmd.includes('--route /api/tasks/rewrite --cloud'));
  await endpoint.fill('/api/test; echo x');
  await page.getByRole('alert').waitFor();
  assert.equal(await snippets.count(), 0);
  await endpoint.fill('');
  await fits();
  assert.ok((await page.locator('.dc-recipe').innerText()).includes('--cloud --check'));
  await click('Node.js SDK');
  await fits();
  assert.ok((await page.locator('.dc-recipe').innerText()).includes(pid));
  stage = 'Python SDK and VS Code';
  await click('Python SDK');
  await show('用 Python 查询余额和用量');
  const python = await page.locator('.dc-recipe').innerText();
  assert.ok(
    python.includes(pid) && python.includes('client.usage()') && python.includes('client.balance('),
  );
  await fits();
  await click('VS Code');
  await show('绑定云端测试项目');
  assert.deepEqual(await page.locator('.dc-setup pre').allTextContents(), [base, pid]);
  const quote = await page.locator('.dc-instruction p').innerText();
  assert.ok(prompt.endsWith(quote) && !quote.includes(pid));
  assert.equal(await page.locator('.dc-connect input').count(), 0);
  await fits();
  await width(1100);
  await click('Python SDK');
  await sample('developer-python');
  await click('AI 助手');
  stage = 'ledger invariance';
  assert.deepEqual(before, await snapshot());
  assert.equal(errors.length, 0);
  await page.getByRole('link', { name: '返回工作台' }).click();
  await show('经营概览');
  assert.ok((await page.getByLabel('切换项目').inputValue()) === pid);
  stage = 'pause test project and sign out';
  const paused = await page.request.post(base + '/console/projects/' + pid + '/status', {
    headers: { origin: base },
    data: { enabled: false },
  });
  assert.ok(paused.ok());
  await click('退出登录');
  await page.waitForURL(base + '/login');
  assert.equal((await page.request.get(base + '/console/projects')).status(), 401);
  stage = 'direct login to guide and paused project';
  await page.goto(base + '/developer', { waitUntil: 'networkidle' });
  await page.waitForURL(base + '/login?next=developer');
  await credentials();
  await click('邮箱登录');
  await page.waitForURL(base + '/developer');
  await show('模拟购买 1 个次数包');
  assert.ok(await page.getByRole('button', { name: '运行演练' }).isDisabled());
  await page.goto(base + '/developer?project=prj_' + randomBytes(16).toString('hex'));
  await show('该项目不可用，请从列表选择自己的项目。');
  assert.equal(await page.locator('.dc-controls').count(), 0);
  await page.getByLabel('切换项目').selectOption(pid);
  await show('模拟购买 1 个次数包');
  const logout = await page.request.post(base + '/account/logout', {
    headers: { origin: base },
    data: {},
  });
  assert.ok(logout.ok());
  assert.equal((await page.request.get(base + '/console/projects')).status(), 401);
  console.log(
    'PASS developer guide, both isolated flows, 3 read-only queries, Node, Python, VS Code, project-bound MCP configuration, unchanged ledger, signed out',
  );
} catch (e) {
  console.error(
    'Browser check failed at',
    stage,
    e.name,
    e.stack?.match(/developer-browser\.mjs:(\d+)/)?.[1] || '',
  );
  process.exitCode = 1;
} finally {
  await browser.close();
}
