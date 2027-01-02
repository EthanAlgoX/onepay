import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { settings, relayOnce } from '../bin/webhook-relay.mjs';
import { verifyWebhook } from '../packages/sdk/webhook.js';
import { acknowledge, claim, enqueue } from '../cloud/edge/events.mjs';

const hex = (n) => randomBytes(n).toString('hex');
const env = {
  ONEPAY_WEBHOOK_TOKEN: 'op_hook_' + hex(16) + '_' + hex(32),
  ONEPAY_WEBHOOK_SOURCE: 'https://source.example.test',
  ONEPAY_WEBHOOK_SECRET: 'whsec_' + hex(32),
  ONEPAY_WEBHOOK_URL: 'https://receiver.example.test/events',
};
const config = settings(env);
const { secret, projectId } = config;

function fixture() {
  const state = { projectId, webhooks: { events: [], active: true, dropped: 0 } };
  enqueue(state, 'order.paid', { amount: 499 }, 0);
  return state;
}
test('only test events are leased by demo mode, even behind unprocessed orders', () => {
  const state = fixture(),
    queue = state.webhooks;
  assert.equal(claim(queue, 1, true).event, null);
  enqueue(state, 'webhook.test', {}, 2);
  const demo = claim(queue, 3, true);
  assert.equal(demo.event.type, 'webhook.test');
  assert.equal(queue.events[0].attempts, 0);
  assert.equal(claim(queue, 4, true).event, null);
  assert.equal(claim(queue, 4).event.type, 'order.paid');
});
test('leases expire and failed attempts back off before a final failure', () => {
  const q = fixture().webhooks;
  const first = claim(q, 0);
  assert.equal(claim(q, 29999).event, null);
  assert.equal(claim(q, 30000).waitMs, 5000);
  let now = 35000;
  for (const delay of [30000, 120000, 900000, 0]) {
    const next = claim(q, now);
    assert.equal(next.event.id, first.event.id);
    assert.equal(
      acknowledge(q, { eventId: first.event.id, lease: first.lease, statusCode: 200 }, now),
      null,
    );
    const result = acknowledge(q, { eventId: next.event.id, lease: next.lease, statusCode: 503 }, now);
    assert.equal(result.status, delay ? 'queued' : 'failed');
    if (delay) assert.equal(claim(q, now + delay - 1).event, null);
    now += delay;
  }
  assert.equal(q.events[0].attempts, 5);
  assert.equal(claim(q, now + 1).event, null);
});
test('the 50-event outbox reports gaps, preserves pending events and reuses delivered slots', () => {
  const state = fixture(),
    q = state.webhooks;
  for (let i = 1; i < 50; i++) assert.equal(enqueue(state, 'order.paid', {}, i), true);
  const next = claim(q, 50);
  assert.equal(enqueue(state, 'order.paid', {}, 51), false);
  assert.equal(q.dropped, 1);
  assert.equal(q.events[0].event.id, next.event.id);
  acknowledge(q, { eventId: next.event.id, lease: next.lease, statusCode: 200 }, 52);
  assert.equal(enqueue(state, 'order.refunded', {}, 53), true);
  assert.equal(q.events.length, 50);
  assert.equal(q.events.at(-1).event.type, 'order.refunded');
});
test('receiver verifies exact bytes, test mode, timestamp and expected project before returning data', () => {
  const data = fixture().webhooks.events[0].event;
  const sign = (event, time = Math.floor(Date.now() / 1000)) => {
    const body = Buffer.from(JSON.stringify(event));
    const timestamp = String(time);
    const signature =
      'v1=' +
      createHmac('sha256', secret)
        .update(timestamp + '.')
        .update(body)
        .digest('hex');
    return { timestamp, signature, body, secret, projectId };
  };
  const valid = sign(data);
  assert.deepEqual(verifyWebhook(valid), data);
  for (const patch of [
    { signature: null },
    { signature: 'v1=1234' },
    { timestamp: null },
    { projectId: 'prj_' + hex(16) },
    { secret: 'whsec_' + hex(32) },
    { body: Buffer.concat([valid.body, Buffer.from(' ')]) },
    sign({ ...data, mode: 'live' }),
    sign(data, Number(valid.timestamp) - 301),
    sign(data, Number(valid.timestamp) + 301),
  ])
    assert.equal(verifyWebhook({ ...valid, ...patch }), null);
});
test('relay uses a separate signing key, refuses redirects and only returns status codes', async () => {
  for (const code of [204, 307, 503, 0]) {
    const queue = fixture().webhooks;
    let sent = 0,
      acked = 0;
    const transport = async (url, init) => {
      if (url === config.target) {
        sent++;
        assert.equal(init.redirect, 'manual');
        assert.ok(!JSON.stringify(init.headers).includes(config.token));
        assert.ok(!JSON.stringify(init.headers).includes(secret));
        assert.equal(
          verifyWebhook({
            body: init.body,
            timestamp: init.headers['X-OnePay-Timestamp'],
            signature: init.headers['X-OnePay-Signature'],
            secret,
            projectId,
          }).type,
          'order.paid',
        );
        if (!code) throw Error('receiver failure');
        return new Response(null, { status: code, headers: { location: config.source } });
      }
      assert.equal(init.headers.Authorization, 'Bearer ' + config.token);
      assert.equal(init.redirect, 'error');
      if (url === config.source + '/v1/webhooks/claim') return Response.json({ data: claim(queue, 0) });
      assert.equal(url, config.source + '/v1/webhooks/result');
      acked++;
      const report = JSON.parse(init.body);
      assert.deepEqual(Object.keys(report).sort(), ['eventId', 'lease', 'statusCode']);
      return Response.json({ data: acknowledge(queue, report, 1) });
    };
    const result = await relayOnce(config, transport);
    assert.equal(sent, 1);
    assert.equal(acked, 1);
    assert.equal(result.statusCode, code);
    assert.equal(result.status, code === 204 ? 'delivered' : 'queued');
  }
});
test('relay rejects insecure remote or credential-bearing endpoints and malformed settings', () => {
  for (const value of [
    'http://public.example',
    'ftp://localhost',
    'https://bad:user@site.test',
    'https://site.test/?foo',
    'https://site.test/#value',
  ]) {
    assert.throws(() => settings({ ...env, ONEPAY_WEBHOOK_URL: value }));
    assert.throws(() => settings({ ...env, ONEPAY_WEBHOOK_SOURCE: value }));
  }
  assert.throws(() => settings({ ...env, ONEPAY_WEBHOOK_TOKEN: config.secret }));
  assert.throws(() => settings({ ...env, ONEPAY_WEBHOOK_SECRET: config.token }));
  assert.ok(settings({ ...env, ONEPAY_WEBHOOK_URL: 'http://127.0.0.1:5174/callback' }));
});
