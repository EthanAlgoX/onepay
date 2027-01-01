import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutPage, errorPage, landingPage } from './pages.mjs';

const sample = {
  projectName: '文案助手',
  token: 'receipt_abc',
  nonce: 'csrf_xyz',
  order: {
    id: 'order_0123',
    status: 'pending',
    createdAt: '2027-01-01T01:00:00.500Z',
    amount: 1990,
    channel: 'alipay',
    currency: 'CNY',
    pack: 20,
    remaining: 19,
    customerId: 'internal-buyer-id',
    key: 'private-application-value',
  },
};

test('Developer home documents the local API without browser-side scripts or credentials', () => {
  const html = landingPage();
  assert.match(html, /npm run cloud:init\nnpm run cloud/);
  assert.match(html, /Authorization: Bearer \$ONEPAY_API_KEY/);
  assert.match(html, /127\.0\.0\.1:8787\/v1\/customers\/demo-user\/balance/);
  assert.match(html, /href="\/openapi\.json"/);
  assert.match(html, /href="https:\/\/github\.com\/EthanAlgoX\/onepay\/blob\/main\/docs\/cloud\.md"/);
  assert.doesNotMatch(html, /<script|<link|\bsrc=|op_test_|<form|@import/i);
});

test('Pending checkout posts to the same order, offers both decisions, and withholds private fields', () => {
  const html = checkoutPage(sample);
  assert.match(html, /¥19\.90/);
  assert.match(html, /支付宝 · CNY/);
  assert.match(html, /2027-01-01 01:00:00 UTC/);
  assert.match(html, /模拟环境 · 不会扣款/);
  assert.match(html, /name="referrer" content="strict-origin"/);
  assert.match(html, /<form method="POST" action="\/checkout\/receipt_abc">/);
  assert.match(html, /type="hidden" name="nonce" value="csrf_xyz"/);
  for (const action of ['pay', 'cancel']) {
    assert.ok(html.includes('name="action" value="' + action + '" type="submit"'));
  }
  assert.doesNotMatch(
    html,
    /<script|<link|\bsrc=|https?:|@import|internal-buyer-id|private-application-value/i,
  );
});

test('Settled orders show the final state and cannot resubmit or disclose form tokens', () => {
  for (const [status, label] of [
    ['paid', '模拟支付成功'],
    ['refunded', '已模拟退款'],
    ['cancelled', '订单已取消'],
  ]) {
    const order = { ...sample.order, amount: 499, channel: 'creem', currency: 'USD', status };
    const html = checkoutPage({ ...sample, order });
    assert.ok(html.includes(label));
    assert.ok(html.includes('$4.99') && html.includes('Creem · USD'));
    assert.equal(html.includes('19 次'), status === 'paid');
    assert.doesNotMatch(
      html,
      /<form|<button|csrf_xyz|receipt_abc|internal-buyer-id|private-application-value/,
    );
  }
});

test('Project names, order details, form fields, and error text remain inert', () => {
  const hostile = '<script>alert(1)</script>&" x="untrusted';
  const html = checkoutPage({
    projectName: hostile,
    order: { ...sample.order, id: hostile, currency: hostile, pack: hostile },
    token: 'abc/def?test',
    nonce: hostile,
  });
  assert.match(html, /action="\/checkout\/abc%2Fdef%3Ftest"/);
  for (const content of [html, errorPage(hostile)]) {
    assert.match(content, /&lt;script&gt;alert\(1\)&lt;\/script&gt;&amp;&quot; x=&quot;untrusted/);
    assert.doesNotMatch(content, /<script| x="untrusted/);
  }
  const unknown = checkoutPage({ ...sample, order: { ...sample.order, status: '__proto__' } });
  assert.doesNotMatch(unknown, /<form|<button|csrf_xyz|receipt_abc/);
});
