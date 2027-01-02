import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePrompt } from '../lib/prompt';

const en = 'Give each user 3 free uses, then 20 credits for CNY 19.90 via Alipay or USD 4.99 via Creem.';
const zh =
  '给我的项目接入 OnePay，每人免费使用 3 次，之后支付宝 19.9 元或 Creem 4.99 美元购买 20 次，自动生成代码并验证收费流程。';

test('English, Chinese and symbol quotes produce identical integer prices', () => {
  for (const quote of [
    en,
    zh,
    '3 free uses, then 20 credits for ¥19.90 via Alipay or $4.99 via Creem.',
    '3 free uses then 20 credits for 19.90 CNY or 4.99 USD',
    '3 free uses, then charge ¥19.90 via Alipay or $4.99 via Creem for 20 credits.',
    '3 free credits, then buy a 20-credit pack for Alipay: CNY 19.90 or Creem: USD 4.99.',
    'Each user gets ３ free images; ２０ additional images for ＄4.99 (Creem) / ￥19.9 (Alipay)',
    '3 free requests per user. Sell 20 more for RMB 19.9 and US$4.99.',
  ])
    assert.deepEqual(parsePrompt(quote), { free: 3, pack: 20, cny: 1990, usd: 499 }, quote);
});

test('boundaries, minor units, and explicit zero trial', () => {
  assert.deepEqual(parsePrompt('No free uses, 1 credit for ¥0.01 or $0.29'), {
    free: 0,
    pack: 1,
    cny: 1,
    usd: 29,
  });
  assert.deepEqual(
    parsePrompt('Offer one free rewrite. Sell 20 more for ¥19.90 via Alipay or US$4.99 via Creem.'),
    { free: 1, pack: 20, cny: 1990, usd: 499 },
  );
  assert.deepEqual(parsePrompt('100000 free calls, 100000 calls for $999999.99 or CNY 999999.99'), {
    free: 100000,
    pack: 100000,
    cny: 99999999,
    usd: 99999999,
  });
});

test('do not silently discard extra terms or infer conflicting or missing information', () => {
  for (const invalid of [
    '20 credits for ¥19 or $4',
    '3 free uses, then ¥19 or $4',
    '100001 free uses, 20 credits for ¥19 or $4',
    ...['0', '-5', '100001', '0.5'].map((n) => '3 free uses, ' + n + ' credits for ¥19 or $4'),
    ...[
      'USD 4 via Alipay or CNY 19 via Creem',
      'Creem: ¥19 or Alipay: $4',
      '¥19 or $4 via Stripe',
      'Alipay: ¥19 via Alipay or $4',
      '19 or $4',
      '¥19 USD or $4',
      '$19 or $4',
      '¥19 or ¥20 or $4',
      '¥19 only',
      '¥19 monthly or $4',
      '¥19 or $4 per month',
      '¥19 or $4 for 30 days',
      '¥19 or $4 after a 10% discount',
      '¥19 or $4, then $9',
      '¥19–20 or $4',
      '-¥19 or $4',
      '¥19 or USD -4',
      '¥19 or $0',
      '¥19.999 or $4',
      '¥1000000 or $4',
      '¥1,000 or $4',
      '¥1,234 USD',
      '¥19 or $4.00.99',
    ].map((prices) => '3 free uses, then 20 credits for ' + prices),
  ])
    assert.throws(() => parsePrompt(invalid), /[a-z]/i, invalid);
  for (const invalid of [
    zh.replace('19.9 元', '-CNY 19.9'),
    zh.replace('支付宝 19.9 元或 Creem 4.99 美元', '4.99 美元用支付宝或 19.90 元用 Creem'),
    zh.replace('支付宝 19.9 元或 Creem 4.99 美元', '支付宝 US$4.99 或 19.90 元'),
    zh + '自动扣款',
    zh + 'discount',
    zh + 'recurring',
    en.repeat(20),
  ])
    assert.throws(() => parsePrompt(invalid));
});

test('do not accept or echo credentials in either language', () => {
  for (const quote of [en, zh])
    for (const secret of [
      'op_test_sample',
      'creem_live_example',
      'whsec_example',
      'api key=private',
      'https://example.com',
    ]) {
      assert.throws(
        () => parsePrompt(quote + ' ' + secret),
        (error: Error) => /移除|Remove/.test(error.message) && !error.message.includes(secret),
      );
    }
});
