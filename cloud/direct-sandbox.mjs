// Prepare an isolated, loopback-only test instance without calling either provider.
// A fresh directory prevents partial re-runs from replacing a merchant key.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

process.umask(0o077);
function prepare() {
  let data;
  try {
    data = JSON.parse(readFileSync('.data/sandbox.json', 'utf8'));
  } catch {
    throw Error('请先运行 npm run sandbox:creem 准备官方测试商品。');
  }
  const { CREEM_TEST_API_KEY: apiKey, CREEM_TEST_PRODUCT_ID: productId, CREEM_TEST_PACK: pack } = data;
  if (
    typeof apiKey !== 'string' ||
    !/^creem_test_[\w-]+$/.test(apiKey) ||
    typeof productId !== 'string' ||
    !/^prod_[\w-]{1,120}$/.test(productId) ||
    String(pack) !== '20'
  )
    throw Error('仅支持当前示例的 Creem 测试密钥与 20 次测试商品。');
  const dir = resolve('.data/direct-test');
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch {
    throw Error('无法创建 .data/direct-test，请检查目录。已有文件不会被覆盖。');
  }
  const secret = () => randomBytes(32).toString('hex');
  const key = 'op_direct_' + secret();
  const save = (name, body) => writeFileSync(resolve(dir, name), body, { mode: 0o600, flag: 'wx' });
  save(
    'merchants.json',
    JSON.stringify([{ projectId: 'prj_default', mode: 'test', apiKey, productId, key }]) + '\n',
  );
  save(
    'server.env',
    [
      'ONEPAY_API_KEY=op_test_' + secret(),
      'ONEPAY_ADMIN_KEY=',
      'ONEPAY_HOST=127.0.0.1',
      'PORT=8796',
      'ONEPAY_PUBLIC_URL=http://127.0.0.1:8796',
      'ONEPAY_DB=.data/direct-test/test.sqlite',
      'ONEPAY_REGISTRATION=0',
      'ONEPAY_OPERATOR_ID=',
      'ONEPAY_VAULT_KEY=',
      'ONEPAY_FEE_TEST_API_KEY=',
      'ONEPAY_FEE_TEST_PRODUCTS=',
      'ONEPAY_MERCHANTS_FILE=.data/direct-test/merchants.json',
      'ONEPAY_DIRECT_ENABLE_LIVE=0',
      'ONEPAY_PLAN_MODE=mock',
      'ONEPAY_CREEM_API_KEY=',
      'ONEPAY_CREEM_WEBHOOK_SECRET=',
      'ONEPAY_ENABLE_LIVE=0',
      '',
    ].join('\n'),
  );
  save('client.env', 'ONEPAY_BASE_URL=http://127.0.0.1:8796\nONEPAY_DIRECT_KEY=' + key + '\n');
  console.log('已生成 .data/direct-test 测试配置，未创建订单。请在干净的终端中按 docs/direct.md 启动。');
}
try {
  prepare();
} catch (e) {
  console.error(e.code ? '无法保存直连测试配置，请检查本机私有目录。' : e.message);
  process.exitCode = 1;
}
