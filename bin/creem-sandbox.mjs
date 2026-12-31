// Explicit developer command. Never create stores from the browser or on app startup.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

const folder = resolve('.data');
const tokenFile = resolve(folder, 'creem-claim.json');
const settings = resolve(folder, 'sandbox.json');
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const save = (path, data) =>
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
async function post(path, apiKey, body) {
  const r = await fetch('https://test-api.creem.io/v1/' + path, {
    method: 'POST',
    headers: {
      'User-Agent': 'OnePay-Codex/0.2',
      ...(apiKey ? { 'x-api-key': apiKey, 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  });
  if (!r.ok) {
    console.error(
      'Creem 测试接口返回 HTTP',
      r.status,
      r.status === 429 ? '请稍后重试' : '请检查网络及测试店铺状态',
    );
    throw Error();
  }
  return await r.json();
}
try {
  process.umask(0o077);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const saved = existsSync(settings) ? read(settings) : {};
  if (
    saved.CREEM_TEST_API_KEY ||
    saved.CREEM_TEST_PRODUCT_ID ||
    process.env.CREEM_TEST_API_KEY ||
    process.env.CREEM_TEST_PRODUCT_ID ||
    (existsSync('.env.local') &&
      /^\s*CREEM_TEST_(API_KEY|PRODUCT_ID)[ \t]*=[ \t]*[^\s#]/m.test(readFileSync('.env.local', 'utf8')))
  ) {
    console.log('已有 Creem 配置，未创建或替换。');
  } else {
    if (!existsSync(tokenFile)) save(tokenFile, await post('sandboxes'));
    const sandbox = read(tokenFile);
    if (!sandbox.apiKey?.startsWith('creem_test_') || !sandbox.claimToken) throw Error();
    const p = await post('products', sandbox.apiKey, {
      external_id: 'onepay-briefly-20-usd499',
      name: 'Briefly · 20 reports',
      description: 'One prepaid pack of 20 report generations for testing OnePay checkout.',
      price: 499,
      currency: 'USD',
      billing_type: 'onetime',
      tax_mode: 'inclusive',
      tax_category: 'saas',
      status: 'active',
      abandoned_cart_recovery_enabled: false,
    });
    if (
      !p.id?.startsWith('prod_') ||
      p.mode !== 'test' ||
      p.price !== 499 ||
      p.currency !== 'USD' ||
      p.billing_type !== 'onetime'
    ) {
      console.error('商品属性核对未通过。', p.mode, p.price, p.currency, p.billing_type);
      throw Error();
    }
    const next = settings + '.' + randomUUID();
    save(next, {
      ...(existsSync(settings) ? read(settings) : {}),
      CREEM_TEST_PACK: '20',
      CREEM_TEST_API_KEY: sandbox.apiKey,
      CREEM_TEST_PRODUCT_ID: p.id,
    });
    renameSync(next, settings);
    console.log('已配置 Creem 官方测试店铺，20 次包 $4.99。刷新工作台即可使用。');
    console.log(
      '如需保留，请在',
      new Date(sandbox.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }),
      '北京时间之前，使用 .data/creem-claim.json 内的 claimToken 在 https://creem.io/claim 认领。请勿分享该文件。',
    );
  }
} catch {
  console.error('未完成配置。已保存的私密文件会保留，请核对本地文件权限和网络后重试。');
  process.exitCode = 1;
}
