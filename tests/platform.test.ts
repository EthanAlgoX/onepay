import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { randomUUID } from 'node:crypto';
import { platform, syncProject } from '../lib/platform';
import { ledgerDatabase } from '../lib/ledger';
import { handle } from '../lib/http';
import { POST as hook } from '../app/api/webhooks/[provider]/route';
import { POST as attach } from '../app/api/connect/route';
import JSZip from 'jszip';

process.env.DEMO_DB = ':memory:';
delete process.env.ONEPAY_ALLOW_SANDBOX;
const host = '127.0.0.1:3188';
const base = 'http://' + host;
const pass = 'temporary-test-only';
const rule = '每人终身免费 1 次，每包 20 次，支付宝 19.90 元，海外 Creem 4.99 美元。';
function client(kind: 'console' | 'store', slug = '') {
  let cookie = '';
  const send = async (data?: Record<string, unknown>, qs = '') => {
    const req = new NextRequest(base + '/api/' + kind + '?' + (slug ? 'slug=' + slug : '') + qs, {
      method: data ? 'POST' : 'GET',
      body: data && JSON.stringify(data),
      headers: { host, origin: base, cookie, 'content-type': 'application/json' },
    });
    const r = await platform(req, kind);
    if (r.headers.has('set-cookie')) {
      const value = r.headers.get('set-cookie')!;
      assert.match(value, /HttpOnly/i);
      cookie = value.split(';')[0];
    }
    if (!r.ok) throw Error((await r.json()).error);
    return qs.includes('csv') ? r.text() : r.json();
  };
  return { send, register: (name: string) => send({ action: 'register', name, password: pass }) };
}
const init = async () => {
  const owner = client('console');
  const name = randomUUID().slice(0, 15);
  await owner.register(name);
  const s = await owner.send({ action: 'create', name: '测试项目', text: rule });
  const slug = s.selected;
  const buyer = client('store', slug);
  await buyer.register('体验买家');
  return { owner, buyer, slug, name };
};
test('两个开发者和买家登录隔离，旧会话退出，密码不以明文保存', async () => {
  const { owner, slug, buyer, name } = await init();
  assert.equal((await owner.send()).buyers, 1);
  assert.equal((await buyer.send()).state.free, 1);
  const other = client('console');
  await other.register('另一个开发者');
  await assert.rejects(other.send({ action: 'update', slug, name: '跨户' }), /无权/);
  await assert.rejects(other.send(undefined, '&format=csv&slug=' + slug));
  const row = ledgerDatabase().prepare('SELECT hash FROM developers WHERE name=?').get(name);
  assert.notEqual(row?.hash, pass);
  await owner.send({ action: 'logout' });
  assert.equal((await owner.send()).owner, null);
  await assert.rejects(owner.send({ action: 'update', slug }), /登录/);
  await assert.rejects(owner.send({ action: 'login', name, password: pass + 'wrong' }), /密码/);
  assert.equal((await owner.send({ action: 'login', name, password: pass })).selected, slug);
});
for (const channel of ['alipay', 'creem']) {
  test(channel + ' 下单锁价和费率、重试、导出、退款后的余额与服务费均正确', async () => {
    const { owner, slug, buyer } = await init();
    const job = { action: 'generate', topic: 'AI 写作工具', id: 'job' };
    assert.equal((await buyer.send(job)).state.free, 0);
    job.id = 'second';
    assert.equal((await buyer.send(job)).state.blocked, true);
    const buy = {
      action: 'checkout',
      channel,
      id: 'client-key',
      taskId: job.id,
      feeBps: 9999,
      amount: 1,
    };
    const order = (await buyer.send(buy)).state.orders[0];
    assert.equal(order.id, (await buyer.send(buy)).state.orders[0].id);
    assert.equal((await owner.send()).orders[0].fee, 0);
    await owner.send({ action: 'update', slug, feeBps: 350 });
    const pay = { action: 'pay', id: order.id };
    await Promise.all([buyer.send(pay), buyer.send(pay)]);
    await buyer.send({ action: 'logout' });
    assert.equal(
      (await buyer.send({ action: 'login', name: '体验买家', password: pass })).state.waiting[0].id,
      job.id,
    );
    assert.equal((await buyer.send(job)).state[channel], 19);
    const sale = (await owner.send()).orders[0];
    assert.equal(sale.feeBps, 100);
    assert.equal(sale.fee, channel === 'creem' ? 5 : 20);
    assert.equal(sale.net, channel === 'creem' ? 494 : 1970);
    const csv = await owner.send(undefined, '&format=csv&slug=' + slug);
    assert.match(csv, /体验买家/);
    assert.match(csv, channel === 'creem' ? /USD/ : /CNY/);
    assert.ok(!csv.includes(pass));
    const other = client('store', slug);
    await other.register('不同买家');
    await assert.rejects(other.send(pay), /订单/);
    await assert.rejects(buyer.send({ action: 'refund', id: order.id }));
    const s = await owner.send({ action: 'refund', id: order.id, slug });
    assert.equal(s.orders[0].net, 0);
    assert.equal(s.orders[0].fee, 0);
    assert.equal((await buyer.send()).state[channel], 0);
    assert.equal((await buyer.send(job)).state.result.id, job.id);
    assert.equal((await buyer.send(pay)).state[channel], 0);
  });
}
test('保护现有报价，渠道暂停后不允许支付或创建订单，存量额度可继续使用', async () => {
  const { owner, slug, buyer } = await init();
  const state = (await buyer.send({ action: 'checkout', channel: 'alipay', id: 'a' })).state;
  await assert.rejects(
    owner.send({ action: 'update', slug, text: rule.replace('20 次', '10 次') }),
    /已有买家/,
  );
  await owner.send({ action: 'update', slug, channels: ['creem'] });
  await assert.rejects(buyer.send({ action: 'pay', id: state.orders[0].id }), /暂停/);
  await assert.rejects(buyer.send({ action: 'checkout', channel: 'alipay', id: 'b' }), /暂停/);
  await owner.send({ action: 'update', slug, enabled: false });
  await assert.rejects(client('store', slug).register('新用户'), /暂停/);
  assert.equal(
    (await buyer.send({ action: 'generate', topic: '待交付', id: 'j' })).state.tasks.length,
    1,
  );
});
test('本地模式禁止用请求头越过开关，不能访问第三方通知接口', async () => {
  const req = new NextRequest(base + '/api/billing', { headers: { host, 'x-onepay-mode': 'sandbox' } });
  assert.equal((await handle(req)).status, 400);
  assert.equal((await hook(req, { params: Promise.resolve({ provider: 'alipay' }) })).status, 404);
  assert.equal(
    (await handle(new NextRequest(base + '/api/billing', { headers: { host } }))).status,
    200,
  );
  assert.equal(
    (
      await platform(
        new NextRequest(base + '/api/console', { headers: { host, origin: 'https://example.invalid' } }),
        'console',
      )
    ).status,
    400,
  );
});
test('接入页可打包现成网站，不接收上级路径或任意磁盘位置', async () => {
  const data = new FormData();
  const submit = () =>
    attach(
      new NextRequest(base + '/api/connect', {
        method: 'POST',
        headers: { host, origin: base },
        body: data,
      }),
    );
  data.set('action', 'download');
  data.set('sample', '1');
  data.set('prompt', rule);
  const r = await submit();
  assert.equal(r.status, 200);
  const zip = await JSZip.loadAsync(await r.arrayBuffer());
  assert.ok(zip.file('onepay-app/onepay/manifest.json'));
  assert.ok(zip.file('onepay-app/app/api/rewrite/route.ts'));
  assert.equal(
    Object.keys(zip.files).some((n) => /\.data|\.env|\.pem/.test(n)),
    false,
  );
  data.set('sample', '0');
  data.append('file', new Blob(['x']), 'test.ts');
  data.append('path', '../test.ts');
  assert.equal((await submit()).status, 400);
});
test('独立应用同步隔离、撤销与重发、按下单时费率试算、退款不被旧数据回滚', async () => {
  const { owner, slug } = await init();
  const { owner: other } = await init();
  await assert.rejects(other.send({ action: 'issue_key', slug }), /无权/);
  const issued = await owner.send({ action: 'issue_key', slug });
  const key = issued.linkKey;
  assert.equal(issued.projects[0].linked, true);
  assert.ok(!JSON.stringify(await owner.send()).includes(key));
  assert.ok(!JSON.stringify(await client('store', slug).send()).includes(key));
  await assert.rejects(owner.send({ action: 'issue_key', slug }), /撤销/);
  const offer = issued.projects[0].offer;
  const order = {
    id: 'a'.repeat(32),
    created: Date.now(),
    channel: 'creem',
    amount: 499,
    pack: 20,
    status: 'pending',
    remaining: 0,
  };
  const sync = async (orders: unknown[], token = key, price = offer, origin = '') => {
    const req = new NextRequest(base + '/api/bridge', {
      method: 'POST',
      headers: {
        host,
        ...(origin && { origin }),
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ buyer: 'b'.repeat(32), offer: price, orders }),
    });
    const res = await syncProject(req);
    const data = await res.json();
    if (!res.ok) throw Error(data.error);
    return data;
  };
  await assert.rejects(sync([order], key, { ...offer, usd: 33 }), /报价/);
  await assert.rejects(sync([order], key, offer, base));
  await assert.rejects(sync([order, { ...order, amount: 23 }]));
  assert.equal((await owner.send()).orders.length, 0);
  assert.equal((await sync([order])).slug, slug);
  await owner.send({ action: 'update', slug, feeBps: 500, channels: ['creem'] });
  const paid = { ...order, status: 'paid', remaining: 19 };
  assert.deepEqual((await sync([paid])).channels, ['creem']);
  await sync([order, { ...paid, remaining: 20 }]);
  const sale = (await owner.send()).orders[0];
  assert.equal(sale.fee, 5);
  assert.equal(sale.remaining, 19);
  assert.equal((await other.send()).orders.length, 0);
  await owner.send({ action: 'refund', slug, id: sale.id });
  assert.deepEqual((await sync([paid])).refunds, [order.id]);
  const view = await owner.send();
  assert.equal(view.orders.length, 1);
  assert.equal(view.orders[0].status, 'refunded');
  assert.equal(view.orders[0].net, 0);
  await owner.send({ action: 'revoke_key', slug });
  await assert.rejects(sync([paid]), /失效/);
  const fresh = await owner.send({ action: 'issue_key', slug });
  assert.notEqual(fresh.linkKey, key);
  assert.deepEqual((await sync([paid], fresh.linkKey)).refunds, [order.id]);
});
