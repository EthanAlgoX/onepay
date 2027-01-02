// HTTP runs on loopback. Both the test product and the live-mode accounting
// records are fixtures. There is no provider transport behind these tests.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createAccounts } from './accounts.mjs';
import { createDirect } from './direct.mjs';
import { createFees } from './fees.mjs';
import { defaults, openLedger } from './ledger.mjs';
import { createPortal } from './portal.mjs';
import { createCloud } from './server.mjs';

const origin = 'https://merchant.example.test';
const ops = '/portal/ops';
const random = (size = 32) => randomBytes(size).toString('hex');
const product = {
  id: 'prod_example',
  object: 'product',
  status: 'active',
  mode: 'test',
  billing_type: 'onetime',
  currency: 'USD',
  price: defaults.offer.usd,
};
const directKey = /op_direct_[a-f0-9]{64}/;

async function fixture(t, { live = false, online = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'onepay-business-'));
  let time = Date.UTC(2026, 0, 1),
    server;
  const calls = [];
  const config = {
    origin,
    file: join(dir, 'ledger.sqlite'),
    now: () => time,
    apiKey: 'op_test_' + random(),
    adminKey: 'op_admin_' + random(),
    paymentEnvironment: live ? 'live' : 'test',
    vaultKey: live ? undefined : random(),
    registration: 'invite',
    allowDirectLive: live,
    merchants: [],
    directFetch: async (url, init) => {
      calls.push({ url, method: init.method });
      if (live || url !== 'https://test-api.creem.io/v1/products/' + product.id || init.method !== 'GET')
        throw Error('Unexpected provider request');
      return Response.json(product);
    },
  };
  const stop = async () => {
    if (!server?.listening) return;
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
  };
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  const ledger = openLedger(config);
  const { db } = ledger;
  const secrets = [config.apiKey, config.adminKey, config.vaultKey].filter(Boolean);
  async function register(accounts, name) {
    const password = random();
    const { user, token } = await accounts.register(name, password, '127.0.0.1');
    const { project, apiKey } = ledger.provision({ ...defaults, name });
    db.prepare('INSERT INTO owned_projects(project,developer,name) VALUES(?,?,?)').run(
      project.id,
      user.id,
      name,
    );
    secrets.push(password, token, apiKey);
    return {
      ...user,
      token,
      password,
      project: project.id,
      apiKey,
      path: '/portal/merchant/' + project.id,
    };
  }
  let owner, operator;
  try {
    createPortal(ledger, { origin, now: config.now });
    const accounts = createAccounts({ db, now: config.now });
    // Register the ordinary developer first, with a privileged-sounding name.
    owner = await register(accounts, 'operator');
    operator = await register(accounts, 'second-account');
    config.operatorId = operator.id;
    if (live || online) {
      createDirect(ledger, { origin, merchants: [], fetchImpl: config.directFetch });
      const fees = createFees(ledger, { now: config.now });
      for (const user of [owner, operator]) {
        const binding = {
          projectId: user.project,
          productId: 'prod_static',
          mode: live ? 'live' : 'test',
          webhookSecret: random(),
          key: 'op_direct_' + random(),
          apiKey: (live ? 'creem_live_' : 'creem_test_') + random(),
        };
        secrets.push(binding.webhookSecret, binding.apiKey, binding.key);
        config.merchants.push(binding);
        db.prepare(
          `INSERT INTO direct_orders
          (id,project,mode,product,customer,idem,amount,created,checkout,receipt,status)
          VALUES(?,?,?,?,?,?,?,?,?,?,'paid')`,
        ).run(
          'dir_' + random(16),
          user.project,
          binding.mode,
          binding.productId,
          'private-buyer',
          random(),
          499,
          time,
          'ch_' + random(),
          'ord_' + random(),
        );
        user.revision = fees.report(user.project, binding).revision;
      }
    }
  } finally {
    ledger.close();
  }

  async function restart(extra = {}) {
    await stop();
    server = createCloud({ ...config, ...extra });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }
  await restart();
  function rows(sql, ...args) {
    const database = new DatabaseSync(config.file, { readOnly: true });
    try {
      return database.prepare(sql).all(...args);
    } finally {
      database.close();
    }
  }
  async function request(user, path, expected, body, { source = origin, key } = {}) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      headers: {
        ...(user && { cookie: '__Host-onepay_session=' + user.token }),
        ...(body && source && { origin: source }),
        ...(key && { authorization: 'Bearer ' + key }),
      },
      body: body ? new URLSearchParams({ csrf: user?.csrf, ...body }) : undefined,
    });
    const text = await response.text();
    assert.equal(response.status, expected, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok(!secrets.some((value) => text.includes(value)), 'private data in ' + path);
    if (!path.endsWith('/rotate') || expected !== 200)
      assert.ok(!directKey.test(text), 'unexpected merchant key in ' + path);
    return text;
  }
  const submit = { password: owner.password, apiKey: 'creem_test_' + random(), productId: product.id };
  secrets.push(submit.apiKey);
  return {
    owner,
    operator,
    submit,
    request,
    rows,
    restart,
    stop,
    calls,
    config,
    secrets,
    expire: () => {
      time += 12 * 3600_000;
    },
  };
}

test('operator actions require the designated session, matching CSRF and same origin', async (t) => {
  const { owner, operator, request, config, rows, secrets } = await fixture(t);
  const issue = ops + '/invite';
  const form = { hours: '24' };
  await request(null, ops, 303, undefined, { key: config.adminKey });
  await request(null, issue, 401, { ...form, csrf: operator.csrf }, { key: config.adminKey });
  await request(owner, ops, 403);
  await request(owner, issue, 403, form);
  await request(operator, issue, 403, { ...form, csrf: owner.csrf });
  await request(operator, issue, 403, form, { source: null });
  await request(operator, issue, 403, form, { source: 'https://other.example.test' });
  await request(operator, issue, 400, { ...form, developer: operator.id });
  assert.equal(rows('SELECT * FROM developer_invites').length, 0);
  const result = await request(operator, issue, 200, form);
  const ticket = result.match(/op_invite_[A-Za-z0-9_-]{32}/)?.[0];
  assert.ok(ticket);
  secrets.push(ticket);
  await request(operator, ops, 200);
  const [{ id }] = rows('SELECT id FROM developer_invites');
  await request(owner, ops + '/revoke', 403, { id });
  await request(operator, ops + '/revoke', 303, { id });
  await request(operator, ops + '/revoke', 409, { id });
  assert.deepEqual(
    rows('SELECT actor,action FROM operator_log ORDER BY rowid').map((r) => [r.actor, r.action]),
    [
      [operator.id, 'invite'],
      [operator.id, 'revoke'],
    ],
  );
});

test('merchant review rejects stale requests and rotated credentials survive a restart', async (t) => {
  const { owner, operator, submit, request, config, secrets, calls, rows, restart, stop } =
    await fixture(t);
  const apply = owner.path + '/submit';
  const review = ops + '/review';
  const rotate = owner.path + '/rotate';
  const rotation = { password: owner.password, confirm: 'rotate' };
  const project = owner.project;
  const latest = () => rows('SELECT id,status,sealed FROM merchant_requests ORDER BY rowid DESC')[0];
  await request(operator, owner.path, 404);
  await request(owner, operator.path, 404);
  await request(operator, apply, 404, submit);
  await request(operator, operator.path + '/submit', 403, { ...submit, password: operator.password });
  await request(owner, apply, 403, { ...submit, csrf: operator.csrf });
  await request(owner, apply, 401, { ...submit, password: operator.password });
  await request(owner, apply, 400, { ...submit, apiKey: 'creem_live_' + random() });
  assert.equal(calls.length, 0);
  await request(owner, apply, 303, submit);
  const first = latest();
  assert.equal(first.status, 'pending');
  assert.equal(Buffer.from(first.sealed).includes(submit.apiKey), false);
  assert.ok((await request(operator, ops, 200)).includes(first.id));
  await request(owner, rotate, 409, rotation);
  const stale = { project, request: first.id, decision: 'approve' };
  await request(owner, review, 403, stale);
  await request(operator, review, 403, { ...stale, csrf: owner.csrf });
  await request(operator, review, 403, { ...stale, project: operator.project });
  await request(operator, review, 303, { ...stale, decision: 'reject' });
  assert.equal(latest().sealed, null);
  await request(owner, apply, 303, submit);
  const second = latest();
  assert.notEqual(second.id, first.id);
  await request(operator, review, 409, stale);
  assert.equal(latest().status, 'pending');
  const approval = { ...stale, request: second.id };
  await request(operator, review, 303, approval);
  await request(operator, review, 409, approval);
  assert.equal(latest().status, 'approved');
  assert.equal(calls.length, 2);

  const fees = (key, status) => request(null, '/v1/direct/fees', status, undefined, { key });
  await fees(owner.apiKey, 401);
  await fees(config.adminKey, 401);
  await request(operator, rotate, 404, rotation);
  await request(owner, rotate, 403, { password: owner.password });
  await request(owner, rotate, 401, { ...rotation, password: operator.password });
  async function issueKey() {
    const html = await request(owner, rotate, 200, rotation);
    const key = html.match(directKey)?.[0];
    assert.ok(key, 'missing one-time direct credential');
    secrets.push(key);
    await request(owner, owner.path, 200);
    await request(operator, ops, 200);
    return key;
  }
  const old = await issueKey();
  await fees(old, 200);
  await request(null, '/v1/project', 401, undefined, { key: old });
  const key = await issueKey();
  assert.notEqual(key, old);
  await fees(old, 401);
  await fees(key, 200);
  await stop();
  for (const vaultKey of [undefined, random()]) {
    assert.throws(() => createCloud({ ...config, vaultKey }), { code: 'merchant_config' });
  }
  assert.throws(() => createCloud({ ...config, operatorId: 'dev_' + random(16) }), /ONEPAY_OPERATOR_ID/);
  await restart();
  await fees(old, 401);
  await fees(key, 200);
  await request(owner, owner.path, 200);
  assert.deepEqual(
    rows('SELECT action FROM operator_log ORDER BY rowid').map((r) => r.action),
    ['reject', 'approve'],
  );
});

test('disabled setup, upstream failure and session expiry cannot leave a pending request', async (t) => {
  const { restart, config, expire, owner, request, submit, rows, calls } = await fixture(t);
  const apply = owner.path + '/submit';
  await restart({ vaultKey: undefined });
  await request(owner, apply, 403, submit);
  await assert.rejects(restart({ operatorId: undefined }), /ONEPAY_OPERATOR_ID/);
  assert.equal(calls.length, 0);
  await restart({
    directFetch: async () => {
      throw Error('upstream echoed ' + submit.apiKey);
    },
  });
  await request(owner, apply, 502, submit);
  await restart({
    directFetch: async (...args) => {
      const response = await config.directFetch(...args);
      expire();
      return response;
    },
  });
  await request(owner, apply, 401, submit);
  await request(owner, owner.path, 303);
  assert.equal(calls.length, 1);
  assert.equal(rows('SELECT id FROM merchant_requests').length, 0);
});

test('static live-mode receipts require an independent operator and matching invoice, never call the provider', async (t) => {
  const { owner, operator, request, config, rows, calls, secrets } = await fixture(t, { live: true });
  // A rejected restart must not erase the live process's active bindings.
  assert.throws(
    () => createCloud({ ...config, merchants: [] }),
    /Conflicting OnePay payment environment/,
  );
  assert.throws(() => createCloud({ ...config, operatorId: 'dev_' + random(16) }), /ONEPAY_OPERATOR_ID/);
  await request(null, '/v1/direct/fees', 200, undefined, { key: config.merchants[0].key });
  const issue = ops + '/issue';
  const collect = ops + '/collect';
  async function invoice(user) {
    const data = { project: user.project, revision: user.revision };
    await request(owner, issue, 403, data);
    await request(operator, issue, 409, { ...data, revision: random() });
    await request(operator, issue, 303, data);
    await request(operator, issue, 409, data);
    const [row] = rows('SELECT id,amount FROM fee_invoices WHERE project=?', user.project);
    assert.equal(row.amount, 5);
    return row.id;
  }
  const bill = await invoice(owner);
  const ownBill = await invoice(operator);
  const reference = 'wire-' + random(8);
  secrets.push(reference);
  const record = {
    project: owner.project,
    bill,
    confirm: 'received',
    password: operator.password,
    reference,
  };
  await request(owner, owner.path + '/pay', 403, { bill, confirm: 'simulate' });
  await request(operator, owner.path + '/' + bill + '.csv', 404);
  await request(owner, owner.path + '/' + ownBill + '.csv', 404);
  await request(owner, collect, 403, { ...record, password: owner.password });
  await request(operator, collect, 403, { ...record, project: operator.project, bill: ownBill });
  await request(operator, collect, 404, { ...record, bill: ownBill });
  await request(operator, collect, 403, { ...record, confirm: 'simulate' });
  await request(operator, collect, 403, { ...record, csrf: owner.csrf });
  await request(operator, collect, 401, { ...record, password: owner.password });
  await request(operator, collect, 400, { ...record, reference: '' });
  assert.equal(rows('SELECT id FROM fee_invoices WHERE paid IS NOT NULL').length, 0);
  await request(operator, collect, 303, record);
  await request(operator, collect, 303, record);
  await request(operator, collect, 409, { ...record, reference: 'wire-' + random(8) });
  const paid = rows('SELECT id, reference_hash FROM fee_invoices WHERE paid IS NOT NULL');
  assert.deepEqual(
    paid.map((r) => r.id),
    [bill],
  );
  assert.match(paid[0].reference_hash, /^[a-f0-9]{64}$/);
  assert.equal(
    rows("SELECT * FROM operator_log WHERE action='collect' AND actor=? AND target=?", operator.id, bill)
      .length,
    1,
  );
  secrets.push('private-buyer');
  const csv = await request(owner, owner.path + '/' + bill + '.csv', 200);
  assert.ok(csv.includes(bill) && csv.includes(',live,USD,'));
  const report = await request(null, '/v1/direct/fees', 200, undefined, {
    key: config.merchants[0].key,
  });
  assert.equal(JSON.parse(report).data.invoices[0].status, 'paid');
  await request(operator, ops, 200);
  await request(owner, owner.path, 200);
  assert.deepEqual(calls, []);
});

test('test fee checkout is owner-only, rejects simulated payment and isolates the operator store', async (t) => {
  const { config, owner, operator, request, restart, rows, secrets } = await fixture(t, {
    online: true,
  });
  const feeTest = { apiKey: 'creem_test_' + random(), products: [{ amount: 5, productId: 'prod_fee' }] };
  const paymentURL = 'https://creem.io/test/checkout/prod_fee/ch_one';
  let count = 0;
  const feeFetch = async (url, opts) => {
    assert.ok(opts.headers['x-api-key'] === feeTest.apiKey);
    if (url === 'https://test-api.creem.io/v1/products/prod_fee')
      return Response.json({ ...product, id: 'prod_fee', price: 5 });
    assert.equal(url, 'https://test-api.creem.io/v1/checkouts');
    assert.equal(opts.method, 'POST');
    count++;
    return Response.json({
      object: 'checkout',
      mode: 'test',
      status: 'pending',
      id: 'ch_one',
      product: 'prod_fee',
      request_id: JSON.parse(opts.body).request_id,
      checkout_url: paymentURL,
    });
  };
  secrets.push(feeTest.apiKey);
  assert.throws(
    () => createCloud({ ...config, feeTest: { ...feeTest, apiKey: config.merchants[0].apiKey } }),
    /distinct/,
  );
  assert.throws(
    () => createCloud({ ...config, feeTest, billing: { apiKey: feeTest.apiKey } }),
    /dedicated/,
  );
  await restart({ feeTest, feeFetch });
  await request(operator, ops + '/issue', 303, { project: owner.project, revision: owner.revision });
  const bill = rows('SELECT id FROM fee_invoices WHERE project=?', owner.project)[0].id;
  const body = { bill, confirm: 'test' };
  await request(operator, owner.path + '/checkout', 404, body);
  await request(operator, operator.path + '/checkout', 404, body);
  await request(owner, owner.path + '/checkout', 403, { ...body, csrf: operator.csrf });
  await request(owner, owner.path + '/checkout', 403, { bill });
  await request(owner, owner.path + '/pay', 403, { bill, confirm: 'simulate' });
  assert.equal(count, 0);
  await request(owner, owner.path + '/checkout', 303, body);
  await request(owner, owner.path + '/checkout', 303, body);
  assert.equal(count, 1);
  assert.ok((await request(owner, owner.path, 200)).includes(paymentURL));
  secrets.push(paymentURL);
  await request(operator, ops, 200);
  await request(null, '/v1/direct/fees', 200, undefined, { key: config.merchants[0].key });
  await restart();
  await request(owner, owner.path, 200);
  await request(owner, owner.path + '/pay', 403, { bill, confirm: 'simulate' });
  await request(owner, owner.path + '/sync', 403, { bill });
  assert.equal(rows('SELECT paid FROM fee_invoices WHERE id=?', bill)[0].paid, null);
});

test('test fee credentials cannot be resubmitted as merchant credentials', async (t) => {
  const { owner, request, restart, submit, secrets, calls } = await fixture(t);
  const feeTest = {
    apiKey: 'creem_test_' + random(),
    products: [{ amount: 499, productId: 'prod_fee' }],
  };
  secrets.push(feeTest.apiKey);
  await restart({ feeTest });
  await request(owner, owner.path + '/submit', 409, { ...submit, apiKey: feeTest.apiKey });
  assert.equal(calls.length, 0);
});
