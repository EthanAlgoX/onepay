// Local bootstrap only. Never create a new vault for a database with active bindings.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ApiError, fail } from './ledger.mjs';

process.umask(0o077);
const path = '.data/operator.env';
function main() {
  const [id, ...extra] = process.argv.slice(2);
  if (extra.length || !/^dev_[a-f0-9]{32}$/.test(id))
    fail(400, 'usage', '用法 npm run cloud:operator -- <开发者 ID>');
  if (existsSync('.data/cloud.env')) process.loadEnvFile('.data/cloud.env');
  if (
    existsSync(path) ||
    process.env.ONEPAY_VAULT_KEY !== undefined ||
    process.env.ONEPAY_OPERATOR_ID !== undefined
  )
    fail(409, 'already_configured', '检测到已有运营员或密钥配置，未覆盖。');
  const file = process.env.ONEPAY_DB || '.data/cloud.sqlite';
  if (!statSync(file, { throwIfNoEntry: false })?.isFile())
    fail(400, 'missing_db', '请先启动 OnePay 服务，并确认 ONEPAY_DB 指向已有数据库。');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (!db.prepare('SELECT 1 FROM developers WHERE id=?').get(id))
      fail(404, 'missing_developer', '请先在当前实例注册并核对开发者 ID。');
    if (
      db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='merchant_requests'").get() &&
      db.prepare("SELECT 1 FROM merchant_requests WHERE status!='rejected' LIMIT 1").get()
    )
      fail(409, 'vault_required', '已有商户申请或绑定，请从备份恢复原始密钥。');
  } finally {
    db.close();
  }
  mkdirSync('.data', { recursive: true, mode: 0o700 });
  writeFileSync(
    path,
    'ONEPAY_OPERATOR_ID=' + id + '\nONEPAY_VAULT_KEY=' + randomBytes(32).toString('hex') + '\n',
    { mode: 0o600, flag: 'wx' },
  );
  console.log('已创建 .data/operator.env。请单独保密备份该文件并重启服务。');
}

try {
  main();
} catch (error) {
  console.error(error instanceof ApiError ? error.message : '配置失败，请检查已有数据库和文件权限。');
  process.exitCode = 1;
}
