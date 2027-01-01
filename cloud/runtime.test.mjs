import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { feeSettings, validateBeta } from './runtime.mjs';
const key = () => randomBytes(32).toString('hex');
test('online test collection requires a dedicated test key and a bounded catalog together', () => {
  const apiKey = 'creem_test_' + key(),
    products = [{ amount: 499, productId: 'prod_test' }];
  const env = { ONEPAY_FEE_TEST_API_KEY: apiKey, ONEPAY_FEE_TEST_PRODUCTS: JSON.stringify(products) };
  assert.equal(feeSettings({}), undefined);
  assert.deepEqual(feeSettings(env), { apiKey, products });
  for (const override of [
    { ONEPAY_FEE_TEST_API_KEY: '' },
    { ONEPAY_FEE_TEST_API_KEY: 'creem_live_' + key() },
    ...['', '{}', '[', '[]', JSON.stringify(Array(251).fill(null))].map((ONEPAY_FEE_TEST_PRODUCTS) => ({
      ONEPAY_FEE_TEST_PRODUCTS,
    })),
  ]) {
    assert.throws(
      () => feeSettings({ ...env, ...override }),
      (e) => e.message.includes('ONEPAY_FEE_TEST') && !e.message.includes(apiKey),
    );
  }
});
test('the public beta refuses live, open registration and override credentials', () => {
  const env = {
    ONEPAY_PUBLIC_BETA: '1',
    ONEPAY_DB: '/data/cloud.sqlite',
    ONEPAY_REGISTRATION: 'invite',
    ONEPAY_PUBLIC_URL: 'https://billing.example.org',
    ONEPAY_API_KEY: 'op_test_' + key(),
    ONEPAY_VAULT_KEY: key(),
    ONEPAY_PLAN_MODE: 'mock',
    ONEPAY_ENABLE_LIVE: '0',
    ONEPAY_DIRECT_ENABLE_LIVE: '0',
  };
  assert.equal(validateBeta(env), true);
  assert.equal(validateBeta({}), false);
  for (const prop of [
    'ONEPAY_PUBLIC_BETA',
    'ONEPAY_ENABLE_LIVE',
    'ONEPAY_DIRECT_ENABLE_LIVE',
    'ONEPAY_MERCHANTS_FILE',
    'ONEPAY_VAULT_KEY',
    'ONEPAY_OPERATOR_ID',
    'ONEPAY_ADMIN_KEY',
    'ONEPAY_PUBLIC_URL',
    'ONEPAY_PLAN_MODE',
    'ONEPAY_REGISTRATION',
  ]) {
    assert.throws(() => validateBeta({ ...env, [prop]: 'unsafe' }), /beta configuration/);
  }
});
