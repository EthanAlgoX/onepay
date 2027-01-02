// Runs either inside the managed API container or as an isolated child on the host.
// stdout is reserved for SQLite bytes. A backup reads a single consistent snapshot,
// including committed rows that have not yet moved out of the write-ahead log.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, linkSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { loadBetaOperator } from './cloud/beta-init.mjs';
process.umask(0o077);
const {
  ONEPAY_DB: file,
  ONEPAY_API_KEY: key,
  ONEPAY_PUBLIC_URL: origin,
  ONEPAY_VAULT_KEY: vault,
} = process.env;
function verify(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (
      db.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
      db.prepare("SELECT value FROM meta WHERE name='payment_environment'").get()?.value !== 'test' ||
      db.prepare("SELECT auth FROM projects WHERE id='prj_default'").get()?.auth !==
        createHash('sha256').update(key).digest('hex')
    )
      throw Error();
  } finally {
    db.close();
  }
  if (vault) loadBetaOperator(path, vault, key, origin);
}
const temp = mkdtempSync(join(dirname(file), '.snapshot-'));
try {
  const copy = join(temp, 'copy.sqlite');
  if (process.argv[1] === 'restore') {
    for (const suffix of ['', '-wal', '-shm', '-journal'])
      if (lstatSync(file + suffix, { throwIfNoEntry: false })) throw Error();
    await pipeline(process.stdin, createWriteStream(copy, { flags: 'wx', mode: 0o600 }));
    verify(copy);
    linkSync(copy, file);
  } else if (process.argv[1] === 'backup') {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      db.prepare('VACUUM INTO ?').run(copy);
    } finally {
      db.close();
    }
    verify(copy);
    await pipeline(createReadStream(copy), process.stdout);
  } else throw Error();
} finally {
  rmSync(temp, { recursive: true, force: true });
}
