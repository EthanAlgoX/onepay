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
    (env.ONEPAY_PAYMENT_ENV ?? 'test') !== 'test' ||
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

// A deployment has a single provider environment. Choosing it cannot authorize
// a checkout by itself. Each adapter retains its credential and opt-in checks.
export function paymentProfile(options) {
  const {
    paymentEnvironment: profile = 'test',
    billing = {},
    merchants = [],
    allowDirectLive = false,
  } = options;
  const mode = billing.mode ?? 'mock';
  const invalid = () => {
    throw Error(
      'Conflicting OnePay payment environment. Use a separate database and matching provider configuration.',
    );
  };
  if (
    !['test', 'live'].includes(profile) ||
    !Array.isArray(merchants) ||
    !['mock', 'test', 'live'].includes(mode)
  )
    invalid();
  const differentKey = (value) =>
    typeof value === 'string' && value.startsWith(profile === 'test' ? 'creem_live_' : 'creem_test_');
  if (
    (mode !== 'mock' && mode !== profile) ||
    differentKey(billing.apiKey) ||
    merchants.some((m) => m?.mode !== profile || differentKey(m.apiKey))
  )
    invalid();
  if (profile === 'test') {
    if (allowDirectLive || billing.allowLive) invalid();
  } else {
    const url = typeof options.origin === 'string' && URL.parse(options.origin);
    const credential = (m) =>
      typeof m.apiKey === 'string' &&
      /^creem_live_[A-Za-z0-9_-]+$/.test(m.apiKey) &&
      typeof m.productId === 'string' &&
      /^prod_[A-Za-z0-9_-]{1,120}$/.test(m.productId) &&
      typeof m.webhookSecret === 'string' &&
      !!m.webhookSecret.trim();
    if (
      url?.protocol !== 'https:' ||
      url.origin !== options.origin ||
      !url.hostname.includes('.') ||
      url.hostname.endsWith('.localhost') ||
      url.hostname.startsWith('127.') ||
      options.betaProxy ||
      options.feeTest ||
      options.vaultKey ||
      !options.file ||
      options.file === ':memory:' ||
      (!merchants.length && mode !== 'live') ||
      (merchants.length &&
        (allowDirectLive !== true ||
          merchants.some((m) => !credential(m) || !/^op_direct_[a-f0-9]{64}$/.test(m.key)))) ||
      (mode === 'live' && (billing.allowLive !== true || !credential(billing)))
    )
      invalid();
  }
  return profile;
}

// Health reports the deployment. Credit packs are always simulated, even in
// a separate self-hosted installation that connects merchant-direct products.
export function routeEnvironment(path, profile, planMode = 'mock') {
  if (
    (path.startsWith('/v1/') && !path.startsWith('/v1/direct/')) ||
    path.startsWith('/checkout/') ||
    /^\/portal\/projects?\/[^/]+\/demo$/.test(path)
  )
    return 'test';
  if (
    path === '/portal/upgrade' ||
    path.startsWith('/portal/purchases/') ||
    path === '/portal/return' ||
    path === '/webhooks/creem'
  )
    return planMode === 'live' ? 'live' : 'test';
  return profile;
}
