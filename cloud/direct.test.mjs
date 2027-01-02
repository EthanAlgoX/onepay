// No requests leave this process. Merchant test and production responses are fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { createDirect } from './direct.mjs';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPortal } from './portal.mjs';
import { createAccounts } from './accounts.mjs';
import { createCloud } from './server.mjs';
import { OnePay, OnePayDirect } from '../packages/sdk/index.js';
import { defaults, openLedger } from './ledger.mjs';

const random = () => randomBytes(32).toString('hex');
const key = () => 'op_direct_' + random();
const origin = 'https://billing.example';
const projectId = 'prj_default';
const customerId = 'buyer';
const path = '/v1/direct/checkouts';
const orders = '/v1/direct/orders/';
function fixture(t) {
  const apiKey = 'op_test_' + random();
  const ledger = openLedger({ file: ':memory:', origin, apiKey });
  t.after(() => ledger.close());
  const merchant = {
    projectId,
    key: key(),
    apiKey: 'creem_test_' + random(),
    mode: 'test',
    productId: 'prod_x',
    webhookSecret: random(),
  };
  const controls = { status: 'pending', refund: false };
  const calls = [];
  const checkouts = new Map();
  const fetchImpl = async (url, opts) => {
    const u = new URL(url),
      mode = u.hostname === 'api.creem.io' ? 'prod' : 'test';
    assert.equal(u.origin, mode === 'prod' ? 'https://api.creem.io' : 'https://test-api.creem.io');
    assert.equal(opts.redirect, 'error');
    const productId = merchant.productId;
    calls.push({ path: u.pathname, method: opts.method, mode });
    if (u.pathname === '/v1/products/' + productId) {
      if (controls.preflight) await controls.preflight();
      return Response.json({
        object: 'product',
        mode,
        id: productId,
        billing_type: 'onetime',
        price: controls.price ?? 499,
        currency: 'USD',
        status: 'active',
      });
    }
    if (u.pathname === '/v1/checkouts' && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      assert.deepEqual(body, {
        product_id: productId,
        request_id: body.request_id,
        units: 1,
        success_url: origin + '/direct/return',
      });
      const id = 'ch_' + (checkouts.size + 1);
      const checkout = {
        id,
        mode,
        object: 'checkout',
        status: 'pending',
        request_id: body.request_id,
        product: productId,
        checkout_url:
          'https://creem.io' + (mode === 'prod' ? '' : '/test') + '/checkout/' + productId + '/' + id,
      };
      checkouts.set(id, checkout);
      if (controls.submitted) await controls.submitted();
      return Response.json(checkout);
    }
    if (u.pathname === '/v1/checkouts') {
      const id = u.searchParams.get('checkout_id'),
        checkout = checkouts.get(id);
      const order = {
        id: controls.receipt ?? 'ord_' + id,
        object: 'order',
        mode,
        type: 'onetime',
        product: productId,
        status: 'paid',
        amount: 499,
        amount_paid: 499,
        currency: 'USD',
        transaction: 'tran_' + id,
      };
      return Response.json({ ...checkout, status: controls.status, order, ...controls.override });
    }
    if (u.pathname === '/v1/transactions') {
      const id = u.searchParams.get('transaction_id');
      const refunded_amount = controls.refund ? 10 : 0;
      if (controls.transaction) await controls.transaction();
      return Response.json({
        id,
        object: 'transaction',
        type: 'payment',
        status: 'paid',
        order: controls.receipt ?? 'ord_' + id.slice(5),
        mode,
        currency: 'USD',
        amount_paid: 499,
        refunded_amount,
      });
    }
    throw Error('Unexpected request');
  };
  const setup = (merchants = [merchant], extras = {}) =>
    createDirect(ledger, { origin, merchants, fetchImpl, ...extras });
  const direct = setup();
  const create = (client = direct, idem = 'first', who = customerId, bearer = merchant.key) =>
    client.request(bearer, 'POST', path, { customerId: who }, idem);
  const read = (id, client = direct, bearer = merchant.key) =>
    client.request(bearer, 'GET', orders + id);
  const sync = (id, client = direct, bearer = merchant.key) =>
    client.request(bearer, 'POST', orders + id + '/sync', {});
  const event = (
    eventType = 'checkout.completed',
    object = { ...checkouts.get('ch_1'), status: 'completed' },
    client = direct,
  ) => {
    const raw = Buffer.from(JSON.stringify({ id: 'evt_1', eventType, object }));
    const signature = createHmac('sha256', merchant.webhookSecret).update(raw).digest('hex');
    return client.webhook(projectId, raw, signature);
  };
  return {
    ledger,
    apiKey,
    merchant,
    controls,
    setup,
    direct,
    calls,
    checkouts,
    create,
    read,
    sync,
    event,
    fetchImpl,
  };
}

test('merchant API is disabled by default and rejects ambiguous bindings and misconfigured live stores', async (t) => {
  const f = fixture(t),
    { merchant: m, setup } = f;
  const off = setup([]);
  assert.deepEqual(off.list(projectId), []);
  assert.equal(off.describe(projectId), null);
  await assert.rejects(f.create(off), { status: 401 });
  await assert.rejects(off.webhook(projectId, '', ''), { status: 404 });
  const other = f.ledger.provision(defaults).project.id;
  const disabled = f.ledger.provision({ ...defaults, channels: ['alipay'] }).project.id;
  const live = { ...m, key: key(), apiKey: 'creem_live_' + random(), mode: 'live' };
  for (const invalid of [
    [m, m],
    [m, { ...m, key: key() }],
    [m, { ...m, projectId: other }],
    [{ ...m, projectId: disabled }],
    [{ ...m, key: f.apiKey }],
    [{ ...m, webhookSecret: m.key }],
    [{ ...m, mode: 'mock' }],
    [{ ...m, mode: 'live' }],
    [{ ...m, projectId: 'prj_unknown' }],
    [{ ...m, productId: 'prod_changed' }],
    [{ ...m, projectId: other }],
    [{ ...live, webhookSecret: undefined }],
    [{ ...live, key: m.key }],
  ])
    assert.throws(() => setup(invalid, { allowLive: true }));
  assert.throws(() => setup([live]));
  assert.throws(() => setup([live], { allowLive: true, origin: 'http://127.0.0.1:8787' }));
  assert.deepEqual(f.calls, []);
  const sandbox = setup();
  const testOrder = await f.create(sandbox);
  const production = setup([live], { allowLive: true });
  assert.deepEqual(production.list(projectId), []);
  await assert.rejects(f.read(testOrder.id, production, m.key), { status: 401 });
  await assert.rejects(f.read(testOrder.id, production, live.key), { status: 404 });
  const order = await f.create(production, 'first', customerId, live.key);
  assert.equal(order.mode, 'live');
  assert.equal(order.checkoutUrl, 'https://creem.io/checkout/prod_x/ch_2');
  f.controls.status = 'completed';
  assert.equal((await f.sync(order.id, production, live.key)).status, 'paid');
  assert.ok(f.calls.slice(-4).every((c) => c.mode === 'prod'));
});

test('project permissions, payload allowlist and private links remain separate from simulation', async (t) => {
  const f = fixture(t),
    { merchant: m, ledger } = f;
  const owner = ledger.provision(defaults);
  const second = { ...m, key: key(), projectId: owner.project.id };
  const direct = f.setup([m, second]);
  for (const bearer of [f.apiKey, owner.apiKey, m.apiKey, m.webhookSecret, key(), undefined])
    await assert.rejects(direct.request(bearer, 'POST', path, { customerId }, 'x'), { status: 401 });
  for (const data of [
    { customerId, price: 1 },
    { customerId, channel: 'alipay' },
    { customerId: m.key },
    {},
  ])
    await assert.rejects(direct.request(m.key, 'POST', path, data, 'x'), { status: 400 });
  await assert.rejects(direct.request(m.key, 'POST', path, { customerId }), { status: 400 });
  assert.deepEqual(f.calls, []);
  const order = await f.create(direct);
  assert.match(order.id, /^dir_[0-9a-f]{32}$/);
  assert.equal(order.checkoutUrl, 'https://creem.io/test/checkout/prod_x/ch_1');
  assert.equal(order.amount, 499);
  assert.equal(order.currency, 'USD');
  assert.deepEqual(direct.describe(projectId), { mode: 'test', productId: m.productId });
  const { checkoutUrl, ...safe } = order;
  assert.deepEqual(direct.list(projectId), [safe]);
  assert.deepEqual(direct.list(second.projectId), []);
  await assert.rejects(f.read(order.id, direct, second.key), { status: 404 });
  await assert.rejects(f.sync(order.id, direct, second.key), { status: 404 });
  assert.throws(() => ledger.authenticate(m.key), { status: 401 });
  const p = ledger.project(projectId);
  assert.equal(ledger.listOrders(p, {}).items.length, 0);
  assert.throws(() => ledger.order(p, order.id), { status: 404 });
  assert.throws(() => ledger.refund(p, order.id), { status: 404 });
  ledger.enable(projectId, false);
  assert.equal((await f.read(order.id, direct)).checkoutUrl, undefined);
  await assert.rejects(f.create(direct), { status: 403 });
  f.controls.status = 'completed';
  const paid = await f.sync(order.id, direct);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.checkoutUrl, undefined);
  assert.equal(ledger.balance(p, customerId).available, 1);
  assert.equal(ledger.listOrders(p, {}).items.length, 0);
  assert.ok(!JSON.stringify(direct.list(projectId)).includes(m.key));
});

test('concurrent retries submit once, reject customer conflicts and recover after service restart', async (t) => {
  const f = fixture(t);
  const orders = await Promise.all(Array.from({ length: 8 }, () => f.create()));
  assert.equal(new Set(orders.map((o) => o.id)).size, 1);
  assert.equal(f.checkouts.size, 1);
  assert.equal((await f.create(f.setup())).checkoutUrl, orders[0].checkoutUrl);
  await assert.rejects(f.create(f.direct, 'first', 'other'), { code: 'idempotency_conflict' });
  await assert.rejects(f.create(f.direct, 'again'), { code: 'checkout_open' });
  assert.equal(f.calls.length, 2);
  f.controls.status = 'expired';
  assert.equal((await f.sync(orders[0].id)).status, 'cancelled');
  assert.equal((await f.create(f.direct, 'again')).status, 'pending');
});

test('failed preflight allows a new attempt, uncertain POST is not replayed and only verified events recover it', async (t) => {
  const f = fixture(t);
  f.controls.price = 500;
  await assert.rejects(f.create(), { code: 'preflight_failed' });
  assert.equal(f.checkouts.size, 0);
  assert.equal((await f.create()).status, 'cancelled');
  f.controls.price = 499;
  f.controls.submitted = () => {
    throw Error('Provider failure ' + f.merchant.apiKey);
  };
  await assert.rejects(f.create(f.direct, 'retry'), {
    code: 'checkout_unconfirmed',
    message: 'Reconcile this order. Do not submit a new checkout',
  });
  const order = await f.create(f.setup(), 'retry');
  assert.equal(order.status, 'creating');
  assert.equal(f.checkouts.size, 1);
  await assert.rejects(f.create(f.direct, 'again'), { code: 'checkout_open' });
  await assert.rejects(f.sync(order.id), { code: 'not_ready' });
  await assert.rejects(f.event(), { code: 'not_ready' });
  assert.equal((await f.read(order.id)).status, 'creating');
  f.controls.status = 'completed';
  await f.event();
  assert.equal((await f.read(order.id)).status, 'paid');
  assert.equal(f.checkouts.size, 1);
});

test('valid signature only triggers verification, pending and mismatched receipts do not grant payment', async (t) => {
  const f = fixture(t);
  const order = await f.create();
  await assert.rejects(f.direct.webhook(projectId, '{}', '1'.repeat(64)), { status: 400 });
  assert.equal(f.calls.length, 2);
  await f.event();
  assert.equal((await f.read(order.id)).status, 'pending');
  f.controls.status = 'completed';
  f.controls.override = { request_id: 'dir_another' };
  await assert.rejects(f.event(), { code: 'verification_failed' });
  assert.equal((await f.read(order.id)).status, 'pending');
  f.controls.override = {};
  await f.event();
  assert.equal((await f.read(order.id)).status, 'paid');
  f.controls.refund = true;
  await f.event('refund.created', {
    object: 'refund',
    mode: 'test',
    transaction: { order: 'ord_ch_1' },
  });
  f.controls.refund = false;
  await f.event();
  assert.equal((await f.sync(order.id)).status, 'refunded');
});

test('a refund event overlapping a payment check waits for a fresh transaction read', async (t) => {
  const f = fixture(t),
    order = await f.create();
  const blocked = Promise.withResolvers(),
    entered = Promise.withResolvers();
  f.controls.status = 'completed';
  f.controls.transaction = async () => {
    entered.resolve();
    await blocked.promise;
  };
  const firstCheck = f.sync(order.id);
  await entered.promise;
  f.controls.refund = true;
  const refund = f.event('refund.created', { object: 'refund', mode: 'test', order: 'ord_ch_1' });
  blocked.resolve();
  await Promise.all([firstCheck, refund]);
  assert.equal((await f.read(order.id)).status, 'refunded');
  assert.equal(f.calls.filter((c) => c.path === '/v1/transactions').length, 2);
});

test('checkout and receipt identities cannot be transferred to another direct order', async (t) => {
  const f = fixture(t),
    order = await f.create();
  f.controls.status = 'completed';
  await f.sync(order.id);
  const other = await f.create(f.direct, 'again');
  f.controls.receipt = 'ord_ch_1';
  await assert.rejects(f.sync(other.id), { code: 'receipt_conflict' });
  assert.equal((await f.read(other.id)).status, 'pending');
  f.controls.receipt = 'ord_other';
  await assert.rejects(f.sync(order.id), { code: 'receipt_conflict' });
  assert.equal((await f.read(order.id)).status, 'paid');
});

test('rotation while a checkout is being submitted never releases a link to the previous key', async (t) => {
  const f = fixture(t),
    replacement = { ...f.merchant, key: key() };
  let next;
  f.controls.submitted = () => {
    next = f.setup([replacement]);
  };
  await assert.rejects(f.create(), { status: 401 });
  await assert.rejects(f.create(), { status: 401 });
  const order = await f.create(next, 'first', customerId, replacement.key);
  assert.ok(order.checkoutUrl);
  assert.equal(f.checkouts.size, 1);
});

test('a pause while checking the product prevents submission and limits list to latest 20 orders', async (t) => {
  const f = fixture(t);
  f.controls.preflight = () => {
    f.ledger.enable(projectId, false);
  };
  await assert.rejects(f.create(), { status: 403 });
  assert.equal(f.direct.list(projectId)[0].status, 'cancelled');
  assert.equal(f.checkouts.size, 0);
  f.ledger.enable(projectId, true);
  f.controls.preflight = null;
  for (let i = 0; i < 23; i++) await f.create(f.direct, 'key' + i, 'cust' + i);
  const list = f.direct.list(projectId);
  assert.equal(list.length, 20);
  assert.equal(list[0].customerId, 'cust22');
  assert.ok(list.every((r) => !('checkoutUrl' in r)));
});

test('local HTTP and SDK keep direct orders out of the test balance, plan and settlement reports', async (t) => {
  const f = fixture(t),
    { merchant: m } = f;
  const settings = {
    file: ':memory:',
    origin,
    apiKey: f.apiKey,
    merchants: [m],
    directFetch: f.fetchImpl,
  };
  assert.throws(() => createCloud({ ...settings, billing: { apiKey: m.apiKey } }));
  const server = createCloud(settings);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const client = new OnePayDirect({ baseUrl, apiKey: m.key });
  const mock = new OnePay({ baseUrl, apiKey: f.apiKey });
  const before = await mock.settlements();
  const order = await client.createCheckout({ customerId, idempotencyKey: 'cart1' });
  const url = baseUrl + orders + order.id;
  for (const [path, auth, status] of [
    [url, f.apiKey, 401],
    [baseUrl + '/v1/project', m.key, 401],
    [url + '?fake=paid', m.key, 400],
  ]) {
    const res = await fetch(path, { redirect: 'error', headers: { Authorization: 'Bearer ' + auth } });
    assert.equal(res.status, status);
    assert.ok(!(await res.text()).includes(auth));
  }
  assert.equal((await fetch(baseUrl + '/direct/return?status=paid')).status, 200);
  assert.equal((await client.getOrder(order.id)).status, 'pending');
  const body = JSON.stringify({
    id: 'evt_http',
    eventType: 'checkout.completed',
    object: { ...f.checkouts.get('ch_1'), status: 'completed' },
  });
  const signature = createHmac('sha256', m.webhookSecret).update(body).digest('hex');
  const submit = async (sig) =>
    fetch(baseUrl + '/webhooks/direct/' + projectId, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'creem-signature': sig },
      body,
      redirect: 'error',
    });
  f.controls.status = 'completed';
  assert.equal((await submit('1'.repeat(64))).status, 400);
  assert.equal((await client.getOrder(order.id)).status, 'pending');
  assert.equal((await submit(signature)).status, 200);
  assert.equal((await client.getOrder(order.id)).status, 'paid');
  assert.equal((await mock.balance(customerId)).available, 1);
  assert.deepEqual(await mock.settlements(), before);
  f.controls.refund = true;
  assert.equal((await client.sync(order.id)).status, 'refunded');
  assert.equal((await mock.listOrders()).items.length, 0);
  const changes = await client.events();
  assert.deepEqual(
    changes.items.map((x) => x.status),
    ['paid', 'refunded'],
  );
  assert.equal((await client.events(1)).cursor, 2);
  assert.equal((await client.recovery()).counts.done, 1);
  const next = await client.createCheckout({ customerId, idempotencyKey: 'cart-2' });
  const raw = JSON.stringify({
    id: 'evt_delayed',
    eventType: 'checkout.completed',
    object: { ...f.checkouts.get('ch_2'), status: 'completed' },
  });
  f.controls.refund = false;
  f.controls.status = 'pending';
  const sent = await fetch(baseUrl + '/webhooks/direct/' + projectId, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'creem-signature': createHmac('sha256', m.webhookSecret).update(raw).digest('hex'),
    },
    body: raw,
  });
  assert.equal(sent.status, 200);
  const [job] = (await client.recovery()).items;
  assert.equal(job.state, 'waiting');
  f.controls.status = 'completed';
  assert.equal((await client.retryRecovery(job.id)).counts.done, 2);
  assert.equal((await client.events(2)).items[0].orderId, next.id);
  for (const suffix of ['/events?after=0&after=1', '/events?env=live', '/recovery?after=0']) {
    const rejected = await fetch(baseUrl + '/v1/direct' + suffix, {
      headers: { Authorization: 'Bearer ' + m.key },
    });
    assert.equal(rejected.status, 400);
  }
  assert.deepEqual(await mock.settlements(), before);
});

test('after reopening SQLite the owner sees their order, another developer sees no links or details', async (t) => {
  const f = fixture(t);
  const dir = mkdtempSync(join(tmpdir(), 'onepay-merchant-'));
  const file = join(dir, 'merchant.sqlite');
  const options = { file, origin, apiKey: f.apiKey };
  const first = openLedger(options);
  const portal = createPortal(first, { origin });
  let owner, other, m, order;
  try {
    const accounts = createAccounts({ db: first.db });
    owner = await accounts.register('merchant_account', random(), 'local');
    other = await accounts.register('other_developer', random(), 'local');
    const { project } = first.provision(defaults);
    first.db
      .prepare('INSERT INTO owned_projects(project,developer,name) VALUES(?,?,?)')
      .run(project.id, owner.user.id, project.name);
    m = { ...f.merchant, projectId: project.id };
    const direct = createDirect(first, { origin, merchants: [m], fetchImpl: f.fetchImpl });
    order = await f.create(direct);
    assert.ok(order.checkoutUrl);
  } finally {
    await portal.stop();
    first.close();
  }
  const server = createCloud({ ...options, merchants: [m], directFetch: f.fetchImpl });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  const api = new OnePayDirect({ baseUrl, apiKey: m.key });
  const replay = await api.createCheckout({ customerId, idempotencyKey: 'first' });
  assert.equal(replay.id, order.id);
  assert.equal(f.checkouts.size, 1);
  const dashboard = (account) =>
    fetch(baseUrl + '/portal?project=' + m.projectId, {
      headers: { Cookie: '__Host-onepay_session=' + account.token },
      redirect: 'error',
    });
  const mine = await dashboard(owner);
  assert.equal(mine.status, 200);
  const rendered = await mine.text();
  assert.ok(rendered.includes(order.id) && rendered.includes(m.productId));
  for (const privateField of [order.checkoutUrl, m.apiKey, m.key, m.webhookSecret])
    assert.ok(!rendered.includes(privateField));
  const theirs = await dashboard(other);
  assert.equal(theirs.status, 404);
  const hidden = await theirs.text();
  assert.ok(!hidden.includes(order.id) && !hidden.includes(m.productId));
});

test('direct estimates include only verified orders in the active store and reverse on refund', async (t) => {
  const f = fixture(t);
  const order = await f.create();
  const read = () => f.direct.estimate(projectId);
  assert.deepEqual(read(), { sales: 0, gross: 0, fee: 0, bps: 100 });
  f.controls.status = 'completed';
  await f.sync(order.id);
  await f.sync(order.id);
  assert.deepEqual(read(), { sales: 1, gross: 499, fee: 5, bps: 100 });
  f.controls.refund = true;
  await f.sync(order.id);
  assert.deepEqual(read(), { sales: 0, gross: 0, fee: 0, bps: 100 });
});

const recoveryPath = '/v1/direct/recovery';
const eventPath = '/v1/direct/events';
const queue = (client, m) => client.request(m.key, 'GET', recoveryPath);
const stream = (client, m, cursor = '0') =>
  client.request(m.key, 'GET', eventPath, undefined, undefined, cursor);

test('verified callbacks survive SQLite reopen and retry a read, never the checkout submission', async (t) => {
  const f = fixture(t);
  const root = mkdtempSync(join(tmpdir(), 'onepay-recovery-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let clock = Date.now();
  const config = { origin, apiKey: f.apiKey, file: join(root, 'qa.sqlite') };
  const settings = { merchants: [f.merchant], origin, fetchImpl: f.fetchImpl, now: () => clock };
  const first = openLedger(config);
  const old = createDirect(first, settings);
  const order = await f.create(old);
  f.controls.status = 'completed';
  f.controls.transaction = () => {
    throw Error('timeout');
  };
  await assert.rejects(f.event(undefined, undefined, old), { code: 'verification_failed' });
  const row = first.db.prepare('SELECT * FROM payment_inbox').get();
  assert.equal(row.state, 'waiting');
  assert.equal(row.attempts, 1);
  assert.equal(row.due, clock + 15000);
  assert.doesNotMatch(JSON.stringify(row), /customer|buyer|creem\.io|op_direct_|evt_1|creem_test_/);
  first.close();
  const second = openLedger(config);
  t.after(() => second.close());
  const client = createDirect(second, settings);
  assert.equal((await queue(client, f.merchant)).counts.waiting, 1);
  f.controls.transaction = null;
  await client.drain();
  assert.equal((await f.read(order.id, client)).status, 'pending');
  clock += 15000;
  await Promise.all([client.drain(), client.drain()]);
  assert.equal((await f.read(order.id, client)).status, 'paid');
  assert.equal((await queue(client, f.merchant)).counts.done, 1);
  const reads = f.calls.length;
  await f.event(undefined, undefined, client);
  assert.equal(f.calls.length, reads);
  assert.equal(f.calls.filter((r) => r.method === 'POST').length, 1);
  const feed = await stream(client, f.merchant);
  assert.equal(feed.cursor, 1);
  assert.deepEqual(
    feed.items.map((r) => [r.sequence, r.status, r.amount, r.orderId]),
    [[1, 'paid', 499, order.id]],
  );
  assert.equal((await stream(client, f.merchant, '1')).items.length, 0);
  assert.equal(second.db.prepare('SELECT checkout FROM payment_inbox').get().checkout, null);
});

test('callback lease expires, bounded retries stop and a merchant can restart verification', async (t) => {
  const f = fixture(t);
  let clock = Date.now();
  const direct = f.setup([f.merchant], { now: () => clock });
  await f.create(direct);
  await f.event(undefined, undefined, direct);
  const before = await queue(direct, f.merchant);
  const { id } = before.items[0];
  f.ledger.db
    .prepare("UPDATE payment_inbox SET state='running',lease='abandoned',due=? WHERE id=?")
    .run(clock + 90000, id);
  const retry = () => direct.request(f.merchant.key, 'POST', recoveryPath + '/' + id + '/retry', {});
  await assert.rejects(retry(), { code: 'not_retryable' });
  await direct.drain();
  assert.equal((await queue(direct, f.merchant)).items[0].attempts, 1);
  for (let i = 0; i < 10; i++) {
    clock += 3600000;
    await direct.drain();
  }
  const report = await queue(direct, f.merchant);
  assert.equal(report.counts.failed, 1);
  assert.equal(report.items[0].attempts, 8);
  assert.equal(report.items[0].reason, 'not_ready');
  assert.doesNotMatch(JSON.stringify(report), /ch_1|ord_|dir_|prj_|buyer|creem_test_/);
  f.controls.status = 'completed';
  await f.event(undefined, undefined, direct);
  assert.equal((await queue(direct, f.merchant)).counts.failed, 1);
  const done = await retry();
  assert.equal(done.counts.done, 1);
  await assert.rejects(retry(), { code: 'not_retryable' });
  assert.equal(f.calls.filter((r) => r.method === 'POST').length, 1);
});

test('early reversal queues until the receipt exists, preserves event order, and replay cannot reopen it', async (t) => {
  const f = fixture(t);
  let clock = Date.now();
  const direct = f.setup([f.merchant], { now: () => clock });
  const order = await f.create(direct);
  await f.event('refund.created', { object: 'refund', mode: 'test', order: 'ord_ch_1' }, direct);
  assert.equal((await queue(direct, f.merchant)).counts.waiting, 1);
  f.controls.status = 'completed';
  await Promise.all([f.event(undefined, undefined, direct), f.event(undefined, undefined, direct)]);
  assert.equal((await stream(direct, f.merchant)).items.length, 1);
  f.controls.refund = true;
  clock += 15000;
  await direct.drain();
  assert.equal((await f.read(order.id, direct)).status, 'refunded');
  f.controls.refund = false;
  await f.event(undefined, undefined, direct);
  const events = await stream(direct, f.merchant);
  assert.deepEqual(
    events.items.map((r) => r.status),
    ['paid', 'refunded'],
  );
  assert.equal(events.cursor, 2);
  assert.equal((await stream(direct, f.merchant, '1')).items[0].status, 'refunded');
  assert.equal((await queue(direct, f.merchant)).counts.done, 2);
});

test('provider inbox and status feed reject invalid inputs and isolate store rotation', async (t) => {
  const f = fixture(t);
  const order = await f.create();
  await assert.rejects(f.direct.webhook(projectId, '{}', '1'.repeat(64)), { status: 400 });
  assert.equal((await queue(f.direct, f.merchant)).items.length, 0);
  await f.event();
  const { id } = (await queue(f.direct, f.merchant)).items[0];
  await assert.rejects(
    f.event('checkout.completed', { ...f.checkouts.get('ch_1'), id: 'ch_other', status: 'completed' }),
    { code: 'receipt_conflict' },
  );
  for (const after of ['-1', '0.1', '9007199254740992', 'e', '1&2', ''])
    await assert.rejects(stream(f.direct, f.merchant, after), { status: 400 });
  await assert.rejects(f.direct.request(f.apiKey, 'GET', eventPath), { status: 401 });
  await assert.rejects(
    f.direct.request(f.merchant.key, 'POST', recoveryPath + '/' + id + '/retry', { confirm: true }),
    { status: 400 },
  );
  f.controls.status = 'completed';
  await f.sync(order.id);
  assert.equal((await stream(f.direct, f.merchant)).cursor, 1);
  const m = { ...f.merchant, productId: 'prod_other', key: key() };
  const other = f.setup([m]);
  assert.equal((await stream(other, m)).cursor, 0);
  assert.equal((await queue(other, m)).items.length, 0);
  await assert.rejects(other.request(m.key, 'POST', recoveryPath + '/' + id + '/retry', {}), {
    code: 'not_retryable',
  });
  await assert.rejects(stream(f.direct, f.merchant), { status: 401 });
});

test('status feed is committed with the order, rolls back together, and pages in groups of 50', async (t) => {
  const f = fixture(t);
  const order = await f.create();
  const db = f.ledger.db;
  assert.throws(
    () =>
      f.ledger.transact(() => {
        db.prepare("UPDATE direct_orders SET status='cancelled' WHERE id=?").run(order.id);
        assert.equal(db.prepare('SELECT count(*) AS n FROM payment_events').get().n, 1);
        throw Error('rollback');
      }),
    /rollback/,
  );
  assert.equal((await stream(f.direct, f.merchant)).cursor, 0);
  assert.equal((await f.read(order.id)).status, 'pending');
  for (let i = 0; i < 50; i++) await f.create(f.direct, 'page' + i, 'cust' + i);
  db.exec("UPDATE direct_orders SET status='cancelled'");
  const first = await stream(f.direct, f.merchant);
  assert.equal(first.hasMore, true);
  assert.equal(first.cursor, 50);
  assert.equal(first.items.length, 50);
  const last = await stream(f.direct, f.merchant, '50');
  assert.equal(last.hasMore, false);
  assert.equal(last.items.length, 1);
  assert.equal(last.cursor, 51);
});
