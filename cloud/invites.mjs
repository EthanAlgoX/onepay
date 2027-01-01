import { createHash, randomBytes } from 'node:crypto';
import { fail } from './ledger.mjs';

const digest = (code) => createHash('sha256').update(code).digest('hex');
const iso = (ms) => new Date(ms).toISOString();
const invalid = () => fail(403, 'invalid_invite', '邀请码无效或已失效，请联系服务运营者。');

export function createInvites({ db, now = Date.now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS developer_invites (
      id TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL UNIQUE,
      created INTEGER NOT NULL,
      expires INTEGER NOT NULL CHECK (expires > created),
      used INTEGER,
      revoked INTEGER,
      CHECK (used IS NULL OR revoked IS NULL)
    );
  `);

  function issue(hours = 24) {
    if (!Number.isInteger(hours) || hours < 1 || hours > 720)
      fail(400, 'invalid_duration', '有效小时数应为 1 到 720 之间的整数。');
    const created = now();
    const expires = created + hours * 3600000;
    const id = 'inv_' + randomBytes(12).toString('hex');
    const code = 'op_invite_' + randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO developer_invites(id,code_hash,created,expires) VALUES(?,?,?,?)').run(
      id,
      digest(code),
      created,
      expires,
    );
    return { id, code, createdAt: iso(created), expiresAt: iso(expires) };
  }

  function list() {
    const time = now();
    return db
      .prepare(
        `
      SELECT id, created, expires, used, revoked FROM developer_invites ORDER BY rowid DESC
    `,
      )
      .all()
      .map((row) => ({
        id: row.id,
        status:
          row.used != null
            ? 'used'
            : row.revoked != null
              ? 'revoked'
              : row.expires <= time
                ? 'expired'
                : 'active',
        createdAt: iso(row.created),
        expiresAt: iso(row.expires),
        usedAt: row.used == null ? null : iso(row.used),
        revokedAt: row.revoked == null ? null : iso(row.revoked),
      }));
  }

  function revoke(id) {
    const time = now();
    if (typeof id !== 'string' || !/^inv_[a-f0-9]{24}$/.test(id))
      fail(400, 'invalid_invite_id', '请提供邀请码编号。');
    const result = db
      .prepare(
        `
      UPDATE developer_invites SET revoked=?
      WHERE id=? AND used IS NULL AND revoked IS NULL AND expires>?
    `,
      )
      .run(time, id, time);
    if (!result.changes) fail(409, 'invite_inactive', '该编号没有可撤销的邀请码。');
    return { id, status: 'revoked' };
  }

  function consume(code) {
    if (typeof code !== 'string' || !/^op_invite_[A-Za-z0-9_-]{32}$/.test(code)) invalid();
    const time = now();
    const result = db
      .prepare(
        `
      UPDATE developer_invites SET used=?
      WHERE code_hash=? AND used IS NULL AND revoked IS NULL AND expires>?
    `,
      )
      .run(time, digest(code), time);
    if (!result.changes) invalid();
  }

  return { issue, list, revoke, consume };
}
