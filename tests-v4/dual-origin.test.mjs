import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { publicApi } from '../cloud/edge/platform.mjs';
import { parsePrompt } from '../lib/prompt.ts';
import { OnePay } from '../packages/sdk/index.js';

const original = 'https://original.example.test';
const custom = 'https://custom.example.test';
const projects = '/console/projects';

// Both hosts dispatch to the same Worker and database, without a network listener.
function worker(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec('PRAGMA foreign_keys=ON');
  for (const schema of ['schema', 'email-schema', 'plan-schema', 'commercial-schema']) {
    sql.exec(readFileSync(new URL('../cloud/edge/' + schema + '.sql', import.meta.url), 'utf8'));
  }
  const prepare = (statement, args = []) => ({
    bind: (...params) => prepare(statement, params),
    first: () => sql.prepare(statement).get(...args) ?? null,
    all: () => ({ results: sql.prepare(statement).all(...args) }),
    run: () => ({ meta: sql.prepare(statement).run(...args) }),
  });
  const db = {
    prepare,
    batch(ops) {
      sql.exec('BEGIN');
      try {
        const results = ops.map((op) => op.run());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return (url, init) => {
    assert.ok([original, custom].includes(new URL(url).origin));
    return publicApi(new Request(url, init), db, undefined, parsePrompt, (s) => s);
  };
}

test('two HTTPS origins share projects and orders, while sessions and writes stay separate', async (t) => {
  const dispatch = worker(t);
  const credentials = { email: 'merchant@example.test', password: randomBytes(24).toString('hex') };
  async function merchant(host, path, cookie = '', body, status = 200, origin = host) {
    const response = await dispatch(host + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, ...(body && { origin, 'content-type': 'application/json' }) },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status, path);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) {
      assert.match(setCookie, /^__Host-onepay-merchant=/);
      assert.doesNotMatch(setCookie, /;\s*domain=/i);
      for (const attr of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict'])
        assert.ok(setCookie.includes(attr));
    }
    return { ...(await response.json()), cookie: setCookie?.split(';')[0] };
  }

  const signup = await merchant(original, '/account/signup', '', credentials);
  const {
    data: { project, apiKey },
  } = await merchant(original, projects, signup.cookie, {
    name: 'CopyLab',
    prompt: '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  });
  await merchant(custom, projects, '', undefined, 401);
  const login = await merchant(custom, '/account/login', '', credentials);
  assert.equal(signup.data.userId, login.data.userId);
  assert.ok(signup.cookie && login.cookie && signup.cookie !== login.cookie);
  assert.deepEqual((await merchant(custom, projects, login.cookie)).data.projects, [project]);

  const sdk = (baseUrl) => new OnePay({ baseUrl, apiKey, fetch: dispatch });
  const oldClient = sdk(original),
    newClient = sdk(custom);
  const detail = projects + '/' + project.id;
  for (const channel of ['alipay', 'creem']) {
    const customerId = 'buyer-' + channel;
    await oldClient.commit((await oldClient.reserve({ customerId, taskId: 'trial-' + channel })).id);
    const input = { customerId, channel, idempotencyKey: 'buy-' + channel };
    const order = await oldClient.createCheckout(input);
    const retry = await newClient.createCheckout(input);
    const path = new URL(order.checkoutUrl).pathname;
    assert.equal(retry.id, order.id);
    assert.equal(order.checkoutUrl, original + path);
    assert.equal(retry.checkoutUrl, custom + path);

    const page = await dispatch(retry.checkoutUrl);
    assert.equal(page.status, 200);
    const nonce = (await page.text()).match(/name="nonce" value="([^"]+)"/)?.[1];
    assert.ok(nonce);
    const pay = (origin) =>
      dispatch(retry.checkoutUrl, {
        method: 'POST',
        headers: { origin },
        body: new URLSearchParams({ nonce, action: 'pay' }),
      });
    assert.equal((await pay(original)).status, 403);
    assert.equal((await oldClient.getOrder(order.id)).status, 'pending');
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await pay(custom);
      assert.equal(response.status, 303);
      assert.equal(response.headers.get('location'), path);
    }
    assert.equal((await oldClient.balance(customerId)).available, 20);
    const refund = { id: order.id };
    await merchant(original, detail + '/refund', signup.cookie, refund, 403, custom);
    assert.equal((await newClient.getOrder(order.id)).status, 'paid');
    await merchant(original, detail + '/refund', signup.cookie, refund);
    await merchant(custom, detail + '/refund', login.cookie, refund);
    assert.equal((await pay(custom)).status, 303);
    assert.equal((await newClient.getOrder(order.id)).status, 'refunded');
    assert.equal((await oldClient.balance(customerId)).available, 0);
  }
  await merchant(original, '/account/logout', signup.cookie, {});
  await merchant(original, projects, signup.cookie, undefined, 401);
  const { data } = await merchant(custom, detail, login.cookie);
  assert.deepEqual(
    data.orders.map((o) => o.status),
    ['refunded', 'refunded'],
  );
});
