// Public console only. No project credential, arbitrary URL, API path or ledger
// mutation is accepted from the browser. All calls run inside this request.
import { apiCall, check, dto, fields, missing } from './api.mjs';
import { containsCredential, createBook, EdgeError } from './book.mjs';

function safeText(value) {
  return (
    !containsCredential(value) &&
    !/(?:oplocal_|op_invite_|creem_claim_)[a-z0-9_-]{10,}|\/checkout\/|prj_[a-f0-9]{32}\.[a-f0-9-]{36}/i.test(
      value,
    )
  );
}

function publicOrder({ checkoutUrl, ...order }) {
  // A full checkout URL authorizes actions in the public beta.
  if (!safeText(order.customerId)) order.customerId = '[已隐藏]';
  return order;
}

function step(method, path, result, body, status = 200) {
  return { method, path, status, ...(body ? { body } : {}), result };
}

function runFlow(project, origin, channel) {
  if (!project.enabled) throw new EdgeError(403, 'project_paused', '请在项目恢复后再试。');
  const customerId = 'explorer-buyer';
  const data = { customerId, taskId: 'explorer-task' };
  const steps = [];
  // Seed an exhausted buyer regardless of the project's trial size. Reuse the
  // project's actual prices, pack size, fees and channel checks without its state.
  const state = { projectId: project.id, free: { ['$' + customerId]: 0 }, orders: [], holds: [] };
  const book = createBook(project, state, origin);
  const post = (path, body, key) => apiCall(book, project, path, true, body, key);
  const reservations = '/v1/reservations';
  try {
    post(reservations, data);
    throw Error('Expected the isolated buyer to have no credits');
  } catch (error) {
    if (!(error instanceof EdgeError) || error.status !== 402) throw error;
    const { code, message } = error;
    steps.push(step('POST', reservations, { error: { code, message } }, data, error.status));
  }
  const checkout = { customerId, channel };
  const order = post('/v1/checkouts', checkout, 'explorer-checkout');
  steps.push(step('POST', '/v1/checkouts', publicOrder(order), checkout));
  const token = order.checkoutUrl.split('/').at(-1);
  const paid = book.page(token, 'pay', book.page(token).nonce);
  steps.push(step('POST', '/checkout/[模拟确认]', publicOrder(paid.order)));
  const hold = post(reservations, data);
  steps.push(step('POST', reservations, hold, data));
  const commit = reservations + '/' + hold.id + '/commit';
  steps.push(step('POST', commit, post(commit, {}), {}));
  const replay = post(reservations, data);
  steps.push(step('POST', reservations, replay, data));
  const path = '/v1/customers/' + customerId + '/balance';
  const balance = apiCall(book, project, path, false);
  steps.push(step('GET', path, balance));
  if (
    replay.id !== hold.id ||
    replay.status !== 'committed' ||
    balance.available !== project.offer.pack - 1 ||
    balance.reserved !== 0
  )
    throw Error('The isolated purchase did not settle exactly once');
  return { scope: 'isolated', steps };
}

export async function explore(db, origin, owner, id, data) {
  fields(data, ['action', 'channel', 'customerId', 'limit']);
  // Do not use projectOp. Even a balance read can expire an old reservation
  // inside createBook. The parsed snapshot is discarded and never written back.
  const row = await db
    .prepare('SELECT id,name,offer,enabled,state FROM projects WHERE id=? AND owner=?')
    .bind(id, owner)
    .first();
  if (!row) missing();
  const state = JSON.parse(row.state);
  const project = dto({ ...row, blocked: state.operatorBlocked, feeBps: state.feeBps });
  if (data.action === 'flow') {
    fields(data, ['action', 'channel']);
    check(project.channels.includes(data.channel), '请选择已启用的模拟支付渠道。');
    return runFlow(project, origin, data.channel);
  }

  const book = createBook(project, state, origin);
  let path;
  const params = new URLSearchParams();
  if (data.action === 'project') {
    fields(data, ['action']);
    path = '/v1/project';
  } else if (data.action === 'balance') {
    fields(data, ['action', 'customerId']);
    const { customerId } = data;
    check(
      typeof customerId === 'string' &&
        /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(customerId) &&
        safeText(customerId),
      '请填写有效的客户编号，不要使用凭据或链接。',
    );
    path = '/v1/customers/' + customerId + '/balance';
  } else {
    fields(data, ['action', 'limit']);
    check(data.action === 'orders');
    check(Number.isInteger(data.limit) && data.limit >= 1 && data.limit <= 10, '订单数应为 1 至 10。');
    path = '/v1/orders';
    params.set('limit', String(data.limit));
  }

  const result = apiCall(book, project, path, false, undefined, undefined, params);
  if (data.action === 'project' && !safeText(result.name)) result.name = '[已隐藏]';
  if (data.action === 'orders') result.items = result.items.map(publicOrder);
  const displayPath = params.size ? path + '?' + params : path;
  return { scope: 'project', steps: [step('GET', displayPath, result)] };
}
