import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { createCloud } from '../cloud/server.mjs';

const origin = 'https://billing.example.test';
const offer = {
  name: 'Writer demo',
  prompt: '每人终身免费 2 次，每包 30 次，国内支付宝 29.90 元，海外 Creem 6.99 美元。',
};
const random = () => randomBytes(24).toString('hex');
const keyPattern = /op_test_[a-f0-9]{64}/;

async function fixture(t, registration = true) {
  const apiKey = 'op_test_' + randomBytes(32).toString('hex');
  const server = createCloud({ file: ':memory:', apiKey, origin, registration });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const local = 'http://127.0.0.1:' + server.address().port;
  // Only the Origin header and public checkout URLs use the fictional HTTPS host.
  async function request(path, { cookie, body, source = origin, key } = {}) {
    const response = await fetch(local + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      headers: {
        ...(cookie && { Cookie: cookie }),
        ...(body && source && { Origin: source }),
        ...(key && { Authorization: 'Bearer ' + key }),
      },
      body: body ? new URLSearchParams(body) : undefined,
    });
    const text = await response.text();
    assert.ok(!text.includes(apiKey), 'portal leaked the default project key');
    return { status: response.status, headers: response.headers, text };
  }
  async function signIn(username, password = random(), path = '/portal/signup') {
    const auth = await request(path, { body: { username, password } });
    assert.equal(auth.status, 303);
    assert.equal(auth.headers.get('location'), '/portal');
    const header = auth.headers.get('set-cookie') ?? '';
    for (const flag of [/;\s*Secure\b/i, /;\s*HttpOnly\b/i, /;\s*SameSite=(Strict|Lax)\b/i])
      assert.ok(flag.test(header), 'expected a protected session cookie');
    const cookie = header.split(';')[0];
    const get = (url) => request(url, { cookie });
    const home = await get('/portal');
    assert.equal(home.status, 200);
    const csrf = home.text.match(/name="csrf"\s+value="([^"]+)"/)?.[1];
    assert.ok(csrf);
    assert.ok(!home.text.includes(password));
    assert.ok(!keyPattern.test(home.text));
    const post = (url, body = {}, source) => request(url, { body: { csrf, ...body }, cookie, source });
    return { password, get, post, csrf, cookie };
  }
  async function create(owner) {
    const response = await owner.post('/portal/projects', offer);
    const key = issuedKey(response);
    assert.ok(response.text.includes(offer.name));
    const result = await request('/v1/project', { key });
    assert.equal(result.status, 200);
    const { data } = JSON.parse(result.text);
    assert.deepEqual(data.offer, { free: 2, pack: 30, cny: 2990, usd: 699 });
    assert.equal(data.name, offer.name);
    return { id: data.id, path: '/portal/projects/' + data.id, key };
  }
  return { request, signIn, create };
}

function issuedKey(response) {
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const key = response.text.match(/ONEPAY_CLOUD_KEY=(op_test_[a-f0-9]{64})/)?.[1];
  assert.ok(key, 'expected one-time project key in server configuration');
  return key;
}

test('disabled registration refuses direct signups without creating a session', async (t) => {
  const { request } = await fixture(t, false);
  const body = { username: 'closed_signup', password: random() };
  const signup = await request('/portal/signup', { body });
  assert.equal(signup.status, 403);
  assert.equal(signup.headers.get('set-cookie'), null);
  assert.equal((await request('/portal/login', { body })).status, 401);
});

test('portal registration, origin checks, authenticated login and logout revocation', async (t) => {
  const { request, signIn } = await fixture(t);
  const username = 'portal_user';
  const password = random();
  for (const path of ['/portal/signup', '/portal/login']) {
    const page = await request(path);
    assert.equal(page.status, 200);
    assert.ok(page.text.includes('name="username"') && page.text.includes('name="password"'));
    for (const source of [null, 'https://other.example.test']) {
      const res = await request(path, { body: { username, password }, source });
      assert.equal(res.status, 403);
    }
  }
  const owner = await signIn(username, password);
  for (const csrf of ['', 'wrong']) {
    assert.equal((await owner.post('/portal/logout', { csrf })).status, 403);
  }
  assert.equal((await owner.get('/portal')).status, 200);
  const logout = await owner.post('/portal/logout');
  assert.equal(logout.status, 303);
  const stale = await owner.get('/portal');
  assert.equal(stale.status, 303);
  assert.equal(stale.headers.get('location'), '/portal/login');
  assert.ok(!stale.text.includes(owner.csrf));
  assert.equal((await owner.post('/portal/projects', offer)).status, 401);
  const wrong = await request('/portal/login', { body: { username, password: random() } });
  assert.equal(wrong.status, 401);
  const again = await signIn(username.toUpperCase(), password, '/portal/login');
  assert.ok(again.cookie !== owner.cookie && again.csrf !== owner.csrf);
  assert.equal((await again.post('/portal/logout', { csrf: owner.csrf })).status, 403);
});

test('portal project quota, cross-account isolation, password checks, key rotation and pause', async (t) => {
  const { request, signIn, create } = await fixture(t);
  const owner = await signIn('owner');
  const other = await signIn('other');
  assert.equal((await owner.post('/portal/projects', { ...offer, csrf: other.csrf })).status, 403);
  assert.equal((await owner.post('/portal/projects', offer, 'https://other.example.test')).status, 403);
  const { id, path, key } = await create(owner);
  const details = '/portal?project=' + id;
  assert.equal((await owner.post('/portal/projects', { ...offer, name: 'Extra project' })).status, 403);
  assert.equal((await other.get(details)).status, 404);
  assert.equal((await other.get(path + '/export.csv')).status, 404);
  assert.equal((await other.post(path + '/demo', { channel: 'creem' })).status, 404);
  assert.equal((await other.post(path + '/status', { enabled: false })).status, 404);
  assert.equal((await other.post(path + '/rotate', { password: other.password })).status, 404);
  assert.ok(!(await other.get('/portal')).text.includes(id));
  const view = await owner.get(details);
  assert.equal(view.status, 200);
  assert.ok(!keyPattern.test(view.text));
  const invalid = await owner.post(path + '/rotate', { password: random() });
  assert.equal(invalid.status, 401);
  assert.ok(!keyPattern.test(invalid.text));
  assert.equal((await request('/v1/project', { key })).status, 200);
  const rotated = await owner.post(path + '/rotate', { password: owner.password });
  const replacement = issuedKey(rotated);
  assert.ok(replacement !== key && !rotated.text.includes(owner.password));
  assert.equal((await request('/v1/project', { key })).status, 401);
  assert.ok(!keyPattern.test((await owner.get(details)).text));
  for (const enabled of [false, true]) {
    const status = await owner.post(path + '/status', { enabled });
    assert.equal(status.status, 303);
    const project = await request('/v1/project', { key: replacement });
    assert.equal(project.status, 200);
    assert.equal(JSON.parse(project.text).data.enabled, enabled);
  }
});

test('portal demo receipts, API and CSV agree on both simulated channels', async (t) => {
  const { request, signIn, create } = await fixture(t);
  const owner = await signIn('demo_user');
  const { path, key } = await create(owner);
  for (const channel of ['alipay', 'creem']) {
    const demo = await owner.post(path + '/demo', { channel });
    assert.equal(demo.status, 303);
    const checkout = new URL(demo.headers.get('location'), origin);
    assert.equal(checkout.origin, origin);
    assert.ok(checkout.pathname.startsWith('/checkout/'));
    const page = await request(checkout.pathname);
    assert.equal(page.status, 200);
    const nonce = page.text.match(/name="nonce" value="([^"]+)"/)?.[1];
    assert.ok(nonce);
    const paid = await request(checkout.pathname, { body: { nonce, action: 'pay' } });
    assert.equal(paid.status, 303);
  }
  const result = await request('/v1/orders', { key });
  assert.equal(result.status, 200);
  const { items } = JSON.parse(result.text).data;
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((o) => o.channel).sort(), ['alipay', 'creem']);
  const csv = await owner.get(path + '/export.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/i);
  assert.ok(!keyPattern.test(csv.text) && !csv.text.includes('/checkout/'));
  for (const order of items) {
    assert.equal(order.status, 'paid');
    assert.equal(order.amount, order.channel === 'alipay' ? 2990 : 699);
    assert.equal(order.remaining, 30);
    assert.ok(csv.text.includes(order.id));
    assert.equal(order.fee, order.channel === 'alipay' ? 30 : 7);
    assert.equal(order.net, order.amount - order.fee);
  }
});

test('only project owner can close a statement and download its lines', async (t) => {
  const { request, signIn, create } = await fixture(t);
  const user = await signIn('creator'),
    other = await signIn('other');
  const { path, key } = await create(user);
  const checkout = (await user.post(path + '/demo', { channel: 'alipay' })).headers.get('location');
  const nonce = (await request(checkout)).text.match(/name="nonce" value="([^"]+)"/)?.[1];
  assert.equal((await request(checkout, { body: { action: 'pay', nonce } })).status, 303);
  const revision = (await user.get('/portal')).text.match(/name="revision" value="([0-9a-f]+)"/)?.[1];
  assert.ok(revision);
  const url = path + '/settlements';
  assert.equal((await other.post(url, { revision })).status, 404);
  assert.equal((await user.post(url, { revision }, 'https://elsewhere.example')).status, 403);
  assert.equal((await user.post(url, { revision })).status, 303);
  assert.equal((await user.post(url, { revision })).status, 409);
  const report = JSON.parse((await request('/v1/settlements', { key })).text).data;
  assert.equal(report.batches.length, 1);
  assert.ok(!report.revision);
  const csv = url + '/' + report.batches[0].id + '.csv';
  assert.equal((await other.get(csv)).status, 404);
  const lines = await user.get(csv);
  assert.ok(lines.text.includes('sale,CNY,2990,30,2960'));
  assert.ok(!lines.text.includes(key) && !lines.text.includes('demo-buyer'));
});
