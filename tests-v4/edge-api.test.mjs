import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { handle } from '../cloud/edge/api.mjs';
import { OnePay } from '../packages/sdk/index.js';

const origin = 'https://billing.example.test';
const otherOrigin = 'https://elsewhere.example.test';
const owner = 'opaque-owner-1';
const otherOwner = 'opaque-owner-2';
const customerId = 'opaque-buyer-1';
const prompt = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const offer = { free: 1, pack: 20, cny: 1990, usd: 499 };
const projectInput = { name: 'CopyLab', prompt };

// Only the database driver is emulated. Run the deployed SQL against real in-memory
// SQLite, yielding before each statement so two HTTP calls can interleave their reads.
function memoryD1(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec('PRAGMA foreign_keys=ON');
  sqlite.exec(readFileSync(new URL('../cloud/edge/schema.sql', import.meta.url), 'utf8'));
  function prepared(sql, params = []) {
    return {
      bind: (...values) => prepared(sql, values),
      async first(column) {
        await yieldTurn();
        const row = sqlite.prepare(sql).get(...params);
        if (!row) return null;
        return column === undefined ? { ...row } : row[column];
      },
      async all() {
        await yieldTurn();
        const rows = sqlite.prepare(sql).all(...params);
        return { results: rows.map((row) => ({ ...row })) };
      },
      async run() {
        await yieldTurn();
        const { changes } = sqlite.prepare(sql).run(...params);
        return { meta: { changes } };
      },
    };
  }
  return { prepare: prepared };
}

function fixture(t) {
  const db = memoryD1(t);
  const parsePrompt = (text) => {
    if (text !== prompt) throw Error('Invalid pricing prompt');
    return { ...offer };
  };
  const dispatch = (url, init, ownerId) => {
    const req = new Request(new URL(url, origin), init);
    assert.equal(new URL(req.url).origin, origin);
    return handle(req, db, ownerId, parsePrompt, (text) => text);
  };
  const sdk = (apiKey) => new OnePay({ apiKey, baseUrl: origin, fetch: dispatch });
  const manage = (who, path = '', body, source = origin) =>
    dispatch(
      '/console/projects' + path,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', ...(source && { Origin: source }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      who,
    );
  async function create(who = owner) {
    const response = await manage(who, '', projectInput);
    assert.ok(response.ok, 'create project returned ' + response.status);
    const { data } = await response.json();
    assert.deepEqual(data.project.offer, offer);
    return { ...data, client: sdk(data.apiKey) };
  }
  async function form(order) {
    assert.equal(new URL(order.checkoutUrl).origin, origin);
    const page = await dispatch(order.checkoutUrl);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(!html.includes(customerId) && !html.includes('op_test_'));
    const nonce = html.match(/name="nonce" value="([^"]+)"/)?.[1];
    assert.ok(nonce);
    return (action = 'pay', source = origin, token = nonce) =>
      dispatch(order.checkoutUrl, {
        method: 'POST',
        headers: source ? { Origin: source } : {},
        body: new URLSearchParams({ nonce: token, action }),
      });
  }
  return { dispatch, create, manage, sdk, form };
}

const reserve = (client, taskId) => client.reserve({ customerId, taskId });
const checkout = (client, channel = 'creem', idempotencyKey = 'buy-1') =>
  client.createCheckout({ customerId, channel, idempotencyKey });
const denied = (response) => assert.ok([401, 403, 404].includes(response.status), response.status);
const submitted = (response) => assert.ok([200, 303].includes(response.status), response.status);

test('edge console binds projects to the signed-in owner, verifies origin and rotates keys', async (t) => {
  const f = fixture(t);
  denied(await f.manage(null));
  denied(await f.manage(null, '', projectInput));
  denied(await f.manage(owner, '', projectInput, otherOrigin));
  denied(await f.manage(owner, '', projectInput, null));
  const { project, client, apiKey } = await f.create();
  const listing = await f.manage(owner);
  assert.ok(listing.ok);
  const text = await listing.text();
  assert.ok(text.includes(project.id) && !text.includes(apiKey));
  const others = await f.manage(otherOwner);
  assert.ok(others.ok && !(await others.text()).includes(project.id));
  const base = '/' + project.id + '/';
  for (const [op, body] of [
    ['rotate', {}],
    ['status', { enabled: false }],
  ]) {
    denied(await f.manage(otherOwner, base + op, body));
    denied(await f.manage(owner, base + op, body, otherOrigin));
  }
  assert.equal((await client.project()).enabled, true);
  const hold = await reserve(client, 'before-rotation');
  const response = await f.manage(owner, base + 'rotate', {});
  assert.ok(response.ok);
  const { data } = await response.json();
  assert.equal(data.project.id, project.id);
  assert.ok(apiKey !== data.apiKey);
  await assert.rejects(client.project(), { status: 401 });
  const renewed = f.sdk(data.apiKey);
  assert.ok((await f.manage(owner, base + 'status', { enabled: false })).ok);
  await assert.rejects(checkout(renewed), { status: 403 });
  await assert.rejects(reserve(renewed, 'paused'), { status: 403 });
  await renewed.release(hold.id);
  assert.ok((await f.manage(owner, base + 'status', { enabled: true })).ok);
  assert.equal((await renewed.balance(customerId)).available, 1);
});

test('edge developer API rejects missing keys, forged pricing and cross-project access', async (t) => {
  const f = fixture(t);
  const { client, apiKey } = await f.create();
  const { client: second } = await f.create(otherOwner);
  assert.equal((await f.dispatch('/v1/project', {}, owner)).status, 401);
  const headers = { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' };
  const post = (body, extra) =>
    f.dispatch('/v1/checkouts', {
      method: 'POST',
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    });
  const intent = { customerId, channel: 'creem' };
  assert.equal((await post(intent)).status, 400);
  assert.equal((await post({ ...intent, amount: 1 }, { 'Idempotency-Key': 'price' })).status, 400);
  assert.equal((await f.dispatch('/v1/orders?limit=101', { headers })).status, 400);
  const order = await checkout(client);
  const hold = await reserve(client, 'same');
  await assert.rejects(second.getOrder(order.id), { status: 404 });
  await assert.rejects(second.refund(order.id), { status: 404 });
  await assert.rejects(second.getReservation(hold.id), { status: 404 });
  await assert.rejects(second.commit(hold.id), { status: 404 });
  assert.equal((await second.listOrders()).items.length, 0);
  assert.equal((await second.balance(customerId)).available, 1);
  assert.notEqual((await checkout(second)).id, order.id);
});

test('edge concurrent reservations and retries cannot overspend or release twice', async (t) => {
  const { client } = await fixture(t).create();
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) => reserve(client, 't' + i)),
  );
  const wins = results.filter((r) => r.status === 'fulfilled');
  assert.equal(wins.length, 1);
  assert.equal(results.filter((r) => r.reason?.status === 402).length, 7);
  const { id } = wins[0].value;
  assert.equal((await client.balance(customerId)).available, 0);
  await Promise.all([client.release(id), client.release(id)]);
  assert.equal((await client.balance(customerId)).available, 1);
  const holds = await Promise.all(Array.from({ length: 8 }, () => reserve(client, 'retry')));
  assert.equal(new Set(holds.map((h) => h.id)).size, 1);
  assert.equal((await client.balance(customerId)).reserved, 1);
  const settled = await Promise.allSettled([client.commit(holds[0].id), client.release(holds[0].id)]);
  assert.equal(settled.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(settled.filter((r) => r.reason?.status === 409).length, 1);
  const state = (await client.getReservation(holds[0].id)).status;
  assert.ok(['released', 'committed'].includes(state));
  const balance = await client.balance(customerId);
  assert.equal(balance.available, state === 'released' ? 1 : 0);
  assert.equal(balance.reserved, 0);
});

for (const channel of ['alipay', 'creem']) {
  test('edge ' + channel + ' simulated checkout, task retry, refund and cancellation', async (t) => {
    const f = fixture(t);
    const { client } = await f.create();
    await client.commit((await reserve(client, 'first')).id);
    await assert.rejects(reserve(client, 'second'), { status: 402 });
    const [a, b] = await Promise.all([checkout(client, channel), checkout(client, channel)]);
    assert.equal(a.id, b.id);
    assert.equal(a.amount, channel === 'alipay' ? 1990 : 499);
    assert.equal(a.currency, channel === 'alipay' ? 'CNY' : 'USD');
    assert.equal((await client.listOrders({ customerId })).items.length, 1);
    await assert.rejects(checkout(client, channel === 'alipay' ? 'creem' : 'alipay'), { status: 409 });
    const submit = await f.form(a);
    denied(await submit('pay', otherOrigin));
    denied(await submit('pay', null));
    denied(await submit('pay', origin, 'bad-nonce'));
    assert.equal((await client.getOrder(a.id)).status, 'pending');
    const paid = await Promise.all([submit(), submit()]);
    submitted(paid[0]);
    submitted(paid[1]);
    assert.equal((await client.getOrder(a.id)).status, 'paid');
    assert.equal((await client.balance(customerId)).available, 20);
    const holds = await Promise.all(Array.from({ length: 6 }, () => reserve(client, 'second')));
    assert.equal(new Set(holds.map((h) => h.id)).size, 1);
    await assert.rejects(client.refund(a.id), { status: 409 });
    await Promise.all(holds.map((h) => client.commit(h.id)));
    assert.equal((await reserve(client, 'second')).status, 'committed');
    const delivered = await client.getOrder(a.id);
    assert.equal(delivered.remaining, 19);
    assert.equal(delivered.fee, channel === 'alipay' ? 20 : 5);
    assert.equal(delivered.net + delivered.fee, delivered.amount);
    assert.equal((await client.balance(customerId)).available, 19);
    assert.equal((await client.refund(a.id)).status, 'refunded');
    assert.equal((await client.refund(a.id)).remaining, 0);
    await submit();
    assert.equal((await client.getOrder(a.id)).status, 'refunded');
    assert.equal((await client.balance(customerId)).available, 0);
    const next = await checkout(client, channel, 'buy-2');
    const page = await client.listOrders({ customerId, limit: 1 });
    assert.equal(page.items[0].id, next.id);
    assert.ok(page.nextCursor);
    const older = await client.listOrders({ customerId, limit: 1, cursor: page.nextCursor });
    assert.equal(older.items[0].id, a.id);
    assert.equal(older.nextCursor, null);
    const cancel = await f.form(next);
    submitted(await cancel('cancel'));
    await cancel('pay');
    assert.equal((await client.getOrder(next.id)).status, 'cancelled');
    assert.equal((await client.balance(customerId)).available, 0);
  });
}

test('edge concurrent refund and paid reservation settle in one consistent order', async (t) => {
  const f = fixture(t);
  const { client } = await f.create();
  await client.commit((await reserve(client, 'trial')).id);
  const purchase = await checkout(client);
  submitted(await (await f.form(purchase))());
  const [usage, refund] = await Promise.allSettled([
    reserve(client, 'paid'),
    client.refund(purchase.id),
  ]);
  if (usage.status === 'fulfilled') {
    assert.equal(refund.status, 'rejected');
    assert.equal(refund.reason.status, 409);
    assert.equal((await client.getOrder(purchase.id)).remaining, 19);
    await client.release(usage.value.id);
    await client.refund(purchase.id);
  } else {
    assert.equal(usage.reason.status, 402);
    assert.equal(refund.status, 'fulfilled');
    assert.equal(refund.value.status, 'refunded');
  }
  const balance = await client.balance(customerId);
  assert.equal(balance.available, 0);
  assert.equal(balance.reserved, 0);
});

test('edge console purchase resumes the same task exactly once on the SDK ledger', async (t) => {
  const f = fixture(t);
  const { project, client } = await f.create();
  const path = '/' + project.id;
  const call = async (op, body, status = 200) => {
    const response = await f.manage(owner, path + '/' + op, body);
    assert.equal(response.status, status);
    return response.json();
  };
  denied(await f.manage(otherOwner, path));
  const first = { taskId: 'a', text: 'string' };
  const second = { taskId: 'b', text: 'second' };
  await call('run', { taskId: '-invalid', text: 'text' }, 400);
  const trial = await call('run', first);
  assert.equal(trial.data.result, first.text);
  assert.equal(trial.data.balance.available, 0);
  assert.equal((await call('run', second, 402)).error.code, 'insufficient_credits');
  const purchase = { channel: 'creem', requestId: 'buy' };
  const pending = (await call('checkout', purchase)).data;
  const id = pending.selectedId;
  assert.ok(id && !Object.hasOwn(pending.orders[0], 'checkoutUrl'));
  assert.equal((await call('checkout', purchase)).data.selectedId, id);
  denied(await f.manage(otherOwner, path + '/pay', { id }));
  assert.equal((await client.getOrder(id)).status, 'pending');
  const paid = (await call('pay', { id })).data;
  assert.equal(paid.balance.available, 20);
  assert.equal(paid.totals.USD.amount, 499);
  assert.equal(paid.totals.USD.fee, 5);
  assert.equal(paid.totals.CNY.amount, 0);
  assert.equal((await call('run', { ...first, text: 'different' }, 409)).error.code, 'task_conflict');
  const retries = await Promise.all([call('run', second), call('run', second)]);
  for (const { data } of retries) {
    assert.equal(data.result, second.text);
    assert.equal(data.balance.available, 19);
  }
  await call('pay', { id });
  const order = await client.getOrder(id);
  assert.equal(order.remaining, 19);
  assert.equal((await client.balance(order.customerId)).available, 19);
  const refunded = (await call('refund', { id })).data;
  assert.equal(refunded.balance.available, 0);
  assert.equal(refunded.totals.USD.fee, 0);
  assert.equal((await client.getOrder(id)).status, 'refunded');
});

test('edge batch includes a refund once, rejects stale or duplicate closes, and protects downloads', async (t) => {
  const f = fixture(t),
    { project, client } = await f.create();
  const path = '/' + project.id;
  const close = (revision) => f.manage(owner, path + '/close', { revision });
  const snapshot = async () => (await (await f.manage(owner, path)).json()).data.statement;
  const paid = async (channel) => {
    const order = await checkout(client, channel, channel);
    submitted(await (await f.form(order))());
    return order;
  };
  const a = await paid('alipay');
  const stale = await snapshot();
  const b = await paid('creem');
  assert.equal((await close(stale.revision)).status, 409);
  const ready = await snapshot();
  assert.equal((await f.manage(otherOwner, path + '/close', { revision: ready.revision })).status, 404);
  assert.deepEqual(
    (await Promise.all([close(ready.revision), close(ready.revision)])).map((x) => x.status).sort(),
    [200, 409],
  );
  const doc = await client.settlements();
  assert.equal(doc.batches.length, 1);
  assert.equal(doc.batches[0].totals.CNY.net, 1970);
  assert.equal(doc.batches[0].totals.USD.net, 494);
  assert.ok(!('revision' in doc));
  const csv = path + '/settlements/' + doc.batches[0].id + '.csv';
  const initial = await (await f.manage(owner, csv)).text();
  assert.ok(initial.includes(a.id) && initial.includes(b.id) && !initial.includes(customerId));
  assert.equal((await f.manage(otherOwner, csv)).status, 404);
  assert.equal((await f.manage(null, csv)).status, 401);
  await client.refund(b.id);
  await client.refund(b.id);
  assert.equal(await (await f.manage(owner, csv)).text(), initial);
  const refund = await snapshot();
  assert.deepEqual(refund.pending.USD, {
    sales: 0,
    refunds: 1,
    gross: 0,
    reversed: 499,
    fee: -5,
    net: -494,
  });
  assert.equal((await close(refund.revision)).status, 200);
  assert.equal((await snapshot()).revision, null);
  assert.equal((await client.settlements()).batches.length, 2);
});

test('private fee simulation requires confirmation and a current bill, with one receipt per currency', async (t) => {
  const f = fixture(t);
  const health = await (await f.dispatch('/healthz')).json();
  assert.equal(health.version, '0.7.0');
  assert.equal(health.mode, 'test');
  const { project, client } = await f.create();
  const path = '/' + project.id;
  const inspect = async () => (await (await f.manage(owner, path)).json()).data;
  const close = async () => {
    const revision = (await inspect()).statement.revision;
    const response = await f.manage(owner, path + '/close', { revision });
    assert.equal(response.status, 200);
    return (await response.json()).data.fees;
  };
  const pay = async (channel, key) => {
    const order = await checkout(client, channel, key);
    submitted(await (await f.form(order))());
    return order;
  };
  const collect = (body) => f.manage(owner, path + '/collect', body);
  const a = await pay('alipay', 'first');
  assert.equal((await inspect()).fees.buckets.CNY.due, 0);
  const first = await close();
  const prior = { batchId: first.batchId, currency: 'CNY', confirm: true };
  assert.equal(first.buckets.CNY.due, 20);
  await pay('creem', 'second');
  assert.equal((await collect(prior)).status, 409);
  const second = await close();
  assert.equal((await collect(prior)).status, 409);
  const cny = { ...prior, batchId: second.batchId };
  const usd = { ...cny, currency: 'USD' };
  denied(await f.manage(null, path + '/collect', cny));
  denied(await f.manage(otherOwner, path + '/collect', cny));
  denied(await f.manage(owner, path + '/collect', cny, otherOrigin));
  for (const change of [
    { confirm: false },
    { confirm: undefined },
    { confirm: 'true' },
    { amount: 1 },
    { currency: 'EUR' },
  ]) {
    assert.equal((await collect({ ...cny, ...change })).status, 400);
  }
  assert.deepEqual((await inspect()).fees.receipts, []);
  const before = await client.settlements();
  const race = await Promise.all([collect(cny), collect(cny), collect(usd)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 200, 409]);
  assert.deepEqual(await client.settlements(), before);
  const paid = (await inspect()).fees;
  assert.equal(paid.receipts.length, 2);
  assert.deepEqual(paid.buckets.CNY, { fee: 20, collected: 20, due: 0, credit: 0 });
  assert.deepEqual(paid.buckets.USD, { fee: 5, collected: 5, due: 0, credit: 0 });
  await client.refund(a.id);
  await pay('creem', 'third');
  const reversed = await close();
  assert.deepEqual(reversed.buckets.CNY, { fee: 0, collected: 20, due: 0, credit: 20 });
  assert.deepEqual(reversed.buckets.USD, { fee: 10, collected: 5, due: 5, credit: 0 });
  assert.equal((await collect({ ...cny, batchId: reversed.batchId })).status, 409);
  assert.equal((await collect(usd)).status, 409);
  await pay('alipay', 'fourth');
  const offset = await close();
  assert.deepEqual(offset.buckets.CNY, { fee: 20, collected: 20, due: 0, credit: 0 });
  await pay('alipay', 'fifth');
  const next = await close();
  assert.deepEqual(next.buckets.CNY, { fee: 40, collected: 20, due: 20, credit: 0 });
  assert.equal((await collect({ ...cny, batchId: next.batchId })).status, 200);
  assert.equal((await inspect()).fees.receipts[0].amount, 20);
});

test('fee balances include batches beyond the latest twenty on older snapshots without receipts', async (t) => {
  const f = fixture(t);
  const { project, client } = await f.create();
  const path = '/' + project.id;
  const inspect = async () => (await (await f.manage(owner, path)).json()).data;
  for (let i = 0; i < 21; i++) {
    const order = await checkout(client, 'creem', 'bulk-' + i);
    submitted(await (await f.form(order))());
    const { revision } = (await inspect()).statement;
    assert.equal((await f.manage(owner, path + '/close', { revision })).status, 200);
  }
  const { statement, fees } = await inspect();
  assert.equal(statement.batches.length, 20);
  assert.equal(fees.batchCount, 21);
  assert.equal(fees.buckets.USD.due, 105);
  const receipt = await f.manage(owner, path + '/collect', {
    currency: 'USD',
    batchId: fees.batchId,
    confirm: true,
  });
  assert.equal(receipt.status, 200);
  assert.equal((await inspect()).fees.receipts[0].amount, 105);
});
