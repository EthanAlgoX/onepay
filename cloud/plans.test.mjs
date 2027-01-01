import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createPlans } from './plans.mjs';

const token = () => randomBytes(32).toString('hex');
const origin = 'https://billing.example.test';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(
    "PRAGMA foreign_keys=ON; CREATE TABLE developers(id TEXT PRIMARY KEY); INSERT INTO developers VALUES ('alice'),('bob')",
  );
  return { db, origin };
}

test('mock Pro is account-scoped, cannot be confirmed after cancellation, and survives reopening', async (t) => {
  const options = fixture(t);
  const plans = createPlans(options);
  assert.equal(plans.plan('alice').limit, 1);
  await plans.upgrade('alice');
  const first = plans.plan('alice').pending.id;
  await plans.upgrade('alice');
  assert.equal(plans.plan('alice').pending.id, first);
  assert.throws(() => plans.mock(first, 'bob', 'pay'), { status: 404 });
  plans.mock(first, 'alice', 'cancel');
  plans.mock(first, 'alice', 'pay');
  assert.equal(await plans.sync(first, 'alice'), 'cancelled');
  await plans.upgrade('alice');
  const second = plans.plan('alice').pending.id;
  assert.notEqual(second, first);
  plans.mock(second, 'alice', 'pay');
  assert.equal(createPlans(options).plan('alice').limit, 10);
  assert.equal(plans.plan('bob').tier, 'free');
  await assert.rejects(plans.upgrade('alice'), { status: 409 });
});

function provider() {
  const secret = token();
  const billing = {
    mode: 'test',
    productId: 'prod_onepay',
    amount: 990,
    apiKey: 'creem_test_' + token(),
    webhookSecret: secret,
  };
  const product = {
    object: 'product',
    id: billing.productId,
    mode: 'test',
    billing_type: 'onetime',
    status: 'active',
    currency: 'USD',
    price: 990,
  };
  const checkout = {
    id: 'ch_onepay',
    object: 'checkout',
    mode: 'test',
    product: product.id,
    status: 'pending',
    checkout_url: 'https://creem.io/test/checkout/prod_onepay/ch_onepay',
  };
  const order = {
    id: 'ord_test',
    object: 'order',
    mode: 'test',
    product: product.id,
    status: 'paid',
    type: 'onetime',
    currency: 'USD',
    transaction: 'tran_demo',
    amount: 990,
    amount_paid: 990,
    amount_due: 990,
  };
  const tx = {
    id: 'tran_demo',
    object: 'transaction',
    mode: 'test',
    type: 'payment',
    status: 'paid',
    currency: 'USD',
    amount_paid: 990,
    order: order.id,
  };
  let created = 0,
    queries = 0;
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://test-api.creem.io');
    if (url.pathname.includes('/products/')) return Response.json(product);
    if (init.method === 'POST') {
      ++created;
      checkout.request_id = JSON.parse(init.body).request_id;
    } else ++queries;
    return Response.json(url.pathname === '/v1/transactions' ? tx : checkout);
  };
  return { billing, secret, checkout, order, tx, fetchImpl, calls: () => ({ created, queries }) };
}

test('Creem Pro requires a matching verified receipt, isolates mock upgrades and rechecks signed refund events', async (t) => {
  const opts = fixture(t);
  const mock = createPlans(opts);
  await mock.upgrade('alice');
  mock.mock(mock.plan('alice').pending.id, 'alice', 'pay');
  const { billing, secret, checkout, order, tx, fetchImpl, calls } = provider();
  const plans = createPlans({ ...opts, billing, fetchImpl });
  assert.equal(plans.plan('alice').tier, 'free');
  await Promise.all([plans.upgrade('alice'), assert.rejects(plans.upgrade('alice'), { status: 409 })]);
  const { id } = plans.plan('alice').pending;
  assert.equal(calls().created, 1);
  assert.throws(() => plans.mock(id, 'alice', 'pay'), { status: 404 });
  assert.equal(await plans.sync(id, 'alice'), 'pending');
  const event = Buffer.from(
    JSON.stringify({
      id: 'evt_1',
      eventType: 'checkout.completed',
      object: { ...checkout, status: 'completed' },
    }),
  );
  const sign = (body) => createHmac('sha256', secret).update(body).digest('hex');
  const before = calls().queries;
  await assert.rejects(plans.webhook(event, token()), { status: 400 });
  assert.equal(calls().queries, before);
  await plans.webhook(event, sign(event));
  assert.equal(plans.plan('alice').tier, 'free');
  Object.assign(checkout, { status: 'completed', order });
  await plans.webhook(event, sign(event));
  await plans.webhook(event, sign(event));
  assert.equal(plans.plan('alice').tier, 'pro');
  const refund = Buffer.from(
    JSON.stringify({
      id: 'evt_2',
      eventType: 'refund.created',
      object: { mode: 'test', object: 'refund', order: { id: order.id } },
    }),
  );
  tx.refunded_amount = 990;
  await plans.webhook(refund, sign(refund));
  assert.equal(plans.plan('alice').tier, 'free');
  tx.refunded_amount = 0;
  await plans.webhook(event, sign(event));
  assert.equal(plans.plan('alice').tier, 'free');
  assert.equal(mock.plan('alice').tier, 'pro');
});

test('automatic checks resume after restart, share concurrent reads and revoke a refunded purchase after a price change', async (t) => {
  const fixtureData = fixture(t);
  const { billing, fetchImpl, calls, checkout, order, tx } = provider();
  let clock = 1_800_000_000_000;
  const options = { ...fixtureData, now: () => clock, billing, fetchImpl };
  let plans = createPlans(options);
  await plans.upgrade('alice');
  const { id } = plans.plan('alice').pending;
  assert.equal(plans.plan('alice').autoSync, true);
  assert.deepEqual(plans.plan('bob').history, []);
  assert.deepEqual(createPlans(fixtureData).plan('alice').history, []);
  await plans.reconcile();
  assert.deepEqual(calls(), { created: 1, queries: 0 });
  clock += 30_000;
  await Promise.all([
    plans.reconcile(),
    plans.sync(id, 'alice'),
    assert.rejects(plans.sync(id, 'bob'), { status: 404 }),
  ]);
  assert.deepEqual(calls(), { created: 1, queries: 1 });
  assert.equal(plans.plan('alice').tier, 'free');
  await plans.stop();
  plans = createPlans(options);
  await plans.reconcile();
  assert.equal(calls().queries, 1);
  Object.assign(checkout, { status: 'completed', order });
  clock += 30_000;
  await plans.reconcile();
  assert.equal(plans.plan('alice').limit, 10);
  assert.deepEqual(calls(), { created: 1, queries: 3 });
  assert.equal(plans.plan('alice').history[0].lastCheckedAt, new Date(clock).toISOString());
  assert.equal(plans.plan('alice').history[0].checkFailed, false);
  assert.equal(JSON.stringify(plans.plan('alice')).includes(checkout.id), false);
  plans = createPlans({ ...options, billing: { ...billing, productId: 'prod_new', amount: 1990 } });
  tx.refunded_amount = 1;
  clock += 3600_000;
  await plans.reconcile();
  assert.equal(calls().queries, 3);
  clock += 11 * 3600_000;
  await plans.reconcile();
  const state = plans.plan('alice');
  assert.equal(state.tier, 'free');
  assert.equal(state.amount, 1990);
  assert.equal(state.history[0].amount, 990);
  assert.equal(state.history[0].status, 'refunded');
  clock += 86400_000;
  await plans.reconcile();
  assert.deepEqual(calls(), { created: 1, queries: 5 });
});

test('failed checks back off across restarts, and old or disabled checks require explicit refresh', async (t) => {
  const { billing, checkout, fetchImpl, calls } = provider();
  let clock = 1_800_000_000_000;
  const options = { ...fixture(t), now: () => clock, billing, fetchImpl };
  const plans = createPlans(options);
  await plans.upgrade('alice');
  const { id } = plans.plan('alice').pending;
  let failures = 0;
  const offline = createPlans({
    ...options,
    fetchImpl: async (_url, init) => {
      if (init.method === 'GET') failures++;
      throw Error('private upstream service failure');
    },
  });
  clock += 30_000;
  await offline.reconcile();
  assert.equal(offline.plan('alice').history[0].checkFailed, true);
  assert.ok(!JSON.stringify(offline.plan('alice')).includes('private'));
  clock += 30_000;
  await offline.reconcile();
  assert.equal(failures, 2);
  clock += 30_000;
  const restarted = createPlans(options);
  await restarted.reconcile();
  assert.equal(calls().queries, 0);
  clock += 30_000;
  const disabled = createPlans({ ...options, billing: { ...billing, autoSync: false } });
  assert.equal(disabled.plan('alice').autoSync, false);
  await disabled.reconcile();
  assert.equal(calls().queries, 0);
  await restarted.reconcile();
  assert.equal(calls().queries, 1);
  assert.equal(restarted.plan('alice').history[0].checkFailed, false);
  clock += 86400_000;
  checkout.status = 'expired';
  await restarted.reconcile();
  assert.equal(restarted.plan('alice').autoSync, false);
  assert.equal(calls().queries, 1);
  assert.equal(await restarted.sync(id, 'alice'), 'cancelled');
  assert.deepEqual(calls(), { created: 1, queries: 2 });
});

test('history is capped at five even with identical timestamps and abandoned creates never trigger a POST', async (t) => {
  const options = { ...fixture(t), now: () => 100 };
  const mock = createPlans(options);
  const ids = [];
  for (let index = 0; index < 7; index++) {
    await mock.upgrade('alice');
    const { id } = mock.plan('alice').pending;
    ids.unshift(id);
    mock.mock(id, 'alice', 'cancel');
  }
  assert.deepEqual(
    mock.plan('alice').history.map((r) => r.id),
    ids.slice(0, 5),
  );
  assert.equal(mock.plan('alice').autoSync, false);
  let attempts = 0;
  const { billing } = provider();
  const external = createPlans({
    ...options,
    billing,
    fetchImpl: async () => {
      attempts++;
      throw Error('offline');
    },
  });
  await assert.rejects(external.upgrade('alice'), { status: 502 });
  assert.equal(external.plan('alice').history[0].status, 'cancelled');
  assert.equal(external.plan('alice').history.length, 1);
  await external.reconcile();
  assert.equal(attempts, 1);
});

test('correcting a failed product preflight permits a new checkout after restart', async (t) => {
  const options = fixture(t);
  const { billing, fetchImpl, calls } = provider();
  const wrong = createPlans({ ...options, billing: { ...billing, amount: 1990 }, fetchImpl });
  await assert.rejects(wrong.upgrade('alice'), { status: 502 });
  const rejected = wrong.plan('alice').history[0];
  assert.equal(rejected.status, 'cancelled');
  assert.equal(calls().created, 0);

  const fixed = createPlans({ ...options, billing, fetchImpl });
  await fixed.upgrade('alice');
  const state = fixed.plan('alice');
  assert.notEqual(state.pending.id, rejected.id);
  assert.equal(state.amount, 990);
  assert.equal(calls().created, 1);
});

test('a lost checkout response leaves one unresolved record and never repeats the POST', async (t) => {
  const options = fixture(t);
  const { billing, fetchImpl, calls } = provider();
  const interrupted = createPlans({
    ...options,
    billing,
    fetchImpl: async (url, init) => {
      const response = await fetchImpl(url, init);
      if (init.method === 'POST') throw Error('lost response');
      return response;
    },
  });
  await assert.rejects(interrupted.upgrade('alice'), { status: 502 });
  const original = interrupted.plan('alice').history[0];
  assert.equal(original.status, 'creating');
  for (const amount of [990, 1990]) {
    const plans = createPlans({
      ...options,
      billing: { ...billing, amount },
      fetchImpl,
      now: () => Date.now() + 60_000,
    });
    await plans.reconcile();
    await assert.rejects(plans.upgrade('alice'), { status: 409 });
    assert.deepEqual(plans.plan('alice').history, [original]);
  }
  assert.deepEqual(calls(), { created: 1, queries: 0 });
});

for (const scenario of ['paid', 'initial', 'error', 'initial error']) {
  test(`signed refund waits for a fresh check after an in-flight ${scenario} read`, async (t) => {
    const { billing, checkout, order, tx, secret, fetchImpl, calls } = provider();
    const captured = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let delay = false;
    const plans = createPlans({
      ...fixture(t),
      billing: { ...billing, autoSync: false },
      fetchImpl: async (url, init) => {
        const snapshot = await fetchImpl(url, init);
        if (delay && new URL(url).pathname === '/v1/transactions') {
          delay = false;
          captured.resolve();
          await resume.promise;
          if (scenario.endsWith('error')) throw Error('timeout');
        }
        return snapshot;
      },
    });
    await plans.upgrade('alice');
    const { id } = plans.plan('alice').pending;
    Object.assign(checkout, { status: 'completed', order });
    const initial = scenario.startsWith('initial');
    if (!initial) await plans.sync(id, 'alice');

    delay = true;
    const old = plans.sync(id, 'alice');
    await captured.promise;
    tx.refunded_amount = 990;
    const body = Buffer.from(
      JSON.stringify({
        id: 'evt_refund',
        eventType: 'refund.created',
        object: { mode: 'test', object: 'refund', order: order.id },
      }),
    );
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    const notifications = Promise.all([plans.webhook(body, signature), plans.webhook(body, signature)]);
    resume.resolve();
    if (scenario.endsWith('error')) await assert.rejects(old, { status: 502 });
    else assert.equal(await old, 'paid');
    await notifications;
    assert.equal(plans.plan('alice').tier, 'free');
    assert.equal(plans.plan('alice').history[0].status, 'refunded');
    assert.equal(plans.plan('alice').history[0].checkFailed, false);
    assert.deepEqual(calls(), { created: 1, queries: initial ? 4 : 6 });
  });
}
