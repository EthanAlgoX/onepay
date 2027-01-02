import { paymentDecision, retryDelay } from '../payment-core.mjs';
import { createBook, EdgeError } from './book.mjs';
import { check, missing, projectSnapshot } from './api.mjs';

// Exercise the same order rules with a disposable ledger and signing key.
// No callback route, outbound requests, merchant keys or persistent writes.
export async function paymentLab(db, owner, id, origin, channel) {
  const row = await db
    .prepare('SELECT id,name,offer,enabled,state FROM projects WHERE id=? AND owner=?')
    .bind(id, owner)
    .first();
  if (!row) missing();
  const project = projectSnapshot(row, JSON.parse(row.state));
  if (!project.enabled) throw new EdgeError(403, 'project_paused', '请先恢复项目。');
  check(project.channels.includes(channel), '请选择项目已开启的渠道。');
  const customerId = 'lab';
  let ledger = { projectId: id, free: { $lab: 0 }, orders: [], holds: [] };
  let book = createBook(project, ledger, origin);
  const order = book.checkout({ customerId, channel }, 'test-purchase');
  const checks = [];
  function record(key, condition, balance = 0) {
    const available = book.balance(customerId).available;
    checks.push({ key, passed: condition && available === balance, available });
  }
  record(
    'create',
    book.checkout({ customerId, channel }, 'test-purchase').id === order.id &&
      ledger.orders.length === 1,
  );
  const signing = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
  const raw = new TextEncoder().encode(JSON.stringify({ event: 'checkout.completed', order: order.id }));
  const mac = await crypto.subtle.sign('HMAC', signing, raw);
  const altered = raw.slice();
  altered[0] ^= 1;
  const authentic = async (bytes) => crypto.subtle.verify('HMAC', signing, mac, bytes);
  record('signature', !(await authentic(altered)) && (await authentic(raw)));
  const facts = {
    channel,
    reference: order.id,
    mode: 'test',
    amount: order.amount,
    currency: order.currency,
  };
  const paid = { ...facts, status: 'paid' };
  function apply(observation) {
    const previous = book.order(order.id);
    const decision = paymentDecision({ ...facts, status: previous.status }, observation);
    if (decision === 'advance') {
      if (observation.status === 'paid') {
        const entry = ledger.orders[0];
        book.page(entry.token, 'pay', entry.nonce);
      } else if (observation.status === 'refunded') book.refund(order.id);
    }
    return decision;
  }
  record(
    'mismatch',
    [
      { amount: order.amount + 1 },
      { mode: 'live' },
      { currency: order.currency === 'USD' ? 'CNY' : 'USD' },
      { reference: 'unrelated' },
      { channel: 'unknown' },
    ].every((change) => apply({ ...paid, ...change }) === 'reject'),
  );
  // Simulate a failed read and rehydrate the isolated snapshot before verification.
  const wait = retryDelay(1);
  ledger = JSON.parse(JSON.stringify(ledger));
  book = createBook(project, ledger, origin);
  record(
    'timeout',
    wait === 15000 && book.order(order.id).status === 'pending' && ledger.orders.length === 1,
  );
  record('paid', apply(paid) === 'advance' && book.order(order.id).status === 'paid', order.pack);
  record('duplicate', apply(paid) === 'duplicate' && ledger.orders.length === 1, order.pack);
  record(
    'reversal',
    apply({ ...paid, status: 'refunded' }) === 'advance' &&
      apply(paid) === 'stale' &&
      book.order(order.id).status === 'refunded',
  );
  return {
    mode: 'test',
    scope: 'isolated',
    channel,
    amount: order.amount,
    currency: order.currency,
    checks,
  };
}
