// All prices, merchants, receipts and network responses in this suite are fixtures.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDirect } from './direct.mjs';
import { createFees } from './fees.mjs';
import { createFeeCheckout } from './fee-checkout.mjs';
import { defaults, fail, openLedger } from './ledger.mjs';

const origin = 'https://example.test';
const project = 'prj_default';
const binding = { mode: 'test', productId: 'prod_store' };
const merchant = [project, binding];
const id = () => randomBytes(16).toString('hex');
const products = [
  { amount: 499, productId: 'prod_fees_A' },
  { amount: 990, productId: 'prod_fees_B' },
];
const config = { products, apiKey: 'creem_test_' + id() };

function store(file = ':memory:') {
  const ledger = openLedger({ file, origin, apiKey: 'op_test_' + id() + id() });
  createDirect(ledger, { origin });
  const fees = createFees(ledger);
  const invoice = (price = 499, scope = merchant) => {
    const [project, { mode, productId }] = scope;
    ledger.db
      .prepare(
        `INSERT INTO direct_orders(id,project,mode,product,amount,customer,idem,created,checkout,receipt,status)
      VALUES (?,?,?,?,?,?,?,?,?,?,'paid')`,
      )
      .run(
        'dir_' + id(),
        project,
        mode,
        productId,
        price === 0 ? 1 : price * 100,
        'buyer',
        id(),
        Date.now(),
        'ch_' + id(),
        'ord_' + id(),
      );
    return ledger.transact(() => fees.issue(...scope, fees.report(...scope).revision)).id;
  };
  return { ledger, fees, invoice };
}

function adapter() {
  const calls = [],
    checkouts = new Map(),
    controls = {};
  async function fetchImpl(url, opts) {
    const u = new URL(url);
    assert.equal(u.origin, 'https://test-api.creem.io');
    assert.ok(opts.headers['x-api-key'] === config.apiKey);
    assert.equal(opts.redirect, 'error');
    calls.push(opts.method);
    if (u.pathname.startsWith('/v1/products/')) {
      const product = products.find((p) => u.pathname === '/v1/products/' + p.productId);
      await controls.beforePost?.();
      return Response.json({
        object: 'product',
        mode: 'test',
        status: 'active',
        billing_type: 'onetime',
        id: product.productId,
        price: controls.price ?? product.amount,
        currency: 'USD',
      });
    }
    if (opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      assert.equal(body.success_url, origin + '/portal/return');
      assert.match(body.request_id, /^fc_[a-f0-9]{32}$/);
      assert.deepEqual(Object.keys(body).sort(), ['product_id', 'request_id', 'success_url', 'units']);
      const key = controls.checkout ?? 'ch_' + (checkouts.size + 1);
      const checkout = {
        object: 'checkout',
        id: key,
        mode: 'test',
        status: 'pending',
        request_id: body.request_id,
        product: body.product_id,
        checkout_url: 'https://creem.io/test/checkout/' + body.product_id + '/' + key,
      };
      checkouts.set(key, checkout);
      await controls.afterPost?.();
      return Response.json(checkout);
    }
    if (u.pathname === '/v1/checkouts') {
      const key = u.searchParams.get('checkout_id');
      const checkout = checkouts.get(key);
      const { amount } = products.find((p) => checkout.product === p.productId);
      const order = {
        object: 'order',
        id: controls.receipt ?? 'ord_' + key,
        mode: 'test',
        type: 'onetime',
        product: checkout.product,
        status: 'paid',
        currency: 'USD',
        transaction: 'tran_' + key,
        amount,
        amount_paid: amount,
      };
      return Response.json({
        ...checkout,
        status: controls.status ?? 'completed',
        order,
        ...controls.patch,
      });
    }
    if (u.pathname === '/v1/transactions') {
      const tx = u.searchParams.get('transaction_id'),
        key = tx.slice(5);
      const { amount } = products.find((p) => checkouts.get(key).product === p.productId);
      const data = {
        id: tx,
        mode: 'test',
        object: 'transaction',
        type: 'payment',
        order: controls.receipt ?? 'ord_' + key,
        status: 'paid',
        currency: 'USD',
        amount_paid: amount,
        ...controls.transaction,
      };
      await controls.afterTransaction?.();
      return Response.json(data);
    }
    throw Error('Unexpected URL');
  }
  return { fetchImpl, controls, calls, checkouts };
}
function setup(t, ctx = store(), provider = adapter()) {
  const { ledger, fees } = ctx;
  t.after(() => ledger.close());
  const open = (setting = config, service = fees) =>
    createFeeCheckout(ledger, { fees: service, origin, config: setting, fetchImpl: provider.fetchImpl });
  const bill = ctx.invoice();
  const args = [...merchant, bill];
  const paid = () => fees.invoice(...args);
  return { ...ctx, ...provider, open, client: open(), args, paid };
}

test('fee checkout: test-only product configuration, defaults and exact invoice matching', async (t) => {
  const { args, calls, client, open, invoice, fees, ledger } = setup(t);
  const off = open(null);
  assert.equal(off.enabled, false);
  assert.equal(off.describe(...args), null);
  await assert.rejects(off.start(...args), { code: 'fee_checkout_disabled' });
  for (const invalid of [
    {},
    { ...config, allowLive: true },
    { ...config, apiKey: 'creem_live_' + id() },
    { ...config, mode: 'test' },
    ...[
      [],
      [null],
      [products[0], products[0]],
      [products[0], { ...products[0], amount: 2 }],
      [products[0], { ...products[0], productId: 'prod_another' }],
      [{ ...products[0], amount: 1.5 }],
      [{ ...products[0], amount: 0 }],
      [{ ...products[0], productId: '..' }],
    ].map((products) => ({ ...config, products })),
  ]) {
    assert.throws(() => open(invalid), /Invalid Creem fee test configuration/);
  }
  const unsupported = [...merchant, invoice(812)];
  assert.equal(client.describe(...unsupported), null);
  await assert.rejects(client.start(...unsupported), { code: 'fee_product_missing' });
  const credited = [...merchant, invoice(0)];
  assert.equal(client.describe(...credited), null);
  await assert.rejects(client.start(...credited), { code: 'no_balance' });
  ledger.transact(() => fees.collect(...args));
  assert.equal(client.describe(...args), null);
  await assert.rejects(client.start(...args), { code: 'no_balance' });
  assert.deepEqual(calls, []);
});

test('fee checkout: authorize before exposing links, no cross-project/product/mode or live charge', async (t) => {
  const { args, calls, client, ledger, invoice } = setup(t);
  const live = [project, { ...binding, mode: 'live' }];
  const other = ledger.provision(defaults).project.id;
  await client.start(...args);
  for (const scope of [
    [other, binding, args[2]],
    [project, { ...binding, productId: 'prod_other' }, args[2]],
    [...live, args[2]],
    [...live, invoice(499, live)],
    [project, null, args[2]],
    [...merchant, 'bad'],
  ]) {
    if (scope[1]?.mode === 'test') assert.throws(() => client.describe(...scope), { status: 404 });
    else assert.equal(client.describe(...scope), null);
    await assert.rejects(client.start(...scope), { status: 404 });
    await assert.rejects(client.sync(...scope), { status: 404 });
  }
  assert.deepEqual(calls, ['GET', 'POST']);
});

test('fee checkout: two prices, atomic reservation, duplicate clicks and expiry', async (t) => {
  const { args, calls, client, invoice, controls, paid } = setup(t);
  assert.deepEqual(client.describe(...args), { status: 'ready' });
  const first = client.start(...args);
  assert.deepEqual(await client.start(...args), { status: 'creating' });
  const pending = await first;
  assert.deepEqual(pending, {
    status: 'pending',
    checkoutUrl: 'https://creem.io/test/checkout/prod_fees_A/ch_1',
  });
  assert.deepEqual(await client.start(...args), pending);
  controls.status = 'processing';
  assert.deepEqual(await client.sync(...args), pending);
  assert.equal(paid().status, 'open');
  controls.status = 'expired';
  assert.deepEqual(await client.sync(...args), { status: 'cancelled' });
  assert.equal(paid().status, 'open');
  assert.match((await client.start(...args)).checkoutUrl, /prod_fees_A\/ch_2$/);
  assert.match((await client.start(...merchant, invoice(990))).checkoutUrl, /prod_fees_B\/ch_3$/);
  assert.equal(calls.filter((x) => x === 'POST').length, 3);
});

test('fee checkout: stale session before POST, after creating, and before settlement', async (t) => {
  const { args, calls, client, controls, paid } = setup(t);
  let active = true;
  const guard = () => {
    if (!active) fail(401, 'sign_in', 'Session expired');
  };
  const expire = () => {
    active = false;
  };
  controls.beforePost = expire;
  await assert.rejects(client.start(...args, guard), { status: 401 });
  assert.deepEqual(calls, ['GET']);
  assert.deepEqual(client.describe(...args), { status: 'cancelled' });
  active = true;
  delete controls.beforePost;
  controls.afterPost = expire;
  await assert.rejects(client.start(...args, guard), { status: 401 });
  assert.deepEqual(calls, ['GET', 'GET', 'POST']);
  await assert.rejects(client.start(...args, guard), { status: 401 });
  active = true;
  assert.equal((await client.start(...args, guard)).status, 'pending');
  controls.afterTransaction = expire;
  await assert.rejects(client.sync(...args, guard), { status: 401 });
  assert.equal(paid().status, 'open');
  assert.equal(client.describe(...args).status, 'pending');
  assert.deepEqual(calls, ['GET', 'GET', 'POST', 'GET', 'GET']);
});

test('fee checkout: preflight failure can retry, ambiguous POST survives restart without replay', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'onepay-fee-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'onepay.sqlite');
  const { args, client, controls, calls } = setup(t, store(file));
  controls.price = 1000;
  await assert.rejects(client.start(...args), { code: 'fee_preflight_failed' });
  assert.equal(client.describe(...args).status, 'cancelled');
  delete controls.price;
  controls.afterPost = () => {
    throw Error(config.apiKey);
  };
  await assert.rejects(
    client.start(...args),
    (error) => error.code === 'fee_checkout_unconfirmed' && !error.message.includes(config.apiKey),
  );
  assert.deepEqual(calls, ['GET', 'GET', 'POST']);
  const next = setup(t, store(file));
  assert.deepEqual(await next.client.start(...args), { status: 'creating' });
  assert.deepEqual(await next.client.sync(...args), { status: 'creating' });
  assert.deepEqual(next.calls, []);
});

test('fee checkout: verify original product on restart, reverse receipt without mutating invoice lines', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'onepay-fee-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'onepay.sqlite');
  const first = setup(t, store(file));
  const { args } = first;
  const csv = first.fees.csv(...args);
  const link = await first.client.start(...args);
  const { client, open, controls, fees, ledger } = setup(t, store(file), first);
  assert.deepEqual(await client.start(...args), link);
  const disabled = open(null);
  assert.deepEqual(disabled.describe(...args), { status: 'pending' });
  await assert.rejects(disabled.sync(...args), { status: 403 });
  const next = open({ ...config, products: [products[1]] });
  assert.deepEqual(next.describe(...args), { status: 'pending' });
  assert.deepEqual(await next.sync(...args), { status: 'paid' });
  const paid = fees.invoice(...args);
  assert.equal(paid.status, 'paid');
  assert.ok(paid.paidAt);
  assert.deepEqual(await client.sync(...args), { status: 'paid' });
  assert.deepEqual(await client.start(...args), { status: 'paid' });
  assert.deepEqual(fees.invoice(...args), paid);
  controls.transaction = { refunded_amount: 1 };
  assert.deepEqual(await next.sync(...args), { status: 'refunded' });
  assert.deepEqual(await client.start(...args), { status: 'refunded' });
  assert.equal(fees.invoice(...args).paidAt, null);
  assert.equal(fees.invoice(...args).status, 'open');
  assert.equal(fees.csv(...args), csv);
  assert.equal(fees.report(...merchant).credit, 0);
  assert.equal(
    ledger.db.prepare("SELECT count(*) n FROM direct_orders WHERE status!='paid'").get().n,
    0,
  );
  const saved = JSON.stringify(ledger.db.prepare('SELECT * FROM fee_checkouts').all());
  assert.ok(!saved.includes(config.apiKey) && !saved.includes('https://'));
});

test('fee checkout: reject forged metadata, duplicate receipts and duplicate checkout IDs', async (t) => {
  const { client, args, invoice, fees, controls, paid } = setup(t);
  await client.start(...args);
  for (const patch of [
    { mode: 'prod' },
    { product: 'prod_merchant' },
    { request_id: 'fc_other' },
    { units: 2 },
  ]) {
    controls.patch = patch;
    await assert.rejects(client.sync(...args), { code: 'fee_verification_failed' });
    assert.equal(paid().status, 'open');
  }
  delete controls.patch;
  controls.transaction = { amount_paid: 490 };
  await assert.rejects(client.sync(...args), { code: 'fee_verification_failed' });
  delete controls.transaction;
  await client.sync(...args);
  const next = [...merchant, invoice()];
  await client.start(...next);
  controls.receipt = 'ord_ch_1';
  await assert.rejects(client.sync(...next), { code: 'fee_receipt_conflict' });
  assert.equal(fees.invoice(...next).status, 'open');
  controls.checkout = 'ch_2';
  const duplicate = [...merchant, invoice()];
  await assert.rejects(client.start(...duplicate), { code: 'fee_receipt_conflict' });
  assert.deepEqual(client.describe(...duplicate), { status: 'creating' });
});

test('fee checkout: interrupted collection rolls back and late success cannot undo a refund', async (t) => {
  const { open, client, fees, args, controls, paid } = setup(t);
  await client.start(...args);
  const interrupted = open(config, {
    ...fees,
    collect(...args) {
      fees.collect(...args);
      throw Error('interrupted');
    },
  });
  await assert.rejects(interrupted.sync(...args), /interrupted/);
  assert.equal(paid().status, 'open');
  assert.equal(client.describe(...args).status, 'pending');
  let resume, seen;
  const pause = new Promise((resolve) => (resume = resolve));
  const called = new Promise((resolve) => (seen = resolve));
  controls.afterTransaction = () => {
    seen();
    return pause;
  };
  const earlier = client.sync(...args);
  await called;
  delete controls.afterTransaction;
  controls.transaction = { status: 'chargedBack' };
  assert.deepEqual(await client.sync(...args), { status: 'refunded' });
  resume();
  assert.deepEqual(await earlier, { status: 'refunded' });
  assert.equal(paid().status, 'open');
});
