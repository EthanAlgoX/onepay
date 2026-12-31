import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { run } from '../lib/ledger';
import type { Channel } from '../lib/types';

const dir = mkdtempSync(join(tmpdir(), 'billing-test-'));
const path = join(dir, 'test.sqlite');
process.env.DEMO_DB = path;
after(() => rmSync(dir, { recursive: true, force: true }));

const offer = { free: 3, pack: 20, cny: 1990, usd: 499 };
const task = (id: string) => ({ id, topic: '小型团队如何给 AI 报告定价' });
const start = async (changes = {}) => {
  const user = randomUUID();
  await run(user, 'apply', { offer: { ...offer, ...changes } });
  return user;
};
async function purchase(user: string, id: string, channel: Channel) {
  await run(user, 'checkout', { id, channel });
  return run(user, 'pay', { id });
}

for (const channel of ['alipay', 'creem'] as const) {
  test(`${channel} 免费三次 → 付费墙 → 购买 → 重试原任务，只消耗一次`, async () => {
    const user = await start();
    for (let i = 1; i <= 3; i++) {
      const state = await run(user, 'generate', { ...task('free' + i), source: channel });
      assert.equal(state.free, 3 - i);
      assert.equal(state.result?.source, 'free');
    }
    const fourth = task('fourth');
    const blocked = await run(user, 'generate', fourth);
    assert.equal(blocked.blocked, true);
    assert.equal(blocked.tasks.length, 3);
    await assert.rejects(run(user, 'generate', { ...fourth, topic: '另一个主题' }), /更换主题/);
    const id = randomUUID();
    const pending = await run(user, 'checkout', {
      channel,
      id,
      taskId: fourth.id,
      amount: 1,
      pack: 9999,
      user: 'other',
    });
    assert.equal(pending.orders[0].taskId, fourth.id);
    assert.equal(pending.orders[0].amount, channel === 'alipay' ? 1990 : 499);
    assert.equal(pending.orders[0].pack, 20);
    assert.equal(pending[channel], 0);
    await assert.rejects(run(user, 'replay', { id }), /未付款/);
    const paid = await Promise.all([run(user, 'pay', { id }), run(user, 'pay', { id })]);
    assert.deepEqual(
      paid.map((s) => s[channel]),
      [20, 20],
    );
    assert.equal(paid[1].orders[0].taskId, fourth.id);
    assert.equal(paid[1][channel === 'creem' ? 'alipay' : 'creem'], 0);
    const [first, retry] = await Promise.all([
      run(user, 'generate', fourth),
      run(user, 'generate', fourth),
    ]);
    assert.equal(first.result?.source, channel);
    assert.equal(first[channel], 19);
    assert.equal(retry[channel], 19);
    assert.deepEqual(first.result, retry.result);
    assert.ok(first.result?.result.includes(fourth.topic));
    const replay = await run(user, 'replay', { id });
    assert.equal(replay[channel], 19);
    assert.equal(replay.tasks.length, 4);
    assert.deepEqual(replay.tasks[0], first.result);
    await assert.rejects(run(user, 'generate', { ...fourth, topic: '另一个主题' }), /更换主题/);
    const refund = await run(user, 'refund', { id });
    assert.equal(refund.orders[0].status, 'refunded');
    assert.equal(refund[channel], 0);
    assert.match(refund.events[0].text, /19 次/);
    assert.equal((await run(user, 'refund', { id }))[channel], 0);
    assert.equal((await run(user, 'replay', { id }))[channel], 0);
    assert.deepEqual((await run(user, 'generate', fourth)).result, first.result);
    assert.equal((await run(user, 'generate', task('fifth'))).blocked, true);
  });

  test(`${channel} 生成失败可重试，并发争最后一次只交付一份`, async () => {
    const user = await start({ free: 0, pack: 1 });
    await purchase(user, 'first', channel);
    await assert.rejects(run(user, 'generate', { ...task('A'), fail: true }), /未扣次数/);
    assert.equal((await run(user, 'state'))[channel], 1);
    const [a, b] = await Promise.all([
      run(user, 'generate', task('A')),
      run(user, 'generate', task('B')),
    ]);
    assert.equal(a.result?.id, 'A');
    assert.equal(b.blocked, true);
    assert.equal(b.tasks.length, 1);
    assert.equal(b[channel], 0);
    assert.equal((await run(user, 'state')).orders[0].remaining, 0);
  });
}

test('多个标签同时用完免费额度时，快捷试购不得扣除两边的已购次数', async () => {
  const user = await start({ free: 1 });
  await purchase(user, 'cn', 'alipay');
  await purchase(user, 'intl', 'creem');
  const [a, b, c] = await Promise.all(
    ['a', 'b', 'c'].map((id) => run(user, 'generate', { ...task(id), source: 'creem', freeOnly: true })),
  );
  assert.equal(a.result?.source, 'free');
  assert.equal(b.blocked, true);
  assert.equal(c.blocked, true);
  assert.deepEqual([c.free, c.creem, c.alipay, c.tasks.length], [0, 20, 20, 1]);
  assert.equal((await run(user, 'generate', { ...task('b'), source: 'creem' })).creem, 19);
});

test('订单仅可绑定当前会话真正被拦截的未完成任务，重试不可换绑', async () => {
  const user = await start({ free: 1 });
  const other = await start({ free: 0 });
  const checkout = { id: 'order', channel: 'creem', taskId: 'pending' };
  await run(other, 'generate', task('pending'));
  await assert.rejects(run(user, 'checkout', checkout), /只能关联/);
  await assert.rejects(run(user, 'generate', { ...task('pending'), fail: true }), /未扣次数/);
  await assert.rejects(run(user, 'checkout', checkout), /只能关联/);
  await run(user, 'generate', task('used'));
  await run(user, 'generate', task('pending'));
  await run(user, 'checkout', checkout);
  const same = await run(user, 'checkout', checkout);
  assert.equal(same.orders[0].taskId, 'pending');
  await assert.rejects(run(user, 'checkout', { ...checkout, taskId: 'other' }), /更换任务/);
  await run(user, 'pay', { id: 'order' });
  await run(user, 'generate', task('pending'));
  await assert.rejects(run(user, 'checkout', { ...checkout, id: 'new' }), /只能关联/);
});

test('多笔订单优先用免费额度，再按所选渠道和最早批次扣次，单笔退款互不影响', async () => {
  const user = await start({ free: 1, pack: 2 });
  await purchase(user, 'p1', 'alipay');
  await purchase(user, 'p2', 'alipay');
  await purchase(user, 'p3', 'creem');
  const first = await run(user, 'generate', { ...task('t1'), source: 'creem' });
  assert.equal(first.result?.source, 'free');
  assert.equal(first.alipay, 4);
  assert.equal(first.creem, 2);
  await run(user, 'generate', { ...task('t2'), source: 'creem' });
  const end = await run(user, 'generate', { ...task('t3'), source: 'alipay' });
  assert.deepEqual(
    end.orders.map((o) => [o.id, o.remaining]),
    [
      ['p3', 1],
      ['p2', 2],
      ['p1', 1],
    ],
  );
  const refund = await run(user, 'refund', { id: 'p2' });
  assert.equal(refund.alipay, 1);
  assert.equal(refund.creem, 1);
  const check = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(
      check.prepare("SELECT count(*) AS n FROM creem_batches WHERE id IN ('p1','p2')").get()?.n,
      0,
    );
    assert.equal(check.prepare("SELECT count(*) AS n FROM alipay_remote WHERE id='p3'").get()?.n, 0);
    assert.equal(check.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal');
  } finally {
    check.close();
  }
});

test('未配置和异常输入被拒绝，重复应用不续赠，必须重置才能换价', async () => {
  const user = randomUUID();
  assert.equal((await run(user, 'state')).offer, null);
  await assert.rejects(run(user, 'generate', task('a')), /先应用/);
  for (const bad of [{ free: -1 }, { pack: 0 }, { pack: 100001 }, { cny: 0.5 }, { usd: 100000000 }]) {
    await assert.rejects(run(user, 'apply', { offer: { ...offer, ...bad } }), /价格/);
  }
  await run(user, 'apply', { offer });
  await assert.rejects(run(user, 'checkout', { channel: 'other', id: 'x' }), /请选择/);
  await assert.rejects(run(user, 'generate', { id: 'x', topic: '  ' }), /主题/);
  await run(user, 'generate', task('a'));
  assert.equal((await run(user, 'apply', { offer })).free, 2);
  await assert.rejects(run(user, 'apply', { offer: { ...offer, free: 4 } }), /先重置/);
  await run(user, 'reset');
  assert.equal((await run(user, 'apply', { offer: { ...offer, free: 4 } })).free, 4);
});

test('同编号不能换渠道，取消后不能付款，已付款不能取消', async () => {
  const user = await start();
  const data = { id: 'pending', channel: 'creem' };
  await run(user, 'checkout', data);
  assert.equal((await run(user, 'checkout', data)).orders.length, 1);
  await assert.rejects(run(user, 'checkout', { ...data, channel: 'alipay' }), /更换渠道/);
  assert.equal((await run(user, 'cancel', data)).orders[0].status, 'cancelled');
  await assert.rejects(run(user, 'pay', data), /已取消/);
  await purchase(user, 'paid', 'creem');
  await assert.rejects(run(user, 'cancel', { id: 'paid' }), /未付款/);
});

test('已保存但尚未核销的报告不对外可见，原号重试沿用原渠道和原结果', async () => {
  const user = await start({ free: 0 });
  const job = task(randomUUID());
  const id = randomUUID();
  assert.equal((await run(user, 'generate', job)).blocked, true);
  await purchase(user, id, 'alipay');
  await purchase(user, 'other', 'creem');
  // Simulate a shutdown just after writing the private result, before quota.verify.
  const writer = new DatabaseSync(path);
  try {
    const staged = writer
      .prepare(
        `UPDATE jobs SET source='alipay',purchase=?,result=?,status='settling'
      WHERE id=? AND status='waiting'`,
      )
      .run(id, '中断前已保存的内容', job.id);
    assert.equal(staged.changes, 1);
  } finally {
    writer.close();
  }
  const recovery = await run(user, 'state');
  assert.equal(recovery.tasks.length, 0);
  assert.deepEqual(recovery.settling, job);
  assert.ok(!JSON.stringify(recovery).includes('中断前已保存的内容'));
  assert.equal((await run(user, 'generate', { ...job, freeOnly: true })).blocked, true);
  assert.equal((await run(user, 'state')).alipay, 20);
  await assert.rejects(run(user, 'generate', task('other-task')), /先重试原任务/);
  await assert.rejects(run(user, 'refund', { id }), /待核销/);
  const delivered = await run(user, 'generate', { ...job, source: 'creem' });
  assert.equal(delivered.result?.result, '中断前已保存的内容');
  assert.equal(delivered.settling, undefined);
  assert.equal(delivered.result.source, 'alipay');
  assert.equal(delivered.creem, 20);
  assert.equal(delivered.alipay, 19);
  assert.equal((await run(user, 'generate', job)).alipay, 19);
});

test('会话隔离，跨进程恢复，付款与重置并发不会复活旧订单', async () => {
  const [guest, other] = await Promise.all([start({ free: 0 }), start({ free: 0 })]);
  await purchase(guest, 'private', 'creem');
  await assert.rejects(run(other, 'refund', { id: 'private' }), /未找到/);
  await run(guest, 'generate', task('report'));
  assert.equal((await run(other, 'generate', task('report'))).blocked, true);
  await run(other, 'checkout', { id: 'private', channel: 'alipay' });
  const [, reset] = await Promise.all([run(other, 'pay', { id: 'private' }), run(other, 'reset')]);
  assert.deepEqual(reset, {
    offer: null,
    free: 0,
    alipay: 0,
    creem: 0,
    orders: [],
    tasks: [],
    events: [],
  });
  const child = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `
    import { run } from './lib/ledger.ts';
    const s = await run('${guest}', 'generate', ${JSON.stringify(task('report'))});
    console.log(JSON.stringify([s.creem, s.tasks.length, s.result.id]));
  `,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: new URL('../', import.meta.url) },
  );
  assert.deepEqual(JSON.parse(child), [19, 1, 'report']);
});

test('旧版 SQLite 文件可以就地升级，保留旧订单和报告，重新拦截后新订单可绑定任务', async () => {
  const user = await start({ free: 0, pack: 1 });
  await purchase(user, 'legacy', 'creem');
  await run(user, 'generate', task('old'));
  await run(user, 'generate', task('blocked'));
  const legacy = join(dir, 'legacy.sqlite');
  const copy = new DatabaseSync(path);
  try {
    copy.prepare('VACUUM INTO ?').run(legacy);
  } finally {
    copy.close();
  }
  const fixture = new DatabaseSync(legacy);
  try {
    fixture.exec('ALTER TABLE purchases DROP COLUMN task_id; ALTER TABLE jobs DROP COLUMN blocked;');
  } finally {
    fixture.close();
  }
  const child = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `
    import { run } from './lib/ledger.ts';
    const user = '${user}';
    await run(user, 'generate', ${JSON.stringify(task('blocked'))});
    const s = await run(user, 'checkout', { id: 'new', channel: 'creem', taskId: 'blocked' });
    console.log(JSON.stringify([s.tasks[0].id, s.orders[1].id, s.orders[0].taskId]));
  `,
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: new URL('../', import.meta.url),
      env: { ...process.env, DEMO_DB: legacy },
    },
  );
  assert.deepEqual(JSON.parse(child), ['old', 'legacy', 'blocked']);
});
