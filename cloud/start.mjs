import { existsSync, readFileSync, statSync } from 'node:fs';
import { feeSettings, validateBeta } from './runtime.mjs';
import { createCloud } from './server.mjs';
process.umask(0o077);
if (existsSync('.data/cloud.env')) process.loadEnvFile('.data/cloud.env');
if (existsSync('.data/operator.env')) process.loadEnvFile('.data/operator.env');
const env = process.env;
const paymentEnvironment = env.ONEPAY_PAYMENT_ENV ?? 'test';
if (
  !['0', '1'].includes(env.ONEPAY_DIRECT_ENABLE_LIVE ?? '0') ||
  !['0', '1'].includes(env.ONEPAY_ENABLE_LIVE ?? '0') ||
  !['test', 'live'].includes(paymentEnvironment) ||
  (paymentEnvironment === 'live' && !env.ONEPAY_DB)
)
  throw Error('Invalid OnePay payment environment or missing dedicated database.');
const betaProxy = validateBeta(env);
const operatorId = betaProxy
  ? (await import('./beta-init.mjs')).loadBetaOperator(
      env.ONEPAY_DB,
      env.ONEPAY_VAULT_KEY,
      env.ONEPAY_API_KEY,
      env.ONEPAY_PUBLIC_URL,
    )
  : env.ONEPAY_OPERATOR_ID;
const host = env.ONEPAY_HOST || '127.0.0.1';
const port = Number(env.PORT || 8787);
const origin = env.ONEPAY_PUBLIC_URL || 'http://127.0.0.1:' + port;
if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !env.ONEPAY_PUBLIC_URL)
  throw Error('Set ONEPAY_PUBLIC_URL when binding a non-loopback interface');
if (!env.ONEPAY_API_KEY) throw Error('Run npm run cloud:init locally or set ONEPAY_API_KEY');
const mode = env.ONEPAY_PLAN_MODE || 'mock';
function merchantSettings(file) {
  if (!file) return [];
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 1048576) throw Error();
    const list = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(list)) throw Error();
    return list;
  } catch {
    throw Error('Check ONEPAY_MERCHANTS_FILE. Expected a private JSON array up to 1 MiB.');
  }
}
const merchants = merchantSettings(env.ONEPAY_MERCHANTS_FILE);
const server = createCloud({
  paymentEnvironment,
  merchants,
  vaultKey: env.ONEPAY_VAULT_KEY,
  operatorId,
  betaProxy,
  feeTest: feeSettings(env),
  allowDirectLive: env.ONEPAY_DIRECT_ENABLE_LIVE === '1',
  registration:
    env.ONEPAY_REGISTRATION === 'invite'
      ? 'invite'
      : env.ONEPAY_REGISTRATION === '1' || (!env.ONEPAY_REGISTRATION && !origin.startsWith('https://')),
  billing: {
    mode,
    amount: Number(env.ONEPAY_PRO_CENTS || 990),
    apiKey: env.ONEPAY_CREEM_API_KEY,
    productId: env.ONEPAY_CREEM_PRODUCT_ID,
    webhookSecret: env.ONEPAY_CREEM_WEBHOOK_SECRET,
    autoSync: (env.ONEPAY_PLAN_AUTO_SYNC || '1') === '1',
    allowLive: env.ONEPAY_ENABLE_LIVE === '1',
  },
  origin,
  file: env.ONEPAY_DB || '.data/cloud.sqlite',
  apiKey: env.ONEPAY_API_KEY,
  adminKey: env.ONEPAY_ADMIN_KEY,
  holdSeconds: Number(env.ONEPAY_HOLD_SECONDS || 300),
});
server.listen(port, host, () =>
  console.log(
    'OnePay 0.8.0 / credit packs: simulated / direct: ' +
      (merchants.some((m) => m.mode === 'live')
        ? 'LIVE'
        : merchants.length || env.ONEPAY_VAULT_KEY
          ? 'test'
          : 'off') +
      ' / platform plan: ' +
      mode +
      ' / ' +
      new URL(origin).origin,
  ),
);
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close());
