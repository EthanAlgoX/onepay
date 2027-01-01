// Operator-only command. Never pass a secret invite code on the command line.
import { existsSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ApiError } from './ledger.mjs';
import { createInvites } from './invites.mjs';

process.umask(0o077);
const usage = '用法 node cloud/invite.mjs create [小时数] | list | revoke <编号>';
function main() {
  const [action, arg, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    !['create', 'list', 'revoke'].includes(action) ||
    (action === 'create' && arg !== undefined && !/^[1-9][0-9]{0,2}$/.test(arg)) ||
    (action === 'list' && arg !== undefined) ||
    (action === 'revoke' && !arg)
  )
    throw new ApiError(400, 'usage', usage);
  if (existsSync('.data/cloud.env')) process.loadEnvFile('.data/cloud.env');
  const file = process.env.ONEPAY_DB || '.data/cloud.sqlite';
  if (!statSync(file, { throwIfNoEntry: false })?.isFile())
    throw new ApiError(400, 'missing_db', '请先启动 OnePay 服务，并确认 ONEPAY_DB 指向已有数据库。');
  const db = new DatabaseSync(file, { readOnly: action === 'list' });
  try {
    db.exec('PRAGMA busy_timeout=5000');
    // The server initializes this schema. Never initialize a different or empty database here.
    if (
      db
        .prepare(
          `SELECT count(*) AS n FROM sqlite_schema WHERE type='table'
      AND name IN ('developers','projects','developer_invites')`,
        )
        .get().n !== 3
    )
      throw new ApiError(400, 'missing_schema', '请先用新版 OnePay 服务初始化数据库。');
    const invites = createInvites({ db });
    if (action === 'list') return invites.list();
    if (action === 'revoke') return invites.revoke(arg);
    return invites.issue(arg === undefined ? undefined : Number(arg));
  } finally {
    db.close();
  }
}

try {
  console.log(JSON.stringify(main(), null, 2));
} catch (error) {
  console.error(
    error instanceof ApiError ? error.message : '操作失败，请检查数据库路径、访问权限与锁状态。',
  );
  process.exitCode = 1;
}
