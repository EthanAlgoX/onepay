import { check, fields, ownerHash, projectOp, stateOp } from './api.mjs';
import { EdgeError } from './book.mjs';
import { mailEnabled, sendNotice } from './mail.mjs';
import { queueNotice, topics } from './notice-events.mjs';

const scope = 'id=? AND owner=?';
const enabled = (config) =>
  config.eventMail === 'enabled' && mailEnabled(config) && typeof config.defer === 'function';
const retryable = (item, prefs, now) =>
  prefs.mode === 'email' &&
  item.status === 'failed' &&
  (!item.topic || prefs.topics.includes(item.topic)) &&
  item.attempts < 3 &&
  now - item.created < 3600000;

function verified(db, id) {
  return db
    .prepare('SELECT email FROM merchant_accounts WHERE id=? AND verified IS NOT NULL')
    .bind(id)
    .first();
}

export async function merchantNotifications(db, origin, owner, id, data, email, config) {
  const verifiedEmail = !!(email && (await verified(db, email.userId)));
  const available = enabled(config);
  return projectOp(db, origin, scope, [id, owner], (_book, _project, _row, state) => {
    const now = Date.now();
    const prefs = state.notifications ?? { mode: 'off', revision: 0, topics, items: [], dropped: 0 };
    for (const item of prefs.items) {
      if (item.status === 'sending' && item.until <= now) item.status = 'failed';
      if (item.status === 'queued' && now - item.created >= 3600000) item.status = 'cancelled';
    }
    if (data !== undefined) {
      fields(data, ['action', 'mode', 'revision', 'topics', 'confirm', 'id']);
      if (data.revision !== prefs.revision)
        throw new EdgeError(409, 'notifications_changed', '通知设置有变化，请刷新后重试。');
      const save = data.action === 'save';
      if (save) {
        fields(data, ['action', 'mode', 'revision', 'topics', 'confirm']);
        check(['off', 'preview', 'email'].includes(data.mode));
        check(
          Array.isArray(data.topics) &&
            data.topics.length > 0 &&
            data.topics.every((t) => topics.includes(t)) &&
            new Set(data.topics).size === data.topics.length,
          '请选择至少一种通知。',
        );
      }
      if ((save ? data.mode : prefs.mode) === 'email') {
        check(data.confirm === true, '请先确认邮件投递。');
        if (!verifiedEmail || !available)
          throw new EdgeError(403, 'mail_unavailable', '邮件通知需要已验证的邮箱和已启用的发信服务。');
      }
      if (save) {
        prefs.mode = data.mode;
        prefs.topics = data.topics;
        if (data.mode === 'email') prefs.account = email.userId;
        else delete prefs.account;
        for (const item of prefs.items) {
          if (
            (prefs.mode !== 'email' || (item.topic && !prefs.topics.includes(item.topic))) &&
            ['queued', 'failed'].includes(item.status)
          )
            item.status = 'cancelled';
        }
      } else if (data.action === 'test') {
        fields(data, ['action', 'revision', 'confirm']);
        check(prefs.mode !== 'off', '请先保存通知方式。');
        queueNotice(state, 'notification.test', {}, now);
      } else {
        fields(data, ['action', 'revision', 'id', 'confirm']);
        const item = prefs.items.find((entry) => entry.id === data.id);
        check(data.action === 'retry' && item && retryable(item, prefs, now), '该通知已无法重试。');
        item.status = 'queued';
      }
      prefs.revision++;
      state.notifications = prefs;
    }
    return {
      mode: prefs.mode,
      revision: prefs.revision,
      topics: prefs.topics,
      verifiedEmail,
      available,
      dropped: prefs.dropped,
      items: prefs.items
        .map((item) => ({
          id: item.id,
          subject: item.subject,
          text: item.text,
          created: item.created,
          status: item.status,
          canRetry: available && verifiedEmail && retryable(item, prefs, now),
        }))
        .reverse(),
    };
  });
}

// One lease per attempt, one provider idempotency key per notification.
// Work on the original DB so claiming or releasing a lease cannot recurse.
async function flush(db, config, id, owner) {
  const op = (fn) => stateOp(db, scope, [id, owner], (state) => fn(state.notifications));
  for (let i = 0; i < 10; i++) {
    const job = await op((prefs) => {
      if (!prefs) return null;
      const now = Date.now();
      for (const item of prefs.items) {
        if (item.status === 'sending' && item.until <= now) item.status = 'failed';
      }
      if (prefs.mode !== 'email') return null;
      const day = new Date(now).toISOString().slice(0, 10);
      const quota = prefs.quota?.day === day ? prefs.quota : { day, used: 0 };
      for (const item of prefs.items) {
        if (item.status !== 'queued') continue;
        if (now - item.created >= 3600000) {
          item.status = 'cancelled';
          continue;
        }
        if (quota.used >= 10) {
          item.status = 'limited';
          continue;
        }
        quota.used++;
        prefs.quota = quota;
        item.attempts++;
        item.status = 'sending';
        item.until = now + 30000;
        item.lease = crypto.randomUUID();
        return { account: prefs.account, item };
      }
      return null;
    });
    if (!job) return;
    const { item, account } = job;
    let status = 'failed';
    try {
      if ((await ownerHash('email-account/' + account)) !== owner) throw Error();
      const recipient = await verified(db, account);
      if (!recipient) throw Error();
      const allowed = await op(
        (prefs) =>
          prefs?.mode === 'email' &&
          prefs.account === account &&
          (!item.topic || prefs.topics.includes(item.topic)) &&
          prefs.items.some(
            (r) => r.lease === item.lease && r.status === 'sending' && r.until > Date.now(),
          ),
      );
      if (allowed) {
        await sendNotice(config, recipient.email, item);
        status = 'sent';
      } else status = 'cancelled';
    } catch {
      /* Provider errors stay private. A merchant can retry from the dashboard. */
    }
    await op((prefs) => {
      const row = prefs?.items.find((r) => r.lease === item.lease && r.status === 'sending');
      if (!row) return;
      row.status = status;
      delete row.until;
      delete row.lease;
    });
  }
}
export function withNotifications(db, config) {
  if (!enabled(config)) return db;
  return {
    prepare: (query) => db.prepare(query),
    batch: (ops) => db.batch(ops),
    afterCommit(id, owner) {
      try {
        config.defer(flush(db, config, id, owner).catch(() => {}));
      } catch {
        /* A scheduling failure cannot undo a committed payment. */
      }
    },
  };
}
