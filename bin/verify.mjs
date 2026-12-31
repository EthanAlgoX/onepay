// Black-box smoke test against a running local demo. Never use an existing user's session.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const base = 'http://127.0.0.1:3188';
const text = '给报告生成加收费，免费 3 次，之后每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
let cookie = '';
async function post(action, data = {}, path = 'billing') {
  const res = await fetch(base + '/api/' + path, {
    method: 'POST',
    redirect: 'error',
    headers: { 'x-onepay-mode': 'mock', 'Content-Type': 'application/json', origin: base, cookie },
    body: JSON.stringify({ ...data, action }),
  });
  if (!cookie) cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}
const plan = await post('preview', { text }, 'project');
assert.deepEqual(plan.offer, { free: 3, pack: 20, cny: 1990, usd: 499 });
assert.ok(plan.changes.some((x) => x.path === 'app/api/generate/route.ts' && x.before));
const generate = (data = {}) =>
  post('generate', { id: randomUUID(), topic: 'AI 报告', ...data }, 'generate');
assert.equal((await generate()).result.id, 'preview');
for (const channel of ['alipay', 'creem']) {
  try {
    assert.equal((await post('apply', { text })).free, 3);
    assert.equal((await generate()).free, 2);
    assert.equal((await generate()).free, 1);
    assert.equal((await generate()).free, 0);
    const taskId = randomUUID();
    assert.equal((await generate({ id: taskId })).blocked, true);
    const id = randomUUID();
    const intent = await post('checkout', { id, channel, taskId, amount: 1, pack: 9999 });
    assert.equal(intent.orders[0].amount, channel === 'creem' ? 499 : 1990);
    assert.equal(intent[channel], 0);
    assert.equal((await post('pay', { id }))[channel], 20);
    const delivered = await generate({ id: taskId, source: channel });
    assert.equal(delivered[channel], 19);
    assert.equal((await generate({ id: taskId })).result.id, taskId);
    assert.equal((await post('replay', { id }))[channel], 19);
    await assert.rejects(generate({ fail: true }), /未扣次数/);
    assert.equal((await post('state'))[channel], 19);
    assert.equal((await post('refund', { id }))[channel], 0);
    assert.equal((await post('replay', { id }))[channel], 0);
    console.log('PASS', channel, '免费、拦截、购买、续作、重复、失败、退款');
  } finally {
    await post('reset');
  }
}
