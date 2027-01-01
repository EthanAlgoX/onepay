import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { cloudPricing } from '../cloud/edge/pricing.mjs';
import { parsePrompt } from '../lib/prompt.ts';
import {
  agentPrompt,
  initialPaths,
  mcpConfig,
  pythonSample,
  sdkSample,
  validBuyer,
  validRoute,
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
test('the cloud wizard preserves billing and WeChat independently at the same prices', () => {
  const offer = { free: 1, pack: 20, cny: 1990, usd: 499 };
  for (const monthly of [false, true])
    for (const wechat of [false, true]) {
      const prompt = agentPrompt(offer, {
        billing: monthly ? 'monthly' : undefined,
        channels: wechat ? ['alipay', 'wechat', 'creem'] : ['alipay', 'creem'],
      });
      const plan = cloudPricing(prompt);
      assert.equal(plan.monthly, monthly);
      assert.equal(plan.wechat, wechat);
      assert.deepEqual(parsePrompt(plan.pricing), offer);
      if (wechat || monthly) assert.throws(() => parsePrompt(prompt));
    }
});

test('shared domestic price accepts either channel order and spacing', () => {
  for (const pair of ['支付宝和微信支付', '微信 / 支付宝', 'Alipay + WeChat Pay']) {
    const plan = cloudPricing(
      '终身免费 1 次 每月 20 次，国内' + pair + ' 19.90 元，海外 Creem 4.99 美元',
    );
    assert.ok(plan.wechat && plan.monthly);
    assert.deepEqual(parsePrompt(plan.pricing), { free: 1, pack: 20, cny: 1990, usd: 499 });
  }
});

test('a monthly prompt cannot silently enable auto-pay, reset trials or mix plans', () => {
  for (const text of [
    '每月免费1次，每月20次',
    '每月1次免费，每月20次',
    '免费1次，每月20次，每包20次',
    '免费1次，每月20次，自动扣款',
    '免费1次，连续包月20次',
    '免费1次，不要每月20次',
    '免费1次，每年20次',
    '免费1次，每月20次，不要微信支付',
  ]) {
    assert.throws(() =>
      parsePrompt(cloudPricing(text + '，国内支付宝和微信支付19.90元，海外Creem 4.99美元').pricing),
    );
  }
  assert.throws(
    () => cloudPricing('免费1次，每月20次，支付宝19.90元，微信支付18元，海外Creem 4.99美元'),
    /共用/,
  );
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
  assert.equal(server.env.ONEPAY_CONNECT_ROUTE, undefined);
  assert.equal(json, mcpConfig(origin, id, initialPaths, 'cursor'));
  assert.equal(server.type, undefined);
  assert.doesNotMatch(json, /CLOUD_KEY|SITES_TOKEN/);
  assert.ok(sdkSample(id).includes(id));
  assert.ok(mcpConfig('http://127.0.0.1:5185', id, { ...initialPaths, project: '/path/含 空格的项目' }));
  assert.ok(
    mcpConfig(origin, id, { ...initialPaths, project: 'C:\\example\\app', output: 'C:\\example\\copy' }),
  );
});

test('Cursor, Claude Code and Gemini put the selected route only in the server environment', () => {
  const paths = { ...initialPaths, project: '/开发项目/Copy Lab' };
  const route = '/api/tasks/run_v2-1';
  for (const client of ['cursor', 'claude', 'gemini']) {
    const json = mcpConfig(origin, id, paths, client, route);
    const { mcpServers } = JSON.parse(json);
    assert.deepEqual(mcpServers, {
      'onepay-connect': {
        ...(client === 'claude' ? { type: 'stdio' } : {}),
        command: 'node',
        args: ['--env-file=' + paths.variables, paths.repository + '/packages/mcp/connect.js'],
        env: {
          ONEPAY_CONNECT_PROJECT: paths.project,
          ONEPAY_CONNECT_OUT: paths.output,
          ONEPAY_CONNECT_CLOUD: '1',
          ONEPAY_CLOUD_URL: origin,
          ONEPAY_CONNECT_PROJECT_ID: id,
          ONEPAY_CONNECT_ROUTE: route,
        },
      },
    });
  }
});

test('Codex gets TOML with escaped Windows paths and an optional route in the server env table', () => {
  const paths = {
    repository: 'C:\\Code\\One Pay',
    project: 'C:\\项目\\已有应用',
    output: 'C:\\项目\\新副本',
    variables: 'C:\\私有配置\\onepay.env',
  };
  const expected = [
    '[mcp_servers.onepay-connect]',
    'command = "node"',
    'args = ["--env-file=C:\\\\私有配置\\\\onepay.env","C:\\\\Code\\\\One Pay/packages/mcp/connect.js"]',
    '',
    '[mcp_servers.onepay-connect.env]',
    'ONEPAY_CONNECT_PROJECT = "C:\\\\项目\\\\已有应用"',
    'ONEPAY_CONNECT_OUT = "C:\\\\项目\\\\新副本"',
    'ONEPAY_CONNECT_CLOUD = "1"',
    'ONEPAY_CLOUD_URL = "' + origin + '"',
    'ONEPAY_CONNECT_PROJECT_ID = "' + id + '"',
  ].join('\n');
  assert.equal(mcpConfig(origin, id, paths, 'codex'), expected);
  assert.equal(
    mcpConfig(origin, id, paths, 'codex', '/api/write'),
    expected + '\nONEPAY_CONNECT_ROUTE = "/api/write"',
  );
});

test('only static routes accepted by the connector can be added to a client configuration', () => {
  const limit = '/api' + '/abcde'.repeat(41);
  assert.equal(limit.length, 250);
  assert.ok(validRoute(limit));
  assert.ok(validRoute('/api/Task_1/convert-v2'));
  assert.ok(validRoute('/api/task-generate-summary'));
  assert.equal(validRoute(''), false);
  assert.equal(mcpConfig(origin, id, initialPaths, 'unknown'), '');
  for (const route of [
    null,
    ' ',
    limit + 'z',
    '/api',
    '/api/',
    '/api/write/',
    '/api//write',
    '/api/../write',
    '/api/[task]',
    '/api/write?name=value',
    '/api/write#state',
    '/api/write\nNEW_VAR=1',
    '/api/\${env:TOKEN}',
    '/api/$(pwd)',
    '/api/op_test_' + randomBytes(32).toString('hex'),
    '/api/creem_live_sample',
    '/api/github_pat_' + 'x'.repeat(18),
    '/api/sk_live_' + 'x'.repeat(18),
    '/api/-----BEGIN',
    '/api/sk-' + randomBytes(10).toString('hex'),
    '/api/' + 'x'.repeat(40),
    'https://example.com/api/write',
  ]) {
    assert.equal(validRoute(route), false);
    for (const client of ['cursor', 'claude', 'codex', 'gemini'])
      assert.equal(mcpConfig(origin, id, initialPaths, client, route), '');
  }
});

test('Python example only embeds a validated project ID and runs read-only calls', () => {
  const sample = pythonSample(id);
  assert.equal(pythonSample(id + '" or True'), '');
  assert.equal(pythonSample('op_test_' + randomBytes(32).toString('hex')), '');
  assert.ok(sample.includes(id));
  assert.ok(sample.includes('os.environ["ONEPAY_CLOUD_KEY"]'));
  assert.deepEqual(
    [...sample.matchAll(/client\.(\w+)\(/g)].map((m) => m[1]),
    ['project', 'balance', 'usage'],
  );
});

test('invalid paths, unexpected origins and leaked checkout or recovery tokens do not generate usable snippets', () => {
  for (const origin of [
    'not a url',
    'http://billing.example.test',
    'https://example.org/account',
    'https://example.org?token=abc',
    'https://user@example.org',
    'https://$host.example.org',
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
    { output: '/project/$(whoami)' },
    { variables: '/private/key\n[other]' },
    { variables: '/private/ghp_' + randomBytes(14).toString('hex') },
  ])
    for (const client of ['cursor', 'claude', 'codex', 'gemini'])
      assert.equal(mcpConfig(origin, id, { ...initialPaths, ...input }, client), '');
});
