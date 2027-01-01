import test from 'node:test';
import assert from 'node:assert/strict';
import { authPage, dashboardPage } from './portal-pages.mjs';

const plan = { tier: 'free', limit: 1, amount: 990, mode: 'mock' };
const origin = 'https://billing.example.test';
const csrf = 'sample-token';
const user = { username: 'tester', projects: [], selected: null, plan, csrf, origin };
const project = {
  id: 'prj_demo',
  name: 'CopyLab',
  offer: { free: 1, pack: 20, cny: 1990, usd: 499 },
  feeBps: 100,
  channels: ['alipay', 'creem'],
  enabled: true,
  mode: 'test',
};
const totals = {
  CNY: { count: 1, amount: 1990, fee: 20, net: 1970 },
  USD: { count: 1, amount: 499, fee: 5, net: 494 },
};
const order = {
  id: 'ord_demo',
  createdAt: '2027-01-20T11:23:59.000Z',
  channel: 'alipay',
  currency: 'CNY',
  amount: 1990,
  remaining: 19,
  status: 'paid',
  customerId: 'sensitive-buyer',
  checkoutUrl: 'https://private.invalid/checkout/link',
};
const account = { ...user, selected: project, projects: [project], orders: [order], totals };

test('portal auth uses native forms and respects registration settings', () => {
  const signup = authPage({ signup: true, registration: true });
  assert.match(signup, /action="\/portal\/signup"/);
  assert.match(signup, /name="username".*minlength="3" maxlength="40"/);
  assert.match(signup, /type="password".*minlength="12" maxlength="128".*autocomplete="new-password"/);
  for (const create of [true, false]) {
    const login = authPage({ signup: create, registration: false });
    assert.doesNotMatch(login, /\/portal\/signup|new-password/);
    assert.match(login, /action="\/portal\/login"/);
    assert.match(login, /autocomplete="current-password"/);
  }
});

test('all dashboard forms carry CSRF, project creation honors quota and keys only appear on issuance', () => {
  const empty = dashboardPage(user);
  const issued = dashboardPage({ ...account, apiKey: 'only-shown-once' });
  const overview = dashboardPage(account);
  const upgraded = dashboardPage({ ...account, plan: { ...plan, tier: 'pro', limit: 10 } });
  assert.match(empty, /name="prompt".*免费 1 次.*每包 20 次/);
  assert.match(empty, /action="\/portal\/projects"/);
  assert.match(
    issued,
    /ONEPAY_CLOUD_URL=https:\/\/billing.example.test\nONEPAY_CLOUD_KEY=only-shown-once/,
  );
  assert.equal(issued.split('only-shown-once').length, 2);
  assert.doesNotMatch(overview, /ONEPAY_CLOUD_KEY|only-shown-once|action="\/portal\/projects"/);
  assert.match(upgraded, /action="\/portal\/projects"/);
  assert.doesNotMatch(upgraded, /action="\/portal\/upgrade"/);
  for (const html of [empty, issued, overview, upgraded]) {
    const forms = html.match(/<form\b.*?<\/form>/gs) ?? [];
    assert.ok(forms.length >= 3);
    for (const form of forms) {
      assert.match(form, /method="post" action="\/portal\//);
      assert.match(form, /name="csrf" value="sample-token"/);
      assert.doesNotMatch(form, /only-shown-once/);
    }
    assert.doesNotMatch(html, /<script\b|@import|<link\b|src=|sensitive-buyer|private.invalid/);
  }
});

test('dashboard reports fee estimates separately and disables simulated payment while paused', () => {
  const html = dashboardPage(account);
  for (const value of ['¥19.90', '¥0.20', '¥19.70', '$4.99', '$0.05', '$4.94', '余 19 次', '已支付'])
    assert.ok(html.includes(value), value);
  assert.match(html, /name="enabled" value="false"/);
  assert.match(html, /name="password" type="password"/);
  assert.match(html, /href="\/portal\/projects\/prj_demo\/export.csv"/);
  assert.match(html, /action="\/portal\/projects\/prj_demo\/demo".*target="_blank"/);
  assert.match(html, /name="channel" value="alipay"/);
  assert.match(html, /name="channel" value="creem"/);
  const paused = dashboardPage({ ...account, selected: { ...project, enabled: false } });
  assert.match(paused, /name="enabled" value="true"/);
  assert.doesNotMatch(paused, /name="channel"|\/prj_demo\/demo/);
});

test('plan upgrade is distinct from test project checkout and pending payments can be checked', () => {
  const render = (mode, url) =>
    dashboardPage({
      ...account,
      plan: { ...plan, mode, pending: { id: 'pro_5', url } },
    });
  const mock = render('mock', origin + '/portal/purchases/pro_5');
  assert.match(mock, /href="https:\/\/billing.example.test\/portal\/purchases\/pro_5"/);
  assert.match(mock, /仅模拟升级/);
  const live = render('live', 'https://www.creem.io/checkout/pro/ch_5');
  assert.match(live, /真实扣款/);
  assert.match(live, /Pro · \$9.90/);
  assert.match(live, /href="https:\/\/www.creem.io\/checkout\/pro\/ch_5"/);
  const hosted = 'https://checkout.creem.io/ch_5';
  assert.ok(render('live', hosted).includes(hosted));
  assert.ok(!render('test', hosted).includes(hosted));
  assert.ok(!render('live', hosted + '?redirect=foo').includes(hosted));
  assert.ok(!render('test', 'https://creem.io/checkout/pro/ch_5').includes('href="https://creem.io/'));
  const sandbox = render('test', 'https://creem.io/test/checkout/pro/ch_5');
  assert.match(sandbox, /Creem 测试卡/);
  for (const html of [
    mock,
    live,
    sandbox,
    render('test', 'javascript:pay()'),
    render('mock', 'https://evil.invalid/portal/purchases/pro_5'),
  ]) {
    assert.match(html, /action="\/portal\/purchases\/pro_5\/sync"/);
    assert.doesNotMatch(html, /\/portal\/upgrade|javascript:|evil.invalid/);
  }
});

test('untrusted portal fields are escaped and cannot introduce markup', () => {
  const injection = '"><img src=x onerror=bad()> & <script>alert(1)</script>';
  const selected = { ...project, name: injection, id: injection };
  const view = {
    ...account,
    username: injection,
    selected,
    projects: [selected],
    apiKey: injection,
    csrf: injection,
    orders: [{ ...order, id: injection, createdAt: injection, status: '__proto__' }],
    notice: injection,
  };
  for (const html of [dashboardPage(view), authPage({ error: injection })]) {
    assert.match(html, /&lt;img src=x onerror=bad\(\)&gt; &amp; &lt;script&gt;/);
    assert.doesNotMatch(html, /<img|<script/);
  }
});

const examplePurchase = {
  id: 'pro_' + '1'.repeat(32),
  status: 'pending',
  amount: 990,
  createdAt: '2027-01-02T11:18:32.000Z',
  lastCheckedAt: null,
  checkFailed: false,
};
const showPlan = (settings) => dashboardPage({ ...user, plan: { ...plan, ...settings } });
const pending = { id: examplePurchase.id, url: 'https://creem.io/test/checkout/product/checkout' };
const syncCount = (html) => (html.match(/action="\/portal\/purchases\/[^"]+\/sync"/g) ?? []).length;

test('plan history stays hidden until an order exists and only displays the latest five receipts', () => {
  assert.doesNotMatch(showPlan({ history: [] }), /aria-label="套餐订单"/);
  const history = ['pending', 'creating', 'refunded', 'cancelled', 'paid', 'cancelled'].map(
    (status, index) => ({
      ...examplePurchase,
      status,
      id: 'pro_' + String(index + 1).repeat(32),
      amount: 990 + index,
    }),
  );
  const html = showPlan({ mode: 'test', pending, history, autoSync: true });
  assert.equal((html.match(/class="planOrder"/g) ?? []).length, 5);
  assert.match(html, /最近 5 笔 · UTC/);
  assert.match(html, /更早的 4 笔订单/);
  assert.match(html, /pro_1111…11111/);
  assert.ok(html.includes('<code>' + examplePurchase.id + '</code>'));
  assert.ok(!html.includes(history[5].id));
  for (const text of ['待确认', '创建中', '已支付', '已退款', '已取消', '$9.94', '尚未核对'])
    assert.ok(html.includes(text), text);
  assert.match(html, /<time datetime="2027-01-02T11:18:32.000Z">2027-01-02 11:18<\/time>/);
  assert.equal(syncCount(html), 1);
});

test('pending plans keep one manual check and show the background setting and failed attempt', () => {
  const history = [
    {
      ...examplePurchase,
      lastCheckedAt: '2027-01-02T11:22:48.000Z',
      checkFailed: true,
    },
  ];
  for (const autoSync of [true, false]) {
    const html = showPlan({ mode: 'test', pending, history, autoSync });
    assert.match(html, autoSync ? /已开启自动核对/ : /仅手动核对/);
    assert.match(html, /上次核对失败/);
    assert.match(html, /2027-01-02 11:22/);
    assert.match(html, /请勿重复付款/);
    assert.match(html, /查询付款结果/);
    assert.doesNotMatch(html, /刷新套餐订单状态|action="\/portal\/upgrade"/);
    assert.equal(syncCount(html), 1);
  }
});

test('an uncertain checkout creation shows the reference instead of a duplicate order button', () => {
  const html = showPlan({ mode: 'test', history: [{ ...examplePurchase, status: 'creating' }] });
  assert.match(html, /请提供下方订单号/);
  assert.ok(html.includes(examplePurchase.id));
  assert.doesNotMatch(html, /action="\/portal\/upgrade"|\/sync"/);
});

test('only settled external Pro accounts get a single status refresh with CSRF protection', () => {
  const settings = { tier: 'pro', limit: 10, history: [{ ...examplePurchase, status: 'paid' }] };
  for (const mode of ['test', 'live']) {
    const html = showPlan({ ...settings, mode });
    assert.equal(syncCount(html), 1);
    assert.ok(html.includes('action="/portal/purchases/' + examplePurchase.id + '/sync"'));
    assert.match(html, /\/sync">\s*<input type="hidden" name="csrf" value="sample-token">/);
    assert.match(html, /刷新套餐订单状态/);
    assert.doesNotMatch(html, /查询付款结果|action="\/portal\/upgrade"/);
  }
  assert.equal(syncCount(showPlan({ ...settings, mode: 'mock' })), 0);
  const refunded = showPlan({ mode: 'live', history: [{ ...examplePurchase, status: 'refunded' }] });
  assert.equal(syncCount(refunded), 0);
});

test('history displays inert text without disclosing checkout links or arbitrary fields', () => {
  const input = '"><script>alert(1)</script>';
  const html = showPlan({
    ...plan,
    history: [
      {
        ...examplePurchase,
        id: input,
        status: '__proto__',
        createdAt: input,
        lastCheckedAt: input,
        checkoutUrl: 'sensitive-link',
      },
    ],
  });
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /未知/);
  assert.doesNotMatch(html, /<script|sensitive-link|\[object Object\]/);
});
