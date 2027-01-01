import { existsSync } from 'node:fs';
import { createCloud } from './server.mjs';
process.umask(0o077);
if (existsSync('.data/cloud.env')) process.loadEnvFile('.data/cloud.env');
const env = process.env;
const host = env.ONEPAY_HOST || '127.0.0.1';
const port = Number(env.PORT || 8787);
const origin = env.ONEPAY_PUBLIC_URL || 'http://127.0.0.1:' + port;
if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !env.ONEPAY_PUBLIC_URL)
  throw Error('Set ONEPAY_PUBLIC_URL when binding a non-loopback interface');
if (!env.ONEPAY_API_KEY) throw Error('Run npm run cloud:init locally or set ONEPAY_API_KEY');
const mode = env.ONEPAY_PLAN_MODE || 'mock';
const server = createCloud({
  registration:
    env.ONEPAY_REGISTRATION === '1' || (!env.ONEPAY_REGISTRATION && !origin.startsWith('https://')),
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
    'OnePay 0.5.1 / project orders: simulated / platform plan: ' + mode + ' / ' + new URL(origin).origin,
  ),
);
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close());
