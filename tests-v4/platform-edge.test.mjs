import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { parsePrompt } from '../lib/prompt.ts';
import { publicApi } from '../cloud/edge/platform.mjs';
import { OnePay } from '../packages/sdk/index.js';

const origin = 'https://onepay.example.test';
const owner = 'hosted-owner';
const consolePath = '/console/projects';
const adminPath = '/ops-api/projects';
const input = {
  name: 'CopyLab',
  prompt: '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
};
const hex = () => randomBytes(32).toString('hex');
const digest = (value) => createHash('sha256').update(value).digest('hex');

async function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys=ON');
  for (const schema of [
    'schema',
    'email-schema',
    'store-schema',
    'ops-schema',
    'plan-schema',
    'referral-schema',
    'commercial-schema',
    'growth-schema',
  ]) {
    sql.exec(readFileSync(new URL('../cloud/edge/' + schema + '.sql', import.meta.url), 'utf8'));
  }
  const prepare = (statement, args = []) => ({
    bind: (...params) => prepare(statement, params),
    async first() {
      await yieldTurn();
      return sql.prepare(statement).get(...args) ?? null;
    },
    async all() {
      await yieldTurn();
      return { results: sql.prepare(statement).all(...args) };
    },
    async run() {
      await yieldTurn();
      return { meta: sql.prepare(statement).run(...args) };
    },
    batchRun: () => ({ meta: sql.prepare(statement).run(...args) }),
  });
  const db = {
    prepare,
    batch: (ops) => {
      sql.exec('BEGIN');
      try {
        const results = ops.map((op) => op.batchRun());
        sql.exec('COMMIT');
        return results;
      } catch (err) {
        sql.exec('ROLLBACK');
        throw err;
      }
    },
  };
  const secret = 'op_ops_' + hex();
  const operatorHash = digest(secret);
  const api = async (path, body, options = {}) => {
    const { who, cookie = '', source = origin, config = { operatorHash }, headers = {} } = options;
    const req = new Request(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        ...(body !== undefined ? { 'content-type': 'application/json', origin: source } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const response = await publicApi(req, db, who, parsePrompt, (text) => text, config);
    assert.match(response.headers.get('cache-control'), /no-store/);
    if (path.endsWith('/explore')) assert.match(response.headers.get('x-request-id'), /^[a-f0-9-]{36}$/);
    const { data, error } = await response.json();
    assert.ok(!JSON.stringify({ data, error }).includes(secret));
    return { status: response.status, data, error, cookie: response.headers.get('set-cookie') };
  };
  const create = async (who, name = input.name) => {
    const r = await api(consolePath, { ...input, name }, { who });
    assert.equal(r.status, 200);
    return r.data;
  };
  const { project, apiKey } = await create(owner);
  const pid = project.id;
  const login = async () => {
    const response = await api('/ops-api/login', { token: secret });
    assert.equal(response.status, 200);
    for (const attr of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/'])
      assert.ok(response.cookie.includes(attr));
    const cookie = response.cookie.split(';')[0];
    assert.match(cookie, /^__Host-onepay-ops=[0-9a-f]{64}$/);
    assert.ok(!cookie.includes(secret));
    return cookie;
  };
  const merchant = (action = '', body, who = owner) =>
    api(consolePath + '/' + pid + action, body, { who });
  const cookie = await login();
  const ops = (action, body, options = {}) =>
    api(adminPath + '/' + pid + '/' + action, body, { cookie, ...options });
  const summary = async () => {
    const r = await api(adminPath, undefined, { cookie });
    assert.equal(r.status, 200);
    return r.data.items.find((item) => item.id === pid);
  };
  const pay = async (channel) => {
    const created = await merchant('/checkout', { channel, requestId: hex() });
    assert.equal(created.status, 200);
    const id = created.data.selectedId;
    assert.equal((await merchant('/pay', { id })).status, 200);
    return id;
  };
  return { api, db, sql, cookie, secret, login, merchant, ops, summary, pay, pid, create, apiKey };
}

const refs = '/console/referrals',
  opsRefs = '/ops-api/referrals';
const referee = () => ({ email: 'qa-' + randomUUID() + '@example.test', password: hex() });
const signup = '/account/signup';
const receipt = { amount: 198, confirm: true };
async function referred(t) {
  const f = await fixture(t);
  const { api } = f;
  const report = async () => (await api(refs, undefined, { who: owner })).data;
  const {
    data: { code },
  } = await api(refs, {}, { who: owner });
  const account = referee();
  const registered = await api(signup, { ...account, referralCode: code.toLowerCase() });
  assert.equal(registered.status, 200);
  const id = (await report()).items[0].id;
  const buyer = registered.cookie.split(';')[0];
  const plan = (action, body) => api('/console/plan/' + action, body, { cookie: buyer });
  const first = await startPlan(plan);
  return { ...f, plan, report, id, first, buyer, account, code };
}

test('referrals require an authenticated merchant, trusted origin and new independent email signup', async (t) => {
  const { api, sql, cookie } = await fixture(t);
  assert.equal((await api(refs)).status, 401);
  assert.equal((await api(refs, {}, { cookie })).status, 401);
  assert.equal((await api(opsRefs, undefined, { who: owner })).status, 401);
  assert.equal((await api(refs, {}, { who: owner, source: 'https://other.test' })).status, 403);
  assert.equal((await api(refs, { code: 'bad' }, { who: owner })).status, 400);
  assert.equal((await api(refs, undefined, { who: owner })).data.code, null);
  const codes = await Promise.all(Array.from({ length: 5 }, () => api(refs, {}, { who: owner })));
  const code = codes[0].data.code;
  assert.match(code, /^[0-9A-F]{16}$/);
  assert.ok(codes.every((r) => r.data.code === code));
  assert.equal((await api(refs + '?cursor=bad', undefined, { who: owner })).status, 400);
  const account = referee();
  for (const referralCode of ['', 'bad', 'Z'.repeat(16), null, 1, code + 'a', '0000000000000000']) {
    assert.equal((await api(signup, { ...account, referralCode })).status, 400);
  }
  assert.equal((await api(signup, { ...account, referralCode: code }, { who: owner })).status, 403);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM merchant_accounts').get().n, 0);
  const email = await api(signup, account);
  assert.equal(email.status, 200);
  const asEmail = { cookie: email.cookie.split(';')[0] };
  const ownCode = (await api(refs, {}, asEmail)).data.code;
  assert.notEqual(ownCode, code);
  assert.equal((await api(signup, { ...referee(), referralCode: ownCode }, asEmail)).status, 403);
  assert.equal((await api(signup, { ...account, referralCode: code })).status, 409);
  assert.equal((await api('/account/login', { ...account, referralCode: code })).status, 400);
  assert.equal((await api(refs, undefined, asEmail)).data.totals.invited, 0);
  assert.equal((await api(refs, undefined, { who: owner })).data.totals.invited, 0);
});

test('failed referral attribution rolls back registration and duplicate requests never rebind the invitee', async (t) => {
  const { api, sql } = await fixture(t);
  const account = referee();
  const {
    data: { code },
  } = await api(refs, {}, { who: owner });
  sql.exec(
    "CREATE TRIGGER interrupt BEFORE INSERT ON merchant_referrals BEGIN SELECT RAISE(ABORT,'rollback'); END;",
  );
  const body = { ...account, referralCode: code };
  assert.equal((await api(signup, body)).status, 503);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM merchant_accounts').get().n, 0);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM merchant_sessions').get().n, 0);
  sql.exec('DROP TRIGGER interrupt');
  const other = (await api(refs, {}, { who: 'other' })).data.code;
  const race = await Promise.all([api(signup, body), api(signup, { ...body, referralCode: other })]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM merchant_referrals').get().n, 1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM merchant_sessions').get().n, 1);
});

test('only the first successful upgrade earns a referral, paid once and recovered once on refund', async (t) => {
  const { api, sql, cookie, plan, first, buyer, report, id, code, account } = await referred(t);
  assert.equal((await report()).items[0].status, 'registered');
  assert.equal((await plan('cancel', first)).status, 200);
  const draft = await startPlan(plan);
  const settle = opsRefs + '/' + id + '/settle',
    recover = opsRefs + '/' + id + '/recover';
  assert.equal((await api(settle, receipt, { cookie })).status, 409);
  for (let i = 0; i < 2; i++) assert.equal((await plan('pay', draft)).status, 200);
  const after = await report();
  assert.deepEqual(after.totals, {
    invited: 1,
    converted: 1,
    pending: 198,
    settled: 0,
    clawback: 0,
    reversed: 0,
    recovered: 0,
  });
  assert.equal(after.items[0].status, 'pending');
  assert.equal(after.items[0].merchantId, undefined);
  assert.equal((await api(refs, undefined, { cookie: buyer })).data.items.length, 0);
  const operator = (await api(opsRefs, undefined, { cookie })).data;
  assert.match(operator.items[0].merchantId, /^m_[a-f0-9]{16}$/);
  for (const priv of [account.email, code, draft.orderId, buyer.split('=')[1]])
    assert.ok(!JSON.stringify(operator).includes(priv));
  assert.equal((await api(settle, receipt, { cookie: buyer })).status, 401);
  assert.equal((await api(settle, receipt, { cookie, who: owner })).status, 409);
  assert.equal((await api(settle, receipt, { cookie: cookie + '; ' + buyer })).status, 409);
  assert.equal((await api(settle, receipt, { cookie, source: 'https://other.test' })).status, 403);
  assert.equal((await api(settle, { amount: 198 }, { cookie })).status, 400);
  assert.equal((await api(settle, { ...receipt, amount: 199 }, { cookie })).status, 409);
  const twice = async (path) => {
    const results = await Promise.all([api(path, receipt, { cookie }), api(path, receipt, { cookie })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  };
  await twice(settle);
  assert.equal((await report()).totals.settled, 198);
  assert.equal((await api(recover, receipt, { cookie })).status, 409);
  await plan('refund', draft);
  const refunded = await report();
  assert.equal(refunded.totals.clawback, 198);
  assert.equal(refunded.totals.settled, 0);
  assert.equal(refunded.items[0].status, 'clawback');
  await twice(recover);
  assert.equal((await report()).totals.recovered, 198);
  const next = await startPlan(plan);
  await plan('pay', next);
  assert.equal((await report()).items[0].status, 'recovered');
  assert.equal((await api(settle, receipt, { cookie })).status, 409);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM referral_settlements').get().n, 1);
});

test('refunds before settlement void a reward even on repurchase and prevent a stale payout', async (t) => {
  const { api, cookie, plan, first, report, id } = await referred(t);
  await plan('pay', first);
  await plan('refund', first);
  await plan('pay', await startPlan(plan));
  const r = await report();
  assert.equal(r.totals.reversed, 198);
  assert.equal(r.items[0].status, 'reversed');
  assert.equal(r.totals.pending, 0);
  assert.equal((await api(opsRefs + '/' + id + '/settle', receipt, { cookie })).status, 409);
});

test('referral pagination keeps inviter-bound cursors, stable pages and global operator totals', async (t) => {
  const { api, cookie, sql } = await fixture(t);
  for (const who of [owner, 'extra']) {
    const {
      data: { code },
    } = await api(refs, {}, { who });
    const insert = sql.prepare(
      'INSERT INTO merchant_referrals(id,inviter,invitee,bps,created) SELECT ?,owner,?,2000,1 FROM referral_codes WHERE code=?',
    );
    for (let i = 0; i < 55; i++) insert.run('ref_' + hex().slice(0, 32), hex(), code);
  }
  const a = (await api(refs, undefined, { who: owner })).data;
  assert.equal(a.items.length, 50);
  const b = (await api(refs + '?cursor=' + a.nextCursor, undefined, { who: owner })).data;
  assert.equal(b.items.length, 5);
  assert.equal(b.nextCursor, null);
  assert.equal(b.totals.invited, 55);
  assert.equal(new Set([...a.items, ...b.items].map((r) => r.id)).size, 55);
  assert.equal(
    (await api(refs + '?cursor=' + a.nextCursor, undefined, { who: 'extra' })).data.items.length,
    0,
  );
  assert.equal((await api(opsRefs, undefined, { cookie })).data.totals.invited, 110);
  assert.equal((await api(opsRefs + '?cursor=invalid', undefined, { cookie })).status, 400);
});

function planApi(api, who = owner) {
  return (action = '', body, options = {}) =>
    api('/console/plan' + (action ? '/' + action : ''), body, { who, ...options });
}
const startPlan = async (call) => {
  const created = await call('checkout', { requestId: randomUUID() });
  assert.equal(created.status, 200);
  const [order] = created.data.orders;
  assert.equal(order.status, 'pending');
  assert.equal(order.amount, 990);
  return { orderId: order.id, confirm: true };
};

test('developer plan checkout requires the merchant, same origin and an explicit decision', async (t) => {
  const { api, cookie, apiKey, summary } = await fixture(t);
  const call = planApi(api);
  const empty = (await call()).data;
  assert.deepEqual(empty, { tier: 'free', limit: 10, projects: 1, price: 990, orders: [] });
  for (const options of [{ cookie }, { headers: { authorization: 'Bearer ' + apiKey } }, {}]) {
    for (const path of ['/console/plan', '/console/analytics'])
      assert.equal((await api(path, undefined, options)).status, 401);
  }
  assert.equal(
    (await call('checkout', { requestId: randomUUID() }, { source: 'https://other.invalid' })).status,
    403,
  );
  assert.equal((await call('checkout', { requestId: randomUUID(), amount: 1 })).status, 400);
  assert.equal((await call('checkout', { requestId: 'not-a-uuid' })).status, 400);
  assert.equal((await call('pay')).status, 405);
  assert.equal((await call('', {})).status, 405);
  const draft = await startPlan(call);
  for (const body of [{ orderId: draft.orderId }, { ...draft, confirm: false }, { ...draft, price: 0 }])
    assert.equal((await call('pay', body)).status, 400);
  const other = planApi(api, 'outsider');
  for (const action of ['pay', 'cancel', 'refund'])
    assert.equal((await other(action, draft)).status, 404);
  assert.equal((await other()).data.orders.length, 0);
  assert.equal((await call('refund', draft)).status, 409);
  assert.equal((await call('cancel', draft)).data.orders[0].status, 'cancelled');
  assert.equal((await call('pay', draft)).status, 409);
  assert.equal((await summary()).tier, 'free');
});

test('competing checkouts, replays and refunds cannot grant two active developer plans', async (t) => {
  const { api, merchant, summary, sql } = await fixture(t);
  const call = planApi(api);
  const before = (await merchant()).data;
  const requestId = randomUUID();
  const repeat = await Promise.all(Array.from({ length: 5 }, () => call('checkout', { requestId })));
  assert.ok(repeat.every((r) => r.status === 200 && r.data.orders.length === 1));
  const draft = { orderId: repeat[0].data.orders[0].id, confirm: true };
  assert.equal((await call('checkout', { requestId: randomUUID() })).status, 409);
  const paid = await Promise.all([call('pay', draft), call('pay', draft)]);
  assert.ok(paid.every((r) => r.data.tier === 'pro' && r.data.limit === 30));
  assert.equal((await summary()).tier, 'pro');
  assert.equal((await call('cancel', draft)).status, 409);
  assert.equal((await call('refund', draft)).data.limit, 10);
  assert.equal((await call('refund', draft)).status, 200);
  assert.equal((await call('pay', draft)).status, 409);
  assert.equal((await call('checkout', { requestId })).data.orders[0].status, 'refunded');
  const next = await Promise.all(
    Array.from({ length: 5 }, () => call('checkout', { requestId: randomUUID() })),
  );
  assert.equal(next.filter((r) => r.status === 200).length, 1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM merchant_plan_orders').get().n, 2);
  assert.deepEqual((await merchant()).data, before);
  const current = (await call()).data.orders[0];
  const race = await Promise.all(
    ['pay', 'cancel'].map((action) => call(action, { orderId: current.id, confirm: true })),
  );
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
});

test('a new merchant can upgrade before the first project and old requests cannot reopen orders', async (t) => {
  const { api } = await fixture(t);
  const who = 'empty-merchant';
  const call = planApi(api, who);
  const list = async () => (await api(consolePath, undefined, { who })).data;
  assert.deepEqual(await list(), { projects: [], plan: { tier: 'free', limit: 10 } });
  const requestId = randomUUID();
  for (let i = 0; i < 21; i++) {
    const pending = await call('checkout', { requestId: i ? randomUUID() : requestId });
    assert.equal(pending.status, 200);
    const cancelled = await call('cancel', { orderId: pending.data.orders[0].id, confirm: true });
    assert.equal(cancelled.status, 200);
  }
  const current = await startPlan(call);
  await call('pay', current);
  const replay = await call('checkout', { requestId });
  assert.equal(replay.data.orders.length, 20);
  assert.equal(replay.data.orders[0].id, current.orderId);
  assert.equal(replay.data.orders[0].status, 'paid');
  assert.deepEqual(await list(), { projects: [], plan: { tier: 'pro', limit: 30 } });
  await call('refund', current);
  const refunded = await call('checkout', { requestId });
  assert.equal(refunded.data.tier, 'free');
  assert.ok(refunded.data.orders.every((o) => ['cancelled', 'refunded'].includes(o.status)));
});

test('free and Pro project limits survive concurrent inserts and downgrade retains existing projects', async (t) => {
  const { api, merchant, pay, pid } = await fixture(t);
  const call = planApi(api);
  const orderId = await pay('creem');
  const insert = (start, n) =>
    Promise.all(
      Array.from({ length: n }, (_, i) =>
        api(consolePath, { ...input, name: 'Project ' + (i + start) }, { who: owner }),
      ),
    );
  const count = async () => (await call()).data.projects;
  const free = await insert(1, 15);
  assert.equal(free.filter((x) => x.status === 200).length, 9);
  assert.equal(await count(), 10);
  const payment = await startPlan(call);
  assert.equal((await insert(18, 1))[0].status, 409);
  assert.equal((await call('pay', payment)).data.limit, 30);
  const pro = await insert(20, 23);
  assert.equal(pro.filter((x) => x.status === 200).length, 20);
  assert.equal(await count(), 30);
  assert.deepEqual((await api(consolePath, undefined, { who: owner })).data.plan, {
    tier: 'pro',
    limit: 30,
  });
  assert.equal((await call('refund', payment)).data.limit, 10);
  assert.equal((await insert(55, 1))[0].status, 409);
  assert.equal(await count(), 30);
  const existing = (await merchant()).data;
  assert.equal(existing.project.id, pid);
  assert.equal(existing.orders[0].id, orderId);
  assert.equal(existing.balance.available, 21);
  assert.equal((await merchant('/run', { taskId: randomUUID(), text: '模拟' })).status, 200);
  assert.equal((await planApi(api, 'other')()).data.projects, 0);
});

test('rate changes require operator confirmation, reject self-service and serialize against the prior revision', async (t) => {
  const { api, ops, summary, pid } = await fixture(t);
  const change = { feeBps: 250, revision: 0, confirm: true };
  assert.equal((await api(adminPath + '/' + pid + '/rate', change, { who: owner })).status, 401);
  assert.equal((await ops('rate', change, { who: owner })).status, 403);
  for (const bad of [
    { feeBps: -1 },
    { feeBps: 1001 },
    { feeBps: '300' },
    { feeBps: 5.1 },
    { revision: -1 },
    { confirm: false },
    { id: pid },
  ])
    assert.equal((await ops('rate', { ...change, ...bad })).status, 400);
  const edits = await Promise.all([ops('rate', change), ops('rate', { ...change, feeBps: 0 })]);
  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  const item = await summary();
  assert.equal(item.feeRevision, 1);
  assert.equal(item.audit.length, 1);
  assert.equal(item.audit[0].fromBps, 100);
  assert.equal(item.audit[0].toBps, item.feeBps);
  assert.equal((await ops('rate', { ...change, feeBps: 1000 })).status, 409);
  assert.equal((await ops('rate', { ...change, feeBps: 1000, revision: 1 })).data.feeBps, 1000);
  assert.equal((await ops('rate', change)).status, 409);
});

test('rates are locked at checkout, visible across interfaces and reused for refunds', async (t) => {
  const { api, apiKey, merchant, ops, summary, pay } = await fixture(t);
  const before = (await merchant('/checkout', { channel: 'alipay', requestId: hex() })).data.selectedId;
  const change = async (feeBps, revision) => ops('rate', { feeBps, revision, confirm: true });
  assert.equal((await change(250, 0)).data.feeBps, 250);
  assert.equal(
    (await api('/v1/project', undefined, { headers: { authorization: 'Bearer ' + apiKey } })).data
      .feeBps,
    250,
  );
  assert.equal((await api(consolePath, undefined, { who: owner })).data.projects[0].feeBps, 250);
  const isolated = (await merchant('/explore', { action: 'flow', channel: 'alipay' })).data;
  assert.equal(isolated.steps[2].result.fee, 50);
  assert.equal((await merchant('/pay', { id: before })).status, 200);
  const second = await pay('alipay');
  const usd = await pay('creem');
  assert.equal((await change(0, 1)).data.feeBps, 0);
  const zero = await pay('creem');
  const { orders } = (await merchant()).data;
  for (const [id, feeBps, fee] of [
    [before, 100, 20],
    [second, 250, 50],
    [usd, 250, 12],
    [zero, 0, 0],
  ]) {
    const row = orders.find((order) => order.id === id);
    assert.equal(row.feeBps, feeBps);
    assert.equal(row.fee, fee);
  }
  const initial = await summary();
  assert.equal(initial.statement.pending.CNY.fee, 70);
  assert.equal(initial.statement.pending.USD.fee, 12);
  const close = await ops('close', { revision: initial.statement.revision });
  assert.equal(close.data.fees.buckets.CNY.due, 70);
  assert.equal((await merchant('/refund', { id: second })).status, 200);
  const after = await summary();
  assert.equal(after.statement.pending.CNY.fee, -50);
  assert.equal(
    (await ops('close', { revision: after.statement.revision })).data.fees.buckets.CNY.due,
    20,
  );
  const report = (await api('/console/analytics', undefined, { who: owner })).data;
  assert.equal(
    report.rows.reduce((n, r) => n + r.fee, 0),
    32,
  );
  assert.equal(
    report.rows.reduce((n, r) => n + r.refunded, 0),
    1990,
  );
  assert.deepEqual((await api('/console/analytics', undefined, { who: 'other' })).data.projects, []);
  assert.equal((await api('/console/analytics', {}, { who: owner })).status, 405);
  assert.ok(!JSON.stringify(report).includes(before));
});

test('operators authenticate independently, lose access on expiry, logout or token change and cannot act as merchants', async (t) => {
  const { api, cookie, secret, sql, login, pid, apiKey } = await fixture(t);
  const credentials = { token: secret };
  for (const options of [
    { config: {} },
    { config: { operatorHash: hex() } },
    { who: owner },
    { headers: { authorization: 'Bearer ' + apiKey } },
  ])
    assert.equal((await api(adminPath, undefined, options)).status, 401);
  assert.equal((await api('/ops-api/login', credentials, { config: {} })).status, 401);
  assert.equal((await api('/ops-api/login', { token: 'op_ops_' + hex() })).status, 401);
  assert.equal(
    (await api('/ops-api/login', credentials, { source: 'https://other.example.test' })).status,
    403,
  );
  assert.equal((await api(consolePath, undefined, { cookie })).status, 401);
  assert.equal(
    (await api(adminPath, undefined, { cookie, config: { operatorHash: hex() } })).status,
    401,
  );
  assert.equal((await api(adminPath, undefined, { cookie: cookie + '; ' + cookie })).status, 401);
  assert.equal(
    (await api(adminPath + '/' + pid + '/status', { enabled: false }, { cookie, source: 'null' }))
      .status,
    403,
  );
  assert.equal((await api(adminPath, undefined, { cookie })).status, 200);
  const row = sql.prepare('SELECT * FROM operator_sessions').get();
  assert.equal(row.digest, digest(cookie.split('=')[1]));
  assert.ok(!JSON.stringify(row).includes(secret));
  const signedOut = await api('/ops-api/logout', {}, { cookie });
  assert.equal(signedOut.status, 200);
  assert.match(signedOut.cookie, /Max-Age=0/);
  assert.equal((await api(adminPath, undefined, { cookie })).status, 401);
  const expired = await login();
  sql.exec('UPDATE operator_sessions SET expires=0');
  assert.equal((await api(adminPath, undefined, { cookie: expired })).status, 401);
});

test('operators review exact store applications once, merchant and operator permissions never merge', async (t) => {
  const { api, merchant, ops, summary, pid, cookie, apiKey } = await fixture(t);
  const bound = await merchant('/store', { source: 'demo' });
  assert.equal(bound.status, 200);
  const store = bound.data.store;
  assert.equal(store.status, 'pending');
  assert.equal(store.amount, 499);
  const approve = { id: store.id, action: 'approve' };
  assert.equal((await merchant('/store', undefined, 'another')).status, 404);
  assert.equal((await merchant('/store/remove', { id: store.id }, 'another')).status, 404);
  assert.equal((await api(adminPath + '/' + pid + '/review', approve, { who: owner })).status, 401);
  assert.equal((await ops('review', approve, { who: owner })).status, 403);
  const results = await Promise.all([ops('review', approve), ops('review', approve)]);
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  assert.equal((await merchant('/store')).data.store.status, 'approved');
  assert.equal((await ops('review', { ...approve, action: 'suspend' })).data.store.status, 'suspended');
  assert.equal((await merchant('/store/remove', { id: store.id })).status, 200);
  const next = (await merchant('/store', { source: 'demo' })).data.store;
  assert.notEqual(next.id, store.id);
  assert.equal((await ops('review', approve)).status, 409);
  assert.equal((await ops('review', { id: next.id, action: 'reject' })).data.store.status, 'rejected');
  const item = await summary();
  assert.equal(item.store.status, 'rejected');
  assert.ok(!JSON.stringify(item).includes(apiKey));
  assert.ok(!JSON.stringify(item).includes(owner));
  assert.equal((await api(adminPath, undefined, { cookie })).data.nextCursor, null);
});

test('commission close and collection reject stale, repeated and cross-role writes, refunds keep currency-specific credits', async (t) => {
  const { merchant, ops, summary, pay } = await fixture(t);
  const usdOrder = await pay('creem');
  const old = await summary();
  await pay('alipay');
  const latest = await summary();
  assert.equal(latest.statement.pending.USD.fee, 5);
  assert.equal(latest.statement.pending.CNY.fee, 20);
  assert.equal((await ops('close', { revision: old.statement.revision })).status, 409);
  const close = { revision: latest.statement.revision };
  const [first, second] = await Promise.all([ops('close', close), ops('close', close)]);
  assert.deepEqual([first.status, second.status].sort(), [200, 409]);
  const { fees } = await summary();
  assert.equal(fees.batchCount, 1);
  const payUSD = { currency: 'USD', batchId: fees.batchId, amount: 5, confirm: true };
  assert.equal(
    (await merchant('/collect', { currency: 'USD', batchId: fees.batchId, confirm: true })).status,
    403,
  );
  assert.equal((await ops('collect', { ...payUSD, amount: 6 })).status, 409);
  assert.equal((await ops('collect', { ...payUSD, confirm: false })).status, 400);
  const collects = await Promise.all([ops('collect', payUSD), ops('collect', payUSD)]);
  assert.deepEqual(collects.map((x) => x.status).sort(), [200, 409]);
  assert.equal((await merchant('/refund', { id: usdOrder })).status, 200);
  const refund = await summary();
  const payCNY = { ...payUSD, currency: 'CNY', amount: 20 };
  assert.equal((await ops('collect', payCNY)).status, 409);
  const adjusted = (await ops('close', { revision: refund.statement.revision })).data;
  assert.deepEqual(adjusted.fees.buckets.USD, { fee: 0, collected: 5, due: 0, credit: 5 });
  assert.equal(adjusted.fees.buckets.CNY.due, 20);
  assert.equal((await ops('collect', payCNY)).status, 409);
  const result = await ops('collect', { ...payCNY, batchId: adjusted.fees.batchId });
  assert.equal(result.status, 200);
  assert.equal(result.data.fees.buckets.CNY.due, 0);
  assert.equal(result.data.fees.buckets.USD.credit, 5);
  assert.equal(result.data.fees.receipts.length, 2);
  assert.deepEqual((await merchant()).data.fees, result.data.fees);
  assert.equal(result.data.audit.filter((x) => x.action === 'collect').length, 2);
});

test('an operator block survives merchant toggles and rotations and preserves a separate merchant pause', async (t) => {
  const { merchant, ops, summary, api } = await fixture(t);
  const { id } = (await merchant('/store', { source: 'demo' })).data.store;
  const pause = { enabled: false },
    resume = { enabled: true };
  assert.equal((await ops('status', pause)).status, 200);
  assert.equal((await ops('status', pause)).status, 409);
  assert.equal((await merchant('/status', resume)).status, 403);
  assert.equal((await merchant('/checkout', { requestId: 'sample', channel: 'creem' })).status, 403);
  assert.equal((await merchant('/store', { source: 'demo' })).status, 403);
  assert.ok([403, 409].includes((await ops('review', { id, action: 'approve' })).status));
  const { apiKey } = (await merchant('/rotate', {})).data;
  const sdk = () => api('/v1/project', undefined, { headers: { authorization: 'Bearer ' + apiKey } });
  assert.equal((await sdk()).data.enabled, false);
  assert.equal((await summary()).blocked, true);
  assert.equal((await ops('status', resume)).data.enabled, true);
  assert.equal((await sdk()).data.enabled, true);
  await merchant('/status', pause);
  await ops('status', pause);
  assert.equal((await ops('status', resume)).data.enabled, false);
  assert.equal((await summary()).blocked, false);
  assert.equal((await merchant('/status', resume)).status, 200);
  assert.equal((await summary()).enabled, true);
});

test('the operator dashboard paginates without duplicates and rejects malformed cursors', async (t) => {
  const { api, create, cookie } = await fixture(t);
  for (let i = 1; i <= 10; i++) await create('tenant-' + i);
  const initial = (await api(adminPath, undefined, { cookie })).data;
  assert.equal(initial.items.length, 10);
  const rest = (await api(adminPath + '?cursor=' + initial.nextCursor, undefined, { cookie })).data;
  assert.equal(rest.items.length, 1);
  assert.equal(rest.nextCursor, null);
  const all = [...initial.items, ...rest.items];
  assert.equal(new Set(all.map((x) => x.id)).size, 11);
  assert.equal(new Set(all.map((x) => x.merchantId)).size, 11);
  assert.equal((await api(adminPath + '?cursor=invalid', undefined, { cookie })).status, 400);
});

const writes = (sql) => sql.prepare('SELECT total_changes() AS n').get().n;
const snapshot = (sql, pid) => sql.prepare('SELECT state,revision FROM projects WHERE id=?').get(pid);

test('API explorer reads the same project, balance and orders as the SDK without checkout capabilities or writes', async (t) => {
  const { merchant, api, pay, pid, sql, apiKey } = await fixture(t);
  await pay('alipay');
  await pay('creem');
  const before = snapshot(sql, pid);
  const { orders } = JSON.parse(before.state);
  const expected = [
    [{ action: 'project' }, '/v1/project'],
    [{ action: 'balance', customerId: 'demo-buyer' }, '/v1/customers/demo-buyer/balance'],
    [{ action: 'balance', customerId: 'id.1:app_2' }, '/v1/customers/id.1:app_2/balance'],
    [{ action: 'orders', limit: 1 }, '/v1/orders?limit=1'],
    [{ action: 'orders', limit: 10 }, '/v1/orders?limit=10'],
  ];
  const count = writes(sql);
  for (const [body, path] of expected) {
    const query = await api(path, undefined, { headers: { authorization: 'Bearer ' + apiKey } });
    assert.equal(query.status, 200);
    if (body.action === 'orders')
      query.data.items = query.data.items.map(({ checkoutUrl, ...item }) => item);
    const { status, data } = await merchant('/explore', body);
    assert.equal(status, 200);
    assert.deepEqual(data, {
      scope: 'project',
      steps: [{ method: 'GET', path, status: 200, result: query.data }],
    });
    const raw = JSON.stringify(data);
    for (const value of [apiKey, digest(apiKey), owner, 'checkoutUrl', 'nonce', '/checkout/'])
      assert.ok(!raw.includes(value));
    for (const order of orders)
      for (const value of [order.token, order.nonce, order.idem]) assert.ok(!raw.includes(value));
  }
  assert.equal(writes(sql), count);
  assert.deepEqual(snapshot(sql, pid), before);
});

test('explorer balance projects expired holds in memory only', async (t) => {
  const { merchant, sql, pid } = await fixture(t);
  const state = {
    projectId: pid,
    free: { '$demo-buyer': 0 },
    orders: [],
    holds: [{ id: 'old', status: 'reserved', customerId: 'demo-buyer', expires: 1 }],
  };
  sql.prepare('UPDATE projects SET state=? WHERE id=?').run(JSON.stringify(state), pid);
  const before = snapshot(sql, pid);
  const count = writes(sql);
  const result = await merchant('/explore', { action: 'balance', customerId: 'demo-buyer' });
  const balance = result.data.steps[0].result;
  assert.equal(balance.available, 1);
  assert.equal(balance.reserved, 0);
  assert.equal(writes(sql), count);
  assert.deepEqual(snapshot(sql, pid), before);
});

test('both isolated payment flows return 402, approve a new order and commit exactly once without network or database writes', async (t) => {
  const { merchant, sql, pid, pay } = await fixture(t);
  await pay('creem');
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('The API explorer must not contact an external service');
  });
  const ids = new Set();
  for (const offer of [
    { free: 0, pack: 1, cny: 97, usd: 15 },
    { free: 100000, pack: 31, cny: 2050, usd: 903 },
  ]) {
    sql.prepare('UPDATE projects SET offer=? WHERE id=?').run(JSON.stringify(offer), pid);
    const before = snapshot(sql, pid);
    const count = writes(sql);
    for (const channel of ['alipay', 'creem']) {
      const { status, data } = await merchant('/explore', { action: 'flow', channel });
      assert.equal(status, 200);
      assert.equal(data.scope, 'isolated');
      assert.equal(data.steps.length, 7);
      const [empty, purchase, paid, hold, commit, replay, balance] = data.steps;
      const task = { customerId: 'explorer-buyer', taskId: 'explorer-task' };
      assert.deepEqual(empty.body, task);
      assert.equal(empty.result.error.code, 'insufficient_credits');
      assert.deepEqual(
        data.steps.map(({ method, path, status }) => [method, path, status]),
        [
          ['POST', '/v1/reservations', 402],
          ['POST', '/v1/checkouts', 200],
          ['POST', '/checkout/[模拟确认]', 200],
          ['POST', '/v1/reservations', 200],
          ['POST', '/v1/reservations/' + hold.result.id + '/commit', 200],
          ['POST', '/v1/reservations', 200],
          ['GET', '/v1/customers/explorer-buyer/balance', 200],
        ],
      );
      assert.deepEqual(purchase.body, { customerId: task.customerId, channel });
      assert.equal(purchase.result.status, 'pending');
      assert.equal(purchase.result.channel, channel);
      assert.equal(purchase.result.currency, channel === 'creem' ? 'USD' : 'CNY');
      assert.equal(purchase.result.amount, channel === 'creem' ? offer.usd : offer.cny);
      assert.equal(purchase.result.pack, offer.pack);
      assert.equal(paid.result.id, purchase.result.id);
      assert.equal(paid.result.status, 'paid');
      assert.equal(paid.result.remaining, offer.pack);
      assert.ok(!ids.has(paid.result.id));
      ids.add(paid.result.id);
      assert.deepEqual(hold.body, task);
      assert.equal(hold.result.status, 'reserved');
      assert.equal(hold.result.source, channel);
      assert.equal(commit.result.id, hold.result.id);
      assert.equal(commit.result.status, 'committed');
      assert.deepEqual(replay.body, task);
      assert.deepEqual(replay.result, commit.result);
      assert.equal(balance.result.available, offer.pack - 1);
      assert.equal(balance.result[channel], offer.pack - 1);
      assert.equal(balance.result.free, 0);
      assert.equal(balance.result.reserved, 0);
      assert.doesNotMatch(JSON.stringify(data), /checkoutUrl|nonce|token|https?:|op_test_|prj_/i);
    }
    assert.equal(writes(sql), count);
    assert.deepEqual(snapshot(sql, pid), before);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('monthly WeChat explorer buys and spends from the subscription in an isolated ledger', async (t) => {
  const { api } = await fixture(t);
  const { data, status } = await api(
    consolePath,
    {
      name: 'AI 月订阅',
      prompt: '终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元',
    },
    { who: owner },
  );
  assert.equal(status, 200);
  const path = consolePath + '/' + data.project.id;
  const before = (await api(path, undefined, { who: owner })).data;
  const result = await api(path + '/explore', { action: 'flow', channel: 'wechat' }, { who: owner });
  assert.equal(result.status, 200);
  assert.equal(result.data.scope, 'isolated');
  const steps = result.data.steps;
  assert.equal(steps.length, 7);
  assert.equal(steps[0].status, 402);
  assert.equal(steps[1].result.channel, 'wechat');
  assert.equal(steps[1].result.currency, 'CNY');
  assert.equal(steps[6].result.wechat, 19);
  assert.equal(steps[6].result.subscription.status, 'active');
  assert.deepEqual((await api(path, undefined, { who: owner })).data, before);
});

test('explorer requires the same-origin merchant and refuses cross-tenant, operator, SDK and free-form requests', async (t) => {
  const { api, merchant, pid, cookie, apiKey, sql } = await fixture(t);
  const path = consolePath + '/' + pid + '/explore';
  const query = { action: 'project' };
  const count = writes(sql);
  assert.equal((await api(path, query)).status, 401);
  assert.equal((await api(path, query, { cookie })).status, 401);
  assert.equal((await api(path, query, { headers: { authorization: 'Bearer ' + apiKey } })).status, 401);
  assert.equal((await api(path, query, { who: 'other' })).status, 404);
  assert.equal(
    (await api(path, query, { who: owner, source: 'https://other.example.test' })).status,
    403,
  );
  assert.equal((await api(path, undefined, { who: owner })).status, 405);
  assert.equal((await api(path + '?override=1', query, { who: owner })).status, 400);
  for (const body of [
    null,
    [],
    {},
    { ...query, apiKey },
    { ...query, path: '/v1/settlements' },
    { action: 'balance', customerId: '../other' },
    { action: 'balance', customerId: apiKey },
    { action: 'balance', customerId: pid + '.' + crypto.randomUUID() },
    { action: 'balance', customerId: 'x'.repeat(129) },
    { action: 'balance' },
    { action: 'orders' },
    { action: 'checkout' },
    ...[0, -1, 11, 1.5, '2', null].map((limit) => ({ action: 'orders', limit })),
    { action: 'flow', channel: 'live' },
    { action: 'flow', channel: 'alipay', amount: 1 },
    { action: 'flow', channel: 'creem', customerId: 'demo-buyer' },
  ]) {
    const response = await merchant('/explore', body);
    assert.equal(response.status, 400);
    assert.ok(!JSON.stringify(response).includes(apiKey));
  }
  assert.equal(writes(sql), count);
});

test('the explorer respects operator and merchant pauses while leaving read-only inspection available', async (t) => {
  const { merchant, ops } = await fixture(t);
  for (const source of ['merchant', 'operator']) {
    const toggle = (enabled) =>
      source === 'merchant' ? merchant('/status', { enabled }) : ops('status', { enabled });
    assert.equal((await toggle(false)).status, 200);
    const project = await merchant('/explore', { action: 'project' });
    assert.equal(project.data.steps[0].result.enabled, false);
    const blocked = await merchant('/explore', { action: 'flow', channel: 'creem' });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.error.code, 'project_paused');
    assert.equal((await toggle(true)).status, 200);
  }
});

test('explorer output masks checkout links in project names and pasted tokens in existing customer IDs', async (t) => {
  const { sql, pid, merchant, pay } = await fixture(t);
  await pay('creem');
  const state = JSON.parse(snapshot(sql, pid).state);
  state.orders[0].customerId = state.orders[0].token;
  sql
    .prepare('UPDATE projects SET name=?, state=? WHERE id=?')
    .run('https://onepay.example.test/checkout/demo', JSON.stringify(state), pid);
  const count = writes(sql);
  const { data: project } = await merchant('/explore', { action: 'project' });
  const { data: orders } = await merchant('/explore', { action: 'orders', limit: 1 });
  assert.equal(project.steps[0].result.name, '[已隐藏]');
  assert.equal(orders.steps[0].result.items[0].customerId, '[已隐藏]');
  assert.ok(!JSON.stringify(orders).includes(state.orders[0].token));
  assert.equal(writes(sql), count);
});

const enableAutomatic = { automatic: true, revision: 0, confirm: true };
function feeRequest({ settlement, fees }, currency = 'USD') {
  return {
    currency,
    amount: fees.buckets[currency].due,
    batchId: fees.batchId,
    revision: settlement.revision,
    confirm: true,
  };
}
function decision({ id, currency, batchId, amount }, action = 'approve') {
  return { currency, requestId: id, amount, batchId, action, confirm: true };
}

test('automatic reconciliation is opt-in, requires a clean statement and rejects stale switches', async (t) => {
  const { merchant, pay, summary, api, pid } = await fixture(t);
  const initial = (await merchant()).data.settlement;
  assert.deepEqual(initial, { automatic: false, revision: 0, requests: {}, history: [] });
  assert.deepEqual((await summary()).settlement, initial);
  const path = consolePath + '/' + pid + '/reconcile';
  assert.equal((await api(path, enableAutomatic)).status, 401);
  assert.equal((await api(path, enableAutomatic, { who: owner, source: 'null' })).status, 403);
  assert.equal((await merchant('/reconcile', enableAutomatic, 'other')).status, 404);
  for (const patch of [{ confirm: false }, { automatic: 1 }, { revision: '0' }, { collect: true }])
    assert.equal((await merchant('/reconcile', { ...enableAutomatic, ...patch })).status, 400);
  await pay('alipay');
  const open = await summary();
  assert.equal(
    (await merchant('/reconcile', { ...enableAutomatic, revision: open.settlement.revision })).status,
    409,
  );
  assert.equal((await merchant('/close', { revision: open.statement.revision })).status, 200);
  const on = { ...enableAutomatic, revision: (await summary()).settlement.revision };
  const switches = await Promise.all([merchant('/reconcile', on), merchant('/reconcile', on)]);
  assert.deepEqual(switches.map((r) => r.status).sort(), [200, 409]);
  const after = await summary();
  assert.equal(after.settlement.automatic, true);
  assert.equal(after.fees.buckets.CNY.due, 20);
  assert.equal(after.fees.batchCount, 1);
  const off = { ...on, automatic: false };
  assert.equal((await merchant('/reconcile', off)).status, 409);
  assert.equal(
    (await merchant('/reconcile', { ...off, revision: after.settlement.revision })).status,
    200,
  );
  await pay('creem');
  const manual = (await merchant()).data;
  assert.equal(manual.statement.pending.USD.fee, 5);
  assert.equal(manual.fees.batchCount, 1);
  assert.equal((await merchant('/request', feeRequest(manual, 'CNY'))).status, 409);
});

test('hosted checkout and SDK refund each close once on replay, never auto-collect and preserve the checkout rate', async (t) => {
  const { db, apiKey, merchant, ops, summary } = await fixture(t);
  const dispatch = (url, init) => {
    const request = new Request(url, init);
    assert.equal(new URL(request.url).origin, origin);
    return publicApi(request, db, undefined, parsePrompt, (text) => text);
  };
  const client = new OnePay({ apiKey, baseUrl: origin, fetch: dispatch });
  assert.equal((await merchant('/reconcile', enableAutomatic)).status, 200);
  const order = await client.createCheckout({
    customerId: 'sdk',
    channel: 'creem',
    idempotencyKey: 'one',
  });
  const page = await (await dispatch(order.checkoutUrl)).text();
  const nonce = page.match(/name="nonce" value="([^"]+)"/)?.[1];
  assert.ok(nonce);
  assert.equal((await ops('rate', { feeBps: 0, revision: 0, confirm: true })).status, 200);
  assert.equal((await summary()).fees.batchCount, 0);
  const submit = () =>
    dispatch(order.checkoutUrl, {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams({ nonce, action: 'pay' }),
    });
  const pair = await Promise.all([submit(), submit()]);
  assert.deepEqual(
    pair.map((r) => r.status),
    [303, 303],
  );
  const paid = (await merchant()).data;
  assert.equal(paid.statement.revision, null);
  assert.equal(paid.fees.batchCount, 1);
  assert.deepEqual(paid.fees.buckets.USD, { fee: 5, collected: 0, due: 5, credit: 0 });
  const pending = (await merchant('/request', feeRequest(paid))).data.settlement.requests.USD;
  assert.equal((await submit()).status, 303);
  assert.deepEqual((await summary()).settlement.requests.USD, pending);
  await Promise.all([client.refund(order.id), client.refund(order.id)]);
  const report = await client.settlements();
  assert.deepEqual(
    report.batches.map((b) => b.totals.USD.fee),
    [-5, 5],
  );
  assert.deepEqual(report.batches[1], paid.statement.batches[0]);
  assert.ok(!JSON.stringify(report).includes(pending.id));
  const reversed = await summary();
  assert.equal(reversed.settlement.history[0].status, 'stale');
  assert.equal(reversed.fees.buckets.USD.due, 0);
  assert.deepEqual(reversed.fees.receipts, []);
  assert.equal((await ops('resolve', decision(pending))).status, 409);
});

test('commission requests bind owner, batch, currency and amount and require an independent operator', async (t) => {
  const { api, merchant, ops, pay, summary, pid, apiKey } = await fixture(t);
  await merchant('/reconcile', enableAutomatic);
  await pay('alipay');
  const due = feeRequest(await summary(), 'CNY');
  const collect = { currency: 'CNY', amount: 20, batchId: due.batchId, confirm: true };
  assert.equal((await ops('collect', collect, { who: owner })).status, 403);
  const path = consolePath + '/' + pid + '/request';
  assert.equal((await api(path, due, { headers: { authorization: 'Bearer ' + apiKey } })).status, 401);
  assert.equal((await merchant('/request', due, 'other')).status, 404);
  for (const patch of [
    { confirm: false },
    { amount: 0 },
    { currency: 'EUR' },
    { amount: '20' },
    { to: 'third-party' },
  ])
    assert.equal((await merchant('/request', { ...due, ...patch })).status, 400);
  for (const patch of [{ amount: 19 }, { currency: 'USD' }, { batchId: 'stl_' + hex().slice(0, 32) }])
    assert.equal((await merchant('/request', { ...due, ...patch })).status, 409);
  const race = await Promise.all([merchant('/request', due), merchant('/request', due)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const current = await summary();
  const request = current.settlement.requests.CNY;
  assert.equal(request.status, 'pending');
  assert.deepEqual((await merchant()).data.settlement, current.settlement);
  assert.equal((await merchant('/request', feeRequest(current, 'CNY'))).status, 409);
  const approval = decision(request);
  assert.equal((await api(adminPath + '/' + pid + '/resolve', approval, { who: owner })).status, 401);
  assert.equal((await ops('resolve', approval, { who: owner })).status, 403);
  assert.equal((await ops('resolve', approval, { source: 'null' })).status, 403);
  assert.equal((await ops('resolve', { ...approval, action: 'pay' })).status, 400);
  assert.equal((await ops('resolve', { ...approval, confirm: false })).status, 400);
  for (const patch of [{ amount: 21 }, { currency: 'USD' }, { batchId: 'stl_' + hex().slice(0, 32) }])
    assert.equal((await ops('resolve', { ...approval, ...patch })).status, 409);
  assert.equal((await ops('collect', collect)).status, 409);
  assert.deepEqual(await summary(), current);
});

test('concurrent approvals produce one receipt, leaving the other currency independent and refunds as credits', async (t) => {
  const { merchant, ops, pay, summary } = await fixture(t);
  await merchant('/reconcile', enableAutomatic);
  const id = await pay('creem');
  await pay('alipay');
  const usd = await merchant('/request', feeRequest(await summary()));
  const both = (await merchant('/request', feeRequest(usd.data, 'CNY'))).data;
  const { CNY, USD } = both.settlement.requests;
  const resolve = () => ops('resolve', decision(USD));
  const approvals = await Promise.all([resolve(), resolve()]);
  assert.deepEqual(approvals.map((r) => r.status).sort(), [200, 409]);
  const approved = approvals.find((r) => r.status === 200).data;
  assert.deepEqual(approved.settlement.requests, { CNY });
  const [entry] = approved.settlement.history;
  assert.equal(entry.status, 'approved');
  assert.equal(entry.id, USD.id);
  assert.ok(entry.resolvedAt);
  assert.equal(approved.fees.receipts.length, 1);
  assert.equal(entry.receiptId, approved.fees.receipts[0].id);
  assert.equal(approved.audit.filter((e) => e.action === 'approve').length, 1);
  assert.equal(approved.fees.buckets.USD.collected, 5);
  assert.equal(approved.fees.buckets.CNY.due, 20);
  const refund = (await merchant('/refund', { id })).data;
  assert.deepEqual(refund.fees.buckets.USD, { fee: 0, collected: 5, due: 0, credit: 5 });
  assert.deepEqual(refund.settlement.requests, {});
  assert.equal(refund.settlement.history.find((r) => r.id === CNY.id).status, 'stale');
  assert.equal((await ops('resolve', decision(CNY))).status, 409);
  await pay('creem');
  const after = await summary();
  assert.deepEqual(after.fees.buckets.USD, { fee: 5, collected: 5, due: 0, credit: 0 });
  assert.equal(after.fees.buckets.CNY.due, 20);
});

test('withdrawal and rejection allow fresh requests only, and new sales invalidate a manual request before close', async (t) => {
  const { merchant, pay, ops, summary } = await fixture(t);
  await pay('creem');
  const closed = (await merchant('/close', { revision: (await summary()).statement.revision })).data;
  const original = feeRequest(closed);
  const first = (await merchant('/request', original)).data.settlement.requests.USD;
  const withdraw = { currency: 'USD', requestId: first.id, confirm: true };
  assert.equal((await merchant('/withdraw', withdraw, 'other')).status, 404);
  assert.equal((await merchant('/withdraw', { ...withdraw, confirm: false })).status, 400);
  const cancelled = (await merchant('/withdraw', withdraw)).data;
  assert.equal(cancelled.settlement.history[0].status, 'withdrawn');
  assert.equal((await merchant('/request', original)).status, 409);
  const second = (await merchant('/request', feeRequest(cancelled))).data.settlement.requests.USD;
  assert.notEqual(first.id, second.id);
  assert.equal((await merchant('/withdraw', withdraw)).status, 409);
  assert.equal((await ops('resolve', decision(first))).status, 409);
  const denied = (await ops('resolve', decision(second, 'reject'))).data;
  assert.equal(denied.settlement.history[0].status, 'rejected');
  assert.equal(denied.fees.buckets.USD.due, 5);
  const third = (await merchant('/request', feeRequest(denied))).data.settlement.requests.USD;
  await pay('alipay');
  const changed = await summary();
  assert.equal(changed.fees.batchId, original.batchId);
  assert.equal(changed.statement.pending.CNY.sales, 1);
  assert.deepEqual(changed.settlement.requests, {});
  assert.equal(changed.settlement.history.find((r) => r.id === third.id).status, 'stale');
  assert.deepEqual(changed.fees.receipts, []);
  assert.equal((await ops('resolve', decision(third))).status, 409);
});

test('approval racing a merchant withdrawal finalizes the application exactly once', async (t) => {
  const { merchant, ops, pay, summary } = await fixture(t);
  await merchant('/reconcile', enableAutomatic);
  await pay('creem');
  const submitted = await merchant('/request', feeRequest(await summary()));
  const request = submitted.data.settlement.requests.USD;
  const race = await Promise.all([
    ops('resolve', decision(request)),
    merchant('/withdraw', { currency: 'USD', requestId: request.id, confirm: true }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const approved = race[0].status === 200;
  const { fees, settlement } = await summary();
  assert.deepEqual(settlement.requests, {});
  assert.equal(settlement.history.length, 1);
  assert.equal(settlement.history[0].status, approved ? 'approved' : 'withdrawn');
  assert.equal(fees.receipts.length, approved ? 1 : 0);
  assert.equal(fees.buckets.USD.due, approved ? 0 : 5);
  assert.deepEqual((await merchant()).data.settlement, settlement);
});

function relayApi(db, token) {
  return async (action, data = {}, source) => {
    const request = new Request(origin + '/v1/webhooks/' + action, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: 'Bearer ' + token,
        ...(source ? { origin: source } : {}),
      },
      body: JSON.stringify(data),
    });
    const response = await publicApi(request, db, undefined, parsePrompt, (s) => s);
    const result = await response.json();
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.ok(!JSON.stringify(result).includes(token));
    return { status: response.status, ...result };
  };
}
test('merchant diagnostics are read only, scoped and explicitly block live mode', async (t) => {
  const { pid, merchant, api, pay, sql } = await fixture(t);
  const path = '/diagnostics';
  await merchant('/webhooks', { action: 'enable', revision: 0 });
  await pay('alipay');
  const before = sql.prepare('SELECT * FROM projects').get();
  const info = await merchant(path, {});
  assert.equal(info.status, 200);
  assert.equal(info.data.testReady, true);
  assert.equal(info.data.productionReady, false);
  assert.ok(info.data.checks.find((c) => c.id === 'statement' && c.status === 'warning'));
  assert.ok(info.data.checks.find((c) => c.id === 'webhooks' && c.status === 'warning'));
  assert.equal((await merchant(path, {}, 'other')).status, 404);
  assert.equal((await merchant(path)).status, 405);
  assert.equal((await merchant(path, { url: origin })).status, 400);
  assert.equal((await api(consolePath + '/' + pid + path, {})).status, 401);
  assert.deepEqual(sql.prepare('SELECT * FROM projects').get(), before);
});

test('webhooks are opt-in, tenant scoped and never give relay or customer access to secrets', async (t) => {
  const { pid, merchant, api, db, pay, sql, apiKey } = await fixture(t);
  await pay('alipay');
  const path = '/webhooks';
  assert.deepEqual((await merchant(path)).data, { active: false, revision: 0, events: [], dropped: 0 });
  const enable = { action: 'enable', revision: 0 };
  assert.equal((await merchant(path, enable, 'other')).status, 404);
  assert.equal((await merchant(path, undefined, 'other')).status, 404);
  assert.equal(
    (await api(consolePath + '/' + pid + path, enable, { who: owner, source: 'null' })).status,
    403,
  );
  assert.equal((await merchant(path, { ...enable, url: origin })).status, 400);
  const pair = await Promise.all([merchant(path, enable), merchant(path, enable)]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  const { token, events } = pair.find((r) => r.status === 200).data;
  assert.match(token, /^op_hook_[0-9a-f]{32}_[0-9a-f]{64}$/);
  assert.equal(events.length, 0);
  assert.ok(!sql.prepare('SELECT state FROM projects').get().state.includes(token));
  assert.equal((await relayApi(db, apiKey)('claim')).status, 401);
  assert.equal((await relayApi(db, token)('claim', {}, origin)).status, 403);
  assert.equal((await relayApi(db, token)('claim', { target: origin })).status, 400);
  assert.equal(
    (await api('/v1/project', undefined, { headers: { authorization: 'Bearer ' + token } })).status,
    401,
  );
  assert.equal((await merchant('/run', { text: token, taskId: randomUUID() })).status, 400);
  assert.equal((await merchant(path, { action: 'test', revision: 1 })).status, 200);
  const first = (await relayApi(db, token)('claim')).data;
  assert.equal(first.event.type, 'webhook.test');
  const publicView = JSON.stringify((await merchant(path)).data);
  for (const secret of [token, digest(token), first.lease, apiKey])
    assert.ok(!publicView.includes(secret));
  const rotated = await merchant(path, { action: 'rotate', revision: 2 });
  assert.equal((await relayApi(db, token)('claim')).status, 401);
  const next = relayApi(db, rotated.data.token);
  const second = (await next('claim')).data;
  assert.equal(second.event.id, first.event.id);
  assert.notEqual(second.lease, first.lease);
  assert.equal(
    (await next('result', { eventId: first.event.id, lease: first.lease, statusCode: 204 })).status,
    409,
  );
  assert.equal((await merchant(path, { action: 'disable', revision: 3 })).status, 200);
  assert.equal((await next('claim')).status, 401);
  await pay('creem');
  assert.equal((await merchant(path)).data.events.length, 1);
});

test('concurrent payments, approvals and refunds emit once in ledger order, diagnostics stay isolated', async (t) => {
  const { db, merchant, ops, summary, pay, apiKey } = await fixture(t);
  const path = '/webhooks';
  const { token } = (await merchant(path, { action: 'enable', revision: 0 })).data;
  await merchant('/reconcile', enableAutomatic);
  const payload = { channel: 'creem', requestId: hex() };
  const created = await Promise.all([merchant('/checkout', payload), merchant('/checkout', payload)]);
  const id = created[0].data.selectedId;
  assert.equal(created[1].data.selectedId, id);
  await Promise.all([merchant('/pay', { id }), merchant('/pay', { id })]);
  const req = (await merchant('/request', feeRequest(await summary()))).data.settlement.requests.USD;
  await Promise.all([ops('resolve', decision(req)), ops('resolve', decision(req))]);
  await Promise.all([merchant('/refund', { id }), merchant('/refund', { id })]);
  await merchant('/diagnostics', {});
  await merchant('/explore', { action: 'flow', channel: 'creem' });
  const output = (await merchant(path)).data;
  assert.deepEqual(output.events.map((r) => r.event.type).reverse(), [
    'order.created',
    'order.paid',
    'statement.closed',
    'settlement.requested',
    'fee.received',
    'settlement.approved',
    'order.refunded',
    'statement.closed',
  ]);
  assert.equal(output.events[0].event.data.totals.USD.fee, -5);
  assert.equal(output.events[1].event.data.amount, 499);
  assert.equal(output.events[1].event.data.orderId, id);
  for (const secret of [
    'demo-buyer',
    'checkoutUrl',
    'customerId',
    'nonce',
    payload.requestId,
    apiKey,
    token,
  ])
    assert.ok(!JSON.stringify(output).includes(secret));
  const relay = relayApi(db, token);
  const claims = await Promise.all([relay('claim'), relay('claim')]);
  assert.equal(claims.filter((r) => r.data.event).length, 1);
  const { event, lease } = claims.find((r) => r.data.event).data;
  const ack = { eventId: event.id, lease, statusCode: 204 };
  assert.equal((await relay('result', { ...ack, statusCode: 999 })).status, 400);
  const acks = await Promise.all([relay('result', ack), relay('result', ack)]);
  assert.deepEqual(acks.map((r) => r.status).sort(), [200, 409]);
  const again = await merchant(path, { action: 'retry', eventId: event.id, revision: output.revision });
  assert.equal(again.status, 200);
  assert.equal((await relay('claim')).data.event.id, event.id);
  assert.equal((await merchant()).data.orders.length, 1);
  assert.equal((await summary()).fees.receipts.length, 1);
  assert.equal((await summary()).fees.buckets.USD.credit, 5);
});

const newLink = { action: 'link', revision: 0, days: 7, limit: 3 };
const newCoupon = { action: 'coupon', revision: 1, days: 1, limit: 1, code: 'Launch25', percentOff: 25 };
async function storefront(db, url) {
  let cookie = '';
  async function send(form, source = origin) {
    const req = new Request(url, {
      method: form ? 'POST' : 'GET',
      headers: {
        cookie,
        ...(form ? { origin: source, 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: form ? new URLSearchParams(form) : undefined,
    });
    const response = await publicApi(req, db, undefined, parsePrompt);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(response.headers.get('x-robots-tag'), /noindex/);
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin');
    const html = await response.text();
    assert.doesNotMatch(html, /op_(?:test|ops|hook)_|customerId|guest_|checkout\/|lnk_|cpn_|<script/i);
    return { status: response.status, html, cookie: response.headers.get('set-cookie') };
  }
  const first = await send();
  assert.equal(first.status, 200);
  assert.match(
    first.cookie,
    /^__Host-onepay-guest=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/,
  );
  cookie = first.cookie.split(';')[0];
  const preview = async (channel = 'creem', code = '') => {
    const response = await send({ action: 'preview', channel, code });
    assert.equal(response.status, 200);
    const fields = Object.fromEntries(
      [...response.html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [
        m[1],
        m[2],
      ]),
    );
    assert.ok(fields.ticket);
    return { html: response.html, confirm: { ...fields, action: 'confirm' } };
  };
  return { send, first, preview };
}

test('link management checks merchant, stale revision, codes, caps and SDK boundaries', async (t) => {
  const { merchant, api, pid, apiKey, db } = await fixture(t);
  const endpoint = consolePath + '/' + pid + '/links';
  assert.equal((await api(endpoint)).status, 401);
  assert.equal((await merchant('/links', newLink, 'other')).status, 404);
  assert.equal((await api(endpoint, newLink, { who: owner, source: 'https://other.test' })).status, 403);
  for (const bad of [
    { days: 365 },
    { days: 1.5 },
    { limit: 0 },
    { limit: 101 },
    { token: hex() },
    { url: origin },
    { code: 'bad' },
  ])
    assert.equal((await merchant('/links', { ...newLink, ...bad })).status, 400);
  const race = await Promise.all([merchant('/links', newLink), merchant('/links', newLink)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const result = (await merchant('/links')).data;
  assert.equal(result.links.length, 1);
  assert.match(
    result.links[0].url,
    /^https:\/\/onepay\.example\.test\/pay\/prj_[a-f0-9]{32}\.[a-f0-9]{48}$/,
  );
  assert.doesNotMatch(JSON.stringify(result), /secret|token|op_test/);
  for (const bad of [
    { code: '2bad' },
    { code: apiKey },
    { code: '<script>' },
    { percentOff: 1.5 },
    { percentOff: 91 },
    { percentOff: 0 },
  ])
    assert.equal((await merchant('/links', { ...newCoupon, ...bad })).status, 400);
  assert.equal((await merchant('/links', newCoupon)).data.coupons[0].code, 'LAUNCH25');
  assert.equal((await merchant('/links', { ...newCoupon, revision: 2, code: 'launch25' })).status, 409);
  // A backend request carries no browser Origin. Check the body validator itself.
  const forged = await publicApi(
    new Request(origin + '/v1/checkouts', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + apiKey,
        'idempotency-key': 'fake',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ channel: 'alipay', customerId: 'abc', discount: 300 }),
    }),
    db,
    undefined,
    parsePrompt,
  );
  assert.equal(forged.status, 400);
  assert.equal((await forged.json()).error.code, 'invalid_request');
  for (let revision = 2; revision <= 24; revision++)
    assert.equal((await merchant('/links', { ...newLink, revision })).status, 200);
  assert.equal((await merchant('/links', { ...newLink, revision: 25 })).status, 409);
});

test('quotes do not write, leak valid codes or accept a changed price, channel, browser or origin', async (t) => {
  const { merchant, db, sql } = await fixture(t);
  const { url } = (await merchant('/links', newLink)).data.links[0];
  await merchant('/links', newCoupon);
  const read = () => sql.prepare('SELECT state,revision FROM projects').get();
  const before = read();
  const { send, preview, first } = await storefront(db, url);
  const stranger = await storefront(db, url);
  assert.doesNotMatch(first.html, /LAUNCH25|微信支付/);
  const { confirm, html } = await preview('creem', ' launch25 ');
  assert.match(html, /US\$3\.74/);
  assert.match(html, /−US\$1\.25/);
  assert.equal((await send(confirm, 'https://other.test')).status, 403);
  assert.equal((await stranger.send(confirm)).status, 400);
  for (const change of [
    { amount: '1' },
    { customerId: 'buyer' },
    { channel: 'alipay' },
    { ticket: hex() },
    { code: '' },
  ])
    assert.equal((await send({ ...confirm, ...change })).status, 400);
  assert.equal(
    (
      await send([
        ['action', 'preview'],
        ['channel', 'creem'],
        ['channel', 'alipay'],
      ])
    ).status,
    400,
  );
  assert.equal((await send({ action: 'preview', channel: 'alipay', code: 'UNKNOWN' })).status, 409);
  assert.equal((await send({ action: 'preview', channel: 'wechat' })).status, 400);
  assert.deepEqual(read(), before);
  sql.exec("UPDATE projects SET offer=json_set(offer,'$.usd',399)");
  assert.equal((await send(confirm)).status, 400);
  assert.deepEqual(read(), before);
});

test('a replayed confirmation issues one discounted order and one pair of events, refund keeps quotas used', async (t) => {
  const { db, merchant, api, cookie } = await fixture(t);
  await merchant('/webhooks', { revision: 0, action: 'enable' });
  const { url } = (await merchant('/links', { ...newLink, limit: 1 })).data.links[0];
  await merchant('/links', newCoupon);
  const { send, preview } = await storefront(db, url);
  const { confirm } = await preview('alipay', 'launch25');
  const results = await Promise.all([send(confirm), send(confirm), send(confirm)]);
  assert.ok(results.every((r) => r.status === 200 && r.html === results[0].html));
  assert.match(results[0].html, /¥14\.92/);
  const orders = (await merchant()).data.orders;
  assert.equal(orders.length, 1);
  const [order] = orders;
  assert.deepEqual(
    [order.listAmount, order.discount, order.amount, order.fee, order.net, order.remaining],
    [1990, 498, 1492, 15, 1477, 20],
  );
  const hooks = (await merchant('/webhooks')).data.events.map((e) => e.event);
  assert.deepEqual(
    hooks.map((e) => [e.type, e.data.amount]),
    [
      ['order.paid', 1492],
      ['order.created', 1492],
    ],
  );
  assert.doesNotMatch(JSON.stringify(hooks), /LAUNCH25|guest_|lnk_|cpn_|\/pay\//);
  const dashboard = async () =>
    (await api('/ops-api/dashboard', undefined, { cookie })).data.rows.find(
      (r) => r.channel === 'alipay' && r.placed,
    );
  assert.equal((await dashboard()).fee, 15);
  assert.equal((await send()).status, 409);
  assert.equal((await merchant('/refund', { id: order.id })).status, 200);
  assert.match((await send(confirm)).html, /已模拟退款/);
  const activity = await dashboard();
  assert.deepEqual([activity.gross, activity.refunded, activity.fee], [1492, 1492, 0]);
  const { coupons, links } = (await merchant('/links')).data;
  assert.deepEqual(
    [coupons[0].used, links[0].used, coupons[0].status, links[0].status],
    [1, 1, 'full', 'full'],
  );
});

test('two buyers on separate links compete for the last coupon and can retry at list price', async (t) => {
  const { db, merchant } = await fixture(t);
  const link = async (revision) =>
    (await merchant('/links', { ...newLink, revision })).data.links[0].url;
  const a = await storefront(db, await link(0));
  await merchant('/links', newCoupon);
  const b = await storefront(db, await link(2));
  const c = (await a.preview('creem', 'Launch25')).confirm;
  const d = (await b.preview('alipay', 'Launch25')).confirm;
  const results = await Promise.all([a.send(c), b.send(d)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const loser = results[0].status === 409 ? a : b;
  const full = await loser.preview('creem');
  assert.match(full.html, /US\$4\.99/);
  assert.equal((await loser.send(full.confirm)).status, 200);
  const { coupons, links } = (await merchant('/links')).data;
  assert.deepEqual([coupons[0].used, ...links.map((l) => l.used)], [1, 1, 1]);
  assert.equal((await merchant()).data.orders.filter((o) => o.couponId).length, 1);
});

test('pausing the project, expiry and revocation stop outstanding previews without consuming slots', async (t) => {
  const { db, merchant, sql } = await fixture(t);
  const link = (await merchant('/links', newLink)).data.links[0];
  const coupon = (await merchant('/links', newCoupon)).data.coupons[0];
  const { send, preview } = await storefront(db, link.url);
  const { confirm } = await preview('creem', 'Launch25');
  await merchant('/status', { enabled: false });
  assert.equal((await send(confirm)).status, 409);
  await merchant('/status', { enabled: true });
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 600001);
  assert.equal((await send(confirm)).status, 409);
  t.mock.restoreAll();
  const fresh = (await preview('creem', 'Launch25')).confirm;
  assert.equal(
    (await merchant('/links', { action: 'disable', revision: 2, id: coupon.id })).status,
    200,
  );
  assert.equal((await send(fresh)).status, 409);
  const regular = (await preview()).confirm;
  sql.exec("UPDATE projects SET state=json_set(state,'$.paymentLinks[0].expiresAt',0)");
  assert.equal((await send(regular)).status, 409);
  assert.equal((await merchant('/links')).data.links[0].status, 'expired');
  assert.equal((await merchant('/links', { action: 'disable', revision: 3, id: link.id })).status, 200);
  assert.equal((await send(regular)).status, 409);
  assert.equal((await merchant()).data.orders.length, 0);
});

test('mobile monthly link identifies the same browser across channels and feeds the subscription manager', async (t) => {
  const { api, db } = await fixture(t);
  const {
    data: { project },
  } = await api(
    consolePath,
    {
      name: '<script>alert(1)</script>',
      prompt: '终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元',
    },
    { who: owner },
  );
  const route = (slug, body) => api(consolePath + '/' + project.id + '/' + slug, body, { who: owner });
  const { url } = (await route('links', newLink)).data.links[0];
  const { first, send, preview } = await storefront(db, url);
  assert.match(first.html, /&lt;script&gt;/);
  const original = (await preview('wechat')).confirm;
  assert.equal((await send(original)).status, 200);
  const other = (await preview('creem')).confirm;
  assert.equal((await send(other)).status, 409);
  const { items } = (await route('subscriptions')).data;
  assert.equal(items.length, 1);
  assert.equal(items[0].channel, 'wechat');
  assert.equal(
    (await route('subscriptions', { action: 'cancel', orderId: items[0].orderId })).status,
    200,
  );
  assert.equal((await send(other)).status, 409);
  assert.equal((await route('links')).data.links[0].used, 1);
});

const brandSetting = {
  action: 'save',
  revision: 0,
  name: '松风 & Ink',
  note: '创作工具',
  theme: 'pine',
};
test('brand settings are project scoped, plain text, revision controlled, and apply to API checkouts', async (t) => {
  const { merchant, db, api, apiKey, pid } = await fixture(t);
  const endpoint = consolePath + '/' + pid + '/brand';
  assert.equal((await api(endpoint)).status, 401);
  assert.equal((await merchant('/brand', brandSetting, 'other')).status, 404);
  assert.equal(
    (await api(endpoint, brandSetting, { who: owner, source: 'https://other.test' })).status,
    403,
  );
  for (const change of [
    { name: '' },
    { name: '🦊'.repeat(16) },
    { name: '<script>' },
    { theme: 'constructor' },
    { theme: 'url()' },
    { note: '\u202e' },
    { note: apiKey },
    { note: 'https://bad.test' },
    { feeBps: 1 },
  ]) {
    assert.equal((await merchant('/brand', { ...brandSetting, ...change })).status, 400);
  }
  assert.equal((await merchant('/brand', brandSetting)).status, 200);
  assert.equal((await merchant('/brand', brandSetting)).status, 409);
  const { data } = await merchant('/brand');
  assert.equal(data.revision, 1);
  assert.equal(data.brand.name, brandSetting.name);
  const order = await publicApi(
    new Request(origin + '/v1/checkouts', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + apiKey,
        'idempotency-key': 'brand-test',
      },
      body: JSON.stringify({ channel: 'creem', customerId: 'buyer' }),
    }),
    db,
    undefined,
    parsePrompt,
  );
  const {
    data: { checkoutUrl },
  } = await order.json();
  const read = async () =>
    (await publicApi(new Request(checkoutUrl), db, undefined, parsePrompt)).text();
  const page = await read();
  assert.match(page, /松风 &amp; Ink/);
  assert.match(page, /#087461/);
  assert.match(page, /模拟环境 · 不会扣款/);
  assert.equal((await merchant('/brand', { action: 'reset', revision: 1 })).data.brand, null);
  assert.doesNotMatch(await read(), /松风/);
});

async function widget(db, href, form, source = origin) {
  const req = new Request(href, {
    method: form ? 'POST' : 'GET',
    body: form ? new URLSearchParams(form) : undefined,
    headers: form ? { origin: source, 'content-type': 'application/x-www-form-urlencoded' } : {},
  });
  const resp = await publicApi(req, db, undefined, parsePrompt);
  const html = await resp.text();
  if (new URL(href).pathname.startsWith('/embed/')) {
    assert.equal(resp.headers.get('set-cookie'), null);
    assert.match(resp.headers.get('content-security-policy'), /frame-ancestors https:/);
    assert.doesNotMatch(html, /name="ticket"|value="confirm"|op_(test|hook|ops)_|checkout\/|<script/i);
  }
  assert.match(resp.headers.get('cache-control'), /no-store/);
  return { html, status: resp.status, headers: resp.headers };
}

test('embedded quote is anonymous, read only and hands off a signed price to a first party guest', async (t) => {
  const { merchant, db, sql } = await fixture(t);
  await merchant('/brand', brandSetting);
  const { url } = (await merchant('/links', newLink)).data.links[0];
  await merchant('/links', newCoupon);
  const src = url.replace('/pay/', '/embed/');
  const read = () => sql.prepare('SELECT state,revision FROM projects').get();
  const before = read();
  const first = await widget(db, src);
  assert.match(first.html, /松风 &amp; Ink/);
  assert.match(first.html, /OnePay 模拟环境/);
  const data = { action: 'preview', channel: 'creem', code: 'launch25' };
  assert.equal((await widget(db, src, data, 'https://third.test')).status, 403);
  assert.equal((await widget(db, src, { ...data, action: 'confirm' })).status, 400);
  assert.equal((await widget(db, src, { ...data, amount: 1 })).status, 400);
  const preview = await widget(db, src, data);
  assert.match(preview.html, /US\$3.74/);
  assert.doesNotMatch(preview.html, /launch25/i);
  const next = origin + preview.html.match(/href="(\/pay\/[^"]+)"/)[1];
  assert.equal((await widget(db, next.replace('creem', 'alipay'))).status, 400);
  assert.equal((await widget(db, next + '&q=a')).status, 404);
  const handoff = await widget(db, next);
  assert.match(handoff.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(handoff.html, /US\$3.74/);
  assert.deepEqual(read(), before);
  const fields = Object.fromEntries(
    [...handoff.html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]),
  );
  const confirm = { action: 'confirm', ...fields };
  const pay = () =>
    publicApi(
      new Request(url, {
        method: 'POST',
        body: new URLSearchParams(confirm),
        headers: {
          origin,
          cookie: handoff.headers.get('set-cookie').split(';')[0],
          'content-type': 'application/x-www-form-urlencoded',
        },
      }),
      db,
      undefined,
      parsePrompt,
    );
  assert.equal((await widget(db, src, confirm)).status, 400);
  for (const res of await Promise.all([pay(), pay()])) assert.match(await res.text(), /模拟支付成功/);
  const { orders } = (await merchant()).data;
  assert.equal(orders.length, 1);
  assert.equal(orders[0].amount, 374);
  assert.equal((await widget(db, next)).status, 409);
});

test('expired and disabled embeds cannot issue fresh confirmations even with a prior handoff', async (t) => {
  const { merchant, db } = await fixture(t);
  const { url, id } = (await merchant('/links', newLink)).data.links[0];
  const src = url.replace('/pay/', '/embed/');
  const preview = await widget(db, src, { action: 'preview', channel: 'alipay' });
  const next = origin + preview.html.match(/href="(\/pay\/[^"]+)"/)[1];
  assert.equal((await widget(db, next)).status, 200);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 600001);
  assert.equal((await widget(db, next)).status, 409);
  t.mock.restoreAll();
  await merchant('/links', { action: 'disable', revision: 1, id });
  assert.equal((await widget(db, next)).status, 409);
  assert.equal((await widget(db, src)).status, 409);
  assert.equal((await merchant()).data.orders.length, 0);
});

const scale = {
  confirm: true,
  steps: [
    { after: 1, bps: 80 },
    { after: 2, bps: 50 },
  ],
  revision: 0,
};
test('volume discounts require an independent operator and share a single revision with fixed rates', async (t) => {
  const { api, ops, merchant, pid, summary } = await fixture(t);
  assert.equal((await api(adminPath + '/' + pid + '/steps', scale, { who: owner })).status, 401);
  assert.equal((await ops('steps', scale, { who: owner })).status, 403);
  assert.equal((await merchant('/steps', scale)).status, 404);
  for (const steps of [
    null,
    '80',
    [{ after: 1, bps: 100 }],
    [{ after: 0, bps: 10 }],
    [{ after: 1001, bps: 10 }],
    [{ after: '3', bps: 1 }],
    [{ after: 3, bps: 0.5 }],
    [{ after: 1, bps: -2 }],
    [{ after: 1, bps: 80, foo: false }],
    [
      { after: 2, bps: 50 },
      { after: 2, bps: 30 },
    ],
    [
      { after: 1, bps: 70 },
      { after: 3, bps: 80 },
    ],
    [...scale.steps, { after: 3, bps: 0 }],
  ]) {
    assert.equal((await ops('steps', { ...scale, steps })).status, 400);
  }
  assert.equal((await ops('steps', { ...scale, confirm: false })).status, 400);
  const results = await Promise.all([
    ops('steps', scale),
    ops('steps', { ...scale, steps: scale.steps.slice(0, 1) }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await ops('rate', { confirm: true, revision: 1, feeBps: 125 })).status, 409);
  assert.equal((await summary()).audit[0].action, 'steps');
  assert.equal((await ops('steps', { confirm: true, steps: [], revision: 1 })).status, 200);
  assert.equal((await ops('rate', { confirm: true, revision: 2, feeBps: 200 })).data.feeBps, 200);
  assert.equal((await ops('steps', scale)).status, 409);
});

test('monthly order count changes future rates across currencies and channels, leaving existing fees locked', async (t) => {
  const { api, ops, merchant, summary, pay, db, apiKey } = await fixture(t);
  await ops('steps', scale);
  const pending = (await merchant('/checkout', { requestId: hex(), channel: 'creem' })).data.selectedId;
  const first = await pay('alipay');
  assert.equal((await summary()).feeBps, 80);
  const { url } = (await merchant('/links', newLink)).data.links[0];
  const { send, preview } = await storefront(db, url);
  await send((await preview('creem')).confirm);
  assert.equal((await api(consolePath, undefined, { who: owner })).data.projects[0].feeBps, 50);
  assert.equal(
    (await api('/v1/project', undefined, { headers: { authorization: 'Bearer ' + apiKey } })).data
      .feeBps,
    50,
  );
  assert.equal((await merchant('/diagnostics', {})).data.testReady, true);
  const third = await pay('alipay');
  let { orders, project } = (await merchant('/pay', { id: pending })).data;
  assert.equal(project.feePlan.count, 4);
  const link = orders.find((o) => o.linkId);
  assert.equal(link.feeBps, 80);
  assert.equal(link.fee, 4);
  assert.equal(orders.find((o) => o.id === third).fee, 10);
  assert.equal(orders.find((o) => o.id === pending).feeBps, 100);
  assert.equal(orders.find((o) => o.id === first).fee, 20);
  await merchant('/refund', { id: third });
  await merchant('/refund', { id: pending });
  const refunded = await merchant('/refund', { id: link.id });
  assert.equal(refunded.data.project.feeBps, 80);
  assert.equal((await summary()).statement.pending.CNY.fee, 20);
  const now = new Date();
  const future = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  t.mock.method(Date, 'now', () => future);
  // The previous operator session expires in an hour. Query the merchant snapshot.
  assert.equal((await merchant()).data.project.feeBps, 100);
  assert.equal((await api(consolePath, undefined, { who: owner })).data.projects[0].feePlan.count, 0);
  const fresh = await pay('creem');
  assert.equal((await merchant()).data.orders.find((o) => o.id === fresh).feeBps, 100);
  assert.equal((await merchant()).data.project.feeBps, 80);
});

const noticePath = '/notifications';
const noticePreview = { action: 'save', mode: 'preview', revision: 0, topics: ['orders'] };
const noticeEmail = { ...noticePreview, mode: 'email', confirm: true };

test('notifications require the merchant, trusted origin, valid subscriptions and a fresh revision', async (t) => {
  const { api, merchant, pid, apiKey, cookie } = await fixture(t);
  const route = consolePath + '/' + pid + noticePath;
  const read = await merchant(noticePath);
  assert.deepEqual(read.data, {
    available: false,
    verifiedEmail: false,
    mode: 'off',
    revision: 0,
    topics: ['orders', 'subscriptions', 'settlements'],
    dropped: 0,
    items: [],
  });
  for (const body of [undefined, noticePreview]) {
    assert.equal((await api(route, body)).status, 401);
    assert.equal((await api(route, body, { cookie })).status, 401);
    assert.equal((await merchant(noticePath, body, 'other')).status, 404);
    const headers = { authorization: 'Bearer ' + apiKey };
    assert.equal((await api(route, body, { headers })).status, 401);
  }
  assert.equal((await api(route, noticePreview, { who: owner, source: 'null' })).status, 403);
  for (const invalid of [
    { mode: 'live' },
    { topics: [] },
    { topics: ['unknown'] },
    { topics: ['orders', 'orders'] },
    { to: 'other@example.test' },
    { subject: 'user-controlled' },
    { action: 'test' },
  ])
    assert.equal((await merchant(noticePath, { ...noticePreview, ...invalid })).status, 400);
  assert.equal((await merchant(noticePath, { action: 'test', revision: 0 })).status, 400);
  assert.equal((await merchant(noticePath, noticeEmail)).error.code, 'mail_unavailable');
  const saves = await Promise.all([
    merchant(noticePath, noticePreview),
    merchant(noticePath, noticePreview),
  ]);
  assert.deepEqual(saves.map((r) => r.status).sort(), [200, 409]);
  assert.equal(saves.find((r) => r.status === 409).error.code, 'notifications_changed');
  const result = await merchant(noticePath, { action: 'test', revision: 1 });
  assert.equal(result.data.items[0].status, 'preview');
  assert.match(result.data.items[0].subject, /测试通知/);
});

test('payment and refund previews work without webhooks, deduplicate races and respect topic changes', async (t) => {
  const { merchant, pay, pid, apiKey } = await fixture(t);
  await pay('creem');
  assert.deepEqual((await merchant(noticePath, noticePreview)).data.items, []);
  const requestId = hex();
  const { selectedId: id } = (await merchant('/checkout', { channel: 'alipay', requestId })).data;
  const items = async () => (await merchant(noticePath)).data.items;
  assert.deepEqual(await items(), []);
  for (const action of ['/pay', '/refund']) {
    await Promise.all([merchant(action, { id }), merchant(action, { id })]);
  }
  await merchant('/diagnostics', {});
  await merchant('/explore', { action: 'flow', channel: 'creem' });
  const previews = await items();
  assert.equal(previews.length, 2);
  assert.match(previews[0].subject, /退款/);
  assert.match(previews[1].subject, /付款/);
  for (const item of previews) {
    assert.equal(item.status, 'preview');
    assert.equal(item.canRetry, false);
    assert.ok(item.text.includes(pid.slice(-8)));
    assert.ok(item.text.includes(id.slice(-8)));
    assert.match(item.text, /CNY 19\.90/);
    assert.match(item.text, /未发生真实扣款/);
  }
  for (const secret of [
    input.name,
    'demo-buyer',
    'checkoutUrl',
    'customerId',
    pid,
    id,
    requestId,
    apiKey,
  ])
    assert.ok(!JSON.stringify(previews).includes(secret));
  assert.equal((await merchant('/webhooks')).data.active, false);
  await merchant(noticePath, { ...noticePreview, revision: 1, topics: ['subscriptions'] });
  await pay('alipay');
  await merchant(noticePath, { ...noticePreview, revision: 2, mode: 'off' });
  await pay('creem');
  assert.deepEqual(await items(), previews);
});

async function notificationFixture(t, verified = true) {
  const { api, sql } = await fixture(t);
  const account = referee();
  const registered = await api(signup, account);
  const cookie = registered.cookie.split(';')[0];
  const verify = () =>
    sql.prepare('UPDATE merchant_accounts SET verified=? WHERE email=?').run(Date.now(), account.email);
  if (verified) verify();
  const { project, apiKey } = (await api(consolePath, input, { cookie })).data;
  const route = consolePath + '/' + project.id;
  const state = () => JSON.parse(snapshot(sql, project.id).state);
  const deferred = [];
  const deliveries = [];
  const provider = { respond: () => Response.json({ id: randomUUID() }) };
  const config = {
    mailKey: 're_' + hex(),
    mailFrom: 'sender@example.test',
    eventMail: 'enabled',
    defer: (task) => deferred.push(task),
    async mailFetch(url, init) {
      const key = init.headers['Idempotency-Key'];
      const body = JSON.parse(init.body);
      const committed = state();
      const item = committed.notifications.items.find((entry) => entry.id === key);
      deliveries.push({
        url,
        key,
        body,
        status: item?.status,
        orders: committed.orders.map((o) => o.status),
      });
      return provider.respond();
    },
  };
  // An unexpected transport must never reach the network, even on configuration errors.
  const network = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('unexpected external request');
  });
  const drain = async () => {
    await Promise.all(deferred.splice(0));
    assert.equal(network.mock.callCount(), 0);
  };
  const merchant = (path, data) => api(route + path, data, { cookie, config });
  const notices = (data) => merchant(noticePath, data);
  return { account, apiKey, config, deliveries, drain, merchant, notices, provider, state, verify, sql };
}

test('email notifications need a verified mailbox, configured provider, opt-in and action confirmation', async (t) => {
  const { config, verify, notices, drain, deliveries } = await notificationFixture(t, false);
  const initial = (await notices()).data;
  assert.equal(initial.available, true);
  assert.equal(initial.verifiedEmail, false);
  assert.equal((await notices(noticeEmail)).status, 403);
  verify();
  for (const key of ['mailFrom', 'mailKey', 'eventMail', 'defer']) {
    const original = config[key];
    delete config[key];
    assert.equal((await notices()).data.available, false);
    assert.equal((await notices(noticeEmail)).error.code, 'mail_unavailable');
    config[key] = original;
  }
  assert.equal((await notices({ ...noticeEmail, confirm: false })).status, 400);
  assert.equal((await notices({ ...noticeEmail, email: 'override@example.test' })).status, 400);
  const saved = await notices(noticeEmail);
  assert.equal(saved.data.verifiedEmail, true);
  assert.equal(saved.data.mode, 'email');
  assert.equal((await notices({ action: 'test', revision: 1 })).status, 400);
  await drain();
  assert.equal(deliveries.length, 0);
});

test('test and simulated purchase mail dispatch only after commit and use one lease per notification', async (t) => {
  const { merchant, notices, account, config, deliveries, drain, apiKey } = await notificationFixture(t);
  await notices(noticeEmail);
  const testMail = { action: 'test', revision: 1, confirm: true };
  const results = await Promise.all([notices(testMail), notices(testMail)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(results.find((r) => r.status === 200).data.items[0].status, 'queued');
  await drain();
  assert.equal(deliveries.length, 1);
  assert.match(deliveries[0].body.subject, /测试通知/);
  const requestId = hex();
  const { selectedId: id } = (await merchant('/checkout', { channel: 'creem', requestId })).data;
  await drain();
  assert.equal(deliveries.length, 1);
  for (const path of ['/pay', '/refund']) {
    await Promise.all([merchant(path, { id }), merchant(path, { id })]);
    await drain();
  }
  const output = (await notices()).data;
  assert.deepEqual(
    deliveries.map((entry) => entry.orders),
    [[], ['paid'], ['refunded']],
  );
  assert.equal(output.items.length, 3);
  assert.ok(output.items.every((item) => item.status === 'sent' && !item.canRetry));
  assert.deepEqual(
    deliveries.map((entry) => entry.key),
    output.items.map((entry) => entry.id).reverse(),
  );
  for (const delivery of deliveries) {
    assert.equal(delivery.status, 'sending');
    assert.equal(delivery.url, 'https://api.resend.com/emails');
    assert.deepEqual(delivery.body.to, [account.email]);
    assert.equal(delivery.body.from, config.mailFrom);
    assert.match(delivery.body.text, /未发生真实扣款/);
  }
  assert.match(deliveries[1].body.text, /USD 4\.99/);
  for (const secret of [account.email, 'lease', 'account', 'attempts', config.mailKey])
    assert.ok(!JSON.stringify(output).includes(secret));
  for (const secret of [id, requestId, 'demo-buyer', input.name, apiKey, config.mailKey])
    assert.ok(!JSON.stringify(deliveries).includes(secret));
});

test('mail failure preserves committed payment, hides provider errors and retries once on simultaneous requests', async (t) => {
  const { notices, merchant, provider, deliveries, drain, state } = await notificationFixture(t);
  await notices(noticeEmail);
  const { selectedId: id } = (await merchant('/checkout', { channel: 'alipay', requestId: hex() })).data;
  const success = provider.respond;
  provider.respond = () => Response.json({ detail: 'private-provider-message' }, { status: 503 });
  assert.equal((await merchant('/pay', { id })).status, 200);
  await drain();
  assert.equal(state().orders[0].status, 'paid');
  const failed = (await notices()).data;
  const item = failed.items[0];
  assert.equal(item.status, 'failed');
  assert.equal(item.canRetry, true);
  assert.ok(!JSON.stringify([state(), failed]).includes('private-provider-message'));
  const retry = { action: 'retry', id: item.id, revision: failed.revision };
  assert.equal((await notices(retry)).status, 400);
  provider.respond = success;
  const repeat = () => notices({ ...retry, confirm: true });
  assert.deepEqual((await Promise.all([repeat(), repeat()])).map((r) => r.status).sort(), [200, 409]);
  await drain();
  const result = (await notices()).data;
  assert.equal(result.items[0].status, 'sent');
  assert.equal(result.items[0].canRetry, false);
  assert.equal((await notices({ ...retry, revision: result.revision, confirm: true })).status, 400);
  assert.deepEqual(
    deliveries.map((r) => r.key),
    [item.id, item.id],
  );
  assert.deepEqual(deliveries[0].body, deliveries[1].body);
});

test('failed notifications stop after three attempts, one hour, or disabling email', async (t) => {
  const { notices, provider, deliveries, drain } = await notificationFixture(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  provider.respond = () => {
    throw Error('private transport failure');
  };
  await notices(noticeEmail);
  const attempt = async (revision, id) => {
    const action = id ? { action: 'retry', id } : { action: 'test' };
    const accepted = await notices({ ...action, revision, confirm: true });
    await drain();
    return accepted.status;
  };
  const latest = async () => (await notices()).data.items[0];
  assert.equal(await attempt(1), 200);
  const { id } = await latest();
  assert.equal(await attempt(2, id), 200);
  assert.equal((await latest()).canRetry, true);
  assert.equal(await attempt(3, id), 200);
  assert.equal((await latest()).canRetry, false);
  assert.equal(await attempt(4, id), 400);
  assert.equal(await attempt(4), 200);
  const expiring = await latest();
  assert.equal(expiring.canRetry, true);
  now += 3_600_000;
  assert.equal((await latest()).canRetry, false);
  assert.equal(await attempt(5, expiring.id), 400);
  assert.equal(await attempt(5), 200);
  const disabled = await latest();
  assert.equal(disabled.canRetry, true);
  assert.equal((await notices({ ...noticePreview, revision: 6, mode: 'off' })).status, 200);
  assert.equal((await latest()).status, 'cancelled');
  assert.equal(await attempt(7, disabled.id), 400);
  assert.equal(deliveries.length, 5);
});

test('project notifications cap daily email attempts and retain only the newest 30 completed entries', async (t) => {
  const { notices, deliveries, drain } = await notificationFixture(t);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  await notices(noticeEmail);
  for (let revision = 1; revision <= 11; revision++) {
    assert.equal((await notices({ action: 'test', revision, confirm: true })).status, 200);
    await drain();
  }
  assert.equal(deliveries.length, 10);
  const quota = (await notices()).data.items;
  assert.equal(quota[0].status, 'limited');
  assert.equal(quota[0].canRetry, false);
  assert.equal(quota.filter((item) => item.status === 'sent').length, 10);
  await notices({ ...noticePreview, revision: 12 });
  for (let revision = 13; revision <= 42; revision++)
    assert.equal((await notices({ action: 'test', revision })).status, 200);
  await drain();
  const history = (await notices()).data;
  assert.equal(history.items.length, 30);
  assert.ok(history.items.every((item) => item.status === 'preview'));
  assert.equal(deliveries.length, 10);
});

test('failed ledger commits never schedule email or retain phantom events', async (t) => {
  const { notices, deliveries, merchant, drain, sql, state } = await notificationFixture(t);
  await notices(noticeEmail);
  const { selectedId: id } = (await merchant('/checkout', { channel: 'creem', requestId: hex() })).data;
  sql.exec(
    "CREATE TRIGGER reject_commit BEFORE UPDATE ON projects BEGIN SELECT RAISE(ABORT,'rollback'); END;",
  );
  assert.equal((await merchant('/pay', { id })).status, 500);
  await drain();
  assert.equal(state().orders[0].status, 'pending');
  assert.deepEqual(state().notifications.items, []);
  assert.deepEqual(deliveries, []);
  sql.exec('DROP TRIGGER reject_commit');
  assert.equal((await merchant('/pay', { id })).status, 200);
  await drain();
  assert.equal(deliveries.length, 1);
});

test(
  'refresh recovers expired notification leases and ignores late provider replies',
  { timeout: 5000 },
  async (t) => {
    const { provider, notices, drain, deliveries } = await notificationFixture(t);
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    await notices(noticeEmail);
    const started = Promise.withResolvers();
    const pending = Promise.withResolvers();
    provider.respond = () => {
      started.resolve();
      return pending.promise;
    };
    await notices({ action: 'test', revision: 1, confirm: true });
    await started.promise;
    const sending = (await notices()).data.items[0];
    assert.equal(sending.status, 'sending');
    assert.equal(sending.canRetry, false);
    now += 30_001;
    const interrupted = (await notices()).data;
    assert.equal(interrupted.items[0].status, 'failed');
    assert.equal(interrupted.items[0].canRetry, true);
    provider.respond = () => Response.json({}, { status: 503 });
    const retried = await notices({
      action: 'retry',
      revision: interrupted.revision,
      confirm: true,
      id: sending.id,
    });
    assert.equal(retried.status, 200);
    pending.resolve(Response.json({ id: randomUUID() }));
    await drain();
    assert.deepEqual(
      deliveries.map((r) => r.key),
      [sending.id, sending.id],
    );
    assert.equal((await notices()).data.items[0].status, 'failed');
  },
);

test('subscription and settlement notifications only show requested topics for each project', async (t) => {
  const { api, merchant, ops, pay, summary } = await fixture(t);
  await merchant(noticePath, { ...noticePreview, topics: ['settlements'] });
  await merchant('/reconcile', enableAutomatic);
  await pay('creem');
  await pay('alipay');
  for (const [currency, action] of [
    ['USD', 'approve'],
    ['CNY', 'reject'],
  ]) {
    const created = (await merchant('/request', feeRequest(await summary(), currency))).data;
    const request = created.settlement.requests[currency];
    assert.equal((await ops('resolve', decision(request, action))).status, 200);
  }

  const monthly = await api(
    consolePath,
    {
      name: 'Monthly',
      prompt: '终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元',
    },
    { who: owner },
  );
  const route = (path, body) =>
    api(consolePath + '/' + monthly.data.project.id + path, body, { who: owner });
  await route(noticePath, { ...noticePreview, topics: ['subscriptions'] });
  const { selectedId: id } = (await route('/checkout', { channel: 'wechat', requestId: hex() })).data;
  await route('/pay', { id });
  const cancel = { action: 'cancel', orderId: id };
  await Promise.all([route('/subscriptions', cancel), route('/subscriptions', cancel)]);
  const subscription = (await route(noticePath)).data.items;
  assert.equal(subscription.length, 1);
  assert.match(subscription[0].subject, /订阅已取消/);
  assert.ok(subscription[0].text.includes(id.slice(-8)));
  const settlements = (await merchant(noticePath)).data.items;
  assert.equal(settlements.length, 2);
  assert.match(settlements[0].subject, /结算未通过/);
  assert.match(settlements[0].text, /CNY 0\.20/);
  assert.match(settlements[1].subject, /结算已通过/);
  assert.match(settlements[1].text, /USD 0\.05/);
});

// Use the SDK over the actual Worker handlers. Never send the synthetic key to the network.
async function meterFixture(t) {
  const f = await fixture(t);
  const { apiKey, db, pid, sql, merchant } = f;
  const dispatch = (url, init) => {
    assert.equal(new URL(url).origin, origin);
    return publicApi(new Request(url, init), db, undefined, parsePrompt, (text) => text);
  };
  const sdk = (key = apiKey) => new OnePay({ baseUrl: origin, apiKey: key, fetch: dispatch });
  const client = sdk();
  const state = () => sql.prepare('SELECT revision,state FROM projects WHERE id=?').get(pid);
  const update = ({ month, revision }, limit) => ({ month, revision, limit, confirm: true });
  const limit = async (amount) => {
    const input = update(await client.apiMeter(), amount);
    const r = await merchant('/meter', input);
    assert.equal(r.status, 200);
    return r.data;
  };
  const checkout = (idempotencyKey = 'intent-1', channel = 'creem') =>
    client.createCheckout({ idempotencyKey, customerId: 'meter-buyer', channel });
  return { ...f, dispatch, sdk, client, state, limit, update, checkout };
}

test('API meter isolates merchants, rejects browser credentials and constrains changes to the owner', async (t) => {
  const { api, apiKey, client, cookie, create, dispatch, merchant, pid, sdk, update } =
    await meterFixture(t);
  const path = consolePath + '/' + pid + '/meter';
  const initial = await client.apiMeter();
  assert.equal(initial.mode, 'test');
  assert.equal(initial.limit, null);
  assert.equal(initial.remaining, null);
  assert.equal(initial.current.units, 0);
  assert.deepEqual((await merchant('/meter')).data, initial);
  const locked = update(initial, 0);
  assert.equal((await api(path)).status, 401);
  assert.equal((await api(path, undefined, { cookie })).status, 401);
  assert.equal(
    (await api(path, locked, { who: owner, source: 'https://other.example.test' })).status,
    403,
  );
  assert.equal((await merchant('/meter', undefined, 'foreign-owner')).status, 404);
  assert.equal((await merchant('/meter', locked, 'foreign-owner')).status, 404);
  assert.equal((await api('/v1/meter', undefined, { who: owner })).status, 401);
  const authorization = 'Bearer ' + apiKey;
  assert.equal((await api('/v1/meter', undefined, { headers: { authorization, origin } })).status, 403);
  assert.equal(
    (await api('/v1/meter?project=' + pid, undefined, { headers: { authorization } })).status,
    400,
  );
  const write = await dispatch(origin + '/v1/meter', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: JSON.stringify(locked),
  });
  assert.equal(write.status, 404);
  for (const value of [-1, 1_000_001, 1.5, '20', false]) {
    assert.equal((await merchant('/meter', { ...locked, limit: value })).status, 400);
  }
  assert.equal((await merchant('/meter', { ...locked, confirm: false })).status, 400);
  assert.equal((await merchant('/meter', { ...locked, price: 0 })).status, 400);
  assert.deepEqual(await client.apiMeter(), initial);
  const saves = await Promise.all([merchant('/meter', locked), merchant('/meter', locked)]);
  assert.deepEqual(saves.map((r) => r.status).sort(), [200, 409]);
  assert.equal(saves.find((r) => r.status === 409).error.code, 'meter_changed');
  assert.equal((await client.apiMeter()).remaining, 0);
  for (const account of [owner, 'foreign-owner']) {
    const other = sdk((await create(account, 'Other')).apiKey);
    assert.equal((await other.apiMeter()).limit, null);
    await other.reserve({ customerId: 'test', taskId: 'one' });
    assert.equal((await other.apiMeter()).current.units, 1);
  }
  assert.equal((await client.apiMeter()).current.units, 0);
  assert.equal((await merchant('/rotate', {})).status, 200);
  await assert.rejects(client.apiMeter(), { status: 401 });
});

test('API meter counts a committed checkout and reservation once, including concurrent retries at the cap', async (t) => {
  const { client, checkout, limit, state, merchant } = await meterFixture(t);
  assert.equal(
    (
      await merchant('/notifications', {
        action: 'save',
        mode: 'preview',
        topics: ['orders'],
        revision: 0,
      })
    ).status,
    200,
  );
  assert.equal((await merchant('/webhooks', { action: 'enable', revision: 0 })).status, 200);
  await limit(2);
  const task = { customerId: 'a', taskId: 'job' };
  const [orders, holds] = await Promise.all([
    Promise.all(Array.from({ length: 3 }, () => checkout())),
    Promise.all(Array.from({ length: 3 }, () => client.reserve(task))),
  ]);
  assert.equal(new Set(orders.map((r) => r.id)).size, 1);
  assert.equal(new Set(holds.map((r) => r.id)).size, 1);
  const report = await client.apiMeter();
  assert.deepEqual(report.current, {
    month: report.month,
    units: 2,
    checkouts: 1,
    reservations: 1,
    overage: 0,
    estimate: 0,
  });
  assert.equal(report.remaining, 0);
  const before = state();
  await assert.rejects(checkout('intent-2'), { status: 429, code: 'api_quota_exceeded' });
  await assert.rejects(client.reserve({ ...task, customerId: 'b' }), {
    status: 429,
    code: 'api_quota_exceeded',
  });
  await assert.rejects(checkout('intent-1', 'alipay'), { status: 409, code: 'idempotency_conflict' });
  assert.deepEqual(state(), before);
  assert.equal((await client.listOrders()).items.length, 1);
  assert.equal((await client.balance('b')).available, 1);
  assert.equal((await checkout()).id, orders[0].id);
  assert.equal((await client.reserve(task)).id, holds[0].id);
  assert.equal((await client.commit(holds[0].id)).status, 'committed');
  assert.equal((await client.commit(holds[0].id)).status, 'committed');
  await assert.rejects(client.reserve({ ...task, taskId: 'next' }), {
    status: 402,
    code: 'insufficient_credits',
  });
  assert.deepEqual(await client.apiMeter(), report);
});

test('API meter competing writes obey the final unit and allow existing commitments, releases and refunds', async (t) => {
  const { client, checkout, limit, dispatch } = await meterFixture(t);
  const order = await checkout();
  const first = await client.reserve({ customerId: 'first', taskId: 'task' });
  const second = await client.reserve({ customerId: 'second', taskId: 'task' });
  await limit(4);
  const contenders = await Promise.allSettled([
    checkout('other'),
    client.reserve({ customerId: 'third', taskId: 'task' }),
  ]);
  assert.equal(contenders.filter((r) => r.status === 'fulfilled').length, 1);
  const refused = contenders.find((r) => r.status === 'rejected').reason;
  assert.equal(refused.status, 429);
  assert.equal(refused.code, 'api_quota_exceeded');
  assert.equal((await client.apiMeter()).current.units, 4);
  const stopped = await limit(0);
  assert.equal(stopped.remaining, 0);
  assert.equal((await client.commit(first.id)).status, 'committed');
  assert.equal((await client.release(second.id)).status, 'released');
  assert.equal((await client.balance('second')).available, 1);
  const page = await dispatch(order.checkoutUrl);
  const nonce = (await page.text()).match(/name="nonce" value="([^"]+)"/)?.[1];
  assert.ok(nonce);
  const confirmed = await dispatch(order.checkoutUrl, {
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams({ nonce, action: 'pay' }),
  });
  assert.equal(confirmed.status, 303);
  assert.equal((await client.refund(order.id)).status, 'refunded');
  assert.deepEqual(await client.apiMeter(), stopped);
  assert.equal((await limit(null)).remaining, null);
  await checkout('resumed');
  assert.equal((await client.apiMeter()).current.units, 5);
});

test('API meter excludes console purchases, runs and isolated diagnostics even with a zero cap', async (t) => {
  const { client, merchant, limit, pay } = await meterFixture(t);
  const before = await limit(0);
  const id = await pay('creem');
  assert.equal((await merchant('/run', { text: '模拟', taskId: randomUUID() })).status, 200);
  assert.equal((await merchant('/explore', { action: 'flow', channel: 'alipay' })).status, 200);
  assert.equal((await merchant('/diagnostics', {})).status, 200);
  assert.equal((await merchant('/refund', { id })).status, 200);
  assert.deepEqual(await client.apiMeter(), before);
});

test('API meter uses UTC months, estimates overage in fen and never rebills a prior month retry', async (t) => {
  let now = Date.UTC(2028, 0, 31, 23, 59, 59, 999);
  t.mock.method(Date, 'now', () => now);
  const { client, checkout, merchant, limit, update } = await meterFixture(t);
  const report = await limit(102);
  assert.equal(report.month, '2028-01');
  assert.equal(report.resetsAt, '2028-02-01T00:00:00.000Z');
  assert.equal(report.included, 100);
  assert.equal(report.unitPrice, 1);
  assert.equal(report.currency, 'CNY');
  const original = await checkout();
  for (let i = 1; i < 100; i++) await client.reserve({ customerId: 'test' + i, taskId: 'usage' });
  assert.equal((await client.apiMeter()).current.estimate, 0);
  await checkout('extra');
  await checkout('extra-2');
  const january = await client.apiMeter();
  assert.deepEqual(january.current, {
    month: '2028-01',
    units: 102,
    reservations: 99,
    checkouts: 3,
    overage: 2,
    estimate: 2,
  });
  assert.equal(january.remaining, 0);
  now++;
  const february = await client.apiMeter();
  assert.equal(february.month, '2028-02');
  assert.equal(february.limit, 102);
  assert.equal(february.remaining, 102);
  assert.equal(february.current.estimate, 0);
  assert.equal(february.current.units, 0);
  assert.deepEqual(february.history, [january.current]);
  assert.equal((await merchant('/meter', update(january, 10))).status, 409);
  assert.equal((await checkout()).id, original.id);
  assert.equal((await client.apiMeter()).current.units, 0);
  await checkout('new-month');
  assert.deepEqual((await client.apiMeter()).history, [january.current]);
  assert.equal((await client.apiMeter()).remaining, 101);
  assert.equal((await client.settlements()).pending.CNY.fee, 0);
});

// A generated shop Worker runs as an unmodified ES module in Node's isolated
// test process. The transport only enters the in-memory API. DNS is a fixture.
const shopHost = 'pay.example.com';
const configureShop = (revision = 0, domain = shopHost) => ({
  action: 'configure',
  domain,
  revision,
  confirm: true,
});
const verifyShop = (revision = 1) => ({ action: 'verify', revision });
const removeShop = (revision = 2) => ({ action: 'remove', revision, confirm: true });
const txt = (entry) => ({
  name: entry.record.toUpperCase() + '.',
  type: 16,
  data: '"' + entry.value + '"',
});
const dnsResult = (...Answer) => Response.json({ Status: 0, Answer });

async function domainFixture(t) {
  const f = await fixture(t);
  const endpoint = consolePath + '/' + f.pid + '/domain';
  let time = Date.now();
  t.mock.method(Date, 'now', () => time);
  const advance = (ms = 30000) => {
    time += ms;
  };
  const forward = [];
  const lookups = [];
  let lookup = () => Response.json({ Status: 3 });
  const dnsFetch = async (url, init) => {
    lookups.push({ url, init });
    return lookup();
  };
  const domain = (data, options = {}) =>
    f.api(endpoint, data, { who: owner, config: { dnsFetch }, ...options });
  const answer = (fn) => {
    lookup = fn;
  };
  const bind = async (revision = 0) => {
    const draft = await domain(configureShop(revision));
    assert.equal(draft.status, 200);
    answer(() => dnsResult(txt(draft.data.entry)));
    const result = await domain(verifyShop(revision + 1));
    assert.equal(result.status, 200);
    assert.equal(result.data.entry.verified, true);
    return result.data.entry;
  };
  const dispatch = (request) => publicApi(request, f.db, undefined, parsePrompt);
  let upstream = dispatch;
  const respond = (fn) => {
    upstream = fn;
  };
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const req = new Request(url, { ...init, duplex: 'half' });
    forward.push(req);
    if (new URL(url).origin !== origin) throw Error('Unexpected network request');
    return upstream(req);
  });
  return { ...f, endpoint, domain, advance, answer, bind, lookups, forward, respond, dispatch };
}

async function runShop(entry) {
  assert.ok(entry.worker);
  const { default: worker } = await import(
    'data:text/javascript;base64,' + Buffer.from(entry.worker).toString('base64')
  );
  return async (url, { form, cookie = '', headers = {}, method = form ? 'POST' : 'GET' } = {}) => {
    const req = new Request(url, {
      method,
      headers: {
        cookie,
        ...(form
          ? {
              origin: 'https://' + entry.domain,
              'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
            }
          : {}),
        ...headers,
      },
      body: form ? new URLSearchParams(form) : undefined,
    });
    const res = await worker.fetch(req);
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.equal(res.headers.get('x-onepay-store'), null);
    return { status: res.status, html: await res.text(), headers: res.headers };
  };
}

test('shop domain is restricted to the owning merchant, requires explicit changes and rejects non-dedicated hosts', async (t) => {
  const { api, endpoint, cookie, apiKey, domain, lookups, forward, merchant } = await domainFixture(t);
  assert.equal((await api(endpoint)).status, 401);
  assert.equal((await api(endpoint, undefined, { cookie })).status, 401);
  assert.equal(
    (await api(endpoint, undefined, { headers: { authorization: 'Bearer ' + apiKey } })).status,
    401,
  );
  assert.equal((await domain(undefined, { who: 'unrelated' })).status, 404);
  assert.equal((await domain(configureShop(), { who: 'unrelated' })).status, 404);
  assert.equal((await domain(configureShop(), { source: 'https://shop.example.com' })).status, 403);
  assert.equal((await domain(verifyShop(0))).status, 400);
  for (const bad of [
    'example.com',
    '127.0.0.1',
    'https://pay.example.com',
    'pay.example.com:443',
    'pay.example.com/orders',
    'pay.example.com?value=1',
    'pay.example.com#tag',
    'user@pay.example.com',
    '-bad.example.com',
    'shop..example.com',
    'private.office.local',
    'shop.example.test',
    '_pay.example.com',
    'shop.onepay.runs-at.dev',
    'onepay-beta.firmsaffron7.chatgpt.site',
    'a'.repeat(64) + '.example.com',
    null,
  ])
    assert.equal((await domain(configureShop(0, bad))).status, 400);
  for (const extra of [
    { confirm: false },
    { revision: 0.1 },
    { binding: hex() },
    { verified: true },
    { until: Date.now() },
  ]) {
    assert.equal((await domain({ ...configureShop(), ...extra })).status, 400);
  }
  assert.deepEqual((await domain()).data, { revision: 0, entry: null });
  const races = await Promise.all([
    domain(configureShop(0, ' PAY.Example.COM ')),
    domain(configureShop()),
  ]);
  assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
  const {
    data: { revision, entry },
  } = await domain();
  assert.equal(revision, 1);
  assert.equal(entry.domain, shopHost);
  assert.equal(entry.record, '_onepay.' + shopHost);
  assert.match(entry.value, /^onepay-verify=[a-f0-9]{48}$/);
  assert.equal(entry.worker, null);
  assert.equal(entry.verified, false);
  assert.equal(entry.expiresAt, null);
  assert.equal((await domain(configureShop(1, 'other.example.com'))).status, 400);
  assert.equal((await domain(verifyShop(), { who: 'unrelated' })).status, 404);
  assert.equal((await domain(removeShop(1), { who: 'unrelated' })).status, 404);
  assert.equal((await domain({ ...removeShop(1), confirm: false })).status, 400);
  assert.equal((await domain(removeShop(0))).status, 409);
  assert.equal((await domain({ ...verifyShop(), domain: 'override.example.com' })).status, 400);
  assert.equal((await merchant('/links', newLink)).data.links[0].customUrl, undefined);
  assert.equal(lookups.length + forward.length, 0);
});

test('TXT verification checks the exact challenge, throttles failed attempts and hides resolver failures', async (t) => {
  const { domain, lookups, forward, answer, advance } = await domainFixture(t);
  const { entry } = (await domain(configureShop())).data;
  const valid = txt(entry);
  const invalid = [
    () => Response.json({ Status: 3 }),
    () => Response.json({ Status: 0, TC: true, Answer: [valid] }),
    () =>
      dnsResult(
        { ...valid, type: 1 },
        { ...valid, name: '_onepay.other.example.com' },
        { ...valid, data: entry.value + '0' },
      ),
  ];
  const failed = [
    () => Response.json({ Status: 2, private: 'resolver-private' }),
    () => new Response('resolver-private', { status: 502 }),
    () => {
      throw Error('resolver-private');
    },
  ];
  for (const lookup of [...invalid, ...failed]) {
    answer(lookup);
    const start = lookups.length;
    const response = await domain(verifyShop());
    const unavailable = failed.includes(lookup);
    assert.equal(response.status, unavailable ? 503 : 409);
    assert.equal(response.error.code, unavailable ? 'dns_unavailable' : 'dns_pending');
    assert.doesNotMatch(JSON.stringify(response.error), /resolver-private|onepay-verify/);
    const current = (await domain()).data;
    assert.equal(current.entry.worker, null);
    assert.equal(current.entry.retryAt, Date.now() + 30000);
    advance(29999);
    assert.equal((await domain(verifyShop())).status, 429);
    assert.equal(lookups.length, start + 1);
    advance(1);
  }
  answer(() => dnsResult({ ...valid, name: entry.record, data: entry.value }));
  const result = await domain(verifyShop());
  assert.equal(result.status, 200);
  assert.equal(result.data.revision, 2);
  assert.equal(result.data.entry.expiresAt, Date.now() + 30 * 86400000);
  assert.equal((await domain(verifyShop())).status, 409);
  assert.equal((await domain(verifyShop(2))).status, 429);
  assert.equal(lookups.length, invalid.length + failed.length + 1);
  for (const { url, init } of lookups) {
    assert.equal(url, 'https://dns.google/resolve?name=' + entry.record + '&type=TXT');
    assert.deepEqual(Object.fromEntries(new Headers(init.headers)), { accept: 'application/dns-json' });
    assert.deepEqual(
      [init.method, init.redirect, init.credentials, init.cache],
      ['GET', 'error', 'omit', 'no-store'],
    );
    assert.ok(init.signal instanceof AbortSignal);
  }
  assert.equal(forward.length, 0);
});

test('one DNS reservation wins and a late TXT response cannot verify a replacement binding', async (t) => {
  const { domain, lookups, advance, answer } = await domainFixture(t);
  const { entry } = (await domain(configureShop())).data;
  const waiting = Promise.withResolvers();
  const started = Promise.withResolvers();
  answer(() => {
    started.resolve();
    return waiting.promise;
  });
  const pending = domain(verifyShop());
  await started.promise;
  assert.equal((await domain(verifyShop())).status, 429);
  assert.equal(lookups.length, 1);
  assert.equal((await domain(removeShop(1))).status, 200);
  const replacement = (await domain(configureShop(2))).data.entry;
  assert.notEqual(replacement.value, entry.value);
  assert.equal((await domain(verifyShop(3))).status, 429);
  assert.equal(lookups.length, 1);
  waiting.resolve(dnsResult(txt(entry)));
  assert.equal((await pending).error.code, 'domain_changed');
  assert.equal((await domain()).data.entry.verified, false);
  advance();
  answer(() => dnsResult(txt(entry)));
  assert.equal((await domain(verifyShop(3))).error.code, 'dns_pending');
  advance();
  answer(() => dnsResult(txt(replacement)));
  assert.equal((await domain(verifyShop(3))).status, 200);
});

function whitePage(html) {
  assert.match(html, /松风 &amp; Ink/);
  assert.match(html, /#087461/);
  assert.match(html, /模拟环境 · 不会扣款/);
  assert.doesNotMatch(html, /OnePay|href="\/"|<script|op_(?:ops|test|hook)_[a-f0-9]+/i);
}

test('white label covers standalone, API and embed checkout without hiding test disclosures or changing other stores', async (t) => {
  const { merchant, db, api, create, apiKey, dispatch } = await domainFixture(t);
  for (const value of ['yes', 1, null, {}])
    assert.equal((await merchant('/brand', { ...brandSetting, whiteLabel: value })).status, 400);
  const setting = { ...brandSetting, whiteLabel: true };
  assert.equal((await merchant('/brand', setting, 'other')).status, 404);
  assert.equal((await merchant('/brand', setting)).data.brand.whiteLabel, true);
  const { url } = (await merchant('/links', newLink)).data.links[0];
  whitePage((await storefront(db, url)).first.html);
  const embed = url.replace('/pay/', '/embed/');
  whitePage((await widget(db, embed)).html);
  const { html } = await widget(db, embed, { action: 'preview', channel: 'alipay' });
  whitePage(html);
  assert.match(html, /前往独立收银页确认/);
  const client = new OnePay({
    baseUrl: origin,
    apiKey,
    fetch: (url, init) => dispatch(new Request(url, init)),
  });
  const { checkoutUrl } = await client.createCheckout({
    channel: 'creem',
    customerId: 'shop-buyer',
    idempotencyKey: 'white-label-check',
  });
  const order = () => dispatch(new Request(checkoutUrl));
  whitePage(await (await order()).text());
  const other = (await create('other')).project.id;
  const otherLink = (await api(consolePath + '/' + other + '/links', newLink, { who: 'other' })).data
    .links[0];
  const otherHtml = (await storefront(db, otherLink.url)).first.html;
  assert.match(otherHtml, /OnePay 首页/);
  assert.doesNotMatch(otherHtml, /松风/);
  assert.equal((await merchant('/brand', { action: 'reset', revision: 1 })).status, 200);
  assert.match(await (await order()).text(), /OnePay 首页/);
  assert.match((await widget(db, embed)).html, /OnePay 模拟环境/);
});

test('generated Worker isolates cookies and headers while forwarding quote, confirm and replay through the actual simulated checkout', async (t) => {
  const {
    merchant,
    bind,
    forward,
    apiKey,
    cookie: operator,
    dispatch,
    respond,
  } = await domainFixture(t);
  await merchant('/brand', { ...brandSetting, whiteLabel: true });
  const entry = await bind();
  const worker = await runShop(entry);
  const { url, customUrl } = (await merchant('/links', newLink)).data.links[0];
  assert.equal(customUrl, url.replace(origin, 'https://' + shopHost));
  await merchant('/links', newCoupon);
  const extras = {
    authorization: 'Bearer ' + apiKey,
    'x-onepay-store': 'spoofed',
    'x-forwarded-host': 'elsewhere.test',
    'x-forwarded-for': '127.0.0.1',
    referer: 'https://private.test/shop',
  };
  const unrelated = operator + '; __Host-onepay-guest=' + hex() + '; session=private';
  assert.ok(!entry.worker.includes(apiKey));
  assert.ok(!entry.worker.includes(entry.value));
  respond(async (req) => {
    const res = await dispatch(req);
    res.headers.set('x-private-header', 'private');
    res.headers.append('set-cookie', 'session=private; Secure; HttpOnly; Path=/');
    return res;
  });
  const first = await worker(customUrl, { cookie: unrelated, headers: extras });
  assert.equal(first.status, 200);
  whitePage(first.html);
  assert.match(
    first.headers.get('content-security-policy'),
    /form-action 'self'.*frame-ancestors 'none'/,
  );
  assert.equal(first.headers.get('referrer-policy'), 'strict-origin');
  assert.equal(first.headers.get('x-private-header'), null);
  const received = first.headers.get('set-cookie');
  assert.match(
    received,
    /^__Host-shop-guest=[a-f0-9]{64}; Secure; HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+$/,
  );
  const guest = received.split(';')[0];
  const cookie = unrelated + '; ' + guest + '; other=also-private';
  const binding = forward[0].headers.get('x-onepay-store');
  assert.match(binding, /^[a-f0-9]{48}$/);
  assert.ok(!first.html.includes(binding));
  assert.deepEqual(Object.fromEntries(forward[0].headers), { 'x-onepay-store': binding });
  const preview = await worker(customUrl, {
    cookie,
    headers: extras,
    form: { action: 'preview', channel: 'creem', code: 'Launch25' },
  });
  assert.equal(preview.status, 200);
  whitePage(preview.html);
  assert.match(preview.html, /US\$3\.74/);
  assert.equal((await merchant()).data.orders.length, 0);
  assert.equal(preview.headers.get('set-cookie'), null);
  const fields = Object.fromEntries(
    [...preview.html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]),
  );
  assert.ok(fields.ticket);
  const form = { ...fields, action: 'confirm' };
  const other = await worker(customUrl, { form, cookie: '__Host-shop-guest=' + hex() });
  assert.equal(other.status, 400);
  assert.equal((await merchant()).data.orders.length, 0);
  const pay = () => worker(customUrl, { form, cookie, headers: extras });
  const results = await Promise.all([pay(), pay()]);
  for (const result of results) {
    assert.equal(result.status, 200);
    whitePage(result.html);
    assert.match(result.html, /模拟支付成功/);
    assert.equal(result.headers.get('set-cookie'), null);
    assert.equal(result.headers.get('x-private-header'), null);
  }
  assert.equal(results[0].html, results[1].html);
  assert.equal(forward.length, 5);
  for (const [i, req] of forward.entries()) {
    assert.equal(req.url, url);
    assert.equal(req.credentials, 'omit');
    assert.equal(req.redirect, 'manual');
    if (!i) continue;
    assert.equal(req.method, 'POST');
    const headers = Object.fromEntries(req.headers);
    assert.match(headers.cookie, /^__Host-onepay-guest=[a-f0-9]{64}$/);
    assert.deepEqual(headers, {
      cookie: i === 2 ? headers.cookie : guest.replace('shop-guest', 'onepay-guest'),
      'content-type': 'application/x-www-form-urlencoded',
      origin,
      'x-onepay-store': binding,
    });
  }
  const { orders } = (await merchant()).data;
  assert.equal(orders.length, 1);
  assert.deepEqual([orders[0].status, orders[0].amount, orders[0].discount], ['paid', 374, 125]);
  assert.equal((await merchant('/links')).data.links[0].used, 1);
});

test('generated Worker rejects the wrong origin, project, resource or form and drops unrelated upstream responses', async (t) => {
  const { merchant, bind, api, create, forward, respond, dispatch, domain } = await domainFixture(t);
  const worker = await runShop(await bind());
  const { customUrl } = (await merchant('/links', newLink)).data.links[0];
  const other = (await create('other')).project.id;
  const otherEndpoint = consolePath + '/' + other;
  const otherLink = (await api(otherEndpoint + '/links', newLink, { who: 'other' })).data.links[0];
  assert.equal(otherLink.customUrl, undefined);
  assert.deepEqual((await api(otherEndpoint + '/domain', undefined, { who: 'other' })).data, {
    revision: 0,
    entry: null,
  });
  assert.equal((await domain(undefined, { who: 'other' })).status, 404);
  const otherUrl = otherLink.url.replace(origin, 'https://' + shopHost);
  const cookie = '__Host-shop-guest=' + hex();
  const form = { action: 'preview', channel: 'creem' };
  for (const url of [
    otherUrl,
    customUrl + '?unrelated=1',
    customUrl.replace('https:', 'http:'),
    customUrl.replace(shopHost, 'wrong.example.com'),
    customUrl.replace('/pay/', '/embed/'),
    'https://' + shopHost + '/ops',
    'https://' + shopHost + '/console/projects',
  ])
    assert.equal((await worker(url)).status, 404);
  assert.equal((await worker(customUrl, { method: 'PUT' })).status, 404);
  assert.equal(
    (await worker(customUrl, { form, cookie, headers: { origin: 'https://elsewhere.test' } })).status,
    403,
  );
  assert.equal((await worker(customUrl, { form, cookie: '__Host-onepay-guest=' + hex() })).status, 403);
  assert.equal(
    (await worker(customUrl, { form, cookie, headers: { 'content-type': 'application/json' } })).status,
    415,
  );
  assert.equal(forward.length, 0);
  respond((req) => dispatch(new Request(otherLink.url, { headers: req.headers })));
  assert.equal((await worker(customUrl)).status, 404);
  for (const [status, type, echo] of [
    [302, 'text/html', true],
    [200, 'application/json', true],
    [200, 'text/html', false],
  ]) {
    respond(
      (req) =>
        new Response('private-upstream', {
          status,
          headers: {
            'content-type': type,
            'set-cookie': 'session=private',
            'x-onepay-store': echo ? req.headers.get('x-onepay-store') : 'unrelated',
            location: origin + '/ops',
          },
        }),
    );
    const res = await worker(customUrl);
    assert.equal(res.status, 502);
    assert.doesNotMatch(res.html, /private/);
    assert.equal(res.headers.get('set-cookie'), null);
    assert.equal(res.headers.get('location'), null);
  }
  assert.equal((await merchant()).data.orders.length, 0);
});

test('removing a domain invalidates old proxies immediately, even after re-binding the same hostname', async (t) => {
  const { merchant, domain, advance, bind, db } = await domainFixture(t);
  const previous = await bind();
  const oldShop = await runShop(previous);
  const { customUrl, url } = (await merchant('/links', newLink)).data.links[0];
  const first = await oldShop(customUrl);
  assert.equal(first.status, 200);
  const cookie = first.headers.get('set-cookie').split(';')[0];
  const preview = await oldShop(customUrl, { cookie, form: { action: 'preview', channel: 'alipay' } });
  const ticket = preview.html.match(/name="ticket" value="([^"]+)"/)[1];
  const confirm = { cookie, form: { action: 'confirm', channel: 'alipay', code: '', ticket } };
  assert.equal((await domain(removeShop(1))).status, 409);
  assert.deepEqual((await domain(removeShop())).data, { revision: 3, entry: null });
  assert.equal((await oldShop(customUrl)).status, 404);
  assert.equal((await merchant('/links')).data.links[0].customUrl, undefined);
  assert.equal((await storefront(db, url)).first.status, 200);
  advance();
  const current = await bind(3);
  assert.notEqual(current.value, previous.value);
  const newShop = await runShop(current);
  assert.equal((await oldShop(customUrl)).status, 404);
  assert.equal((await oldShop(customUrl, confirm)).status, 404);
  // Same hostname and browser cookie, but the quote belongs to the revoked binding.
  assert.equal((await newShop(customUrl, confirm)).status, 400);
  assert.equal((await merchant()).data.orders.length, 0);
  assert.equal((await newShop(customUrl)).status, 200);
  assert.equal((await merchant('/links')).data.links[0].customUrl, customUrl);
  advance(current.expiresAt - Date.now());
  const expired = (await domain()).data.entry;
  assert.equal(expired.worker, null);
  assert.equal(expired.verified, false);
  const fresh = (await merchant('/links', { ...newLink, revision: 1 })).data.links[0];
  assert.equal(fresh.customUrl, undefined);
  assert.equal((await storefront(db, fresh.url)).first.status, 200);
  assert.equal((await newShop(fresh.url.replace(origin, 'https://' + shopHost))).status, 404);
  assert.equal((await merchant()).data.orders.length, 0);
});

function newCampaign(now) {
  return {
    action: 'campaign',
    revision: 1,
    code: 'Early25',
    name: '春日 & 新客',
    percentOff: 25,
    limit: 2,
    startsAt: null,
    expiresAt: now + 300_000,
  };
}

test('campaign schedule validates merchant, inputs and exact time window at preview and confirmation', async (t) => {
  const { merchant, db } = await fixture(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const link = (await merchant('/links', newLink)).data.links[0];
  const data = { ...newCampaign(now), startsAt: now + 60_000 };
  assert.equal((await merchant('/links', data, 'other')).status, 404);
  for (const bad of [
    { name: ' ' },
    { name: 'a'.repeat(33) },
    { name: '<script>' },
    { name: 'https://example.test' },
    { name: 'op_test_' + 'x'.repeat(18) },
    { startsAt: now - 1 },
    { startsAt: String(now) },
    { startsAt: now + 91 * 86400000, expiresAt: now + 92 * 86400000 },
    { expiresAt: data.startsAt },
    { expiresAt: null },
    { expiresAt: data.startsAt + 30 * 86400000 + 1 },
    { days: 1 },
    { paused: true },
    { generation: 3 },
    { used: 1 },
    { percentOff: 0 },
    { limit: 101 },
  ])
    assert.equal((await merchant('/links', { ...data, ...bad })).status, 400);
  const item = (await merchant('/links', data)).data.coupons[0];
  assert.equal(item.status, 'scheduled');
  assert.equal(item.startsAt, data.startsAt);
  assert.equal((await merchant('/links', { ...newCoupon, code: 'EARLY25', revision: 2 })).status, 409);
  assert.equal((await merchant('/links', { action: 'pause', id: link.id, revision: 2 })).status, 400);
  const change = (action, revision) => merchant('/links', { action, id: item.id, revision });
  assert.equal((await change('pause', 1)).status, 409);
  assert.equal((await change('pause', 2)).data.coupons[0].status, 'paused');
  assert.equal((await change('resume', 3)).data.coupons[0].status, 'scheduled');
  const buyer = await storefront(db, link.url);
  assert.doesNotMatch(buyer.first.html, /春日|EARLY25/);
  const form = { action: 'preview', channel: 'creem', code: 'early25' };
  now = data.startsAt - 1;
  assert.equal((await buyer.send(form)).status, 409);
  assert.equal((await widget(db, link.url.replace('/pay/', '/embed/'), form)).status, 409);
  now = data.startsAt;
  const q = await buyer.preview('creem', 'early25');
  assert.match(q.html, /春日 &amp; 新客/);
  assert.match(q.html, /−US\$1\.25/);
  now = data.expiresAt;
  assert.equal((await buyer.send(q.confirm)).status, 409);
  assert.equal((await buyer.send(form)).status, 409);
  const expired = (await merchant('/links')).data.coupons[0];
  assert.equal(expired.used, 0);
  assert.equal(expired.status, 'expired');
  assert.equal((await change('pause', 4)).status, 409);
  assert.equal((await merchant()).data.orders.length, 0);
});

test('campaign pause rejects direct and embedded offers after resume, leaving other codes valid', async (t) => {
  const { merchant, db } = await fixture(t);
  const { url } = (await merchant('/links', newLink)).data.links[0];
  await merchant('/links', newCoupon);
  const buyer = await storefront(db, url);
  const legacy = await buyer.preview('alipay', 'launch25');
  const { id } = (await merchant('/links', { ...newCampaign(Date.now()), revision: 2 })).data.coupons[0];
  const change = (action, revision) => merchant('/links', { action, id, revision });
  const { confirm } = await buyer.preview('creem', 'EARLY25');
  const form = { action: 'preview', channel: 'creem', code: 'EARLY25' };
  const embed = await widget(db, url.replace('/pay/', '/embed/'), form);
  const next = origin + embed.html.match(/href="(\/pay\/[^"]+)"/)[1];
  assert.equal((await widget(db, next)).status, 200);
  assert.equal((await change('resume', 3)).status, 409);
  assert.equal((await change('pause', 3)).data.coupons[0].status, 'paused');
  assert.equal((await buyer.send(form)).status, 409);
  assert.equal((await buyer.send(confirm)).status, 409);
  assert.equal((await widget(db, next)).status, 409);
  assert.equal((await change('resume', 4)).data.coupons[0].status, 'active');
  assert.equal((await buyer.send(confirm)).status, 400);
  assert.equal((await widget(db, next)).status, 400);
  assert.equal((await merchant()).data.orders.length, 0);
  const fresh = await buyer.preview('creem', 'early25');
  assert.equal((await change('disable', 5)).status, 200);
  assert.equal((await change('resume', 6)).status, 409);
  assert.equal((await buyer.send(fresh.confirm)).status, 409);
  assert.equal((await buyer.send(legacy.confirm)).status, 200);
  const { coupons } = (await merchant('/links')).data;
  assert.equal(coupons[0].used, 0);
  assert.equal(coupons[1].totals.CNY.discount, 498);
  assert.equal(
    (await merchant('/links', { action: 'pause', id: coupons[1].id, revision: 6 })).status,
    409,
  );
});

test('campaign totals separate currencies, deduplicate confirmations and remove refunds without restoring slots', async (t) => {
  const { merchant, db } = await fixture(t);
  const { url } = (await merchant('/links', newLink)).data.links[0];
  const created = (await merchant('/links', newCampaign(Date.now()))).data.coupons[0];
  assert.equal(created.status, 'active');
  const buyer = await storefront(db, url);
  const { confirm } = await buyer.preview('creem', 'early25');
  const yuan = await buyer.preview('alipay', 'early25');
  const repeat = await Promise.all([buyer.send(confirm), buyer.send(confirm)]);
  assert.equal(repeat[0].status, 200);
  assert.equal(repeat[0].html, repeat[1].html);
  assert.equal((await buyer.send(yuan.confirm)).status, 200);
  const read = async () => (await merchant('/links')).data.coupons[0];
  const used = await read();
  assert.equal(used.used, 2);
  assert.equal(used.status, 'full');
  assert.deepEqual(used.totals, {
    USD: { paid: 1, refunded: 0, amount: 374, discount: 125 },
    CNY: { paid: 1, refunded: 0, amount: 1492, discount: 498 },
  });
  const order = (await merchant()).data.orders.find((o) => o.channel === 'creem');
  assert.equal((await merchant('/refund', { id: order.id })).status, 200);
  const refunded = await read();
  assert.equal(refunded.used, 2);
  assert.equal(refunded.status, 'full');
  assert.deepEqual(refunded.totals.USD, { paid: 0, refunded: 1, amount: 0, discount: 0 });
  assert.deepEqual(refunded.totals.CNY, used.totals.CNY);
  assert.doesNotMatch(JSON.stringify(refunded), /guest_|ord_|generation|secret|token/);
  assert.equal(
    (await buyer.send({ action: 'preview', channel: 'alipay', code: 'early25' })).status,
    409,
  );
});

test('30-day Pro starts on confirmation and expires at the project creation boundary without a cron job', async (t) => {
  let now = Date.UTC(2028, 0, 1);
  t.mock.method(Date, 'now', () => now);
  const { api, merchant, sql } = await fixture(t);
  const call = planApi(api);
  const body = { cycle: '30d', requestId: randomUUID() };
  assert.equal((await call('checkout', { ...body, cycle: 'year' })).status, 400);
  const offer = (await call('checkout', body)).data.orders[0];
  assert.equal(offer.amount, 299);
  assert.equal(offer.cycle, '30d');
  assert.equal(offer.expiresAt, undefined);
  assert.equal((await call('checkout', { requestId: body.requestId })).status, 409);
  now += 86400000;
  const confirm = { orderId: offer.id, confirm: true };
  const active = (await call('pay', confirm)).data;
  const end = now + 30 * 86400000;
  assert.equal(active.orders[0].expiresAt, new Date(end).toISOString());
  now = end - 1;
  assert.equal((await call('pay', confirm)).data.orders[0].expiresAt, active.orders[0].expiresAt);
  for (let i = 0; i < 10; i++)
    assert.equal(
      (await api(consolePath, { ...input, name: 'Monthly ' + i }, { who: owner })).status,
      200,
    );
  now++;
  const expired = (await call()).data;
  assert.equal(expired.tier, 'free');
  assert.equal(expired.orders[0].status, 'expired');
  assert.equal(expired.projects, 11);
  assert.equal((await api(consolePath, undefined, { who: owner })).data.plan.tier, 'free');
  assert.equal((await api(consolePath, { ...input, name: 'After expiry' }, { who: owner })).status, 409);
  assert.equal((await merchant()).status, 200);
  assert.equal((await call('refund', confirm)).status, 409);
  assert.equal((await call('pay', confirm)).status, 409);
  assert.equal(sql.prepare('SELECT status FROM merchant_plan_orders').get().status, 'paid');
  const renew = await Promise.all(
    [1, 2].map(() => call('checkout', { cycle: '30d', requestId: randomUUID() })),
  );
  assert.deepEqual(renew.map((r) => r.status).sort(), [200, 409]);
  const renewal = renew.find((r) => r.status === 200).data.orders[0];
  const renewed = (await call('pay', { orderId: renewal.id, confirm: true })).data;
  assert.equal(renewed.tier, 'pro');
  assert.equal(renewed.orders[0].expiresAt, new Date(end + 30 * 86400000).toISOString());
  assert.equal(renewed.orders[1].status, 'expired');
  assert.equal(
    sql.prepare("SELECT COUNT(*) n FROM merchant_plan_orders WHERE status='expired'").get().n,
    1,
  );
});

test('term Pro does not consume the first lifetime referral or allow repeated rewards', async (t) => {
  const { plan, report, first } = await referred(t);
  await plan('cancel', first);
  const term = await plan('checkout', { cycle: '30d', requestId: randomUUID() });
  const confirm = { orderId: term.data.orders[0].id, confirm: true };
  assert.equal((await plan('pay', confirm)).data.tier, 'pro');
  assert.equal((await report()).items[0].status, 'registered');
  assert.equal((await plan('refund', confirm)).data.tier, 'free');
  await plan('pay', await startPlan(plan));
  assert.equal((await report()).totals.pending, 198);
});

test('API prepaid test funds require the owner, confirmed fixed amounts and a fresh wallet revision', async (t) => {
  const { api, merchant, apiKey, pid, client } = await meterFixture(t);
  const path = consolePath + '/' + pid + '/wallet';
  const testFunds = {
    action: 'topup',
    revision: 0,
    confirm: true,
    requestId: randomUUID(),
    amount: 100,
  };
  assert.equal(
    (await api(path, undefined, { headers: { authorization: 'Bearer ' + apiKey } })).status,
    401,
  );
  assert.equal(
    (await api(path, testFunds, { source: 'https://other.invalid', who: owner })).status,
    403,
  );
  assert.equal((await merchant('/wallet', testFunds, 'foreign-owner')).status, 404);
  assert.equal((await merchant('/wallet', undefined, 'foreign-owner')).status, 404);
  const start = (await merchant('/wallet')).data;
  assert.equal(start.enabled, false);
  assert.equal(start.balance, 0);
  for (const bad of [
    { action: 'cashout' },
    { amount: 1 },
    { amount: 1.5 },
    { amount: '100' },
    { confirm: false },
    { enabled: true },
    { requestId: '' },
    { revision: -1 },
  ])
    assert.equal((await merchant('/wallet', { ...testFunds, ...bad })).status, 400);
  const responses = await Promise.all([merchant('/wallet', testFunds), merchant('/wallet', testFunds)]);
  assert.deepEqual(
    responses.map((r) => r.data.balance),
    [100, 100],
  );
  assert.equal((await merchant('/wallet', { ...testFunds, amount: 500 })).status, 409);
  assert.equal((await merchant('/wallet', { ...testFunds, requestId: randomUUID() })).status, 409);
  const credited = (await merchant('/wallet')).data;
  assert.equal(credited.deposits.length, 1);
  assert.equal(credited.revision, 1);
  assert.ok(!JSON.stringify(credited).includes(testFunds.requestId));
  assert.ok(!JSON.stringify(await client.apiMeter()).includes('deposits'));
  assert.equal(
    (await merchant('/wallet', { action: 'mode', enabled: true, revision: 0, confirm: true })).status,
    409,
  );
});

test('wallet charges only new overage, serializes the last fen and protects retries and existing work', async (t) => {
  let now = Date.UTC(2028, 0, 31, 23, 59, 59, 999);
  t.mock.method(Date, 'now', () => now);
  const { merchant, client, checkout, limit, state } = await meterFixture(t);
  const wallet = async () => (await merchant('/wallet')).data;
  const mode = async (enabled) =>
    (
      await merchant('/wallet', {
        action: 'mode',
        enabled,
        revision: (await wallet()).revision,
        confirm: true,
      })
    ).data;
  await merchant('/wallet', {
    action: 'topup',
    amount: 100,
    requestId: randomUUID(),
    revision: 0,
    confirm: true,
  });
  await mode(true);
  const hold = await client.reserve({ customerId: 'committed', taskId: 'first' });
  const release = await client.reserve({ customerId: 'released', taskId: 'second' });
  for (let i = 0; i < 98; i++) await checkout('free-' + i);
  assert.equal((await wallet()).balance, 100);
  await limit(100);
  await assert.rejects(checkout('over'), { code: 'api_quota_exceeded' });
  assert.equal((await wallet()).balance, 100);
  await limit(null);
  const same = await Promise.all([checkout('over'), checkout('over')]);
  assert.equal(same[0].id, same[1].id);
  assert.equal((await wallet()).balance, 99);
  for (let i = 0; i < 98; i++) await client.reserve({ customerId: 'new' + i, taskId: 'hold' });
  assert.equal((await wallet()).balance, 1);
  const competing = await Promise.allSettled([checkout('one'), checkout('two')]);
  assert.equal(competing.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(competing.find((r) => r.status === 'rejected').reason.code, 'api_prepaid_exhausted');
  const out = await wallet();
  assert.equal(out.balance, 0);
  assert.equal(out.spent, 100);
  assert.deepEqual(out.months, [{ month: '2028-01', amount: 100 }]);
  const before = state();
  await assert.rejects(checkout('empty'), { code: 'api_prepaid_exhausted' });
  assert.deepEqual(state(), before);
  assert.equal((await checkout('over')).id, same[0].id);
  assert.equal((await client.commit(hold.id)).status, 'committed');
  assert.equal((await client.release(release.id)).status, 'released');
  await mode(false);
  await checkout('empty');
  assert.equal((await wallet()).spent, 100);
  await mode(true);
  now++;
  await checkout('next');
  assert.equal((await client.apiMeter()).current.units, 1);
  assert.equal((await wallet()).spent, 100);
});

test('payment overview and review routes isolate merchants, operators and project keys', async (t) => {
  const { api, cookie, merchant, ops, pid, apiKey, summary, sql } = await fixture(t);
  const prefix = consolePath + '/' + pid;
  const read = () => sql.prepare('SELECT revision,state FROM projects WHERE id=?').get(pid);
  const first = read();
  for (const path of ['/enrollment', '/refunds', '/reconciliation', '/environment']) {
    assert.equal((await merchant(path)).status, 200);
    assert.equal((await merchant(path, undefined, 'foreign')).status, 404);
    assert.equal((await api(prefix + path, undefined, { cookie })).status, 401);
    assert.equal(
      (await api(prefix + path, undefined, { headers: { authorization: 'Bearer ' + apiKey } })).status,
      401,
    );
    assert.equal(
      (await api(prefix + path, {}, { who: owner, source: 'https://other.invalid' })).status,
      403,
    );
    assert.equal((await merchant(path + '?project=' + pid)).status, 400);
  }
  assert.deepEqual(read(), first);
  for (const path of ['/reconciliation', '/environment'])
    assert.equal((await merchant(path, {})).status, 405);
  assert.equal(
    (await api(adminPath + '/' + pid + '/enrollment', undefined, { who: owner })).status,
    401,
  );
  const submit = {
    action: 'submit',
    revision: 0,
    category: 'ai',
    product: '示例文案积分包',
    delivery: true,
    refund: true,
  };
  const draft = await merchant('/enrollment', submit);
  assert.equal(draft.data.status, 'pending');
  assert.equal((await summary()).enrollmentStatus, 'pending');
  const review = {
    action: 'approve',
    revision: draft.data.revision,
    id: draft.data.current.id,
    confirm: true,
  };
  assert.equal((await ops('enrollment', review, { who: owner })).status, 403);
  assert.equal((await merchant('/enrollment', review)).status, 403);
  assert.equal((await ops('enrollment', review)).data.status, 'approved');
  assert.equal((await summary()).enrollmentStatus, 'approved');
  assert.deepEqual((await merchant('/environment')).data, {
    environment: 'test',
    livePayments: false,
    checkout: 'mock',
    keyPrefix: 'op_test_',
    enabled: true,
    enrollment: 'approved',
    webhooks: false,
    automatic: false,
    prepaid: false,
    unposted: false,
  });
});

test('automatic batches and simulated refund management agree on currency, balance and reversals', async (t) => {
  const { merchant, pay, sql, pid } = await fixture(t);
  await merchant('/reconcile', enableAutomatic);
  const cny = await pay('alipay');
  const usd = await pay('creem');
  const report = (await merchant('/refunds')).data;
  const row = report.items.find((x) => x.orderId === usd);
  assert.equal(row.remaining, 20);
  const refund = {
    reason: 'duplicate',
    orderId: usd,
    revision: report.revision,
    remaining: row.remaining,
    confirm: true,
  };
  assert.equal((await merchant('/refunds', { ...refund, remaining: 1 })).status, 409);
  const settled = await merchant('/refunds', refund);
  assert.equal(settled.data.reclaimed, 20);
  const state = () => sql.prepare('SELECT revision,state FROM projects WHERE id=?').get(pid);
  const after = state();
  assert.deepEqual((await merchant('/refunds', refund)).data, settled.data);
  assert.equal((await merchant('/refunds', { ...refund, reason: 'customer' })).status, 409);
  const result = (await merchant('/reconciliation')).data;
  assert.equal(result.batchCount, 3);
  assert.deepEqual(result.issues, []);
  assert.equal(result.posted.CNY.net, 1970);
  assert.equal(result.posted.USD.net, 0);
  assert.equal(result.posted.USD.refunds, 1);
  assert.equal(result.rows.filter((r) => r.orderId === cny).length, 1);
  assert.equal((await merchant('/environment')).data.unposted, false);
  assert.deepEqual(state(), after);
});

test('payment environment mismatches block early, including checkout, console, operator and API writes', async (t) => {
  const { api, apiKey, cookie, pid, sql } = await fixture(t);
  const before = sql.prepare('SELECT * FROM projects').all();
  for (const path of [
    '/healthz',
    '/pay/invalid',
    '/v1/checkouts',
    consolePath + '/' + pid + '/checkout',
    adminPath + '/' + pid + '/enrollment',
  ]) {
    const result = await api(path, path === '/healthz' ? undefined : {}, {
      who: owner,
      cookie,
      headers: { authorization: 'Bearer ' + apiKey, 'X-OnePay-Environment': 'live' },
    });
    assert.equal(result.status, 409);
    assert.equal(result.error.code, 'environment_mismatch');
  }
  assert.deepEqual(sql.prepare('SELECT * FROM projects').all(), before);
  const accepted = await api(consolePath + '/' + pid + '/environment', undefined, {
    who: owner,
    headers: { 'X-OnePay-Environment': 'test' },
  });
  assert.equal(accepted.data.livePayments, false);
});

const commercial = '/ops-api/commercial';
const rates = { feeBps: 250, referralBps: 3000, revision: 0, confirm: true };

test('commercial defaults require operator access, explicit confirmation and a current revision', async (t) => {
  const { api, cookie, apiKey, db, sql } = await fixture(t);
  const { publicRates } = await import('../cloud/edge/commercial.mjs');
  const request = (data) => api(commercial, data, { cookie });
  assert.deepEqual(await publicRates(db), { feeBps: 100, referralBps: 2000 });
  for (const options of [{}, { who: owner }, { headers: { authorization: 'Bearer ' + apiKey } }]) {
    assert.equal((await api(commercial, undefined, options)).status, 401);
    assert.equal((await api(commercial, rates, options)).status, 401);
  }
  assert.equal((await api(commercial, rates, { cookie, source: 'https://other.test' })).status, 403);
  assert.equal((await api(commercial + '?x=1', undefined, { cookie })).status, 400);
  for (const bad of [
    { confirm: false },
    { revision: -1 },
    { feeBps: '250' },
    { feeBps: 1001 },
    { feeBps: -1 },
    { referralBps: 99 },
    { referralBps: 5001 },
    { referralBps: 100.1 },
    { live: true },
  ]) {
    assert.equal((await request({ ...rates, ...bad })).status, 400);
  }
  assert.equal((await request()).data.current.revision, 0);
  const competing = await Promise.all([request(rates), request(rates)]);
  assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(await publicRates(db), { feeBps: 250, referralBps: 3000 });
  const latest = (await request()).data;
  assert.equal(latest.mode, 'test');
  assert.deepEqual(
    latest.history.map((r) => r.revision),
    [1, 0],
  );
  assert.ok(
    !JSON.stringify(latest).includes(
      sql.prepare('SELECT operator FROM commercial_rates').get().operator,
    ),
  );
  assert.equal((await request({ ...rates, revision: 1, feeBps: 0, referralBps: 100 })).status, 200);
  assert.deepEqual(await publicRates(db), { feeBps: 0, referralBps: 100 });
});

test('projects and referred accounts retain their creation rates after default changes and restoration', async (t) => {
  const { api, cookie, plan, first, report, code, merchant, create, pay } = await referred(t);
  const oldOrder = await pay('creem');
  assert.equal((await api(commercial, rates, { cookie })).status, 200);
  const { project, apiKey } = await create(owner, 'New rate');
  assert.equal(project.feeBps, 250);
  const second = await api(signup, { ...referee(), referralCode: code });
  assert.equal(second.status, 200);
  const secondPlan = (action, body) =>
    api('/console/plan/' + action, body, { cookie: second.cookie.split(';')[0] });
  assert.equal((await report()).referralBps, 3000);
  const restore = { ...rates, revision: 1, feeBps: 100, referralBps: 2000 };
  assert.equal((await api(commercial, restore, { cookie })).status, 200);
  assert.equal((await create(owner, 'After restore')).project.feeBps, 100);
  assert.equal((await merchant()).data.orders.find((o) => o.id === oldOrder).fee, 5);
  const path = consolePath + '/' + project.id;
  const created = await api(path + '/checkout', { channel: 'creem', requestId: hex() }, { who: owner });
  const paid = await api(path + '/pay', { id: created.data.selectedId }, { who: owner });
  assert.equal(paid.data.orders[0].fee, 12);
  assert.equal(paid.data.orders[0].net, 487);
  assert.equal(
    (await api('/v1/project', undefined, { headers: { authorization: 'Bearer ' + apiKey } })).data
      .feeBps,
    250,
  );
  assert.equal((await plan('pay', first)).status, 200);
  assert.equal((await secondPlan('pay', await startPlan(secondPlan))).status, 200);
  const result = await report();
  assert.equal(result.referralBps, 2000);
  assert.deepEqual(
    result.items.map((r) => [r.bps, r.amount]),
    [
      [3000, 297],
      [2000, 198],
    ],
  );
  assert.equal(result.totals.pending, 495);
});

test('payment failure lab authenticates, separates projects, runs each isolated check without modifying state', async (t) => {
  const { api, sql, merchant, pid, cookie } = await fixture(t);
  const url = consolePath + '/' + pid + '/payment-lab';
  const run = (channel) => merchant('/payment-lab', { channel });
  const snapshot = () => sql.prepare('SELECT state,revision FROM projects WHERE id=?').get(pid);
  const before = snapshot();
  assert.equal((await api(url, { channel: 'creem' }, { cookie })).status, 401);
  assert.equal((await merchant('/payment-lab', { channel: 'creem' }, 'other')).status, 404);
  assert.equal((await merchant('/payment-lab')).status, 405);
  assert.equal(
    (await api(url, { channel: 'creem' }, { who: owner, source: 'https://other.test' })).status,
    403,
  );
  assert.equal((await run('stripe')).status, 400);
  assert.equal((await merchant('/payment-lab', { channel: 'alipay', mode: 'live' })).status, 400);
  for (const channel of ['creem', 'alipay']) {
    const { status, data } = await run(channel);
    assert.equal(status, 200);
    assert.equal(data.scope, 'isolated');
    assert.equal(data.mode, 'test');
    assert.equal(data.currency, channel === 'creem' ? 'USD' : 'CNY');
    assert.equal(data.amount, channel === 'creem' ? 499 : 1990);
    assert.ok(data.checks.every((r) => r.passed));
    assert.deepEqual(
      data.checks.map((r) => r.available),
      [0, 0, 0, 0, 20, 20, 0],
    );
    assert.doesNotMatch(JSON.stringify(data), /prj_|ord_|op_test_|checkoutUrl|nonce/);
  }
  assert.deepEqual(snapshot(), before);
  await merchant('/status', { enabled: false });
  assert.equal((await run('creem')).status, 403);
});
