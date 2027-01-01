import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { parsePrompt } from '../lib/prompt.ts';
import { publicApi } from '../cloud/edge/platform.mjs';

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
  for (const schema of ['schema', 'email-schema', 'store-schema', 'ops-schema']) {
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
  return { api, sql, cookie, secret, login, merchant, ops, summary, pay, pid, create, apiKey };
}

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
