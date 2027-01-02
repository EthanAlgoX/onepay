// The outbox lives inside the project snapshot. A lost CAS discards both the
// ledger change and its event. It never performs I/O during a ledger retry.
import { queueNotice } from './notice-events.mjs';
const capacity = 50;
const identity = () => crypto.randomUUID().replaceAll('-', '');

export function enqueue(state, type, data, now) {
  queueNotice(state, type, data, now);
  const queue = state.webhooks;
  if (!queue?.active) return false;
  if (queue.events.length >= capacity) {
    const sent = queue.events.findIndex((item) => item.status === 'delivered');
    if (sent < 0) {
      // Never discard an unacknowledged event to make room. Make the gap visible.
      queue.dropped++;
      return false;
    }
    queue.events.splice(sent, 1);
  }
  const event = {
    id: 'evt_' + identity(),
    projectId: state.projectId,
    mode: 'test',
    type,
    createdAt: new Date(now).toISOString(),
    data,
  };
  queue.events.push({ event, status: 'queued', attempts: 0, nextAt: now });
  return true;
}

// Leases are private to the relay. An expired lease cannot acknowledge a
// subsequent attempt. The stable event ID doubles as the receiver's dedup key.
const backoff = [5000, 30000, 120000, 900000];
function finish(item, statusCode, now) {
  delete item.lease;
  item.lastCode = statusCode;
  item.lastAt = now;
  const delay = backoff[item.attempts - 1];
  item.status = statusCode >= 200 && statusCode < 300 ? 'delivered' : delay ? 'queued' : 'failed';
  item.nextAt = item.status === 'queued' ? now + delay : 0;
}

export function claim(queue, now, testOnly = false) {
  for (const item of queue.events) {
    // A local demo listener must never acknowledge another service's orders.
    if (testOnly && item.event.type !== 'webhook.test') continue;
    if (item.status === 'delivered' || item.status === 'failed') continue;
    if (item.status === 'sending' && item.nextAt <= now) {
      finish(item, 0, now);
      if (item.status === 'failed') continue;
    }
    // Keep one in-flight attempt and retain creation order across retries.
    if (item.nextAt > now) return { event: null, waitMs: item.nextAt - now };
    item.lease = identity();
    item.attempts++;
    item.status = 'sending';
    item.nextAt = now + 30000;
    return { event: item.event, lease: item.lease, attempt: item.attempts };
  }
  return { event: null, waitMs: 5000 };
}

export function acknowledge(queue, { eventId, lease, statusCode }, now) {
  const item = queue.events.find((it) => it.event.id === eventId);
  if (!item || item.status !== 'sending' || item.lease !== lease || item.nextAt <= now) return null;
  finish(item, statusCode, now);
  return { status: item.status, nextAt: item.nextAt };
}
