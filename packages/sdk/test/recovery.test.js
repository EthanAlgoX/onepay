import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { OnePayDirect, OnePay, OnePayError } from '@onepay-dev/sdk';

const apiKey = 'op_direct_' + randomBytes(32).toString('hex');
const baseUrl = 'https://billing.example.invalid';
const jobId = 'job_' + 'a'.repeat(32);
const orderId = 'dir_' + 'b'.repeat(32);
const at = '2027-01-01T00:00:00.000Z';
const later = '2027-01-01T00:00:15.000Z';
const entry = { sequence: 1, orderId, status: 'paid', amount: 499, currency: 'USD', recordedAt: at };
const page = { mode: 'test', items: [entry], hasMore: false, cursor: 1 };
const job = {
  id: jobId,
  event: 'checkout.completed',
  state: 'waiting',
  attempts: 1,
  reason: 'not_ready',
  createdAt: at,
  updatedAt: at,
  nextAttemptAt: later,
};
const report = { mode: 'test', counts: { waiting: 1, running: 0, failed: 0, done: 7 }, items: [job] };
const client = (data) =>
  new OnePayDirect({ baseUrl, apiKey, fetch: async () => Response.json({ data }) });
const invalid = { code: 'invalid_response' };
test('event and recovery requests stay scoped, project APIs cannot retry and only allowlisted fields are returned', async () => {
  const project = new OnePay({ baseUrl, apiKey: 'op_test_' + 'a'.repeat(64) });
  for (const key of ['events', 'recovery', 'retryRecovery']) assert.equal(project[key], undefined);
  const calls = [];
  const sdk = new OnePayDirect({
    baseUrl,
    apiKey,
    fetch: async (url, init) => {
      calls.push([url, init.method, init.body]);
      assert.equal(init.headers.Authorization, 'Bearer ' + apiKey);
      assert.equal(init.redirect, 'error');
      if (url.includes('/events?'))
        return Response.json({
          data: {
            ...page,
            items: [{ ...entry, customerId: 'hidden', email: 'hidden' }],
            token: 'hidden',
          },
        });
      return Response.json({
        data: {
          ...report,
          secret: 'hidden',
          counts: { ...report.counts, other: true },
          items: [{ ...job, reference: 'hidden', receipt: 'hidden' }],
        },
      });
    },
  });
  assert.deepEqual(await sdk.events(), page);
  assert.deepEqual(await sdk.recovery(), report);
  assert.deepEqual(await sdk.retryRecovery(jobId), report);
  assert.deepEqual(calls, [
    [baseUrl + '/v1/direct/events?after=0', 'GET', undefined],
    [baseUrl + '/v1/direct/recovery', 'GET', undefined],
    [baseUrl + '/v1/direct/recovery/' + jobId + '/retry', 'POST', '{}'],
  ]);
});
test('event cursor persists across pages and empty results', async () => {
  const full = {
    ...page,
    items: Array.from({ length: 50 }, (_, i) => ({ ...entry, sequence: i + 1 })),
    cursor: 50,
    hasMore: true,
  };
  const refund = { ...page, items: [{ ...entry, sequence: 51, status: 'refunded' }], cursor: 51 };
  const empty = { ...page, items: [], cursor: 51 };
  const pages = [full, refund, empty];
  const urls = [];
  const sdk = new OnePayDirect({
    baseUrl,
    apiKey,
    fetch: async (url) => {
      urls.push(url);
      return Response.json({ data: pages.shift() });
    },
  });
  let cursor = 0;
  for (const p of [full, refund, empty]) {
    const result = await sdk.events(cursor);
    assert.deepEqual(result, p);
    cursor = result.cursor;
  }
  assert.deepEqual(
    urls.map((url) => new URL(url).search),
    ['?after=0', '?after=50', '?after=51'],
  );
});
test('bad cursors and unsafe job paths make zero requests', async () => {
  let calls = 0;
  const sdk = new OnePayDirect({
    baseUrl,
    apiKey,
    fetch: async () => {
      calls++;
      throw Error();
    },
  });
  for (const after of ['0', '1', null, -1, NaN, 1.25, Infinity, Number.MAX_SAFE_INTEGER + 1, {}, apiKey])
    await assert.rejects(sdk.events(after), TypeError);
  for (const id of [
    null,
    '',
    jobId + '/retry',
    '../' + jobId,
    jobId + '?x=1',
    jobId + '\n',
    orderId,
    apiKey,
    42,
  ])
    await assert.rejects(sdk.retryRecovery(id), TypeError);
  assert.equal(calls, 0);
});
test('event page rejects cursor gaps, invalid amounts, extra state transitions and noncanonical timestamps', async () => {
  for (const change of [
    { cursor: 0 },
    { cursor: '1' },
    { items: null },
    { items: [null] },
    { items: [] },
    { items: [entry, entry], cursor: 2 },
    { items: Array(51).fill(entry) },
    { hasMore: true },
    { hasMore: 0 },
    { mode: 'demo' },
  ])
    await assert.rejects(client({ ...page, ...change }).events(), invalid);
  for (const change of [
    { status: 'pending' },
    { sequence: 2 },
    { orderId: jobId },
    { amount: 0 },
    { amount: 1.23 },
    { amount: 1e20 },
    { currency: 'EUR' },
    { recordedAt: '2027-02-30T00:00:00.000Z' },
    { recordedAt: at + ' ' + apiKey },
    { recordedAt: '2027-01-01' },
  ])
    await assert.rejects(client({ ...page, items: [{ ...entry, ...change }] }).events(), invalid);
  await assert.rejects(client(page).events(1), invalid);
});
test('recovery validates states, attempts, counts, chronology and reasons on reads and retries', async () => {
  const failed = {
    ...job,
    event: 'refund.created',
    state: 'failed',
    reason: 'verification_failed',
    attempts: 8,
    nextAttemptAt: null,
  };
  const running = {
    ...job,
    id: 'job_' + 'f'.repeat(32),
    event: 'dispute.created',
    state: 'running',
    reason: null,
    nextAttemptAt: null,
  };
  const valid = {
    ...report,
    counts: { waiting: 0, failed: 1, running: 1, done: 1 },
    items: [failed, running],
  };
  assert.deepEqual(await client(valid).recovery(), valid);
  for (const fields of [
    { mode: 'unknown' },
    { counts: null },
    { items: null },
    { items: [{}] },
    { items: [null] },
    { items: [] },
    { counts: { ...report.counts, done: -1 } },
    { counts: { ...report.counts, waiting: 2 }, items: [job, job] },
    { counts: { ...report.counts, done: 1e25 } },
  ])
    await assert.rejects(client({ ...report, ...fields }).recovery(), invalid);
  for (const fields of [
    { id: orderId },
    { attempts: 1.5 },
    { attempts: -1 },
    { reason: 'secret' },
    { state: 'done' },
    { createdAt: later },
    { updatedAt: 'invalid' },
    { nextAttemptAt: null },
    { event: 'unknown' },
  ])
    await assert.rejects(
      client({ ...report, items: [{ ...job, ...fields }] }).retryRecovery(jobId),
      invalid,
    );
});
test('provider messages, reflected request IDs and keys stay private; an ambiguous write is never retried', async () => {
  for (const code of ['not_retryable', 'provider_secret', apiKey]) {
    let calls = 0;
    const sdk = new OnePayDirect({
      baseUrl,
      apiKey,
      fetch: async () => {
        calls++;
        return Response.json(
          { error: { code, message: 'provider_secret' }, requestId: 'provider_secret' },
          { status: 409 },
        );
      },
    });
    await assert.rejects(sdk.retryRecovery(jobId), (error) => {
      assert.ok(error instanceof OnePayError);
      assert.equal(
        error.code,
        code === 'not_retryable' ? code : code === apiKey ? 'invalid_response' : 'api_error',
      );
      assert.doesNotMatch(JSON.stringify(error) + error.message, /provider_secret|op_direct_/);
      return true;
    });
    assert.equal(calls, 1);
  }
});
