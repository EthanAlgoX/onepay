import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { OnePay, OnePayDirect, OnePayError } from '@onepay-dev/sdk';

const baseUrl = 'https://billing.example.invalid';
const apiKey = 'op_direct_' + randomBytes(32).toString('hex');
const testKey = 'op_test_' + randomBytes(32).toString('hex');
const serviceKey = 'op_service_' + randomBytes(32).toString('hex');
const options = { baseUrl, apiKey };
const id = 'dir_' + 'd'.repeat(32);
const customerId = 'client:4';
const idempotencyKey = 'intent-17';
const pending = {
  id,
  customerId,
  status: 'pending',
  amount: 499,
  currency: 'USD',
  mode: 'test',
  createdAt: '2027-01-01T00:00:00.000Z',
};
const link = 'https://www.creem.io/test/checkout/prod_example/ch_example';
const reply = (data) => Response.json({ data });

test('direct SDK uses only the direct merchant API and an explicit sync', async () => {
  const calls = [];
  const direct = new OnePayDirect({
    ...options,
    fetch: async (url, init) => {
      assert.equal(init.headers.Authorization, 'Bearer ' + apiKey);
      assert.ok(!('OAI-Sites-Authorization' in init.headers));
      assert.ok(!url.includes(apiKey) && !init.body?.includes(apiKey));
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.credentials, 'omit');
      assert.ok(init.signal instanceof AbortSignal);
      calls.push([
        url,
        init.method,
        init.headers['Idempotency-Key'],
        init.body && JSON.parse(init.body),
      ]);
      if (url.endsWith('/sync')) return reply({ ...pending, status: 'paid', privateReceipt: 'omit' });
      if (url.endsWith('/checkouts')) return reply({ ...pending, checkoutUrl: link });
      return reply(pending);
    },
  });
  assert.equal(direct.refund, undefined);
  assert.equal(direct.reserve, undefined);
  assert.equal(direct.settlements, undefined);
  assert.ok(![JSON.stringify(direct), inspect(direct)].some((s) => s.includes(apiKey)));
  const order = await direct.createCheckout({
    customerId,
    idempotencyKey,
    amount: 1,
    channel: 'alipay',
    mode: 'live',
  });
  assert.deepEqual(order, { ...pending, checkoutUrl: link });
  assert.deepEqual(await direct.getOrder(id), pending);
  assert.deepEqual(await direct.sync(id), { ...pending, status: 'paid' });
  assert.deepEqual(calls, [
    [baseUrl + '/v1/direct/checkouts', 'POST', idempotencyKey, { customerId }],
    [baseUrl + '/v1/direct/orders/' + id, 'GET', undefined, undefined],
    [baseUrl + '/v1/direct/orders/' + id + '/sync', 'POST', undefined, {}],
  ]);
});

test('direct and simulated credentials, options and order IDs cannot be mixed', async () => {
  assert.throws(() => new OnePay(options), TypeError);
  assert.throws(
    () => new OnePay({ apiKey: testKey, baseUrl: 'https://demo.demo.chatgpt.site', sitesToken: apiKey }),
    TypeError,
  );
  for (const invalid of [
    { apiKey: testKey },
    { apiKey: 'creem_test_example' },
    { apiKey: undefined },
    { sitesToken: 'demo' },
    { baseUrl: 'http://billing.example.invalid' },
    { baseUrl: baseUrl + '/v1' },
  ]) {
    assert.throws(() => new OnePayDirect({ ...options, ...invalid }), TypeError);
  }
  let calls = 0;
  const direct = new OnePayDirect({
    ...options,
    fetch: async () => {
      calls++;
    },
  });
  for (const bad of [undefined, 'ord_' + 'a'.repeat(32), id + '/sync', '..', apiKey, 1]) {
    await assert.rejects(direct.getOrder(bad), TypeError);
    await assert.rejects(direct.sync(bad), TypeError);
  }
  for (const bad of [undefined, '', '..', 'a/b', apiKey, testKey, serviceKey]) {
    await assert.rejects(direct.createCheckout({ customerId: bad, idempotencyKey }), TypeError);
    await assert.rejects(direct.createCheckout({ customerId, idempotencyKey: bad }), TypeError);
  }
  assert.equal(calls, 0);
});

test('direct receipts reject mismatched orders, unsafe redirects, wrong modes and invalid status', async () => {
  for (const override of [
    { id: 'dir_' + '0'.repeat(32) },
    { customerId: serviceKey },
    { mode: 'unknown' },
    { status: 'completed' },
    { currency: 'CNY' },
    { amount: -1 },
    { amount: 0.1 },
    { checkoutUrl: 'https://checkout.creem.io.evil.invalid/ch_1' },
    { checkoutUrl: link, mode: 'live' },
    { checkoutUrl: link, status: 'paid' },
    { checkoutUrl: link + '?secret=x' },
    { checkoutUrl: link + '#fragment' },
    { checkoutUrl: link.replace('https:', 'http:') },
  ]) {
    const direct = new OnePayDirect({
      ...options,
      fetch: async () => reply({ ...pending, ...override }),
    });
    await assert.rejects(direct.getOrder(id), { code: 'invalid_response' });
  }
  const wrong = new OnePayDirect({
    ...options,
    fetch: async () => reply({ ...pending, customerId: 'other' }),
  });
  await assert.rejects(wrong.createCheckout({ customerId, idempotencyKey }), {
    code: 'invalid_response',
  });
  for (const checkoutUrl of [
    'https://checkout.creem.io/ch_demo',
    'https://creem.io/checkout/prod_demo/chk_demo',
  ]) {
    const direct = new OnePayDirect({
      ...options,
      fetch: async () => reply({ ...pending, mode: 'live', checkoutUrl }),
    });
    assert.equal((await direct.getOrder(id)).checkoutUrl, checkoutUrl);
  }
});

test('direct checkout errors never echo credentials or retry a write', async () => {
  for (const fail of [
    () => reply({ ...pending, customerId: apiKey }),
    () => Response.json({ error: { code: apiKey, message: apiKey } }, { status: 401 }),
    () => Response.json({ error: {} }, { status: 401, headers: { 'x-request-id': apiKey } }),
    () => new Response(null, { status: 307, headers: { Location: baseUrl } }),
    () => {
      throw Error(apiKey);
    },
  ]) {
    let calls = 0;
    const direct = new OnePayDirect({
      ...options,
      fetch: async () => {
        calls++;
        return fail();
      },
    });
    await assert.rejects(direct.createCheckout({ customerId, idempotencyKey }), (e) => {
      assert.ok(e instanceof OnePayError);
      assert.ok(![inspect(e), String(e), JSON.stringify(e)].some((s) => s.includes(apiKey)));
      return true;
    });
    assert.equal(calls, 1);
  }
});

const totals = { sales: 0, refunds: 1, gross: 0, reversed: 499, fee: -5 };
const invoice = {
  id: 'fee_' + 'b'.repeat(32),
  createdAt: pending.createdAt,
  sales: 1,
  refunds: 0,
  gross: 499,
  reversed: 0,
  fee: 5,
  amount: 3,
  status: 'paid',
  paidAt: pending.createdAt,
};
const report = { pending: totals, revision: 'e'.repeat(64), credit: 0, invoices: [invoice] };

test('direct fees use a read-only merchant request and expose only report fields', async () => {
  const direct = new OnePayDirect({
    ...options,
    fetch: async (url, init) => {
      assert.equal(url, baseUrl + '/v1/direct/fees');
      assert.equal(init.method, 'GET');
      assert.equal(init.body, undefined);
      assert.equal(init.headers.Authorization, 'Bearer ' + apiKey);
      assert.equal(init.headers['Idempotency-Key'], undefined);
      return reply({
        ...report,
        details: 'omit',
        pending: { ...totals, customerId },
        invoices: [{ ...invoice, reference: 'omit' }],
      });
    },
  });
  assert.deepEqual(await direct.fees(), report);
  assert.equal(new OnePay({ baseUrl, apiKey: testKey }).fees, undefined);
  const empty = {
    pending: { sales: 0, refunds: 0, gross: 0, reversed: 0, fee: 0 },
    revision: null,
    credit: 3,
    invoices: [],
  };
  assert.deepEqual(
    await new OnePayDirect({ ...options, fetch: async () => reply(empty) }).fees(),
    empty,
  );
});

test('direct fees reject malformed amounts, ids and inconsistent collection status', async () => {
  for (const fields of [
    { credit: -1 },
    { credit: 0.5 },
    { revision: null },
    { pending: { ...totals, fee: NaN } },
    { invoices: null },
    { invoices: [null] },
    { invoices: [{ ...invoice, id }] },
    { invoices: [{ ...invoice, paidAt: null }] },
    { invoices: [{ ...invoice, status: 'open' }] },
    { invoices: [{ ...invoice, status: 'credited', paidAt: null }] },
    { invoices: [{ ...invoice, amount: 6 }] },
  ]) {
    const direct = new OnePayDirect({ ...options, fetch: async () => reply({ ...report, ...fields }) });
    await assert.rejects(direct.fees(), { code: 'invalid_response' });
  }
});
