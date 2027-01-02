// Public test projects only. The report is an allow-list of fixed labels, statuses
// and small aggregates. Never serialize API responses, identifiers or errors.
import { apiCall, projectSnapshot, missing } from './api.mjs';
import { createBook, EdgeError } from './book.mjs';

import { channelLabels as names, usesUsd } from './pricing.mjs';
const result = (id, status, label, detail) => ({ id, status, label, detail });
const expect = (ok) => {
  if (!ok) throw Error('Diagnostic mismatch');
};

// This tests the actual Worker handlers on a disposable ledger for each method.
// No URL is fetched and no project state, checkout URL or key crosses this boundary.
export function runChannel(project, origin, channel, automatic) {
  const label = names[channel];
  if (!project.enabled) return result(channel, 'skipped', label, '恢复项目后重新诊断。');
  let stage = '免费额度';
  try {
    const customerId = 'diagnostic';
    const state = { projectId: project.id, free: { $diagnostic: 0 }, orders: [], holds: [] };
    const book = createBook(project, state, origin);
    if (automatic) book.reconcile({ automatic: true, confirm: true, revision: 0 });
    const post = (path, data = {}, key) => apiCall(book, project, path, true, data, key);
    const balance = () => apiCall(book, project, '/v1/customers/diagnostic/balance', false);
    expect(book.balance('new-user').available === project.offer.free);
    const task = { customerId, taskId: 'job' };
    const reserve = () => post('/v1/reservations', task);
    try {
      reserve();
      throw Error('Expected payment required');
    } catch (error) {
      expect(
        error instanceof EdgeError && error.status === 402 && error.code === 'insufficient_credits',
      );
    }

    stage = '重复下单';
    const buy = () => post('/v1/checkouts', { customerId, channel }, 'diagnostic-checkout');
    const order = buy();
    expect(order.status === 'pending' && buy().id === order.id);
    stage = '支付确认与金额校验';
    const { token, nonce } = book.page(order.checkoutUrl.split('/').at(-1));
    const pay = () => book.page(token, 'pay', nonce).order;
    const paid = pay();
    const unit = usesUsd(channel) ? 'USD' : 'CNY';
    const amount = unit === 'USD' ? project.offer.usd : project.offer.cny;
    const fee = Math.floor((amount * project.feeBps + 5000) / 10000);
    expect(
      paid.status === 'paid' &&
        paid.channel === channel &&
        paid.currency === unit &&
        paid.amount === amount &&
        paid.fee === fee &&
        paid.billing === project.billing &&
        pay().id === order.id &&
        balance().available === project.offer.pack,
    );
    if (project.billing === 'monthly') expect(balance().subscription.status === 'active');

    stage = '扣次与重复提交';
    const hold = reserve();
    expect(hold.status === 'reserved' && hold.source === channel);
    const commit = () => post('/v1/reservations/' + hold.id + '/commit');
    expect(
      commit().status === 'committed' &&
        commit().status === 'committed' &&
        reserve().id === hold.id &&
        balance().reserved === 0 &&
        balance().available === project.offer.pack - 1,
    );

    stage = '服务费出账';
    if (!automatic) book.closeStatement();
    const bill = book.fees();
    expect(bill.batchCount === 1 && bill.buckets[unit].due === fee);
    if (fee) book.collect({ currency: unit, batchId: bill.batchId, confirm: true });
    stage = '退款与跨批冲销';
    const refund = () => post('/v1/orders/' + order.id + '/refund');
    expect(
      refund().status === 'refunded' && refund().status === 'refunded' && balance().available === 0,
    );
    if (project.billing === 'monthly') expect(balance().subscription.status === 'none');
    if (!automatic) book.closeStatement();
    const reversed = book.fees();
    const bucket = reversed.buckets[unit];
    expect(
      reversed.batchCount === 2 &&
        bucket.due === 0 &&
        bucket.fee === 0 &&
        bucket.credit === fee &&
        book.unposted().length === 0,
    );
    return result(channel, 'passed', label, unit + ' 付款、重试扣次、退款和服务费冲销均正常。');
  } catch {
    return result(channel, 'failed', label, stage + '未通过。请打开接入向导逐步调试。');
  }
}

function storeCheck(project, row) {
  const check = (status, detail) => result('store', status, 'Creem 测试店铺', detail);
  if (project.billing === 'monthly') return check('skipped', '月订阅不支持绑定一次性测试商品。');
  if (!row.storeStatus) return check('skipped', '尚未绑定。模拟交易无需店铺。');
  if (row.storeStatus === 'pending') return check('warning', '已提交申请，请等待运营审核。');
  if (row.storeStatus !== 'approved') return check('warning', '绑定未通过或已暂停，请检查申请。');
  if (row.storeAmount !== project.offer.usd)
    return check('warning', '存档商品价格与项目不一致，请重新绑定。');
  return row.storeSource === 'creem'
    ? check('passed', '已审核，存档价格一致。本次未访问外部店铺。')
    : check('skipped', '示例申请已通过，仅用于模拟审核。');
}

function hookCheck(flow) {
  const check = (status, detail) => result('webhooks', status, 'Webhook 通知', detail);
  if (flow?.active !== true) return check('skipped', '尚未启用。需要接收事件时请配置转发。');
  const queue = flow.events;
  if (!Array.isArray(queue)) return check('warning', '事件记录不可用，请检查通知配置。');
  const failed = queue.filter((e) => e.status === 'failed').length;
  const dropped = Number.isSafeInteger(flow.dropped) ? flow.dropped : 0;
  const waiting = queue.filter((e) => e.status === 'queued' || e.status === 'sending').length;
  if (failed || dropped)
    return check('warning', '失败 ' + failed + ' 条，丢弃 ' + dropped + ' 条。请核对接收端和事件记录。');
  if (waiting) return check('warning', '还有 ' + waiting + ' 条未确认送达。请检查转发服务。');
  if (!queue.some((e) => e.status === 'delivered'))
    return check('warning', '暂无送达记录，请发送测试事件并检查接收端。');
  return check('passed', '已有送达记录，当前没有未确认的事件。本次未触发投递。');
}

export async function diagnose(db, origin, owner, id) {
  // Never run projectOp here. createBook can expire reservations while reading.
  // One owner-scoped SELECT keeps the project and store on the same snapshot.
  const row = await db
    .prepare(
      `
    SELECT p.id, p.name, p.offer, p.enabled, p.state,
           length(p.auth) = 64 AND p.auth NOT GLOB '*[^a-f0-9]*' AS validAuth,
           s.status AS storeStatus, s.source AS storeSource, s.amount AS storeAmount
    FROM projects p LEFT JOIN merchant_stores s ON s.project_id=p.id AND s.owner=p.owner
    WHERE p.id=? AND p.owner=?`,
    )
    .bind(id, owner)
    .first();
  if (!row) missing();

  const checks = [];
  const report = () => ({
    generatedAt: new Date().toISOString(),
    mode: 'test',
    scope: 'isolated',
    testReady: !checks.some((item) => item.status === 'failed'),
    productionReady: false,
    blockers: ['公网测试站仅支持模拟交易，未启用真实收款。', '应用部署环境和外部支付网关需另行核验。'],
    checks,
  });
  let state, project, pending, automatic;
  try {
    state = JSON.parse(row.state);
    const config = JSON.parse(row.offer);
    expect(config.billing === undefined || config.billing === 'monthly');
    expect(config.wechat === undefined || typeof config.wechat === 'boolean');
    expect(config.stripe === undefined || typeof config.stripe === 'boolean');
    project = projectSnapshot(row, state);
    const book = createBook(project, state, origin);
    pending = book.unposted().length;
    automatic = book.settlement().automatic;
    expect(typeof automatic === 'boolean');
  } catch {
    checks.push(result('project', 'failed', '项目配置', '报价或账本无法读取，请检查配置并联系运营员。'));
    return report();
  }
  checks.push(
    result(
      'project',
      project.enabled ? 'passed' : 'failed',
      '项目配置',
      project.blocked
        ? '平台已暂停项目，请联系运营员。'
        : !project.enabled
          ? '请先在项目设置中恢复项目。'
          : (project.billing === 'monthly' ? '月订阅' : '次数包') + '，人民币与美元报价均有效。',
    ),
    result(
      'auth',
      row.validAuth ? 'passed' : 'failed',
      '项目密钥记录',
      row.validAuth
        ? '服务端校验值格式正确。请在应用后端单独验证实际密钥。'
        : '服务端校验值无效，请在项目设置中轮换密钥。',
    ),
    ...project.channels.map((channel) => runChannel(project, origin, channel, automatic)),
    result(
      'statement',
      pending ? 'warning' : 'passed',
      '项目对账',
      pending
        ? '有 ' + pending + ' 笔交易待对账，请核对后生成对账单。'
        : (automatic ? '自动' : '手动') + '对账，当前无待处理交易。',
    ),
    storeCheck(project, row),
    hookCheck(state.webhooks),
  );
  return report();
}
