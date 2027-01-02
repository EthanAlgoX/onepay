import assert from 'node:assert/strict';
import test from 'node:test';
import { containsCredential, createBook } from '../cloud/edge/book.mjs';
import { projectSnapshot } from '../cloud/edge/api.mjs';
import { checkoutPage } from '../cloud/pages.mjs';
import { cloudPricing } from '../cloud/edge/pricing.mjs';
import { agentPrompt, validBuyer } from '../cloud/edge/onboarding.ts';
import { parsePrompt } from '../lib/prompt.ts';
import { runChannel } from '../cloud/edge/diagnostics.mjs';
import { usageCSV, usageReport } from '../cloud/edge/usage.mjs';
import { analyticsView, analyticsCSV } from '../cloud/edge/analytics.mjs';
import { selectChannel } from '../packages/sdk/channels.js';

const now = Date.UTC(2028, 0, 31, 15);
const origin = 'https://onepay.example.test';
const id = 'prj_' + 'a'.repeat(32);
const offer = { free: 0, pack: 20, cny: 1990, usd: 499 };
const customerId = 'trial-buyer';
const channels = ['alipay', 'wechat', 'creem', 'stripe'];
const project = (config = {}) =>
  projectSnapshot(
    { id, name: 'Sample', enabled: 1, offer: JSON.stringify({ ...offer, ...config }) },
    {},
    now,
  );

test('cloud-only pairing preserves trial, prices, manual period and independent channel flags', () => {
  for (const monthly of [false, true])
    for (const wechat of [false, true]) {
      const input = agentPrompt(offer, {
        billing: monthly ? 'monthly' : undefined,
        channels: channels.filter((c) => wechat || c !== 'wechat'),
      });
      assert.match(input, /Creem 和 Stripe 4.99 美元/);
      assert.throws(() => parsePrompt(input));
      for (const pair of ['Creem 和 Stripe', 'stripe/Creem', 'Creem + Stripe', 'Stripe and Creem']) {
        const result = cloudPricing(input.replace('Creem 和 Stripe', pair));
        assert.equal(result.stripe, true);
        assert.equal(result.wechat, wechat);
        assert.equal(result.monthly, monthly);
        assert.deepEqual(parsePrompt(result.pricing), offer);
      }
      for (const invalid of [
        'Stripe',
        'Creem 和 Stripe 和 Stripe',
        'Creem 5 美元，Stripe',
        '停用 Stripe 和 Creem',
        '关闭 Creem 和 Stripe',
        'Creem 和 Stripe_live',
      ]) {
        assert.throws(() =>
          parsePrompt(cloudPricing(input.replace('Creem 和 Stripe', invalid)).pricing),
        );
      }
    }
});

test('copied credentials are rejected before checkout and never echoed in pricing hints', () => {
  for (const prefix of ['sk_' + 'test_', 'sk_' + 'live_', 'rk_' + 'test_', 'rk_' + 'live_']) {
    const synthetic = prefix + 'x'.repeat(22);
    assert.ok(containsCredential(synthetic));
    assert.equal(validBuyer(synthetic), false);
    assert.throws(() => cloudPricing(agentPrompt(offer, { channels }) + ' ' + synthetic), {
      message: '模拟支付无需渠道密钥，请移除后重试。',
    });
  }
});

test('Stripe requires explicit opt-in and USD, without changing legacy balances or usage CSV', () => {
  for (const config of [{}, { stripe: false }, { stripe: 1 }, { stripe: 'true' }]) {
    const state = {};
    const p = project(config);
    assert.deepEqual(p.channels, ['alipay', 'creem']);
    const ledger = createBook(p, state, origin, now);
    assert.throws(() => ledger.checkout({ channel: 'stripe', customerId }, 'item-1'), {
      code: 'channel_disabled',
    });
    assert.ok(!Object.hasOwn(ledger.balance(customerId), 'stripe'));
    assert.doesNotMatch(usageCSV(usageReport(state, now).days), /stripe/);
  }
  const p = project({ stripe: true, wechat: true });
  assert.deepEqual(p.channels, channels);
  assert.deepEqual(p.offer, offer);
  assert.equal(selectChannel(p, { currency: 'CNY', preferred: 'stripe' }).reason, 'currency_mismatch');
  assert.equal(selectChannel(p, { currency: 'USD' }).status, 'choose');
  assert.deepEqual(selectChannel(p, { currency: 'USD' }).candidates, ['creem', 'stripe']);
  assert.equal(selectChannel(p, { currency: 'USD', preferred: 'stripe' }).amount, 499);
});

test('simulated Stripe renders the actual discount, deduplicates payment, tracks credits and reverses fees', () => {
  const state = {};
  const ledger = createBook(project({ stripe: true }), state, origin, now);
  const create = () =>
    ledger.checkout({ channel: 'stripe', customerId }, 'item-1', {
      linkId: 'link-test',
      couponId: 'coupon-test',
      discount: 100,
    });
  const order = create();
  assert.equal(order.id, create().id);
  assert.equal(order.currency, 'USD');
  assert.equal(order.amount, 399);
  assert.equal(order.listAmount, 499);
  const pending = ledger.page(order.checkoutUrl.split('/').at(-1));
  const html = checkoutPage(pending);
  assert.match(html, /Stripe · USD/);
  assert.match(html, /\$3\.99/);
  assert.doesNotMatch(html, /stripe\.com|<script|type="tel"/i);
  assert.equal(ledger.balance(customerId).available, 0);
  const pay = () => ledger.page(pending.token, 'pay', pending.nonce).order;
  assert.equal(pay().fee, 4);
  assert.equal(pay().remaining, 20);
  const task = () => ledger.reserve({ customerId, taskId: 'request-1' });
  const hold = task();
  assert.equal(hold.source, 'stripe');
  ledger.settle(hold.id, 'commit');
  assert.equal(task().status, 'committed');
  const balance = ledger.balance(customerId);
  assert.equal(balance.creem, 0);
  assert.equal(balance.stripe, 19);
  assert.equal(balance.available, 19);
  assert.equal(ledger.totals().CNY.amount, 0);
  assert.equal(ledger.totals().USD.net, 395);
  ledger.refund(order.id);
  assert.equal(ledger.balance(customerId).stripe, 0);
  assert.equal(ledger.totals().USD.net, 0);
  const usage = usageReport(state, now);
  assert.equal(usage.totals[7].stripe, 1);
  assert.equal(usage.totals[7].creem, 0);
  assert.equal(usage.totals[7].paid, 1);
  const lines = usageCSV(usage.days).trimEnd().split('\r\n');
  assert.match(lines[0], /,stripe$/);
  assert.match(lines.at(-1), /,1$/);
});

test('manual Stripe month competes with Creem and passes isolated purchase and refund diagnostics', () => {
  const p = project({ stripe: true, wechat: true, billing: 'monthly' });
  const ledger = createBook(p, {}, origin, now);
  const create = (channel) =>
    ledger.page(ledger.checkout({ channel, customerId }, channel).checkoutUrl.split('/').at(-1));
  const stripe = create('stripe');
  const creem = create('creem');
  const pay = (o) => ledger.page(o.token, 'pay', o.nonce).order;
  assert.equal(pay(stripe).periodEnd, '2028-02-29T15:00:00.000Z');
  assert.equal(pay(creem).status, 'cancelled');
  assert.equal(ledger.balance(customerId).subscription.channel, 'stripe');
  for (const automatic of [false, true])
    assert.equal(runChannel(p, origin, 'stripe', automatic).status, 'passed');
});

test('Stripe and Creem have separate conversion rates and a shared USD subtotal', () => {
  const row = {
    projectId: id,
    day: '2028-01-31',
    orders: 1,
    refunds: 0,
    gross: 499,
    refunded: 0,
    fee: 5,
  };
  const report = {
    asOf: new Date(now).toISOString(),
    projects: [{ id, name: 'Demo' }],
    rows: ['stripe', 'creem'].map((channel) => ({ ...row, channel })),
    unpaid: [{ projectId: id, day: row.day, channel: 'stripe', pending: 2, cancelled: 0 }],
  };
  const result = analyticsView(report, 7);
  assert.equal(result.totals.CNY.net, 0);
  assert.equal(result.totals.USD.net, 988);
  assert.equal(result.channels.stripe.net, 494);
  assert.equal(result.byChannel.creem.placed, 1);
  assert.equal(result.byChannel.stripe.placed, 3);
  assert.match(analyticsCSV(result.rows), /,stripe,USD,1,0,499,0,5,494/);
});
