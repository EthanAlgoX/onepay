import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { parsePrompt } from '../lib/prompt.ts';
import {
  agentPrompt,
  initialPaths,
  mcpConfig,
  sdkSample,
  validBuyer,
} from '../cloud/edge/onboarding.ts';
const origin = 'https://billing.example.test',
  id = 'prj_' + randomBytes(16).toString('hex');
test('wizard sends only canonical prices, and the complete agent instruction parses at offer boundaries', () => {
  for (const offer of [
    { free: 0, pack: 1, cny: 1, usd: 1 },
    { free: 1, pack: 20, cny: 1990, usd: 499 },
    { free: 100000, pack: 100000, cny: 99999999, usd: 99999999 },
  ]) {
    const message = agentPrompt({ ...offer, id, name: 'unknown data' });
    assert.deepEqual(parsePrompt(message), offer);
    assert.match(message, /onepay_check_connect.+onepay_connect/);
    assert.ok(!message.includes(id) && !message.includes('unknown data'));
  }
  assert.equal(agentPrompt({ free: 0, pack: 0, cny: 1, usd: 1 }), '');
});
test('wizard pins both service origin and project, omitting keys and credentials', () => {
  const json = mcpConfig(origin, id, initialPaths);
  const server = JSON.parse(json).mcpServers['onepay-connect'];
  assert.equal(server.command, 'node');
  assert.deepEqual(server.args, [
    '--env-file=' + initialPaths.variables,
    initialPaths.repository + '/packages/mcp/connect.js',
  ]);
  assert.equal(server.env.ONEPAY_CONNECT_CLOUD, '1');
  assert.equal(server.env.ONEPAY_CONNECT_PROJECT_ID, id);
  assert.equal(server.env.ONEPAY_CLOUD_URL, origin);
  assert.doesNotMatch(json, /CLOUD_KEY|SITES_TOKEN/);
  assert.ok(sdkSample(id).includes(id));
  assert.ok(mcpConfig('http://127.0.0.1:5185', id, { ...initialPaths, project: '/path/含 空格的项目' }));
  assert.ok(
    mcpConfig(origin, id, { ...initialPaths, project: 'C:\\example\\app', output: 'C:\\example\\copy' }),
  );
});
test('invalid paths, unexpected origins and leaked checkout or recovery tokens do not generate usable snippets', () => {
  for (const origin of [
    'not a url',
    'http://billing.example.test',
    'https://example.org/account',
    'https://example.org?token=abc',
    'https://user@example.org',
  ])
    assert.equal(mcpConfig(origin, id, initialPaths), '');
  for (const token of [
    'op_recovery_' + randomBytes(32).toString('hex'),
    id + '.' + randomUUID(),
    'op_test_' + randomBytes(32).toString('hex'),
  ]) {
    assert.equal(validBuyer('task:' + token), false);
    assert.equal(sdkSample(token), '');
    assert.equal(mcpConfig(origin, id, { ...initialPaths, variables: '/store/' + token }), '');
  }
  assert.ok(validBuyer('demo-buyer'));
  for (const input of [
    { output: '/path/to/app/out' },
    { output: '/path/to' },
    { project: 'app' },
    { variables: '/path/to/onepay/.env' },
    { repository: '/a/../b' },
    { repository: '//share/onepay' },
    { output: '/\${path}' },
  ])
    assert.equal(mcpConfig(origin, id, { ...initialPaths, ...input }), '');
});
