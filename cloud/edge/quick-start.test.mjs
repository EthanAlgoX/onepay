import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCommand, matchReceipt, sentence } from './quick-start.mjs';
import { parsePrompt } from '../../lib/prompt.ts';

const offer = { free: 3, pack: 20, cny: 1990, usd: 499 };
const settings = { demo: true, text: sentence(offer, false) };
const demo = buildCommand(settings);
const result = {
  mode: 'local',
  framework: 'next',
  route: '/api/rewrite',
  offer,
  identity: 'browser',
  bridge: true,
  productionReady: false,
  executedApplication: false,
  copy: 'primary',
  written: true,
  verified: true,
  verifiedFiles: 25,
  acceptance: { source: 'snapshot', sourceMatched: true, files: { compared: 30 } },
  simulations: { alipay: 'passed', creem: 'passed' },
};
const compare = (patch, plan = demo) => matchReceipt(JSON.stringify({ ...result, ...patch }), plan);

test('both languages round-trip the canonical prompt including single units and limits', () => {
  for (const english of [false, true])
    for (const price of [
      offer,
      { free: 1, pack: 1, cny: 1, usd: 5 },
      { free: 0, pack: 100000, cny: 99999999, usd: 100 },
    ]) {
      const text = sentence(price, english);
      assert.deepEqual(parsePrompt(text), price);
      assert.equal(
        buildCommand({ demo: true, text, english }).command,
        'npx https://onepay.runs-at.dev/cli.tgz integrate --demo --prompt "' + text + '" --json',
      );
    }
});
test('only canonical numeric terms and bounded path segments enter the command', () => {
  const project = { ...settings, demo: false, route: '/api/write', name: 'a-2', action: 'check' };
  const command = buildCommand(project).command;
  assert.ok(command.includes('integrate --route /api/write --name a-2 --prompt'));
  assert.ok(command.endsWith('--check --json'));
  for (const patch of [
    { route: '/api/pay;whoami' },
    { route: '/api/ab\n' },
    { route: '/api/[...id]' },
    { name: '-flag' },
    { name: 'x&&y' },
    { text: '免费 3 次 每月 10 元' },
    { text: settings.text + ' token=foo' },
    { action: 'bad' },
  ]) {
    assert.equal(buildCommand({ ...project, ...patch }).command, undefined);
  }
  const malicious = buildCommand({ ...project, text: settings.text + '$(echo foo) `foo` "' });
  if (malicious.command) assert.equal(malicious.command, command);
});
test('local JSON must describe the selected route, prices and both simulations', () => {
  assert.equal(compare({}), 'passed');
  for (const patch of [
    { mode: 'cloud' },
    { billing: 'monthly' },
    { acceptance: { sourceMatched: true, files: { compared: 30 } } },
    { offer: { ...offer, interval: 'month' } },
    { productionReady: true },
    { executedApplication: true },
    { verified: false },
    { verifiedFiles: 0 },
    { identity: 'server' },
    { route: '/api/other' },
    { acceptance: { sourceMatched: false } },
    { simulations: { alipay: 'passed' } },
    { offer: { ...offer, cny: 990 } },
  ])
    assert.notEqual(compare(patch), 'passed');
  const own = buildCommand({ ...settings, demo: false, route: '/api/write', action: 'verify' });
  assert.equal(
    compare({ route: '/api/write', framework: 'hono', written: false, bridge: false }, own),
    'manual',
  );
  assert.equal(compare({ route: '/api/write' }, own), 'action');
});
test('preflight is distinct from acceptance and errors do not echo pasted data', () => {
  const pre = { verified: undefined, ready: true, written: false, state: 'missing' };
  assert.equal(compare(pre), 'preflight');
  assert.equal(compare(pre, buildCommand({ ...settings, action: 'check' })), 'checked');
  for (const raw of ['{}', '[]', 'null', '?', 'a'.repeat(16385)])
    assert.equal(matchReceipt(raw, demo), 'invalid');
  assert.equal(matchReceipt('{"token":"creem_test_hidden"}', demo), 'secret');
  assert.equal(compare({ written: false, error: { code: 'copy_diverged', message: 'foo' } }), 'copy');
  assert.equal(compare({ written: false, error: { code: '__proto__' } }), 'failed');
  assert.equal(compare({ error: { code: 'verification_failed' } }), 'retained');
});
