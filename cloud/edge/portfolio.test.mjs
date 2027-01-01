import assert from 'node:assert/strict';
import test from 'node:test';
import { createBook } from './book.mjs';
import { compareProjects, feeFilters, portfolio, portfolioCSV } from './portfolio.mjs';

function ledger(id = 'a') {
  const project = {
    id: 'prj_' + id.repeat(32),
    name: 'Sample',
    enabled: true,
    mode: 'test',
    channels: ['creem', 'alipay', 'wechat'],
    feeBps: 100,
    offer: { free: 0, pack: 20, cny: 1990, usd: 499 },
  };
  const book = createBook(project, {}, 'https://onepay.example.test');
  const pay = (channel) => {
    const order = book.checkout({ customerId: 'buyer', channel }, crypto.randomUUID());
    const { token, nonce } = book.page(new URL(order.checkoutUrl).pathname.split('/').pop());
    return book.page(token, 'pay', nonce).order.id;
  };
  const collect = (currency) => book.collect({ currency, batchId: book.fees().batchId, confirm: true });
  const read = () => ({
    ...project,
    blocked: false,
    store: null,
    merchantId: 'm_' + '1'.repeat(16),
    statement: {
      revision: book.unposted().length ? 'internal-revision' : null,
      pending: book.report().pending,
    },
    fees: book.fees(),
  });
  return { pay, read, collect, close: book.closeStatement, refund: book.refund };
}

test('projects with no bill, net-zero movements and settled bills are distinct', () => {
  const app = ledger();
  assert.ok(feeFilters.idle(app.read()));
  assert.ok(!feeFilters.settled(app.read()));
  app.refund(app.pay('creem'));
  assert.ok(feeFilters.unposted(app.read()));
  assert.ok(!feeFilters.idle(app.read()));
  assert.equal(portfolio([app.read()]).toBill, 1);
  assert.equal(portfolio([app.read()]).totals.USD.unposted, 0);
  app.close();
  assert.ok(feeFilters.settled(app.read()));
  assert.ok(!feeFilters.ready(app.read()));
  assert.equal(portfolio([]).toCollect, 0);
});

test('unposted refunds block both currencies without reducing booked amounts prematurely', () => {
  const app = ledger();
  const id = app.pay('wechat');
  app.pay('creem');
  app.close();
  assert.equal(portfolio([app.read()]).toCollect, 1);
  app.refund(id);
  const snapshot = app.read();
  assert.ok(feeFilters.due(snapshot));
  assert.ok(!feeFilters.ready(snapshot));
  assert.throws(() => app.collect('USD'), { code: 'fees_changed' });
  assert.deepEqual(portfolio([snapshot]), {
    toBill: 1,
    toCollect: 0,
    toReview: 0,
    totals: {
      CNY: { unposted: -20, due: 20, ready: 0, credit: 0, collected: 0 },
      USD: { unposted: 0, due: 5, ready: 0, credit: 0, collected: 0 },
    },
  });
  app.close();
  assert.equal(portfolio([app.read()]).totals.USD.ready, 5);
  app.collect('USD');
  assert.ok(feeFilters.settled(app.read()));
});

test('credits never offset another project or currency, even for the same merchant', () => {
  const first = ledger('a'),
    second = ledger('b');
  const id = first.pay('alipay');
  first.close();
  first.collect('CNY');
  first.refund(id);
  first.pay('creem');
  first.close();
  second.pay('wechat');
  second.pay('alipay');
  second.close();
  const projects = [first.read(), second.read()];
  const before = structuredClone(projects);
  assert.ok(feeFilters.credit(projects[0]) && feeFilters.ready(projects[0]));
  assert.equal(portfolio(projects.filter(feeFilters.credit)).totals.CNY.due, 0);
  assert.deepEqual(portfolio(projects), {
    toBill: 0,
    toCollect: 2,
    toReview: 0,
    totals: {
      CNY: { unposted: 0, due: 40, ready: 40, credit: 20, collected: 20 },
      USD: { unposted: 0, due: 5, ready: 5, credit: 0, collected: 0 },
    },
  });
  assert.deepEqual(projects, before);
});

test('priority puts reconciliation before collection and review, currency sorting keeps stable ties', () => {
  const first = ledger('a'),
    second = ledger('b'),
    third = ledger('c');
  first.pay('alipay');
  first.close();
  second.pay('creem');
  second.close();
  third.pay('wechat');
  const projects = [
    { ...ledger('d').read(), store: { status: 'pending' } },
    first.read(),
    third.read(),
    second.read(),
    ledger('e').read(),
  ];
  assert.equal(portfolio(projects).toReview, 1);
  const order = (mode) =>
    projects
      .slice()
      .sort((a, b) => compareProjects(a, b, mode))
      .map((p) => p.id.at(-1))
      .join('');
  assert.equal(order('priority'), 'cabde');
  assert.equal(order('CNY'), 'adcbe');
  assert.equal(order('USD'), 'bdace');
  assert.equal(order('original'), 'dacbe');
});

test('CSV follows the selected rows, separates signed pending fees and skips all free text', () => {
  const first = ledger('a'),
    second = ledger('b');
  const id = first.pay('creem');
  first.close();
  first.refund(id);
  const projects = [
    { ...first.read(), name: '=FORMULA()', store: { status: 'approved', storeLabel: 'private' } },
    second.read(),
  ];
  const csv = portfolioCSV(projects.filter(feeFilters.unposted));
  const [head, cny, usd, empty] = csv.split('\r\n');
  assert.match(head, /hasUnposted,collectibleCents$/);
  assert.ok(cny.endsWith(',approved,CNY,0,0,0,0,0,true,0'));
  assert.ok(usd.endsWith(',approved,USD,-5,5,0,5,0,true,0'));
  assert.equal(empty, '');
  assert.equal(csv.split('\r\n').length, 4);
  assert.doesNotMatch(csv, /FORMULA|private|internal-revision|Sample/);
  assert.ok(!csv.includes(projects[1].id));
  first.close();
  first.pay('wechat');
  first.close();
  assert.match(portfolioCSV([first.read()]), /,CNY,0,20,0,20,0,false,20\r\n/);
});

test('invalid identifiers, status labels and amounts cannot add cells or formulas to CSV', () => {
  const row = ledger().read();
  for (const change of [
    { id: '=1+1' },
    { merchantId: 'm_bad,' },
    { store: { status: 'approved,more' } },
    { blocked: 'no' },
  ])
    assert.throws(() => portfolioCSV([{ ...row, ...change }]), /Invalid operator project/);
  for (const amount of ['0,1', 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    row.statement.pending.CNY.fee = amount;
    assert.throws(() => portfolioCSV([row]), /Invalid fee amount/);
  }
});
