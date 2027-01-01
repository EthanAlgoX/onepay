import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { createCreem, CreemPreflightError } from './creem.mjs';

// Every API request in this suite goes to an in-memory fetch implementation.
const key = (mode) => 'creem_' + mode + '_' + randomBytes(12).toString('hex');
const config = {
  mode: 'test',
  amount: 1999,
  origin: 'http://127.0.0.1:8787',
  apiKey: key('test'),
  webhookSecret: randomBytes(32).toString('hex'),
  productId: 'prod_onepay',
};
const reference = 'pro_42';
const args = { reference, returnUrl: config.origin + '/app/return' };
const product = {
  object: 'product',
  id: config.productId,
  billing_type: 'onetime',
  price: config.amount,
  currency: 'USD',
  mode: 'test',
  status: 'active',
};
const checkout = {
  id: 'ch_42',
  object: 'checkout',
  status: 'pending',
  request_id: reference,
  product: product.id,
  mode: 'test',
  units: 1,
  checkout_url: 'https://creem.io/test/checkout/prod_onepay/ch_42',
};
const order = {
  id: 'ord_42',
  object: 'order',
  mode: 'test',
  type: 'onetime',
  product: product.id,
  status: 'paid',
  transaction: 'tran_42',
  amount: config.amount,
  currency: 'USD',
  amount_paid: config.amount,
  amount_due: config.amount,
};
const completed = { ...checkout, status: 'completed', order, product };
const tx = {
  id: order.transaction,
  mode: 'test',
  type: 'payment',
  object: 'transaction',
  order: order.id,
  amount_paid: config.amount,
  currency: 'USD',
  status: 'paid',
};
const lookup = { reference, checkoutId: checkout.id };
const settled = { status: 'paid', orderId: order.id };
const reversed = { ...settled, status: 'refunded' };

function stub(responses, overrides) {
  const calls = [];
  const provider = createCreem({ ...config, ...overrides }, async (url, options) => {
    calls.push({ url, options });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return Response.json(next);
  });
  return { provider, calls };
}

test('Creem Pro creates a fixed one-time USD checkout and verifies order plus transaction', async () => {
  const { provider, calls } = stub([product, checkout, completed, tx]);
  assert.deepEqual(await provider.create(args), { checkoutId: checkout.id, url: checkout.checkout_url });
  assert.deepEqual(await provider.verify(lookup), settled);
  assert.deepEqual(
    calls.map(({ url, options }) => [options.method, url]),
    [
      ['GET', 'https://test-api.creem.io/v1/products/prod_onepay'],
      ['POST', 'https://test-api.creem.io/v1/checkouts'],
      ['GET', 'https://test-api.creem.io/v1/checkouts?checkout_id=ch_42'],
      ['GET', 'https://test-api.creem.io/v1/transactions?transaction_id=tran_42'],
    ],
  );
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    product_id: config.productId,
    units: 1,
    request_id: reference,
  });
  for (const { options } of calls) {
    assert.ok(options.headers['x-api-key'] === config.apiKey);
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
  }
  assert.equal(JSON.stringify(provider).includes(config.apiKey), false);
  assert.equal(JSON.stringify(provider).includes(config.webhookSecret), false);
});

test('live mode needs an explicit boolean, HTTPS site and matching credentials', async () => {
  const live = { apiKey: key('live'), mode: 'live', origin: 'https://billing.example', allowLive: true };
  for (const invalid of [
    { mode: 'off' },
    { apiKey: live.apiKey },
    { productId: '../prod_2' },
    { amount: 0 },
    { amount: 1.1 },
    { origin: 'https://user@example.com' },
    { origin: 'http://example.com' },
    { ...live, allowLive: '1' },
    { ...live, allowLive: undefined },
    { ...live, origin: config.origin },
    { ...live, apiKey: config.apiKey },
  ])
    assert.throws(() => stub([], invalid), /configuration/);
  const { provider, calls } = stub(
    [
      { ...product, mode: 'prod' },
      { ...checkout, mode: 'prod', checkout_url: 'https://www.creem.io/checkout/prod_onepay/ch_42' },
      completed,
    ],
    live,
  );
  await provider.create({ reference, returnUrl: live.origin + '/app/return' });
  assert.equal(JSON.parse(calls[1].options.body).success_url, live.origin + '/app/return');
  await assert.rejects(provider.verify(lookup), /mismatch/);
  assert.ok(calls.every(({ url }) => new URL(url).origin === 'https://api.creem.io'));
});

test('test API accepts sandbox entities and events, but production never accepts them', async () => {
  const mode = 'sandbox';
  const item = { ...product, mode };
  const receipt = { ...completed, mode, product: item, order: { ...order, mode } };
  const transaction = { ...tx, mode };
  const event = Buffer.from(
    JSON.stringify({ id: 'evt_test', eventType: 'checkout.completed', object: receipt }),
  );
  const signature = createHmac('sha256', config.webhookSecret).update(event).digest('hex');
  const { provider, calls } = stub([item, { ...checkout, mode }, receipt, transaction]);
  assert.equal((await provider.create(args)).checkoutId, checkout.id);
  assert.equal(provider.webhook(event, signature), checkout.id);
  assert.deepEqual(await provider.verify(lookup), settled);
  assert.ok(calls.every(({ url }) => new URL(url).origin === 'https://test-api.creem.io'));
  const live = { apiKey: key('live'), mode: 'live', origin: 'https://billing.example', allowLive: true };
  const production = stub([receipt, transaction], live).provider;
  assert.throws(() => production.webhook(event, signature), /Invalid Creem webhook/);
  await assert.rejects(production.verify(lookup), /mismatch/);
  await assert.rejects(
    stub([receipt, { ...transaction, mode: 'prod' }]).provider.verify(lookup),
    /mismatch/,
  );
});

test('only production accepts an exact Creem hosted URL for the requested checkout ID', async () => {
  const live = { apiKey: key('live'), mode: 'live', origin: 'https://billing.example', allowLive: true };
  const liveArgs = { reference, returnUrl: live.origin + '/app/return' };
  const hosted = 'https://checkout.creem.io/' + checkout.id;
  const create = (url) =>
    stub(
      [
        { ...product, mode: 'prod' },
        { ...checkout, mode: 'prod', checkout_url: url },
      ],
      live,
    ).provider.create(liveArgs);
  assert.deepEqual(await create(hosted), { checkoutId: checkout.id, url: hosted });
  for (const url of [
    hosted + '_other',
    hosted + '?next=other',
    hosted + '#fragment',
    'http://checkout.creem.io/' + checkout.id,
    'https://checkout.creem.io.example/' + checkout.id,
    'https://buyer@checkout.creem.io/' + checkout.id,
  ])
    await assert.rejects(create(url), /mismatch/);
  await assert.rejects(
    stub([product, { ...checkout, checkout_url: hosted }]).provider.create(args),
    /mismatch/,
  );
});

test('absent amount_due still requires both the paid order and full matching transaction', async () => {
  const receipt = { ...completed, order: { ...order, amount_due: undefined } };
  assert.deepEqual(await stub([receipt, tx]).provider.verify(lookup), settled);
  for (const amount_paid of [undefined, 0, order.amount - 1, order.amount + 1]) {
    const underpaid = { ...receipt, order: { ...receipt.order, amount_paid } };
    await assert.rejects(stub([underpaid, { ...tx, amount_paid }]).provider.verify(lookup), /mismatch/);
    await assert.rejects(stub([receipt, { ...tx, amount_paid }]).provider.verify(lookup), /mismatch/);
  }
  await assert.rejects(
    stub([receipt, { ...tx, order: 'ord_other' }]).provider.verify(lookup),
    /mismatch/,
  );
});

test('rejects wrong site, SKU, price, checkout identity or checkout destination', async () => {
  const { provider, calls } = stub([]);
  for (const returnUrl of ['https://other.example', 'http://buyer@127.0.0.1:8787/pay', '/bad'])
    await assert.rejects(provider.create({ reference, returnUrl }));
  await assert.rejects(provider.create({ ...args, reference: '' }));
  await assert.rejects(provider.verify({ ...lookup, checkoutId: 'ch_a&other=x' }));
  assert.equal(calls.length, 0);
  for (const override of [
    { id: 'prod_other' },
    { currency: 'EUR' },
    { billing_type: 'recurring' },
    { status: 'archived' },
    { mode: 'prod' },
    { price: 100 },
    { pay_what_you_want: true },
  ]) {
    const simulated = stub([{ ...product, ...override }]);
    await assert.rejects(simulated.provider.create(args), /mismatch/);
    assert.equal(simulated.calls.length, 1);
  }
  for (const override of [
    { request_id: 'other' },
    { product: 'prod_other' },
    { subscription: 'sub_fake' },
    { units: 2 },
    { status: 'completed' },
    { mode: 'prod' },
    { custom_price: 1 },
    { discount: 'dis_1' },
    { checkout_url: 'https://creem.io.example/test/checkout/prod_onepay/ch_42' },
    { checkout_url: checkout.checkout_url + '_other' },
    { checkout_url: checkout.checkout_url.replace('/test/', '/') },
  ])
    await assert.rejects(
      stub([product, { ...checkout, ...override }]).provider.create(args),
      /mismatch/,
    );
});

test('checkout completion alone never activates Pro', async () => {
  for (const status of ['pending', 'processing', 'expired']) {
    assert.deepEqual(await stub([{ ...checkout, status }]).provider.verify(lookup), {
      status: status === 'expired' ? 'cancelled' : 'pending',
    });
  }
  for (const patch of [
    { id: 'ch_wrong' },
    { order: null },
    { request_id: 'wrong' },
    { status: 'unknown' },
    { product: { ...product, price: 2000 } },
  ])
    await assert.rejects(stub([{ ...completed, ...patch }, tx]).provider.verify(lookup), /mismatch/);
  for (const patch of [
    { id: '' },
    { status: 'pending' },
    { mode: 'prod' },
    { currency: 'EUR' },
    { amount: 100 },
    { amount_paid: 1998 },
    { amount_due: 2000 },
    { tax_amount: -1 },
    { discount_amount: 10 },
    { product: 'prod_wrong' },
    { type: 'recurring' },
    { transaction: null },
  ]) {
    const receipt = { ...completed, order: { ...order, ...patch } };
    await assert.rejects(stub([receipt, tx]).provider.verify(lookup), /mismatch/);
  }
  for (const patch of [
    { id: 'tran_other' },
    { order: 'ord_other' },
    { status: 'declined' },
    { amount_paid: 1 },
    { currency: 'CAD' },
    { type: 'invoice' },
    { mode: 'prod' },
    { refunded_amount: -1 },
  ])
    await assert.rejects(stub([completed, { ...tx, ...patch }]).provider.verify(lookup), /mismatch/);
});

test('verifies taxes and FX independently, and observes a reversal on a paid order', async () => {
  const taxed = { ...order, amount_due: 2099, amount_paid: 2099, tax_amount: 100 };
  const local = { ...taxed, fx_currency: 'GBP', fx_amount_paid: 1699 };
  assert.deepEqual(
    await stub([
      { ...completed, order: taxed },
      { ...tx, amount_paid: 2099 },
    ]).provider.verify(lookup),
    settled,
  );
  assert.deepEqual(
    await stub([
      { ...completed, order: local },
      { ...tx, currency: 'GBP', amount_paid: 1699 },
    ]).provider.verify(lookup),
    settled,
  );
  for (const patch of [
    { status: 'refunded' },
    { status: 'partialRefund' },
    { status: 'chargedBack' },
    { status: 'chargeback' },
    { refunded_amount: 100 },
  ])
    assert.deepEqual(await stub([completed, { ...tx, ...patch }]).provider.verify(lookup), reversed);
});

test('a signed event supplies at most an ID for reconciliation, never a payment status', () => {
  const { provider, calls } = stub([]);
  const sign = (raw) => createHmac('sha256', config.webhookSecret).update(raw).digest('hex');
  const hook = (eventType, object) => {
    const raw = Buffer.from(JSON.stringify({ eventType, id: 'evt_1', object }));
    return provider.webhook(raw, sign(raw));
  };
  assert.equal(hook('checkout.completed', completed), checkout.id);
  assert.equal(hook('subscription.active', {}), null);
  assert.equal(hook('refund.created', { mode: 'test', object: 'refund', checkout }), checkout.id);
  assert.deepEqual(hook('dispute.created', { mode: 'test', object: 'dispute', transaction: tx }), {
    orderId: tx.order,
  });
  assert.deepEqual(hook('refund.created', { mode: 'test', object: 'refund', order }), {
    orderId: order.id,
  });
  assert.throws(() => hook('checkout.completed', { ...completed, mode: 'prod' }));
  assert.throws(() => provider.webhook('{}', sign('{ }')));
  assert.throws(() => provider.webhook('{}', 'invalid'));
  assert.throws(() => provider.webhook('not json', sign('not json')));
  assert.throws(() => stub([], { webhookSecret: '' }).provider.webhook('{}', sign('{}')));
  assert.equal(calls.length, 0);
});

test('a lost response or provider error never retries checkout creation or leaks private data', async () => {
  for (const error of [new Error(config.apiKey), new Response(config.apiKey, { status: 502 })]) {
    const { provider, calls } = stub([product, error]);
    await assert.rejects(provider.create(args), { message: 'Creem request failed' });
    assert.equal(calls.length, 2);
  }
});

test('only errors before checkout submission are marked safe to replace', async () => {
  for (const failed of [new Error('offline'), { ...product, price: 1 }]) {
    const { provider, calls } = stub([failed]);
    await assert.rejects(provider.create(args), CreemPreflightError);
    assert.deepEqual(
      calls.map((call) => call.options.method),
      ['GET'],
    );
  }
  for (const failed of [new Error('offline'), { ...checkout, request_id: 'wrong' }]) {
    const { provider, calls } = stub([product, failed]);
    await assert.rejects(provider.create(args), (error) => !(error instanceof CreemPreflightError));
    assert.deepEqual(
      calls.map((call) => call.options.method),
      ['GET', 'POST'],
    );
  }
});
