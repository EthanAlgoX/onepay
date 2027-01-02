import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { enrollment } from './enrollment.mjs';

const origin = 'https://test.example';
const owner = 'owner-private',
  principal = 'operator-private';
const submit = {
  revision: 0,
  action: 'submit',
  category: 'ai',
  product: 'CopyLab 文案精简 20 次包',
  delivery: true,
  refund: true,
};
const decision = ({ current, revision }, action) => ({
  id: current.id,
  revision,
  action,
  confirm: true,
});

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const id = 'prj_' + 'a'.repeat(32);
  sql
    .prepare('INSERT INTO projects(id,owner,name,offer,auth,created) VALUES(?,?,?,?,?,?)')
    .run(
      id,
      owner,
      'CopyLab',
      JSON.stringify({ free: 1, pack: 20, cny: 1990, usd: 499 }),
      'auth-private',
      Date.now(),
    );
  const db = {
    prepare: (query) => ({
      bind: (...params) => ({
        first: async () => {
          await yieldTurn();
          return sql.prepare(query).get(...params);
        },
        run: async () => {
          await yieldTurn();
          return { meta: sql.prepare(query).run(...params) };
        },
      }),
    }),
  };
  const request = (identity, data) => enrollment(db, origin, id, identity, data);
  const merchant = (data) => request({ owner }, data);
  const operator = (data) => request({ principal, actor: null }, data);
  const project = () => sql.prepare('SELECT * FROM projects').get();
  return { sql, id, request, merchant, operator, project };
}

test('enrollment reads are isolated and do not initialize a project or mutate its ledger', async (t) => {
  const { sql, id, request, merchant, operator, project } = fixture(t);
  const before = project();
  assert.deepEqual(await merchant(), {
    revision: 0,
    current: null,
    history: [],
    status: 'none',
    enabled: true,
  });
  assert.deepEqual(await operator(), await merchant());
  await assert.rejects(request({}, submit), { status: 403 });
  await assert.rejects(request({ owner, principal }, submit), { status: 403 });
  await assert.rejects(request({ owner: 'other' }, submit), { status: 404 });
  await assert.rejects(request({ owner: 'other' }), { status: 404 });
  assert.deepEqual(project(), before);
  const original = {
    projectId: id,
    free: {},
    orders: [{ id: 'order', status: 'paid', billing: 'monthly', remaining: 10, periodEnd: 1 }],
    holds: [{ id: 'hold', status: 'reserved', expires: 1 }],
    operatorEvents: [],
    apiWallet: { spent: 0 },
  };
  sql.prepare('UPDATE projects SET state=?').run(JSON.stringify(original));
  const pending = await merchant(submit);
  const approved = await operator(decision(pending, 'approve'));
  assert.equal(approved.status, 'approved');
  const { enrollment: record, ...state } = JSON.parse(project().state);
  assert.deepEqual(state, original);
  assert.equal(record.current.reviewer, principal);
  assert.doesNotMatch(JSON.stringify(approved), /private|order|hold|spent|reviewer/);
  assert.deepEqual(await merchant(), approved);
  sql.prepare('UPDATE projects SET state=?').run(JSON.stringify({ ...original, projectId: 'another' }));
  await assert.rejects(operator(), { status: 404 });
  await assert.rejects(merchant(submit), { status: 404 });
});

test('enrollment collects only a short fictional product, one category and two explicit promises', async (t) => {
  const { merchant, project, operator } = fixture(t);
  for (const attributes of [
    { revision: -1 },
    { revision: '0' },
    { category: 'constructor' },
    { category: [] },
    { product: '' },
    { product: 'x'.repeat(41) },
    { product: '文案 <img>' },
    { product: 'test@example.invalid' },
    { product: 'https://example.com' },
    { product: 'A 1 2 3 4 5 6 7 8' },
    { product: '文案 １ ２ ３ ４ ５ ６ ７' },
    { product: 'op_test_' + 'a'.repeat(64) },
    { product: '文案\u202e服务' },
    { product: null },
    { delivery: 'true' },
    { delivery: false },
    { refund: false },
    { refund: undefined },
    { action: 'review' },
    { reason: 'product' },
    { status: 'approved' },
    { principal },
    { live: true },
    { provider: 'creem' },
  ])
    await assert.rejects(merchant({ ...submit, ...attributes }), { status: 400 });
  await assert.rejects(merchant(null), { status: 400 });
  await assert.rejects(operator(submit), { status: 403 });
  assert.equal(project().state, '{}');
  const pending = await merchant(submit);
  assert.equal(pending.status, 'pending');
  assert.equal(pending.revision, 1);
  assert.match(pending.current.id, /^enr_[0-9a-f]{32}$/);
  assert.deepEqual(await operator(), pending);
  assert.equal(JSON.parse(project().state).projectId, project().id);
});

test('enrollment uses independent review and a new application identity for every resubmission', async (t) => {
  const { merchant, operator, request } = fixture(t);
  const first = await merchant(submit);
  const approve = decision(first, 'approve');
  await assert.rejects(merchant(approve), { status: 403 });
  await assert.rejects(request({ principal, actor: owner }, approve), { code: 'self_review' });
  await assert.rejects(operator(decision(first, 'withdraw')), { status: 403 });
  await assert.rejects(operator({ ...approve, confirm: false }), { status: 400 });
  await assert.rejects(operator({ ...approve, reason: 'product' }), { status: 400 });
  await assert.rejects(operator(decision(first, 'reject')), { status: 400 });
  await assert.rejects(operator({ ...decision(first, 'reject'), reason: 'free text' }), { status: 400 });
  const rejection = await operator({ ...decision(first, 'reject'), reason: 'product' });
  assert.equal(rejection.current.reason, 'product');
  await assert.rejects(operator(approve), { code: 'enrollment_changed' });
  const next = await merchant({ ...submit, revision: rejection.revision, product: 'CopyLab 新版' });
  assert.notEqual(next.current.id, first.current.id);
  assert.deepEqual(next.history, [rejection.current]);
  assert.doesNotMatch(JSON.stringify(next), /private|reviewer/);
  await assert.rejects(operator({ ...approve, revision: next.revision }), {
    code: 'enrollment_changed',
  });
  const done = await operator(decision(next, 'approve'));
  assert.equal(done.status, 'approved');
  await assert.rejects(merchant(decision(done, 'withdraw')), { status: 409 });
  await assert.rejects(merchant({ ...submit, revision: done.revision }), { status: 409 });
  await assert.rejects(operator({ ...decision(done, 'reject'), reason: 'product' }), { status: 409 });
  assert.deepEqual(await merchant(), done);
});

test('enrollment CAS allows just one concurrent submit and one final decision', async (t) => {
  const { merchant, operator, project } = fixture(t);
  const race = async (attempts) => {
    const result = await Promise.allSettled(attempts);
    const winners = result.filter((r) => r.status === 'fulfilled');
    assert.equal(winners.length, 1);
    assert.ok(
      result.filter((r) => r.status === 'rejected').every((r) => r.reason.code === 'enrollment_changed'),
    );
    return winners[0].value;
  };
  const pending = await race([merchant(submit), merchant(submit)]);
  const final = await race([
    merchant(decision(pending, 'withdraw')),
    operator(decision(pending, 'approve')),
    operator({ ...decision(pending, 'reject'), reason: 'category' }),
  ]);
  assert.equal(final.revision, 2);
  assert.equal(project().revision, 2);
  assert.deepEqual(await merchant(), final);
});

test('paused projects cannot submit or approve but can withdraw or return an application', async (t) => {
  const { merchant, operator, sql, project } = fixture(t);
  sql.exec('UPDATE projects SET enabled=0');
  await assert.rejects(merchant(submit), { code: 'paused' });
  sql.exec('UPDATE projects SET enabled=1');
  const first = await merchant(submit);
  sql.exec('UPDATE projects SET enabled=0');
  await assert.rejects(operator(decision(first, 'approve')), { code: 'paused' });
  const withdrawn = await merchant(decision(first, 'withdraw'));
  assert.equal(withdrawn.enabled, false);
  assert.equal(withdrawn.status, 'withdrawn');
  sql.exec('UPDATE projects SET enabled=1');
  const next = await merchant({ ...submit, revision: withdrawn.revision });
  sql
    .prepare('UPDATE projects SET state=?')
    .run(JSON.stringify({ ...JSON.parse(project().state), operatorBlocked: true }));
  await assert.rejects(operator(decision(next, 'approve')), { code: 'paused' });
  const returned = await operator({ ...decision(next, 'reject'), reason: 'category' });
  assert.equal(returned.enabled, false);
  assert.equal(returned.status, 'rejected');
  assert.ok(JSON.parse(project().state).operatorBlocked);
});

test('only twelve past applications are retained and revision numbers never wrap with history', async (t) => {
  const { merchant } = fixture(t);
  let latest = await merchant();
  for (let i = 0; i < 15; i++) {
    const pending = await merchant({ ...submit, revision: latest.revision, product: 'CopyLab ' + i });
    latest = await merchant(decision(pending, 'withdraw'));
  }
  assert.equal(latest.history.length, 12);
  assert.equal(latest.revision, 30);
  assert.equal(latest.current.product, 'CopyLab 14');
  assert.equal(latest.history[0].product, 'CopyLab 13');
  assert.equal(latest.history.at(-1).product, 'CopyLab 2');
});
