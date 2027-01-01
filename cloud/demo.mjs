import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { OnePay } from '../packages/sdk/index.js';

if (existsSync('.data/cloud.env')) process.loadEnvFile('.data/cloud.env');
const baseUrl = process.env.ONEPAY_BASE_URL || 'http://127.0.0.1:8787';
if (!['http://127.0.0.1:8787', 'http://localhost:8787'].includes(baseUrl))
  throw Error('This automated example is restricted to the local simulator on port 8787.');
const client = new OnePay({ baseUrl, apiKey: process.env.ONEPAY_API_KEY });
const customerId = 'demo-' + randomUUID();
const project = await client.project();
if (project.mode !== 'test' || project.id !== 'prj_default')
  throw Error('Use the default local test project');
const usage = (taskId) => client.reserve({ customerId, taskId });
const free = await usage('first');
await client.commit(free.id);
console.log('1. Free rewrite completed');
try {
  await usage('second');
  throw Error('Expected a paywall');
} catch (e) {
  if (e.status !== 402) throw e;
  console.log('2. Second rewrite blocked (402)');
}
const order = await client.createCheckout({
  customerId,
  channel: 'creem',
  idempotencyKey: randomUUID(),
});
if (new URL(order.checkoutUrl).origin !== baseUrl) throw Error('Unexpected checkout origin');
const form = await fetch(order.checkoutUrl, { redirect: 'error' });
const nonce = (await form.text()).match(/name="nonce" value="([a-f0-9]+)"/)?.[1];
if (!nonce) throw Error('Missing checkout form');
const paid = await fetch(order.checkoutUrl, {
  method: 'POST',
  headers: { origin: baseUrl },
  redirect: 'manual',
  body: new URLSearchParams({ action: 'pay', nonce }),
});
if (paid.status !== 303 || (await client.getOrder(order.id)).status !== 'paid')
  throw Error('Simulation failed');
console.log('3. Simulated Creem purchase · 20 credits');
const retry = await usage('second');
await client.commit(retry.id);
await client.commit(retry.id);
const balance = await client.balance(customerId);
if (balance.available !== 19) throw Error('Expected 19 credits');
console.log('4. Same request resumed. Repeated commit has no effect. Remaining:', balance.available);
