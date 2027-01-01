import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, openLedger } from '../ledger.mjs';
import { createBook } from './book.mjs';

const origin = 'https://onepay.example.test';
const now = Date.UTC(2026, 0, 1);
const project = { ...defaults, id: 'prj_demo', enabled: true, mode: 'test' };
const data = { customerId: 'reader', channel: 'creem' };
const task = { customerId: 'reader', taskId: 'rewrite' };
const tokenOf = (order) => new URL(order.checkoutUrl).pathname.split('/').pop();
const reload = (state) => JSON.parse(JSON.stringify(state));
function pay(book, order) {
  const { token, nonce } = book.page(tokenOf(order));
  return book.page(token, 'pay', nonce).order;
}
function publicFields({ id, checkoutUrl, ...rest }) {
  assert.match(id, checkoutUrl ? /^ord_[a-f0-9]{32}$/ : /^rsv_[a-f0-9]{32}$/);
  if (checkoutUrl) assert.equal(checkoutUrl, origin + '/checkout/' + tokenOf({ checkoutUrl }));
  return rest;
}

test('Worker snapshot follows the SQLite ledger on both payment channels', (t) => {
  const ledger = openLedger({
    origin,
    file: ':memory:',
    now: () => now,
    apiKey: 'op_test_' + crypto.randomUUID().replaceAll('-', '').repeat(2),
  });
  t.after(() => ledger.close());
  const p = ledger.project('prj_default');
  const book = createBook(p, {}, origin, now);
  const call = (method, ...args) => ledger.transact(() => ledger[method](p, ...args));
  const compare = (a, b) => assert.deepEqual(publicFields(a), publicFields(b));
  for (const channel of ['alipay', 'creem']) {
    const customerId = 'customer-' + channel;
    const buy = { customerId, channel };
    const trial = { customerId, taskId: 'trial' };
    const job = { customerId, taskId: 'job' };
    const check = () => assert.deepEqual(book.balance(customerId), call('balance', customerId));
    check();
    const free = book.reserve(trial),
      localFree = call('reserve', trial);
    compare(free, localFree);
    compare(book.settle(free.id, 'commit'), call('settle', localFree.id, 'commit'));
    for (const attempt of [() => book.reserve(job), () => call('reserve', job)])
      assert.throws(attempt, { status: 402, code: 'insufficient_credits' });

    const order = book.checkout(buy, channel),
      local = call('checkout', buy, channel);
    compare(order, local);
    const page = ledger.page(tokenOf(local));
    const paid = ledger.transact(() => ledger.page(page.token, 'pay', page.nonce));
    compare(pay(book, order), paid.order);
    compare(book.checkout(buy, channel), call('checkout', buy, channel));
    check();
    const hold = book.reserve(job),
      localHold = call('reserve', job);
    compare(hold, localHold);
    check();
    for (const attempt of [() => book.refund(order.id), () => call('refund', local.id)])
      assert.throws(attempt, { status: 409, code: 'active_reservation' });
    compare(book.settle(hold.id, 'commit'), call('settle', localHold.id, 'commit'));
    compare(book.reserve(job), call('reserve', job));
    compare(pay(book, order), call('order', local.id));
    assert.equal(book.order(order.id).remaining, 19);
    check();
    compare(book.refund(order.id), call('refund', local.id));
    compare(book.refund(order.id), call('refund', local.id));
    assert.equal(pay(book, order).status, 'refunded');
    check();
  }
});

test('JSON snapshots restore free and paid reservations exactly once after five minutes', () => {
  let state = {};
  let book = createBook(project, state, origin, now);
  const order = pay(book, book.checkout(data, 'buy'));
  const trial = book.reserve(task);
  const paid = book.reserve({ ...task, taskId: 'paid' });
  const read = (elapsed) => createBook(project, (state = reload(state)), origin, now + elapsed);
  book = read(299999);
  assert.equal(book.balance('reader').reserved, 2);
  assert.equal(book.order(order.id).remaining, 19);
  for (const elapsed of [300000, 600000]) {
    book = read(elapsed);
    assert.equal(book.page(tokenOf(order)).order.remaining, 20);
    assert.equal(book.balance('reader').available, 21);
    assert.equal(book.reserve(task).status, 'expired');
    assert.equal(book.settle(trial.id).status, 'expired');
    assert.throws(() => book.settle(paid.id, 'commit'), { status: 409, code: 'reservation_closed' });
  }
  const released = book.reserve({ ...task, taskId: 'retry' });
  for (let i = 0; i < 2; i++) assert.equal(book.settle(released.id, 'release').status, 'released');
  assert.throws(() => book.settle(released.id, 'commit'), { status: 409 });
  assert.equal(book.balance('reader').available, 21);
});

test('paused projects allow retries, settlement and cancellation, but block new charges', () => {
  const state = {};
  const book = createBook(project, state, origin, now);
  const pending = book.checkout(data, 'buy');
  const { token, nonce } = book.page(tokenOf(pending));
  const hold = book.reserve(task);
  const paused = createBook({ ...project, enabled: false }, reload(state), origin, now);
  assert.deepEqual(paused.checkout(data, 'buy'), pending);
  assert.deepEqual(paused.reserve(task), hold);
  for (const action of [
    () => paused.checkout(data, 'new'),
    () => paused.reserve({ ...task, taskId: 'new' }),
    () => paused.page(token, 'pay', nonce),
  ])
    assert.throws(action, { status: 403, code: 'project_paused' });
  assert.equal(paused.settle(hold.id, 'commit').status, 'committed');
  assert.equal(paused.page(token, 'cancel', nonce).order.status, 'cancelled');
  assert.equal(paused.page(token, 'pay', nonce).order.status, 'cancelled');
  assert.equal(paused.balance('reader').available, 0);
});

test('oldest paid pack is consumed first, totals use original prices and exclude refunds', () => {
  const state = {};
  const p = { ...project, offer: { free: 0, pack: 1, cny: 150, usd: 499 } };
  let book = createBook(p, state, origin, now);
  const a = book.checkout(data, 'first');
  const b = book.checkout({ ...data, channel: 'alipay' }, 'second');
  book = createBook({ ...p, feeBps: 0, offer: { ...p.offer, usd: 200 } }, reload(state), origin, now);
  pay(book, b);
  pay(book, a);
  assert.deepEqual(book.totals(), {
    CNY: { count: 1, amount: 150, fee: 2, net: 148 },
    USD: { count: 1, amount: 499, fee: 5, net: 494 },
  });
  assert.equal(book.reserve(task).source, 'creem');
  const hold = book.reserve({ ...task, taskId: 'next' });
  assert.equal(hold.source, 'alipay');
  assert.equal(book.balance('reader').available, 0);
  book.settle(hold.id, 'release');
  assert.equal(book.balance('reader').alipay, 1);
  book.refund(b.id);
  assert.deepEqual(book.totals().CNY, { count: 0, amount: 0, fee: 0, net: 0 });
  assert.equal(book.balance('reader').available, 0);
});

test('cursor and checkout access stay scoped across JSON round-trips', () => {
  const state = {};
  const book = createBook(project, state, origin, now);
  const first = book.checkout(data, '1');
  const other = book.checkout({ ...data, customerId: 'other' }, '2');
  const last = book.checkout(data, '3');
  const query = { customerId: 'reader', limit: '1' };
  assert.deepEqual(book.listOrders(query), { items: [last], nextCursor: last.id });
  assert.deepEqual(book.listOrders({ ...query, cursor: last.id }), { items: [first], nextCursor: null });
  assert.throws(() => book.listOrders({ ...query, cursor: other.id }), { status: 400 });
  assert.deepEqual(book.listOrders().items, [last, other, first]);
  const token = tokenOf(first);
  assert.match(token, /^prj_demo\.[a-f0-9-]{36}$/);
  assert.throws(() => book.page(token, 'pay', book.page(tokenOf(other)).nonce), {
    status: 403,
    code: 'invalid_form',
  });
  const another = { ...project, id: 'prj_another' };
  assert.throws(() => createBook(another, reload(state), origin), { status: 404 });
  const separate = createBook(another, {}, origin);
  assert.throws(() => separate.page(token), { status: 404 });
  assert.throws(() => separate.order(first.id), { status: 404 });
  first.status = 'paid';
  assert.equal(book.order(first.id).status, 'pending');
});

test('reject invalid fields and unsafe inputs while allowing valid object-property names', () => {
  const state = {};
  const book = createBook(project, state, origin, now);
  for (const customerId of ['constructor', 'toString', 'hasOwnProperty']) {
    book.reserve({ ...task, customerId });
    assert.equal(createBook(project, reload(state), origin, now).balance(customerId).free, 0);
  }
  const evil = JSON.parse('{"__proto__":{"free":2},"customerId":"reader","taskId":"x"}');
  for (const action of [
    () => book.reserve(evil),
    () => book.reserve(Object.create(task)),
    () => book.balance('__proto__'),
    () => book.checkout({ ...data, amount: 1 }, 'key'),
    () => book.listOrders({ limit: '101' }),
    () => book.listOrders({ limit: '0' }),
    () => createBook({ ...project, feeBps: -1 }, {}, origin),
    () => createBook({ ...project, offer: { ...defaults.offer, pack: 0 } }, {}, origin),
    () => createBook(project, {}, 'javascript:alert(1)'),
  ])
    assert.throws(action, { status: 400, code: 'invalid_request' });
  const restricted = createBook({ ...project, channels: ['creem'] }, state, origin, now);
  restricted.checkout(data, 'key');
  assert.throws(() => restricted.checkout({ ...data, channel: 'alipay' }, 'key'), {
    status: 409,
    code: 'idempotency_conflict',
  });
  assert.throws(() => restricted.checkout({ ...data, channel: 'alipay' }, 'new'), {
    status: 403,
    code: 'channel_disabled',
  });
});
