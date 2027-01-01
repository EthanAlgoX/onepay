// Run from the repository root on a trusted host. Never print generated credentials.
import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { betaDomain } from '../../cloud/beta-init.mjs';

process.umask(0o077);
const secret = () => randomBytes(32).toString('hex');
const settings = '.data/beta.env',
  operator = '.data/beta-operator.json';
try {
  const [name, ...extra] = process.argv.slice(2);
  if (extra.length) throw Error();
  const domain = betaDomain(name);
  mkdirSync('.data', { recursive: true, mode: 0o700 });
  const dir = lstatSync('.data');
  if (!dir.isDirectory() || (process.platform !== 'win32' && dir.mode & 0o022)) throw Error();
  for (const path of [settings, operator]) {
    if (lstatSync(path, { throwIfNoEntry: false })) throw Error();
  }
  const opts = { flag: 'wx', mode: 0o600 };
  writeFileSync(
    operator,
    JSON.stringify({ username: 'operator_' + randomBytes(8).toString('hex'), password: secret() }) +
      '\n',
    opts,
  );
  writeFileSync(
    settings,
    [
      'ONEPAY_BETA_DOMAIN=' + domain,
      'ONEPAY_PUBLIC_URL=https://' + domain,
      'ONEPAY_API_KEY=op_test_' + secret(),
      'ONEPAY_VAULT_KEY=' + secret(),
      '',
    ].join('\n'),
    opts,
  );
  console.log('已创建 .data/beta.env 和 .data/beta-operator.json。请分别保管服务端配置和运营账号。');
} catch {
  console.error(
    '生成失败。请使用 node deploy/beta/configure.mjs billing.example.org，确认 .data 目录权限安全且两个目标文件均不存在。',
  );
  process.exitCode = 1;
}
