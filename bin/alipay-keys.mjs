import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function prepareKeys() {
  const key = resolve('.data/alipay-app-private.pem');
  const pub = resolve('.data/支付宝沙箱应用公钥.txt');
  mkdirSync('.data', { recursive: true, mode: 0o700 });
  if (!existsSync(key)) {
    if (existsSync(pub)) throw new Error('已有公钥，缺少私钥，请先检查配置。');
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    writeFileSync(key, pair.privateKey.export({ format: 'pem', type: 'pkcs8' }), {
      flag: 'wx',
      mode: 0o600,
    });
  }
  const appKey = createPublicKey(readFileSync(key))
    .export({ type: 'spki', format: 'der' })
    .toString('base64');
  if (!existsSync(pub)) writeFileSync(pub, appKey + '\n', { flag: 'wx', mode: 0o600 });
  if (readFileSync(pub, 'utf8').trim() !== appKey) throw Error('应用公钥与私钥不匹配，未覆盖文件。');
  console.log(
    '只将下列文件中的应用公钥填入支付宝沙箱的 RSA2 公钥设置。若正在使用已有密钥，不要覆盖它。\n' + pub,
  );
  return appKey;
}
if (process.argv.includes('--prepare')) prepareKeys();
