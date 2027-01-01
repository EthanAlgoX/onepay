import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { OnePay, OnePayError } from '@onepay-dev/sdk';
import { billFetch, billExpress } from '@onepay-dev/sdk/middleware';

const task = { customerId: 'user:7', taskId: 'rewrite.4' };
const identify = async () => task;
const request = () => new Request('https://app.example.test/rewrite', { method: 'POST' });

function fixture() {
  const calls = [];
  const id = 'rsv_' + randomBytes(16).toString('hex');
  let status = 'reserved';
  const hold = () => ({
    id,
    ...task,
    status,
    source: 'free',
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 300000).toISOString(),
  });
  const client = new OnePay({
    baseUrl: 'https://billing.example.test',
    apiKey: 'op_test_' + randomBytes(32).toString('hex'),
    fetch: async (url, options) => {
      assert.equal(options.method, 'POST');
      const path = new URL(url).pathname;
      if (path === '/v1/reservations') {
        calls.push('reserve');
        assert.deepEqual(JSON.parse(options.body), task);
      } else {
        const action = path.endsWith('/commit') ? 'commit' : 'release';
        assert.equal(path, '/v1/reservations/' + id + '/' + action);
        calls.push(action);
        status = action === 'commit' ? 'committed' : 'released';
      }
      return Response.json({ data: hold() });
    },
  });
  return { client, calls, hold };
}
async function code(r, status, name) {
  assert.equal(r.status, status);
  assert.match(r.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await r.json(), { error: { code: name } });
}

test('Fetch and Express require explicit verified tasks and reject invalid IDs before billing', async () => {
  const { client, calls } = fixture();
  const run = () => assert.fail('unexpected execution');
  assert.throws(() => billExpress({ client }, run), TypeError);
  assert.throws(() => billFetch({ identify }, run), TypeError);
  assert.throws(() => billFetch({ client, identify }), TypeError);
  await code(
    await billFetch({ client, identify }, run)(new Request('https://example.test/')),
    405,
    'method_not_allowed',
  );
  const secret = 'op_recovery_' + randomBytes(32).toString('hex');
  const untrusted = new Request(request(), {
    headers: { 'x-customer-id': 'admin', 'x-task-id': 'spoof' },
  });
  await code(await billFetch({ client, identify: () => null }, run)(untrusted), 401, 'unauthorized');
  for (const id of ['../secret', 'x'.repeat(129), 'prefix:' + secret, 'creem_test_' + 'a'.repeat(40)]) {
    await code(
      await billFetch({ client, identify: () => ({ ...task, taskId: id }) }, run)(request()),
      400,
      'invalid_task',
    );
  }
  await code(
    await billFetch(
      {
        client,
        identify: () => {
          throw Error(secret);
        },
      },
      run,
    )(request()),
    500,
    'identity_failed',
  );
  assert.deepEqual(calls, []);
});

test('insufficient credits blocks work and permits the same task to retry after purchase', async () => {
  const { client, calls } = fixture();
  const reserve = client.reserve.bind(client);
  let attempts = 0,
    ran = 0;
  client.reserve = async (input) => {
    if (attempts++ === 0)
      throw new OnePayError(402, 'insufficient_credits', 'private upstream diagnostic');
    return reserve(input);
  };
  const post = billFetch({ client, identify }, (_, input) => {
    ran++;
    assert.ok(Object.isFrozen(input));
    assert.deepEqual(input, task);
    return Response.json(
      { delivered: true },
      { status: 201, headers: { 'set-cookie': 'upstream=secret', 'x-private': 'hidden' } },
    );
  });
  await code(await post(request()), 402, 'insufficient_credits');
  assert.equal(ran, 0);
  const response = await post(request());
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { delivered: true });
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('x-private'), null);
  await code(await post(request()), 409, 'already_committed');
  assert.equal(ran, 1);
  assert.deepEqual(calls, ['reserve', 'commit', 'reserve']);
});

test('an in-flight or delayed stale reservation cannot replay the business callback', async () => {
  const { client, hold, calls } = fixture();
  const old = hold();
  client.reserve = async () => old;
  let executions = 0,
    start,
    finish;
  const begun = new Promise((resolve) => {
    start = resolve;
  });
  const gate = new Promise((resolve) => {
    finish = resolve;
  });
  const run = async () => {
    executions++;
    start();
    await gate;
    return new Response('done');
  };
  const result = billFetch({ client, identify }, run)(request());
  await begun;
  const replay = billFetch({ client, identify }, run);
  await code(await replay(request()), 409, 'task_claimed');
  finish();
  assert.equal(await (await result).text(), 'done');
  await code(await replay(request()), 409, 'task_claimed');
  assert.equal(executions, 1);
  assert.deepEqual(calls, ['commit']);
});

test('failed requests release once without echoing diagnostics, unsupported output or unbounded content', async () => {
  const invalid = [
    [
      () => {
        throw Error('internal');
      },
      500,
    ],
    [() => new Response('internal', { status: 422 }), 422],
    [() => new Response('bad json', { headers: { 'Content-Type': 'application/json' } }), 500],
    [() => new Response('x'.repeat(1048577)), 500],
    [() => new Response('stream', { headers: { 'Content-Type': 'text/event-stream' } }), 500],
    [() => undefined, 500],
  ];
  for (const [run, status] of invalid) {
    const { client, calls } = fixture();
    const post = billFetch({ client, identify }, run);
    await code(await post(request()), status, 'task_failed');
    await code(await post(request()), 409, 'reservation_closed');
    assert.deepEqual(calls, ['reserve', 'release', 'reserve']);
  }
});

test('lost settlement or mismatched receipt never leaks output, releases uncertain commits or re-runs', async () => {
  for (const mode of ['commit', 'release', 'mismatch']) {
    const { client, calls, hold } = fixture();
    const action = mode === 'release' ? 'release' : 'commit';
    client[action] = async () => {
      calls.push(action);
      if (mode === 'mismatch') return { ...hold(), id: 'wrong', status: 'committed' };
      throw Error('lost response');
    };
    let ran = 0;
    const post = billFetch({ client, identify }, () => {
      ran++;
      return new Response('secret', { status: mode === 'release' ? 500 : 200 });
    });
    await code(await post(request()), 503, action + '_unknown');
    await code(await post(request()), 409, 'task_claimed');
    assert.deepEqual(calls, ['reserve', action, 'reserve']);
    assert.equal(ran, 1);
  }
});

test('invalid or closed reservations and conflicting tasks cannot execute', async () => {
  const { client, calls, hold } = fixture();
  let ran = false;
  const post = billFetch({ client, identify }, () => {
    ran = true;
    return Response.json({});
  });
  for (const patch of [
    { taskId: 'wrong' },
    { customerId: 'other' },
    { id: '../secret' },
    { expiresAt: 'bad' },
    { status: 'unknown' },
  ]) {
    client.reserve = async () => ({ ...hold(), ...patch });
    await code(await post(request()), 503, 'invalid_reservation');
  }
  client.reserve = async () => ({ ...hold(), expiresAt: new Date(0).toISOString() });
  await code(await post(request()), 409, 'reservation_closed');
  client.reserve = async () => {
    throw new OnePayError(409, 'conflict', 'confidential');
  };
  await code(await post(request()), 409, 'task_conflict');
  client.reserve = async () => {
    throw new OnePayError(402, 'other', 'confidential');
  };
  await code(await post(request()), 503, 'reservation_failed');
  assert.ok(!ran);
  assert.deepEqual(calls, []);
});

test('optional shared claims allow only the explicit winner to execute and settle', async () => {
  for (const value of [true, false, null, 'error']) {
    const { client, calls, hold } = fixture();
    let ran = false;
    const claim = async (input) => {
      assert.equal(input.reservationId, hold().id);
      assert.equal(input.customerId, task.customerId);
      if (value === 'error') throw Error('db down');
      return value;
    };
    const post = billFetch({ client, identify, claim }, () => {
      ran = true;
      return new Response(null, { status: 204 });
    });
    const result = await post(request());
    assert.equal(result.status, value === true ? 204 : value === 'error' ? 503 : 409);
    assert.equal(ran, value === true);
    assert.deepEqual(calls, value === true ? ['reserve', 'commit'] : ['reserve']);
  }
});

test('Express-style handler works as a Node HTTP listener and withholds bytes until commit', async (t) => {
  const { client, calls } = fixture();
  const commit = client.commit.bind(client);
  let committed = false;
  client.commit = async (id) => {
    const receipt = await commit(id);
    committed = true;
    return receipt;
  };
  const post = billExpress({ client, identify }, async (req, input) => {
    assert.equal(req.url, '/rewrite');
    return Response.json({ task: input.taskId });
  });
  const server = createServer((req, res) => {
    const end = res.end.bind(res);
    res.end = (body) => {
      assert.ok(committed);
      return end(body);
    };
    return post(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/rewrite';
  const response = await fetch(url, { method: 'POST' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { task: task.taskId });
  await code(await fetch(url, { method: 'POST' }), 409, 'already_committed');
  assert.deepEqual(calls, ['reserve', 'commit', 'reserve']);
});
