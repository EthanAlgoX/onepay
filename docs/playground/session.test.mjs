import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { openLedger } from '../../cloud/ledger.mjs';
import { createSession } from './session.mjs';

const offer = { free: 1, pack: 20, cny: 1990, usd: 499 };

test('trial, purchase and retry run the original text once and ignore duplicate actions', () => {
  const calls = [];
  const s = createSession(offer, (text) => {
    calls.push(text);
    return '改写 ' + text;
  });
  const first = s.run('第一篇');
  assert.deepEqual(first, {
    offer,
    free: 0,
    paid: 0,
    available: 0,
    pending: false,
    selected: null,
    result: '改写 第一篇',
    orders: [],
  });
  assert.deepEqual(s.run('第一篇'), first);
  assert.deepEqual(s.choose('creem'), first);
  const blocked = s.run('第二篇');
  assert.equal(blocked.pending, true);
  assert.equal(blocked.result, null);
  assert.deepEqual(s.confirm(), blocked);
  assert.deepEqual(s.choose('unknown'), blocked);
  const open = s.choose('creem');
  assert.equal(open.selected, 'creem');
  assert.deepEqual(open.orders[0], {
    id: open.orders[0].id,
    channel: 'creem',
    amount: 499,
    fee: 0,
    remaining: 0,
    status: 'pending',
  });
  assert.deepEqual(s.run('覆盖原稿'), open);
  assert.deepEqual(s.choose('alipay'), open);
  assert.deepEqual(s.refund(open.orders[0].id), open);
  assert.deepEqual(s.skipTrial(), open);
  assert.deepEqual(calls, ['第一篇']);
  const paid = s.confirm();
  assert.equal(paid.available, 19);
  assert.equal(paid.paid, 19);
  assert.equal(paid.result, '改写 第二篇');
  assert.equal(paid.pending, false);
  assert.equal(paid.selected, null);
  assert.equal(paid.orders[0].fee, 5);
  assert.deepEqual(s.confirm(), paid);
  assert.deepEqual(s.run('第二篇'), paid);
  assert.deepEqual(s.cancel(), paid);
  assert.deepEqual(s.skipTrial(), paid);
  assert.deepEqual(calls, ['第一篇', '第二篇']);
  assert.equal(open.orders[0].status, 'pending');
});

test('skipTrial and cancellation release the task without crediting the abandoned checkout', () => {
  const s = createSession({ ...offer, free: 99 });
  const skipped = s.skipTrial();
  assert.equal(skipped.available, 0);
  assert.equal(skipped.offer.free, 99);
  assert.deepEqual(s.skipTrial(), skipped);
  assert.equal(s.run('同一篇').pending, true);
  assert.deepEqual(s.cancel(), skipped);
  s.run('同一篇');
  s.choose('alipay');
  const cancelled = s.cancel();
  assert.equal(cancelled.orders[0].status, 'cancelled');
  assert.equal(cancelled.orders[0].fee, 0);
  assert.deepEqual(s.confirm(), cancelled);
  assert.deepEqual(s.cancel(), cancelled);
  assert.equal(s.run('同一篇').pending, true);
  s.choose('alipay');
  const completed = s.confirm();
  assert.equal(completed.result, '同一篇');
  assert.equal(completed.orders[0].fee, 20);
  assert.equal(completed.orders[1].status, 'cancelled');
  assert.notEqual(completed.orders[0].id, completed.orders[1].id);
});

test('refund revokes only unused credits on its own order, with integer fee rounding', () => {
  const s = createSession({ free: 0, pack: 2, cny: 49, usd: 50 });
  s.run('first');
  s.choose('alipay');
  const first = s.confirm().orders[0];
  assert.equal(first.fee, 0);
  assert.equal(s.run('second').available, 0);
  s.run('third');
  s.choose('creem');
  const next = s.confirm().orders[0];
  assert.equal(next.fee, 1);
  const refunded = s.refund(first.id);
  assert.equal(refunded.available, 1);
  assert.deepEqual(refunded.orders[0], next);
  assert.equal(refunded.orders[1].status, 'refunded');
  const empty = s.refund(next.id);
  assert.equal(empty.available, 0);
  assert.equal(empty.result, 'third');
  assert.equal(empty.orders[0].fee, 0);
  assert.deepEqual(s.refund(next.id), empty);
  assert.deepEqual(s.refund('nonexistent'), empty);
  assert.equal(s.run('fourth').pending, true);
});

test('invalid input and unsuccessful rewrites never consume a credit', () => {
  for (const patch of [{ free: -1 }, { pack: 0 }, { cny: 1.1 }, { usd: 100_000_000 }])
    assert.throws(() => createSession({ ...offer, ...patch }), RangeError);
  const s = createSession(offer, (text) => {
    if (text === 'failed') throw Error('interrupted');
    return text === 'empty' ? '' : text;
  });
  const initial = s.snapshot();
  for (const text of [null, '  ', 'x'.repeat(1001), 'empty', 'failed'])
    assert.deepEqual(s.run(text), initial);
  s.run('success');
  s.run('failed');
  s.choose('creem');
  const paid = s.confirm();
  assert.equal(paid.orders[0].status, 'paid');
  assert.equal(paid.available, 20);
  assert.equal(paid.result, null);
  assert.equal(s.run('another').available, 19);
});

test('external changes to offers, snapshots and prior receipts cannot alter the session', () => {
  const input = { ...offer };
  const s = createSession(input);
  input.cny = 1;
  s.skipTrial();
  s.run('demo');
  const checkout = s.choose('alipay');
  checkout.offer.pack = 1000;
  checkout.orders[0].amount = 1;
  checkout.orders[0].status = 'refunded';
  checkout.orders.length = 0;
  const state = s.confirm();
  assert.deepEqual(state.offer, offer);
  assert.equal(state.orders[0].amount, 1990);
  assert.equal(state.paid, 19);
});

test('both simulated channels agree with the in-memory cloud ledger before and after refunds', (t) => {
  const ledger = openLedger({
    file: ':memory:',
    origin: 'https://playground.example.test',
    apiKey: 'op_test_' + randomBytes(32).toString('hex'),
  });
  t.after(() => ledger.close());
  const project = ledger.project('prj_default');
  for (const channel of ['alipay', 'creem']) {
    const s = createSession(project.offer);
    const customerId = 'reader-' + channel;
    const reserve = (taskId) => ledger.transact(() => ledger.reserve(project, { customerId, taskId }));
    const commit = (hold) => ledger.transact(() => ledger.settle(project, hold.id, 'commit'));
    const balance = () => {
      const actual = ledger.balance(project, customerId);
      const view = s.snapshot();
      assert.equal(view.free, actual.free);
      assert.equal(view.paid, actual.alipay + actual.creem);
      assert.equal(view.available, actual.available);
    };
    function compareOrder(id) {
      const old = ledger.order(project, id);
      const current = s.snapshot().orders[0];
      for (const field of ['channel', 'status', 'amount', 'fee', 'remaining'])
        assert.equal(current[field], old[field]);
      balance();
    }
    s.run('trial');
    commit(reserve('trial'));
    balance();
    assert.equal(s.run('retry').pending, true);
    assert.throws(() => reserve('retry'), { status: 402 });
    const order = ledger.transact(() => ledger.checkout(project, { customerId, channel }, customerId));
    const demo = s.choose(channel).orders[0];
    compareOrder(order.id);
    const token = new URL(order.checkoutUrl).pathname.split('/').pop();
    const { nonce } = ledger.page(token);
    ledger.transact(() => ledger.page(token, 'pay', nonce));
    const hold = reserve('retry');
    commit(hold);
    s.confirm();
    compareOrder(order.id);
    commit(hold);
    s.confirm();
    compareOrder(order.id);
    ledger.transact(() => ledger.refund(project, order.id));
    s.refund(demo.id);
    compareOrder(order.id);
  }
});
