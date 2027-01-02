import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { handle } from '../cloud/edge/api.mjs';
import { parsePrompt } from '../lib/prompt.ts';
import { OnePay } from '../packages/sdk/index.js';

const origin = 'https://billing.example.test';
const otherOrigin = 'https://elsewhere.example.test';
const owner = 'opaque-owner-1';
const otherOwner = 'opaque-owner-2';
const customerId = 'opaque-buyer-1';
const prompt = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const offer = { free: 1, pack: 20, cny: 1990, usd: 499 };
const projectInput = { name: 'CopyLab', prompt };
const monthlyInput = {
  name: 'Monthly CopyLab',
  prompt: '每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。',
};

// Only the database driver is emulated. Run the deployed SQL against real in-memory
// SQLite, yielding before each statement so two HTTP calls can interleave their reads.
function memoryD1(t) {
  const sqlite = new DatabaseSync(':memory:');
  let beforeUpdate;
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
        if (beforeUpdate && sql.startsWith('UPDATE projects')) {
          const call = beforeUpdate;
          beforeUpdate = undefined;
          await call();
        }
        const { changes } = sqlite.prepare(sql).run(...params);
        return { meta: { changes } };
      },
    };
  }
  return {
    prepare: prepared,
    beforeNextUpdate(fn) {
      beforeUpdate = fn;
    },
  };
}

function fixture(t, serviceGrants = '') {
  const db = memoryD1(t);
  const dispatch = (url, init, ownerId, grants = serviceGrants) => {
    const req = new Request(new URL(url, origin), init);
    assert.equal(new URL(req.url).origin, origin);
    return handle(req, db, ownerId, parsePrompt, (text) => text, grants);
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
  async function create(who = owner, input = projectInput) {
    const response = await manage(who, '', input);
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
  return { dispatch, create, manage, sdk, form, db };
}

const reserve = (client, taskId) => client.reserve({ customerId, taskId });
const checkout = (client, channel = 'creem', idempotencyKey = 'buy-1') =>
  client.createCheckout({ customerId, channel, idempotencyKey });
const denied = (response) => assert.ok([401, 403, 404].includes(response.status), response.status);
const submitted = (response) => assert.ok([200, 303].includes(response.status), response.status);

test('monthly checkout rechecks competing payment links on a lost D1 write race', async (t) => {
  const f = fixture(t);
  const { client, project } = await f.create(owner, monthlyInput);
  assert.equal(project.billing, 'monthly');
  assert.deepEqual(project.channels, ['alipay', 'wechat', 'creem']);
  await client.commit((await reserve(client, 'first')).id);
  const [wx, creem] = await Promise.all([
    checkout(client, 'wechat', 'domestic'),
    checkout(client, 'creem', 'overseas'),
  ]);
  const [submitWx, submitCreem] = await Promise.all([f.form(wx), f.form(creem)]);
  // The first request has read its snapshot, but the competing request wins
  // the compare-and-swap before the first can persist the new entitlement.
  f.db.beforeNextUpdate(async () => submitted(await submitWx()));
  submitted(await submitCreem());
  for (const response of await Promise.all([submitWx(), submitCreem()])) submitted(response);
  const { items } = await client.listOrders({ customerId });
  assert.equal(items.length, 2);
  assert.equal(items.find((o) => o.id === wx.id).status, 'paid');
  assert.equal(items.find((o) => o.id === creem.id).status, 'cancelled');
  const balance = await client.balance(customerId);
  assert.equal(balance.available, 20);
  assert.equal(balance.wechat, 20);
  assert.equal(balance.creem, 0);
  assert.equal(balance.subscription.orderId, wx.id);
  assert.equal((await client.settlements()).pending.USD.sales, 0);
  await assert.rejects(checkout(client, 'alipay', 'third'), {
    status: 409,
    code: 'subscription_active',
  });
});

test('monthly status, cancellation and renewal are scoped to one customer and one paid order', async (t) => {
  const f = fixture(t);
  const { client } = await f.create(owner, monthlyInput);
  assert.equal((await client.subscription(customerId)).status, 'none');
  const first = await checkout(client, 'wechat');
  submitted(await (await f.form(first))());
  const active = await client.subscription(customerId);
  assert.equal(active.status, 'active');
  assert.equal(active.orderId, first.id);
  assert.equal(active.remaining, 20);
  assert.ok(Date.parse(active.periodEnd) > Date.parse(active.periodStart));
  assert.deepEqual((await client.balance(customerId)).subscription, active);
  const other = 'unrelated-customer';
  assert.equal((await client.subscription(other)).status, 'none');
  await assert.rejects(client.cancelSubscription(other, first.id), { status: 404 });
  assert.deepEqual(await client.subscription(customerId), active);
  const [a, b] = await Promise.all([
    client.cancelSubscription(customerId, first.id),
    client.cancelSubscription(customerId, first.id),
  ]);
  assert.deepEqual(a, { ...active, status: 'cancelled' });
  assert.deepEqual(b, a);
  assert.equal((await client.balance(customerId)).available, 21);
  await assert.rejects(checkout(client, 'creem', 'duplicate'), {
    status: 409,
    code: 'subscription_active',
  });
  await client.refund(first.id);
  assert.equal((await client.subscription(customerId)).status, 'none');
  assert.equal((await client.balance(customerId)).available, 1);
  const second = await checkout(client, 'creem', 'renew');
  submitted(await (await f.form(second))());
  await assert.rejects(client.cancelSubscription(customerId, first.id), {
    status: 409,
    code: 'subscription_inactive',
  });
  const renewed = await client.subscription(customerId);
  assert.equal(renewed.status, 'active');
  assert.equal(renewed.orderId, second.id);
});

test('WeChat monthly purchases, closed statements and refund credits remain in CNY', async (t) => {
  const f = fixture(t);
  const { project, client } = await f.create(owner, monthlyInput);
  const order = await checkout(client, 'wechat');
  assert.equal(order.amount, 1990);
  assert.equal(order.currency, 'CNY');
  const html = await (await f.dispatch(order.checkoutUrl)).text();
  assert.match(html, /微信支付 · CNY/);
  assert.match(html, /不自动续费/);
  submitted(await (await f.form(order))());
  const path = '/' + project.id;
  const view = async () => (await (await f.manage(owner, path)).json()).data;
  const ready = await view();
  assert.deepEqual(ready.statement.pending.CNY, {
    sales: 1,
    refunds: 0,
    gross: 1990,
    reversed: 0,
    fee: 20,
    net: 1970,
  });
  assert.equal(ready.statement.pending.USD.gross, 0);
  const close = async (revision) => {
    const response = await f.manage(owner, path + '/close', { revision });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const closed = await close(ready.statement.revision);
  assert.equal(closed.fees.buckets.CNY.due, 20);
  const batchId = closed.fees.batchId;
  const csv = path + '/settlements/' + batchId + '.csv';
  const sale = await (await f.manage(owner, csv)).text();
  assert.match(sale, /,sale,CNY,1990,20,1970/);
  assert.equal(
    (await f.manage(owner, path + '/collect', { batchId, currency: 'CNY', confirm: true })).status,
    200,
  );
  await client.refund(order.id);
  const reversal = await close((await view()).statement.revision);
  assert.equal(reversal.fees.buckets.CNY.credit, 20);
  assert.equal(reversal.fees.buckets.USD.credit, 0);
  assert.equal(await (await f.manage(owner, csv)).text(), sale);
  assert.equal((await client.settlements()).batches[0].totals.CNY.net, -1970);
});

test('usage is a read-only, aggregated snapshot scoped by merchant session or project key', async (t) => {
  let now = Date.UTC(2028, 0, 15, 12);
  t.mock.method(Date, 'now', () => now);
  const f = fixture(t);
  const { project, apiKey, client } = await f.create(owner, monthlyInput);
  const other = await f.create(otherOwner, monthlyInput);
  const path = '/' + project.id + '/usage';
  assert.equal((await f.manage(null, path)).status, 401);
  assert.equal((await f.manage(otherOwner, path)).status, 404);
  assert.equal((await f.dispatch('/v1/usage', {}, owner)).status, 401);
  const headers = { Authorization: 'Bearer ' + apiKey };
  assert.equal((await f.dispatch('/v1/usage', { headers: { ...headers, Origin: origin } })).status, 403);
  assert.equal(
    (
      await f.dispatch('/v1/usage?project=' + project.id, {
        headers: { Authorization: 'Bearer ' + other.apiKey },
      })
    ).status,
    400,
  );
  assert.equal((await f.dispatch('/console/projects' + path, { headers })).status, 401);
  await client.commit((await reserve(client, 'trial')).id);
  const order = await checkout(client, 'wechat');
  submitted(await (await f.form(order))());
  const paid = await reserve(client, 'paid-task');
  await Promise.all([client.commit(paid.id), client.commit(paid.id)]);
  await client.release((await reserve(client, 'released-task')).id);
  await reserve(client, 'idle-task');
  now += 300000;
  const snapshot = async () => {
    const row = await f.db
      .prepare('SELECT revision,state FROM projects WHERE id=?')
      .bind(project.id)
      .first();
    assert.equal(JSON.parse(row.state).holds.at(-1).status, 'reserved');
    return [row.revision, createHash('sha256').update(row.state).digest('hex')];
  };
  const before = await snapshot();
  const consoleResponse = await f.manage(owner, path);
  assert.equal(consoleResponse.status, 200);
  assert.match(consoleResponse.headers.get('cache-control'), /no-store/);
  const report = (await consoleResponse.json()).data;
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await client.usage(), report);
  assert.deepEqual(await snapshot(), before);
  const raw = JSON.stringify(report);
  for (const secret of [
    owner,
    customerId,
    project.id,
    project.name,
    apiKey,
    order.id,
    order.checkoutUrl,
    paid.id,
    paid.taskId,
    'released-task',
    'idle-task',
  ])
    assert.ok(!raw.includes(secret), 'usage included a private value');
  assert.equal(report.days.length, 30);
  const totals = {
    committed: 2,
    customers: 1,
    free: 1,
    paid: 1,
    alipay: 0,
    wechat: 1,
    creem: 0,
    monthly: 1,
    reserved: 0,
    released: 1,
    expired: 1,
  };
  assert.deepEqual(report.days.at(-1), { date: '2028-01-15', ...totals });
  assert.deepEqual(report.totals, { 7: totals, 30: totals });
  assert.equal((await other.client.usage()).totals[7].committed, 0);
  const rotated = await f.manage(owner, '/' + project.id + '/rotate', {});
  assert.equal(rotated.status, 200);
  await assert.rejects(client.usage(), { status: 401 });
  assert.deepEqual(await f.sdk((await rotated.json()).data.apiKey).usage(), report);
});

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
  assert.equal(health.version, '0.8.0');
  assert.equal(health.release, '1.6.0');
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

test('two accounts independently buy, spend, close, collect and reverse with identical input IDs', async (t) => {
  const f = fixture(t);
  async function merchant(who, channel, unit, fee) {
    const { project, client } = await f.create(who);
    const path = '/' + project.id;
    const manage = (suffix = '', data) => f.manage(who, path + suffix, data);
    const call = async (...args) => {
      const response = await manage(...args);
      assert.equal(response.status, 200);
      return (await response.json()).data;
    };
    const listing = (await (await f.manage(who)).json()).data.projects;
    assert.deepEqual(listing, [project]);
    await client.commit((await reserve(client, 'trial')).id);
    const [order, replay] = await Promise.all([checkout(client, channel), checkout(client, channel)]);
    assert.equal(order.id, replay.id);
    submitted(await (await f.form(order))());
    const job = await reserve(client, 'paid');
    assert.equal(job.source, channel);
    await client.commit(job.id);
    assert.equal((await client.balance(customerId)).available, offer.pack - 1);
    const { revision } = (await call()).statement;
    return { who, client, path, manage, call, unit, fee, order, job, revision };
  }
  const [a, b] = await Promise.all([
    merchant(owner, 'alipay', 'CNY', 20),
    merchant(otherOwner, 'creem', 'USD', 5),
  ]);
  assert.notEqual(a.path, b.path);
  assert.notEqual(a.order.id, b.order.id);
  assert.notEqual(a.job.id, b.job.id);
  assert.notEqual(a.revision, b.revision);
  await Promise.all(
    [a, b].map(async (m, i) => {
      const peer = [b, a][i];
      await assert.rejects(m.client.refund(peer.order.id), { status: 404 });
      await assert.rejects(m.client.getReservation(peer.job.id), { status: 404 });
      assert.equal((await m.manage('/close', { revision: peer.revision })).status, 409);
      const { fees } = await m.call('/close', { revision: m.revision });
      assert.equal(fees.buckets[m.unit].due, m.fee);
      assert.equal(fees.buckets[peer.unit].due, 0);
      const receipt = { currency: m.unit, batchId: fees.batchId, confirm: true };
      assert.equal((await f.manage(peer.who, m.path + '/collect', receipt)).status, 404);
      assert.equal((await peer.manage('/collect', receipt)).status, 409);
      const { fees: paid } = await m.call('/collect', receipt);
      assert.equal(paid.receipts.length, 1);
      assert.equal(paid.receipts[0].amount, m.fee);
      const csv = '/settlements/' + fees.batchId + '.csv';
      assert.equal((await f.manage(peer.who, m.path + csv)).status, 404);
      assert.equal((await peer.manage(csv)).status, 404);
      const text = await (await m.manage(csv)).text();
      assert.ok(text.includes(m.order.id) && !text.includes(peer.order.id));
      assert.ok(!text.includes(customerId) && !text.includes(m.order.checkoutUrl));
    }),
  );
  const unaffected = await b.call();
  for (const m of [a, b]) {
    await m.client.refund(m.order.id);
    const { statement } = await m.call();
    const { fees } = await m.call('/close', { revision: statement.revision });
    assert.equal(fees.buckets[m.unit].credit, m.fee);
    assert.equal((await m.client.balance(customerId)).available, 0);
    assert.equal((await m.client.settlements()).batches.length, 2);
    if (m === a) assert.deepEqual(await b.call(), unaffected);
  }
});

test('racing key rotations preserve the winning key and fence pending writes using its predecessor', async (t) => {
  const f = fixture(t);
  const { project, client } = await f.create();
  const rotate = () => f.manage(owner, '/' + project.id + '/rotate', {});
  let current;
  const win = async () => {
    const response = await rotate();
    assert.equal(response.status, 200);
    current = f.sdk((await response.json()).data.apiKey);
  };
  f.db.beforeNextUpdate(win);
  const stale = await rotate();
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, 'key_changed');
  await assert.rejects(client.project(), { status: 401 });
  assert.equal((await current.project()).id, project.id);
  f.db.beforeNextUpdate(win);
  await assert.rejects(checkout(current), { status: 401 });
  assert.deepEqual((await current.listOrders()).items, []);
});

test('console and SDK task IDs cannot silently replay different work', async (t) => {
  const f = fixture(t);
  const { project, client } = await f.create();
  const run = (taskId) => f.manage(owner, '/' + project.id + '/run', { taskId, text: 'hello' });
  const hold = (taskId) => client.reserve({ customerId: 'demo-buyer', taskId: 'copylab:' + taskId });
  const fromSdk = await hold('a');
  assert.equal((await run('a')).status, 409);
  assert.equal((await client.getReservation(fromSdk.id)).status, 'reserved');
  await client.release(fromSdk.id);
  assert.equal((await run('b')).status, 200);
  await assert.rejects(hold('b'), { status: 409, code: 'task_conflict' });
  assert.equal((await client.balance('demo-buyer')).available, 0);
});

async function rejectCredentialFields(f, apiKey, secret) {
  const post = (url, data, key = 'order') =>
    f.dispatch('/v1/' + url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(data),
    });
  for (const response of [
    await post('checkouts', { customerId: secret, channel: 'creem' }),
    await post('checkouts', { customerId, channel: 'alipay' }, secret),
    await post('reservations', { customerId, taskId: 'task-' + secret }),
  ]) {
    assert.equal(response.status, 400);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.ok(!(await response.text()).includes(secret));
  }
  const record = JSON.stringify(await f.db.prepare('SELECT * FROM projects').first());
  assert.ok(!record.includes(secret) && !record.includes(apiKey) && !record.includes(owner));
}

test('account IDs are never coerced and credentials cannot be recorded as business data', async (t) => {
  const f = fixture(t);
  const { project, apiKey } = await f.create();
  for (const who of [true, {}, [owner], 31, ' ', owner + ' ', '\ud800', apiKey]) {
    assert.equal((await f.manage(who)).status, 401);
    assert.equal((await f.manage(who, '/' + project.id + '/rotate', {})).status, 401);
  }
  const run = await f.manage(owner, '/' + project.id + '/run', { taskId: 'a', text: apiKey });
  assert.equal(run.status, 400);
  assert.ok(!(await run.text()).includes(apiKey));
  await rejectCredentialFields(f, apiKey, apiKey);
});

test('storage errors never expose provider codes or messages to API consumers', async () => {
  const db = {
    prepare() {
      throw Object.assign(Error('sensitive internal details'), { status: 403, code: 'storage_error' });
    },
  };
  const response = await handle(new Request(origin + '/healthz'), db);
  assert.equal(response.status, 500);
  const { error, requestId } = await response.json();
  assert.equal(error.code, 'internal_error');
  assert.ok(!error.message.includes('sensitive'));
  assert.equal(requestId, response.headers.get('x-request-id'));
});

const serviceKey = () => 'op_service_' + randomBytes(32).toString('hex');
const grant = (key) => createHash('sha256').update(key).digest('hex');
const merchantPath = '/v1/merchant/projects';
const auth = (key) => ({ Authorization: 'Bearer ' + key });

function merchantApi(f, token) {
  return async (suffix = '', data, status = 200) => {
    const response = await f.dispatch(merchantPath + suffix, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { ...auth(token), 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    assert.equal(response.status, status);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const text = await response.text();
    assert.ok(!text.includes(token) && !text.includes(grant(token)));
    return JSON.parse(text).data;
  };
}

test('merchant endpoint accepts only a granted service credential without a browser origin', async (t) => {
  const token = serviceKey();
  const f = fixture(t, grant(token));
  const { apiKey, project } = await f.create();
  const list = (headers, grants) => f.dispatch(merchantPath, { headers }, owner, grants);
  for (const headers of [
    {},
    auth(apiKey),
    auth(serviceKey()),
    { Authorization: token },
    { Authorization: 'Basic ' + token },
  ]) {
    assert.equal((await list(headers)).status, 401);
  }
  for (const grants of ['', token, grant(serviceKey()), '0' + grant(token), grant(token) + '0']) {
    assert.equal((await list(auth(token), grants)).status, 401);
  }
  for (const Origin of [origin, otherOrigin, 'null']) {
    assert.equal((await list({ ...auth(token), Origin })).status, 403);
  }
  assert.deepEqual((await (await list(auth(token))).json()).data.projects, []);
  assert.equal((await f.dispatch('/console/projects', { headers: auth(token) })).status, 401);
  assert.equal((await f.dispatch('/v1/project', { headers: auth(token) })).status, 401);
  await merchantApi(f, token)('/' + project.id, undefined, 404);
});

test('service merchants isolate equal project names, restrict actions and rotate individual SDK keys', async (t) => {
  const first = serviceKey(),
    second = serviceKey();
  const f = fixture(t, [grant(first), grant(second)].join(','));
  const a = merchantApi(f, first),
    b = merchantApi(f, second);
  const [one, two, browser] = await Promise.all([a('', projectInput), b('', projectInput), f.create()]);
  const path = '/' + one.project.id;
  assert.equal(new Set([one.project.id, two.project.id, browser.project.id]).size, 3);
  assert.deepEqual((await a()).projects, [one.project]);
  assert.deepEqual((await b()).projects, [two.project]);
  assert.deepEqual((await (await f.manage(owner)).json()).data.projects, [browser.project]);
  await a('', projectInput, 409);
  await b(path, undefined, 404);
  await b(path + '/rotate', {}, 404);
  await b(path + '/status', { enabled: false }, 404);
  assert.equal((await f.manage(owner, path)).status, 404);
  for (const action of ['run', 'checkout', 'pay', 'cancel', 'refund', 'close', 'collect']) {
    await a(path + '/' + action, {}, 404);
  }
  const client = f.sdk(one.apiKey),
    peer = f.sdk(two.apiKey);
  assert.deepEqual(await client.project(), one.project);
  await a(path + '/status', { enabled: false });
  await assert.rejects(checkout(client), { status: 403 });
  assert.equal((await peer.project()).enabled, true);
  await a(path + '/status', { enabled: true });
  const order = await checkout(client);
  submitted(await (await f.form(order))());
  const report = await a(path);
  assert.equal(report.orders[0].id, order.id);
  assert.equal(report.totals.USD.amount, offer.usd);
  assert.ok(
    !JSON.stringify(report).includes(one.apiKey) && !Object.hasOwn(report.orders[0], 'checkoutUrl'),
  );
  assert.equal((await b('/' + two.project.id)).orders.length, 0);
  const replacement = await a(path + '/rotate', {});
  await assert.rejects(client.project(), { status: 401 });
  assert.equal((await f.sdk(replacement.apiKey).getOrder(order.id)).status, 'paid');
  assert.deepEqual(await peer.project(), two.project);
  await assert.rejects(peer.getOrder(order.id), { status: 404 });
  const rows = JSON.stringify((await f.db.prepare('SELECT * FROM projects').all()).results);
  for (const key of [
    first,
    second,
    grant(first),
    grant(second),
    one.apiKey,
    two.apiKey,
    replacement.apiKey,
  ]) {
    assert.ok(!rows.includes(key));
  }
});

test('valid service credentials cannot be persisted in SDK order or reservation fields', async (t) => {
  const token = serviceKey(),
    f = fixture(t, grant(token));
  const { apiKey } = await merchantApi(f, token)('', projectInput);
  const client = f.sdk(apiKey);
  await rejectCredentialFields(f, apiKey, token);
  assert.equal((await client.listOrders()).items.length, 0);
  assert.equal((await client.balance(customerId)).available, offer.free);
});

test('concurrent project creation enforces uniqueness and the ten-project limit per owner', async (t) => {
  const f = fixture(t);
  const create = (name) => f.manage(owner, '', { name, prompt });
  const same = await Promise.all(Array.from({ length: 4 }, () => create(projectInput.name)));
  assert.deepEqual(same.map((response) => response.status).sort(), [200, 409, 409, 409]);
  const remaining = await Promise.all(Array.from({ length: 12 }, (_, i) => create('Project-' + i)));
  assert.equal(remaining.filter((r) => r.status === 200).length, 9);
  assert.equal(remaining.filter((r) => r.status === 409).length, 3);
  assert.equal((await (await f.manage(owner)).json()).data.projects.length, 10);
  const { project } = await f.create(otherOwner);
  assert.deepEqual((await (await f.manage(otherOwner)).json()).data.projects, [project]);
});
