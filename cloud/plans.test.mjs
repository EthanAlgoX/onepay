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

test('Creem Pro requires a matching verified receipt, isolates mock upgrades and rechecks signed refund events', async (t) => {
  const opts = fixture(t);
  const mock = createPlans(opts);
  await mock.upgrade('alice');
  mock.mock(mock.plan('alice').pending.id, 'alice', 'pay');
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
  const plans = createPlans({ ...opts, billing, fetchImpl });
  assert.equal(plans.plan('alice').tier, 'free');
  await Promise.all([plans.upgrade('alice'), assert.rejects(plans.upgrade('alice'), { status: 409 })]);
  const { id } = plans.plan('alice').pending;
  assert.equal(created, 1);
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
  const before = queries;
  await assert.rejects(plans.webhook(event, token()), { status: 400 });
  assert.equal(queries, before);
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
