import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createCloud } from '../../../cloud/server.mjs';

test('MCP → SDK → cloud: trial, 402, simulated browser checkout, retry and receipt', async (t) => {
  const origin = 'https://api.example.test';
  const apiKey = 'op_test_' + randomBytes(32).toString('hex');
  const server = createCloud({ origin, apiKey, file: ':memory:' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const local = 'http://127.0.0.1:' + server.address().port;
  const client = new Client({ name: 'onepay-bridge-test', version: '0.4.0' });
  t.after(async () => {
    await client.close();
    server.close();
    server.closeAllConnections();
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../index.js', import.meta.url))],
      env: {
        ONEPAY_API_KEY: apiKey,
        ONEPAY_BASE_URL: local,
        ONEPAY_MCP_ALLOW_WRITES: '1',
      },
    }),
  );
  const { tools } = await client.listTools();
  assert.equal(tools.length, 12);
  async function call(name, args, expectedError = false) {
    const reply = await client.callTool({ name: 'onepay_' + name, arguments: args });
    assert.equal(Boolean(reply.isError), expectedError, name);
    assert.equal(JSON.stringify(reply).includes(apiKey), false);
    assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
    return reply.structuredContent;
  }

  // The self-hosted SQLite API does not expose the optional Sites meter.
  assert.equal((await call('api_meter', {}, true)).error.status, 404);
  for (const channel of ['creem', 'alipay']) {
    const customerId = 'buyer-' + channel;
    const balance = () => call('balance', { customerId });
    assert.equal((await balance()).available, 1);
    const trial = await call('reserve', { customerId, taskId: 'trial' });
    assert.equal(trial.source, 'free');
    assert.equal((await balance()).reserved, 1);
    assert.equal((await call('commit', { reservationId: trial.id })).status, 'committed');
    const task = { customerId, taskId: 'rewrite-2' };
    const { error } = await call('reserve', task, true);
    assert.equal(error.status, 402);
    assert.equal(error.code, 'insufficient_credits');

    const currency = channel === 'creem' ? 'USD' : 'CNY';
    const suggestion = await call('select_channel', { currency });
    assert.equal(suggestion.status, 'selected');
    assert.equal(suggestion.channel, channel);
    assert.deepEqual((await call('list_orders', { customerId })).items, []);

    const intent = { customerId, channel: suggestion.channel, idempotencyKey: 'intent-' + channel };
    const order = await call('create_checkout', intent);
    assert.equal(order.status, 'pending');
    assert.equal(order.amount, suggestion.amount);
    assert.equal(order.currency, suggestion.currency);
    assert.equal((await call('create_checkout', intent)).id, order.id);
    assert.equal((await balance()).available, 0);

    // Only the simulated buyer submits the HTML form. Do not follow any URL off loopback.
    const url = new URL(order.checkoutUrl);
    assert.equal(url.origin, origin);
    assert.ok(url.pathname.startsWith('/checkout/'));
    const target = local + url.pathname;
    const page = await fetch(target, { redirect: 'error' });
    assert.equal(page.status, 200);
    const nonce = (await page.text()).match(/name="nonce" value="([^"]+)"/)?.[1];
    assert.ok(nonce);
    const paid = await fetch(target, {
      method: 'POST',
      redirect: 'manual',
      headers: { Origin: origin },
      body: new URLSearchParams({ action: 'pay', nonce }),
    });
    assert.equal(paid.status, 303);
    assert.equal(paid.headers.get('location'), url.pathname);
    assert.equal((await balance()).available, 20);

    const hold = await call('reserve', task);
    assert.equal(hold.source, channel);
    assert.equal(hold.status, 'reserved');
    const committed = await call('commit', { reservationId: hold.id });
    assert.equal(committed.status, 'committed');
    assert.deepEqual(await call('reserve', task), committed);
    assert.deepEqual(await call('commit', { reservationId: hold.id }), committed);
    const after = await balance();
    assert.equal(after.available, 19);
    assert.equal(after.reserved, 0);
    const receipt = await call('get_order', { orderId: order.id });
    assert.equal(receipt.status, 'paid');
    assert.equal(receipt.remaining, 19);
    assert.equal('checkoutUrl' in receipt, false);
    const list = await call('list_orders', { customerId });
    assert.deepEqual(list.items, [receipt]);
    assert.equal(JSON.stringify(list).includes(url.pathname), false);
  }

  const report = await call('settlements', {});
  assert.deepEqual(report, {
    pending: {
      CNY: { sales: 1, refunds: 0, gross: 1990, reversed: 0, fee: 20, net: 1970 },
      USD: { sales: 1, refunds: 0, gross: 499, reversed: 0, fee: 5, net: 494 },
    },
    batches: [],
  });
  assert.deepEqual(await call('settlements', {}), report);
});
