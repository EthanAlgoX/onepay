// No sandbox or beta can be switched into live mode by a partial configuration.
export function feeSettings(env) {
  const apiKey = env.ONEPAY_FEE_TEST_API_KEY;
  const items = env.ONEPAY_FEE_TEST_PRODUCTS;
  if (!apiKey && !items) return undefined;
  try {
    if (!/^creem_test_[a-zA-Z0-9_-]{1,500}$/.test(apiKey) || !items || items.length > 65536)
      throw Error();
    const products = JSON.parse(items);
    if (!Array.isArray(products) || !products.length || products.length > 250) throw Error();
    return { apiKey, products };
  } catch {
    throw Error(
      'Set ONEPAY_FEE_TEST_API_KEY and ONEPAY_FEE_TEST_PRODUCTS together with test-only values.',
    );
  }
}

export function validateBeta(env) {
  if (!env.ONEPAY_PUBLIC_BETA || env.ONEPAY_PUBLIC_BETA === '0') return false;
  const url = URL.parse(env.ONEPAY_PUBLIC_URL);
  if (
    env.ONEPAY_PUBLIC_BETA !== '1' ||
    env.ONEPAY_REGISTRATION !== 'invite' ||
    env.ONEPAY_ENABLE_LIVE !== '0' ||
    env.ONEPAY_DIRECT_ENABLE_LIVE !== '0' ||
    env.ONEPAY_PLAN_MODE !== 'mock' ||
    env.ONEPAY_ADMIN_KEY ||
    env.ONEPAY_OPERATOR_ID ||
    env.ONEPAY_MERCHANTS_FILE ||
    env.ONEPAY_CREEM_API_KEY ||
    env.ONEPAY_CREEM_WEBHOOK_SECRET ||
    !env.ONEPAY_DB ||
    env.ONEPAY_DB === ':memory:' ||
    !/^op_test_[0-9a-f]{64}$/.test(env.ONEPAY_API_KEY) ||
    !/^[0-9a-f]{64}$/.test(env.ONEPAY_VAULT_KEY) ||
    url?.protocol !== 'https:' ||
    url.origin !== env.ONEPAY_PUBLIC_URL ||
    !url.hostname.includes('.') ||
    url.hostname.endsWith('.localhost') ||
    url.hostname.startsWith('127.')
  )
    throw Error('Invalid public beta configuration. Use the isolated HTTPS invite-only test profile.');
  return true;
}
