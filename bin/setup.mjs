import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID, createPublicKey } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { prepareKeys } from './alipay-keys.mjs';
import { resolve } from 'node:path';

const file = resolve('.data/sandbox.json');
let muted = false;
const out = new Writable({
  write(chunk, _, next) {
    if (!muted) process.stdout.write(chunk);
    next();
  },
});
const rl = createInterface({ input: process.stdin, output: out, terminal: !!process.stdin.isTTY });
async function ask(label, hidden = false) {
  process.stdout.write(label + '  ');
  muted = hidden;
  try {
    return (await rl.question('')).trim();
  } finally {
    muted = false;
    if (hidden) console.log();
  }
}
const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {});
try {
  process.umask(0o077);
  mkdirSync('.data', { recursive: true, mode: 0o700 });
  console.log('OnePay 0.3  ·  仅供沙箱测试。不要输入正式密钥、买家账号或支付密码。');
  console.log(
    '1  支付宝沙箱（默认）\n2  自有 Creem 测试店铺\n3  另建免注册 Creem 测试店铺（已配置时跳过）',
  );
  const mode = await ask('选择渠道，输入数字后按回车');
  const data = {};
  if (mode === '3') {
    rl.close();
    await import('./creem-sandbox.mjs');
  } else if (!mode || mode === '1') {
    const appKey = prepareKeys();
    console.log(
      'https://open.alipay.com/develop/sandbox/app\n新沙箱应用可粘贴下面一行应用公钥。若原应用已有其他密钥，请退出并改用 .env.local。\n' +
        appKey,
    );
    const appId = await ask('沙箱 AppID');
    const pid = await ask('沙箱商家 PID（16 位数字）');
    const key = (await ask('保存应用公钥后，平台提供的支付宝公钥（单行 Base64）')).replace(/\s/g, '');
    if (!/^\d{16,32}$/.test(appId) || !/^\d{16}$/.test(pid) || !key || key === appKey) throw Error();
    const publicKey = createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });
    if (publicKey.asymmetricKeyType !== 'rsa' || publicKey.asymmetricKeyDetails?.modulusLength !== 2048)
      throw Error();
    Object.assign(data, {
      ALIPAY_SANDBOX_APP_ID: appId,
      ALIPAY_SANDBOX_SELLER_ID: pid,
      ALIPAY_SANDBOX_PUBLIC_KEY: key,
    });
  } else if (mode === '2') {
    console.log('在 Test Mode 内复制测试 Key 和一次性美元商品 ID。');
    const apiKey = await ask('Test API Key（输入隐藏）', true);
    const product = await ask('Product ID');
    if (!/^creem_test_[a-zA-Z0-9_-]+$/.test(apiKey) || !/^prod_[A-Za-z0-9_-]+$/.test(product))
      throw Error();
    const pack = Number((await ask('此商品每包多少次（默认 20）')) || 20);
    if (!Number.isSafeInteger(pack) || pack < 1 || pack > 100000) throw Error();
    Object.assign(data, {
      CREEM_TEST_API_KEY: apiKey,
      CREEM_TEST_PRODUCT_ID: product,
      CREEM_TEST_PACK: String(pack),
    });
  } else throw Error();
  if (Object.keys(data).length) {
    const previous = read();
    if (
      Object.keys(data).some((k) => previous[k] && previous[k] !== data[k]) &&
      (await ask('将更新此渠道的本地配置，旧订单可能无法查单。输入 YES 继续')) !== 'YES'
    ) {
      console.log('已取消，原配置不变。');
    } else {
      const tmp = file + '.' + randomUUID();
      writeFileSync(tmp, JSON.stringify({ ...previous, ...data }, null, 2) + '\n', {
        flag: 'wx',
        mode: 0o600,
      });
      renameSync(tmp, file);
      console.log(
        '已保存到 .data/sandbox.json。刷新工作台，打开沙箱设置检查。若同时设置环境变量，以环境变量为准。',
      );
    }
  }
} catch {
  console.error(
    '配置未保存。请检查 AppID、商家 PID、单行支付宝公钥或 Creem 测试配置，并确认本地文件可读写。',
  );
  process.exitCode = 1;
} finally {
  rl.close();
}
