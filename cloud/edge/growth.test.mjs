import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { growth } from './growth.mjs';

const day = 86400000,
  now = Date.UTC(2027, 0, 15);
const key = (i) => i.toString(16).padStart(32, '0');
const owner = (i) => key(i).slice(-8) + '1'.repeat(56);
const principal = 'secret-operator';
function context(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const schema of ['schema', 'ops-schema', 'plan-schema', 'referral-schema', 'growth-schema'])
    db.exec(readFileSync(new URL('./' + schema + '.sql', import.meta.url), 'utf8'));
  const binding = {
    prepare: (sql) => ({
      bind: (...args) => ({
        first: () => db.prepare(sql).get(...args),
        all: () => ({ results: db.prepare(sql).all(...args) }),
        run: () => ({ meta: db.prepare(sql).run(...args) }),
      }),
    }),
  };
  const run = (query = '', data, stamp = now) =>
    growth(binding, principal, new URL('https://onepay.test/ops-api/growth' + query), data, stamp);
  let seq = 0;
  const project = (i, status) => {
    const id = 'prj_' + key(++seq);
    db.prepare('INSERT INTO projects(id,owner,name,offer,auth,created,state) VALUES(?,?,?,?,?,?,?)').run(
      id,
      owner(i),
      'secret@example.test' + seq,
      '{}',
      'op_test_' + id,
      now,
      status
        ? JSON.stringify({ projectId: id, orders: [{ status, customerId: 'hidden-buyer' }] })
        : '{}',
    );
  };
  const plan = (i, status, age, term = true) => {
    const id = (term ? 'pln_30d_' : 'pln_') + key(++seq);
    db.prepare('INSERT INTO merchant_plan_orders VALUES(?,?,?,?,?,?,?)').run(
      id,
      owner(i),
      'r' + seq,
      status,
      term ? 299 : 990,
      now - age,
      now - age,
    );
    return id;
  };
  const invite = (i, bps) => {
    db.prepare('INSERT OR IGNORE INTO referral_codes VALUES(?,?,?)').run(
      owner(0),
      'code',
      now - 60 * day,
    );
    db.prepare('INSERT INTO merchant_referrals VALUES(?,?,?,?,?)').run(
      'ref_' + key(i),
      owner(0),
      owner(i),
      bps,
      now - 60 * day,
    );
  };
  return { run, project, plan, invite, db, binding };
}
test('empty snapshot and paging use scoped counts, never names or checkout credentials', async (t) => {
  const { run, project } = context(t);
  const empty = await run();
  assert.equal(empty.counts.total, 0);
  assert.deepEqual(empty.items, []);
  for (let i = 1; i <= 14; i++) project(i);
  project(14, 'paid');
  const page1 = await run();
  const page2 = await run('?page=2');
  assert.equal(page1.items.length, 12);
  assert.equal(page2.items.length, 2);
  assert.equal(new Set(page1.items.concat(page2.items).map((item) => item.task)).size, 14);
  assert.equal(page1.funnel.activated, 1);
  assert.equal(page1.view.revenue, 990);
  assert.equal((await run('?reason=first')).view.revenue, 0);
  assert.equal((await run('?reason=first')).view.matches, 13);
  assert.doesNotMatch(JSON.stringify(page1), /secret|@|op_test_|prj_|pln_|hidden-buyer|1{30}/);
});
test('term expiration and 7-day renewal use a fully observed 30-day cohort including lazy expiry', async (t) => {
  const { plan, run } = context(t);
  plan(1, 'paid', 23 * day);
  plan(2, 'paid', 23 * day - 1);
  plan(3, 'paid', 30 * day);
  plan(4, 'paid', 37 * day);
  plan(5, 'expired', 45 * day);
  plan(5, 'paid', 8 * day, false);
  plan(6, 'expired', 45 * day);
  plan(6, 'paid', 8 * day - 1, false);
  plan(7, 'expired', 45 * day);
  plan(7, 'refunded', 14 * day);
  plan(8, 'expired', 67 * day);
  plan(9, 'expired', 65 * day);
  plan(9, 'expired', 35 * day);
  const result = await run();
  assert.deepEqual(result.funnel, {
    merchants: 0,
    activated: 0,
    converted: 0,
    termPro: 2,
    permanentPro: 2,
    matured: 5,
    renewed: 2,
  });
  assert.equal(result.counts.due, 1);
  assert.equal(result.counts.lapsed, 4);
  assert.equal(result.view.revenue, 5 * 299);
  assert.equal(result.items[0].deadline, new Date(now + 7 * day).toISOString());
  assert.equal(result.items[1].reason, 'lapsed');
});
test('forecast counts only one task per merchant and only eligible first permanent rewards', async (t) => {
  const { project, run, plan, invite } = context(t);
  for (let i = 1; i <= 6; i++) {
    project(i, i === 6 ? 'refunded' : 'paid');
    invite(i, 2500);
  }
  plan(1, 'pending', 0, false);
  plan(2, 'pending', 0);
  plan(3, 'paid', 27 * day);
  plan(4, 'refunded', 10 * day, false);
  plan(4, 'pending', 0, false);
  plan(5, 'paid', 1, false);
  for (let i = 0; i < 7; i++) project(6);
  const result = await run();
  assert.equal(result.funnel.merchants, 6);
  assert.equal(result.funnel.converted, 3);
  assert.equal(result.counts.total, 5);
  assert.equal(result.counts.capacity, 1);
  assert.equal(result.view.revenue, 990 * 3 + 299 * 2);
  assert.equal(result.view.rewards, 248 * 2);
  assert.equal((await run('?reason=pending')).view.rewards, 248);
  assert.equal((await run('?reason=due')).view.rewards, 0);
});
test('review, stale replay, undo and task invalidation never mutate plan or project data', async (t) => {
  const { run, plan, project, db } = context(t);
  project(8, 'paid');
  plan(8, 'paid', 29 * day);
  const snapshot = () => db.prepare('SELECT * FROM projects CROSS JOIN merchant_plan_orders').all();
  const before = snapshot();
  const task = (await run()).items[0].task;
  const draft = { task, revision: 0, confirm: true, reviewed: true };
  const results = await Promise.allSettled([run('', draft), run('', draft)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
  assert.equal((await run('?state=open')).items.length, 0);
  const reviewed = await run('?state=reviewed');
  assert.equal(reviewed.items[0].reviewed, true);
  assert.equal(reviewed.counts.done, 1);
  assert.doesNotMatch(JSON.stringify(reviewed), /secret-operator/);
  await run('', { ...draft, revision: 1, reviewed: false });
  assert.equal((await run('?state=open')).items[0].revision, 2);
  await assert.rejects(run('', { ...draft, revision: 2 }, now + day), { status: 409 });
  assert.deepEqual(snapshot(), before);
});
test('invalid filters, revisions, payloads and unavailable task IDs are rejected', async (t) => {
  const { run, project } = context(t);
  project(2);
  const task = (await run()).items[0].task;
  const draft = { task, revision: 0, confirm: true, reviewed: true };
  for (const query of [
    '?page=0',
    '?page=1&page=1',
    '?state=1',
    '?reason=foo',
    '?page=1e5',
    '?owner=all',
  ])
    await assert.rejects(run(query), { status: 400 });
  for (const bad of [
    { amount: 1 },
    { revision: -1 },
    { confirm: false },
    { reviewed: 'true' },
    { task: 'foo' },
  ])
    await assert.rejects(run('', { ...draft, ...bad }), { status: 400 });
  await assert.rejects(run('', { ...draft, task: 'due_' + 'a'.repeat(24) }), { status: 409 });
  assert.equal((await run()).counts.done, 0);
});

test('only a valid operator session can filter or review tasks, and writes must be same-origin', async (t) => {
  const { publicApi } = await import('./platform.mjs');
  const { binding, project, db } = context(t);
  const hash = (v) => createHash('sha256').update(v).digest('hex');
  const operatorHash = hash(randomBytes(32)),
    token = randomBytes(32).toString('hex');
  const cookie = '__Host-onepay-ops=' + token;
  db.prepare('INSERT INTO operator_sessions VALUES(?,?,?)').run(
    hash(token),
    hash('onepay-ops/' + operatorHash),
    Date.now() + 60000,
  );
  project(1);
  const origin = 'https://onepay.example.test';
  const send = (query = '', body, session = cookie, source = origin) =>
    publicApi(
      new Request(origin + '/ops-api/growth' + query, {
        method: body ? 'POST' : 'GET',
        headers: { cookie: session, origin: source, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      }),
      binding,
      'merchant-only',
      undefined,
      undefined,
      { operatorHash },
    );
  assert.equal((await send('', undefined, '')).status, 401);
  const response = await send('?state=open&reason=first&page=1');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /private, no-store/);
  const { task, revision } = (await response.json()).data.items[0];
  const draft = { task, revision, reviewed: true, confirm: true };
  assert.equal((await send('', draft, '')).status, 401);
  assert.equal((await send('', draft, cookie, 'https://other.test')).status, 403);
  assert.equal((await send('?state=all', draft)).status, 400);
  assert.equal((await send('', draft)).status, 200);
  assert.equal((await send('', draft)).status, 409);
  const reviewed = await send('?state=reviewed');
  assert.equal((await reviewed.json()).data.counts.done, 1);
  db.exec('UPDATE operator_sessions SET expires=0');
  assert.equal((await send()).status, 401);
  assert.equal((await send('', { ...draft, revision: 1, reviewed: false })).status, 401);
});
