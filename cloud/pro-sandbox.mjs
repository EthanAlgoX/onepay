// Explicit local command. Only the official test API can be reached here.
// Keep the simulator as the default, even after this command succeeds.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const claimFile = '.data/creem-claim.json';
const settings = '.data/plan-test.env';
const save = (file, data) => writeFileSync(file, data, { mode: 0o600, flag: 'wx' });
async function post(path, key, body) {
  const response = await fetch('https://test-api.creem.io/v1/' + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      'User-Agent': 'OnePay/0.5 test',
      ...(key ? { 'x-api-key': key, 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  return response.json();
}
async function prepare() {
  process.umask(0o077);
  mkdirSync('.data', { recursive: true, mode: 0o700 });
  if (existsSync(settings)) return console.log('已保留 .data/plan-test.env，未覆盖已有配置。');
  if (!existsSync(claimFile)) {
    const store = await post('sandboxes');
    if (!store.apiKey?.startsWith('creem_test_') || !store.claimToken) throw Error('Invalid store');
    save(claimFile, JSON.stringify(store) + '\n');
  }
  const { apiKey, expiresAt } = JSON.parse(readFileSync(claimFile, 'utf8'));
  if (!/^creem_test_[\w-]+$/.test(apiKey)) throw Error('Invalid test key');
  const product = await post('products', apiKey, {
    name: 'OnePay Pro · Test',
    description: 'One-time upgrade to 10 test projects in the OnePay billing developer portal.',
    external_id: 'onepay-platform-pro-usd990',
    price: 990,
    currency: 'USD',
    billing_type: 'onetime',
    tax_mode: 'inclusive',
    tax_category: 'saas',
    status: 'active',
    abandoned_cart_recovery_enabled: false,
  });
  if (
    product.mode !== 'test' ||
    !/^prod_[A-Za-z0-9_-]+$/.test(product.id) ||
    product.currency !== 'USD' ||
    product.price !== 990 ||
    product.billing_type !== 'onetime' ||
    product.status !== 'active'
  )
    throw Error('Invalid product');
  save(
    settings,
    [
      'ONEPAY_PLAN_MODE=test',
      'ONEPAY_PRO_CENTS=990',
      'ONEPAY_CREEM_PRODUCT_ID=' + product.id,
      'ONEPAY_CREEM_API_KEY=' + apiKey,
      '',
    ].join('\n'),
  );
  console.log('已保存 Creem 测试商品配置。未开启真实收款或修改默认模拟服务。');
  console.log(
    '未认领店铺有效期至',
    new Date(expiresAt).toISOString(),
    '。请妥善保管 .data/creem-claim.json 。',
  );
}
prepare().catch((e) => {
  console.error(
    '测试商品未就绪，请检查本机测试店铺和网络。',
    /^HTTP \d+$/.test(e.message) ? e.message : '',
  );
  process.exitCode = 1;
});
