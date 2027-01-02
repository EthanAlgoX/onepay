import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectChannel } from '@onepay-dev/sdk/channels';

const project = Object.freeze({
  mode: 'test',
  enabled: true,
  channels: Object.freeze(['wechat', 'creem', 'alipay']),
  offer: Object.freeze({ free: 1, pack: 20, cny: 1990, usd: 499 }),
  name: 'Private project data',
  checkoutUrl: 'https://example.invalid',
});

test('channel preview preserves the project order, asks on ties and returns only the quote', () => {
  const request = Object.freeze({ currency: 'CNY' });
  const choice = {
    status: 'choose',
    candidates: ['wechat', 'alipay'],
    channel: null,
    currency: 'CNY',
    reason: 'choose_channel',
    amount: 1990,
  };
  assert.deepEqual(selectChannel(project, request), choice);
  assert.deepEqual(selectChannel(project, { ...request, auto: false }), choice);
  const auto = { ...request, auto: true };
  assert.deepEqual(selectChannel(project, auto), {
    ...choice,
    status: 'selected',
    channel: 'wechat',
    reason: 'project_order',
  });
  assert.deepEqual(selectChannel(project, { ...auto, preferred: 'alipay' }), {
    ...choice,
    status: 'selected',
    channel: 'alipay',
    reason: 'preferred',
  });
  assert.deepEqual(selectChannel(project, { currency: 'USD' }), {
    status: 'selected',
    candidates: ['creem'],
    channel: 'creem',
    currency: 'USD',
    amount: 499,
    reason: 'only_match',
  });
});

test('missing or conflicting channels cannot fall back to a different choice or currency', () => {
  const onlyAlipay = { ...project, channels: ['alipay'] };
  const blocked = { status: 'unavailable', channel: null, currency: 'CNY', amount: null };
  for (const auto of [false, true]) {
    const request = { currency: 'CNY', auto };
    assert.deepEqual(selectChannel(onlyAlipay, { ...request, preferred: 'wechat' }), {
      ...blocked,
      candidates: ['alipay'],
      reason: 'preference_unavailable',
    });
    assert.deepEqual(selectChannel(project, { ...request, preferred: 'creem' }), {
      ...blocked,
      candidates: ['wechat', 'alipay'],
      reason: 'currency_mismatch',
    });
    assert.deepEqual(selectChannel(onlyAlipay, { currency: 'USD', auto }), {
      ...blocked,
      candidates: [],
      currency: 'USD',
      reason: 'no_channel',
    });
    assert.deepEqual(selectChannel({ ...project, enabled: false }, request), {
      ...blocked,
      candidates: [],
      reason: 'project_paused',
    });
  }
});

test('each supported channel set respects currency, preference and opt-in', () => {
  const all = ['alipay', 'wechat', 'creem', 'stripe'];
  for (let mask = 1; mask < 1 << all.length; mask++) {
    const channels = all.filter((_, index) => mask & (1 << index));
    for (const currency of ['CNY', 'USD']) {
      const allowed = currency === 'CNY' ? ['alipay', 'wechat'] : ['creem', 'stripe'];
      const candidates = channels.filter((option) => allowed.includes(option));
      for (const preferred of [undefined, ...all]) {
        for (const auto of [false, true]) {
          const result = selectChannel({ ...project, channels }, { currency, preferred, auto });
          assert.equal(result.currency, currency);
          assert.deepEqual(result.candidates, candidates);
          if (!candidates.length || (preferred && !candidates.includes(preferred))) {
            assert.equal(result.status, 'unavailable');
            assert.equal(result.channel, null);
            assert.equal(result.amount, null);
          } else if (!preferred && !auto && candidates.length > 1) {
            assert.equal(result.status, 'choose');
            assert.equal(result.channel, null);
          } else {
            assert.equal(result.status, 'selected');
            assert.equal(result.channel, preferred ?? candidates[0]);
            assert.equal(result.amount, currency === 'CNY' ? 1990 : 499);
          }
        }
      }
    }
  }
});

test('invalid requests and malformed or non-test projects fail without echoing raw values', () => {
  const request = { currency: 'CNY' };
  for (const invalid of [
    null,
    [],
    {},
    { currency: 'usd' },
    { currency: 'EUR' },
    { ...request, preferred: 'private' },
    { ...request, preferred: null },
    { ...request, auto: 1 },
    { ...request, auto: 'false' },
    Object.assign(Object.create({ auto: true }), request),
    { ...request, amount: 100 },
    { ...request, customerId: 'private' },
    { ...request, channels: ['alipay'] },
  ]) {
    assert.throws(() => selectChannel(project, invalid), {
      name: 'TypeError',
      message: 'Invalid channel request.',
    });
  }
  for (const invalid of [
    null,
    {},
    { ...project, mode: 'live' },
    { ...project, enabled: 'true' },
    { ...project, channels: undefined },
    { ...project, channels: [] },
    { ...project, channels: ['private'] },
    { ...project, channels: ['alipay', 'alipay'] },
    { ...project, channels: Array(1) },
    { ...project, offer: null },
    { ...project, offer: { cny: 1, usd: 0 } },
    { ...project, offer: { cny: 1.23, usd: 1 } },
    { ...project, offer: { cny: 1, usd: 100_000_000 } },
  ]) {
    assert.throws(() => selectChannel(invalid, request), {
      name: 'TypeError',
      message: 'Invalid test project.',
    });
  }
});
