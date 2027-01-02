import { EdgeError } from './book.mjs';
import { body, check, fields, hash, missing, projectOp, random, stateOp } from './api.mjs';
import { enqueue, claim, acknowledge } from './events.mjs';

const empty = () => ({ active: false, revision: 0, events: [], dropped: 0 });
function view({ webhooks = empty() }) {
  const { active, revision, events, dropped } = webhooks;
  return {
    active,
    revision,
    dropped,
    events: events
      .map(({ event, status, attempts, nextAt, lastAt, lastCode }) => ({
        event,
        status,
        attempts,
        nextAt,
        lastAt,
        lastCode,
      }))
      .reverse(),
  };
}
function stale() {
  throw new EdgeError(409, 'webhook_changed', '通知状态已变化，请刷新后重试。');
}

export async function merchantHooks(db, origin, owner, id, data) {
  if (data === undefined) {
    const row = await db
      .prepare('SELECT state FROM projects WHERE id=? AND owner=?')
      .bind(id, owner)
      .first();
    if (!row) missing();
    return view(JSON.parse(row.state));
  }
  fields(data, data?.action === 'retry' ? ['action', 'revision', 'eventId'] : ['action', 'revision']);
  const { action, revision, eventId } = data;
  check(
    ['enable', 'disable', 'rotate', 'test', 'retry'].includes(action) && Number.isSafeInteger(revision),
  );
  return projectOp(db, origin, 'id=? AND owner=?', [id, owner], async (_, project, row, state) => {
    const config = (state.webhooks ??= empty());
    if (config.revision !== revision || config.active === (action === 'enable')) stale();
    let token;
    if (action === 'test') {
      if (!enqueue(state, 'webhook.test', { message: 'OnePay test' }, Date.now()))
        throw new EdgeError(409, 'queue_full', '队列已满，请先处理未投递事件。');
    } else if (action === 'retry') {
      check(typeof eventId === 'string');
      const item = config.events.find((i) => i.event.id === eventId);
      if (!item || !['delivered', 'failed'].includes(item.status)) stale();
      // Replaying a notification does not perform a second business action.
      Object.assign(item, { status: 'queued', attempts: 0, nextAt: Date.now() });
      delete item.lastCode;
      delete item.lastAt;
    } else {
      for (const item of config.events) {
        if (item.status === 'sending') {
          delete item.lease;
          item.status = 'queued';
          item.nextAt = Date.now();
          item.attempts--;
        }
      }
      config.active = action !== 'disable';
      delete config.digest;
      if (config.active) {
        token = 'op_hook_' + id.slice(4) + '_' + random(32);
        config.digest = await hash(token);
      }
    }
    config.revision++;
    return { ...view(state), ...(token ? { token } : {}) };
  });
}

// There is no destination URL on the public service. A narrowly scoped relay
// can only lease the next event and record an HTTP outcome for that lease.
export async function relayRoute(request, db, url) {
  const action = url.pathname.match(/^\/v1\/webhooks\/(claim|result)$/)?.[1];
  if (!action || request.method !== 'POST' || url.search) missing();
  if (request.headers.has('origin')) throw new EdgeError(403, 'server_only', '转发器仅在服务端使用。');
  const token = request.headers
    .get('authorization')
    ?.match(/^Bearer (op_hook_([a-f0-9]{32})_[a-f0-9]{64})$/);
  if (!token) throw new EdgeError(401, 'unauthorized', '请使用项目的转发令牌。');
  const data = await body(request);
  fields(data, action === 'claim' ? ['testOnly'] : ['eventId', 'lease', 'statusCode']);
  if (action === 'claim') check(data.testOnly === undefined || typeof data.testOnly === 'boolean');
  if (action === 'result')
    check(
      typeof data.eventId === 'string' &&
        /^evt_[a-f0-9]{32}$/.test(data.eventId) &&
        typeof data.lease === 'string' &&
        /^[a-f0-9]{32}$/.test(data.lease) &&
        Number.isSafeInteger(data.statusCode) &&
        (data.statusCode === 0 || (data.statusCode >= 100 && data.statusCode <= 599)),
    );
  return stateOp(
    db,
    "id=? AND json_extract(state,'$.webhooks.digest')=? AND json_extract(state,'$.webhooks.active')=1",
    ['prj_' + token[2], await hash(token[1])],
    (state) => {
      if (action === 'claim') return claim(state.webhooks, Date.now(), data.testOnly);
      const result = acknowledge(state.webhooks, data, Date.now());
      if (!result) stale();
      return result;
    },
    true,
  );
}
