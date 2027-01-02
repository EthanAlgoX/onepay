// Run in the source checkout, never against a deployed merchant. A local shop
// renders the real components and a second loopback origin serves OnePay.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { merchantLinks, payLink } from '../../../cloud/edge/links.mjs';

const { chromium } = createRequire(new URL('../../../tests-v4/package.json', import.meta.url))(
  'playwright-core',
);
const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../../../cloud/edge/schema.sql', import.meta.url), 'utf8'));
const id = 'prj_' + 'b'.repeat(32);
const offer = { free: 1, pack: 20, cny: 1990, usd: 499 };
sql
  .prepare('INSERT INTO projects (id,owner,name,offer,auth,created) VALUES (?,?,?,?,?,?)')
  .run(id, 'local', 'CopyLab', JSON.stringify(offer), 'unused', Date.now());
const orders = () => JSON.parse(sql.prepare('SELECT state FROM projects').get().state).orders;
const db = {
  prepare(query) {
    const statement = sql.prepare(query);
    return {
      bind: (...args) => ({
        first: () => statement.get(...args),
        run: () => ({ meta: statement.run(...args) }),
      }),
    };
  },
};
const listeners = [];
async function listen(host, handler) {
  const server = createServer(async (req, res) => {
    if (req.headers.host !== host + ':' + server.address().port) return res.writeHead(404).end();
    try {
      await handler(req, res);
    } catch {
      res.writeHead(500).end();
    }
  });
  listeners.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://' + host + ':' + server.address().port;
}
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const origin = await listen('127.0.0.1', async (req, res) => {
    if (!/^\/(embed|pay)\//.test(req.url)) return res.writeHead(404).end();
    const url = new URL(origin + req.url);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const reply = await payLink(request, db, url, new Headers({ 'cache-control': 'no-store' }));
    res.writeHead(reply.status, Object.fromEntries(reply.headers)).end(await reply.text());
  });
  const { links } = await merchantLinks(db, origin, 'local', id, {
    action: 'link',
    limit: 2,
    days: 1,
    revision: 0,
  });
  await merchantLinks(db, origin, 'local', id, {
    action: 'coupon',
    code: 'WELCOME20',
    percentOff: 20,
    limit: 2,
    days: 1,
    revision: 1,
  });
  const props = JSON.stringify({ origin, link: links[0].url });
  let bundle;
  const shop = await listen('localhost', (req, res) => {
    if (req.url === '/bundle.js')
      return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle);
    res
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end(
        '<!doctype html><meta name="viewport" content="width=device-width"><main></main><script src="/bundle.js"></script>',
      );
  });
  for (const [framework, width, channel, amount] of [
    ['react', 390, 'creem', 399],
    ['vue', 1200, 'alipay', 1592],
  ]) {
    const run =
      framework === 'react'
        ? "import {createElement} from 'react';import {createRoot} from 'react-dom/client';createRoot(container).render(createElement(OnePayCheckout,props))"
        : "import {h,createApp} from 'vue';createApp({render:()=>h(OnePayCheckout,props)}).mount(container)";
    const built = await build({
      stdin: {
        contents:
          "import {OnePayCheckout} from '@onepay-dev/checkout/" +
          framework +
          "';const props=" +
          props +
          ";const container=document.querySelector('main');" +
          run,
        resolveDir: process.cwd(),
      },
      define: { 'process.env.NODE_ENV': '"production"' },
      bundle: true,
      write: false,
    });
    bundle = built.outputFiles[0].contents;
    const ctx = await browser.newContext({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    ctx.setDefaultTimeout(12000);
    const errors = [];
    ctx.on('page', (p) => p.on('pageerror', (error) => errors.push(error.name)));
    await ctx.route('**/*', (route) => {
      const target = new URL(route.request().url()).origin;
      if (target === shop || target === origin) return route.continue();
      errors.push('off site');
      return route.abort();
    });
    const page = await ctx.newPage();
    const before = orders().length;
    await page.goto(shop + '/', { waitUntil: 'networkidle' });
    const frame = page.frameLocator('iframe');
    await frame.getByRole('heading', { name: '选择模拟支付渠道' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.locator('iframe').getAttribute('referrerpolicy'), 'no-referrer');
    await frame.locator('input[value="' + channel + '"]').check();
    await frame.getByLabel(/优惠码/).fill('WELCOME20');
    await frame.getByRole('button', { name: '预览实付金额' }).click();
    const [pay] = await Promise.all([
      page.waitForEvent('popup'),
      frame.getByRole('link', { name: /前往 OnePay/ }).click(),
    ]);
    const confirm = pay.getByRole('button', { name: '确认模拟支付' });
    await confirm.waitFor();
    assert.ok(pay.url().startsWith(origin + '/pay/'));
    assert.ok(await pay.evaluate(() => window.opener === null));
    assert.equal(orders().length, before);
    await confirm.click();
    await pay.getByRole('heading', { name: '模拟支付成功' }).waitFor();
    assert.equal(orders().length, before + 1);
    const row = orders().at(-1);
    assert.deepEqual([row.channel, row.amount, row.status], [channel, amount, 'paid']);
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log(
      'PASS ' +
        framework +
        ' in Chrome, cross-site iframe, discounted ' +
        channel +
        ' preview and mock confirmation',
    );
  }
} finally {
  await browser.close();
  for (const server of listeners) server.close();
  sql.close();
}
