import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { bindStore, getStore, removeStore, reviewStore } from '../cloud/edge/store.mjs';
import { EdgeError } from '../cloud/edge/book.mjs';

const owner = 'merchant-a',
  other = 'merchant-b',
  operator = 'operations';
const project = { id: 'prj_a', enabled: true, offer: { usd: 499 } };
const second = { ...project, id: 'prj_b' };
const third = { ...project, id: 'prj_c' };
const demo = { source: 'demo' };
const productId = 'prod_C1TestProduct1234';
const apiKey = 'creem_test_invalid_example_key_ignored';
const input = { source: 'creem', apiKey, productId };
const product = {
  id: productId,
  object: 'product',
  mode: 'test',
  status: 'active',
  billing_type: 'onetime',
  price: 499,
  currency: 'USD',
};
const storeId = 'T1eStStoreWithNoPrEf1x0123';
const matches = (code) => (e) => e instanceof EdgeError && e.code === code;
function database(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys = ON');
  for (const file of ['schema.sql', 'store-schema.sql'])
    sql.exec(readFileSync(new URL('../cloud/edge/' + file, import.meta.url), 'utf8'));
  for (const p of [project, second, third])
    sql
      .prepare('INSERT INTO projects (id,owner,name,offer,auth,created) VALUES (?,?,?,?,?,?)')
      .run(p.id, p === second ? other : owner, p.id, JSON.stringify(p.offer), p.id, Date.now());
  function query(statement, args = []) {
    return {
      bind: (...values) => query(statement, values),
      async first() {
        await yieldTurn();
        return sql.prepare(statement).get(...args) ?? null;
      },
      async run() {
        await yieldTurn();
        return { meta: sql.prepare(statement).run(...args) };
      },
    };
  }
  return { prepare: query, sql };
}
function creem(overrides = {}, id = storeId, seen = []) {
  return async (url, opts) => {
    seen.push({ url, opts });
    if (url === 'https://test-api.creem.io/v1/products/' + productId)
      return Response.json({ ...product, ...overrides });
    if (url === 'https://test-api.creem.io/v1/stats/summary')
      return Response.json({ store_id: id, totals: { private: 'sensitive stats' } });
    throw Error('unexpected URL');
  };
}

test('demo has no transport, only a separate operator can approve, and stale decisions cannot affect a new application', async (t) => {
  const db = database(t);
  let calls = 0;
  const offline = () => {
    calls++;
    throw Error();
  };
  assert.equal(await getStore(db, project.id), null);
  await assert.rejects(bindStore(db, project, other, demo, offline), matches('store_forbidden'));
  const pending = await bindStore(db, project, owner, demo, offline);
  const { id } = pending;
  assert.equal(pending.source, 'demo');
  assert.equal(pending.status, 'pending');
  assert.deepEqual(await getStore(db, project.id), pending);
  await assert.rejects(bindStore(db, project, owner, demo, offline), matches('store_conflict'));
  await assert.rejects(
    reviewStore(db, project, owner, { id, action: 'approve' }),
    matches('store_forbidden'),
  );
  await assert.rejects(removeStore(db, project, other, { id }), matches('store_conflict'));
  await assert.rejects(
    reviewStore(db, project, operator, { id, action: 'suspend' }),
    matches('store_conflict'),
  );
  assert.equal((await reviewStore(db, project, operator, { id, action: 'reject' })).status, 'rejected');
  const next = await bindStore(db, project, owner, demo, offline);
  assert.notEqual(next.id, id);
  await assert.rejects(
    reviewStore(db, project, operator, { id, action: 'approve' }),
    matches('store_conflict'),
  );
  await assert.rejects(removeStore(db, project, owner, { id }), matches('store_conflict'));
  for (const [action, status] of [
    ['approve', 'approved'],
    ['suspend', 'suspended'],
  ]) {
    assert.equal((await reviewStore(db, project, operator, { id: next.id, action })).status, status);
  }
  assert.equal(await removeStore(db, project, owner, { id: next.id }), null);
  assert.equal(await getStore(db, project.id), null);
  assert.equal(calls, 0);
});

test('Creem uses only test GETs, discarding credentials, raw IDs and private metadata', async (t) => {
  const db = database(t);
  const calls = [];
  const created = await bindStore(
    db,
    project,
    owner,
    input,
    creem({ description: 'private description', mode: 'sandbox' }, storeId, calls),
  );
  assert.equal(created.amount, 499);
  assert.equal(created.source, 'creem');
  assert.equal(created.status, 'pending');
  assert.equal(calls.length, 2);
  for (const { opts } of calls) {
    assert.equal(opts.method, 'GET');
    assert.equal(opts.headers['x-api-key'], apiKey);
    assert.equal(opts.redirect, 'manual');
    assert.equal(opts.cache, 'no-store');
    assert.equal(opts.credentials, 'omit');
    assert.ok(opts.signal);
    assert.equal(opts.body, undefined);
  }
  const row = db.sql.prepare('SELECT * FROM merchant_stores').get();
  assert.equal(row.store_hash.length, 64);
  assert.equal(row.product_hash.length, 64);
  const payload = JSON.stringify([created, row]);
  for (const privateValue of [apiKey, productId, storeId, 'private description', 'sensitive stats'])
    assert.ok(!payload.includes(privateValue));
  for (const k of ['owner', 'store_hash', 'product_hash', 'apiKey']) assert.ok(!(k in created));
});

test('invalid and live credentials never go upstream, and credentials cannot enter the product URL', async (t) => {
  const db = database(t);
  const seen = [];
  for (const data of [
    null,
    { ...input, source: 'live' },
    { ...input, apiKey: 'creem_live_not_a_key' },
    { ...input, productId: 'prod_a?a=1' },
    { ...demo, apiKey },
    { ...input, productId: 'prod_' + apiKey },
    { ...input, mode: 'live' },
  ])
    await assert.rejects(
      bindStore(db, project, owner, data, creem({}, storeId, seen)),
      matches('invalid_store'),
    );
  assert.equal(seen.length, 0);
});

test('product must be an active fixed-price USD one-time test product of this store and match the offer', async (t) => {
  const db = database(t);
  for (const bad of [
    { object: 'other' },
    { id: 'prod_wrong' },
    { status: 'archived' },
    { mode: 'prod' },
    { billing_type: 'recurring' },
    { price: 500 },
    { currency: 'CNY' },
    { pay_what_you_want: true },
    { usage_prices: [{}] },
  ]) {
    const calls = [];
    await assert.rejects(
      bindStore(db, project, owner, input, creem(bad, storeId, calls)),
      matches('product_mismatch'),
    );
    assert.equal(calls.length, 1);
  }
  for (const provider of [
    creem({ store_id: 'different' }),
    creem({}, null),
    creem({}, apiKey),
    async () => {
      throw Error(apiKey);
    },
    async () => new Response(apiKey, { status: 401 }),
    async () => ({ ok: true, redirected: true, json: async () => product }),
  ]) {
    await assert.rejects(
      bindStore(db, project, owner, input, provider),
      (e) => matches('store_unavailable')(e) && !e.message.includes(apiKey),
    );
  }
  assert.equal(await getStore(db, project.id), null);
});

test('store claim spans projects and rotated keys but only one owner, including concurrent requests', async (t) => {
  const db = database(t);
  const claims = await Promise.allSettled([
    bindStore(db, project, owner, input, creem()),
    bindStore(db, second, other, { ...input, apiKey: apiKey + 'new' }, creem()),
  ]);
  assert.equal(claims.filter((c) => c.status === 'fulfilled').length, 1);
  const loser = claims.find((c) => c.status === 'rejected');
  assert.ok(matches('store_conflict')(loser.reason));
  const winner = claims.find((c) => c.status === 'fulfilled').value;
  if (winner.projectId === second.id) {
    await removeStore(db, second, other, { id: winner.id });
    await bindStore(db, project, owner, input, creem());
  }
  await bindStore(db, third, owner, input, creem());
  await assert.rejects(bindStore(db, second, other, input, creem()), matches('store_conflict'));
  await bindStore(db, second, other, input, creem({}, 'otherStore9876'));
});

test('approval and submission enforce current state even after asynchronous reads', async (t) => {
  const db = database(t);
  const setEnabled = (enabled) =>
    db.sql.prepare('UPDATE projects SET enabled=? WHERE id=?').run(enabled, project.id);
  const upstream = creem();
  await assert.rejects(
    bindStore(db, project, owner, input, (url, opts) => {
      setEnabled(0);
      return upstream(url, opts);
    }),
    matches('store_conflict'),
  );
  setEnabled(1);
  const { id } = await bindStore(db, project, owner, demo);
  setEnabled(0);
  await assert.rejects(
    reviewStore(db, project, operator, { id, action: 'approve' }),
    matches('store_conflict'),
  );
  setEnabled(1);
  const race = await Promise.allSettled(
    ['approve', 'reject'].map((action) => reviewStore(db, project, operator, { id, action })),
  );
  assert.equal(race.filter((item) => item.status === 'fulfilled').length, 1);
  assert.ok(matches('store_conflict')(race.find((item) => item.status === 'rejected').reason));
});

test('a platform block overrides merchant enablement for binding and approval', async (t) => {
  const db = database(t);
  const block = (operatorBlocked) =>
    db.sql
      .prepare('UPDATE projects SET state=? WHERE id=?')
      .run(JSON.stringify({ operatorBlocked }), project.id);
  const calls = [];
  block(true);
  await assert.rejects(
    bindStore(db, project, owner, input, creem({}, storeId, calls)),
    matches('project_paused'),
  );
  assert.equal(calls.length, 0);
  block(false);
  const upstream = creem();
  await assert.rejects(
    bindStore(db, project, owner, input, (url, opts) => {
      block(true);
      return upstream(url, opts);
    }),
    matches('store_conflict'),
  );
  block(false);
  const { id } = await bindStore(db, project, owner, demo);
  block(true);
  await assert.rejects(
    reviewStore(db, project, operator, { id, action: 'approve' }),
    matches('store_conflict'),
  );
  assert.equal((await reviewStore(db, project, operator, { id, action: 'reject' })).status, 'rejected');
});
