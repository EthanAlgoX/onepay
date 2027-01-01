// Offline, first-install-only operator bootstrap. No HTTP endpoint or default password.
import { createHmac } from 'node:crypto';
import { linkSync, lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createAccounts } from './accounts.mjs';
import { openLedger } from './ledger.mjs';
import { validateBeta } from './runtime.mjs';

const invalid = () => {
  throw Error(
    'Invalid or missing OnePay beta installation. Check the original volume, origin and keys.',
  );
};
const marker = 'onepay-beta-v1';

export function betaDomain(name) {
  if (
    typeof name !== 'string' ||
    name.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name) ||
    /\.(?:localhost|local|internal|invalid|test|home|lan|onion|arpa)$/.test(name)
  )
    invalid();
  return name;
}

function checkConfig(file, vaultKey, apiKey, origin) {
  if (
    typeof file !== 'string' ||
    !isAbsolute(file) ||
    typeof origin !== 'string' ||
    !origin.startsWith('https://') ||
    typeof vaultKey !== 'string' ||
    !/^[a-f0-9]{64}$/.test(vaultKey) ||
    typeof apiKey !== 'string' ||
    !/^op_test_[a-f0-9]{64}$/.test(apiKey) ||
    apiKey === 'op_test_' + vaultKey
  )
    invalid();
  betaDomain(origin.slice('https://'.length));
}

// Tie the chosen operator to this installation. A copied volume with unrelated
// keys must stop before openLedger updates the default project's credential.
function binding(vaultKey, apiKey, origin, id) {
  return createHmac('sha256', Buffer.from(vaultKey, 'hex'))
    .update(JSON.stringify([marker, apiKey, origin, id]))
    .digest('hex');
}

export function loadBetaOperator(file, vaultKey, apiKey, origin) {
  try {
    checkConfig(file, vaultKey, apiKey, origin);
    if (!lstatSync(file).isFile()) invalid();
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const item = db.prepare('SELECT value FROM meta WHERE name=?').get(marker);
      const { id, proof } = JSON.parse(item.value);
      if (
        typeof id !== 'string' ||
        !/^dev_[a-f0-9]{32}$/.test(id) ||
        proof !== binding(vaultKey, apiKey, origin, id) ||
        !db.prepare('SELECT 1 FROM developers WHERE id=?').get(id)
      )
        invalid();
      return id;
    } finally {
      db.close();
    }
  } catch {
    invalid();
  }
}

async function readAccount(input) {
  if (input.isTTY) invalid();
  let data = '';
  for await (const chunk of input) {
    if (data.length + chunk.length > 1024) invalid();
    data += chunk.toString('utf8');
  }
  const account = JSON.parse(data);
  if (
    Object.keys(account).length !== 2 ||
    typeof account.username !== 'string' ||
    !/^operator_[a-f0-9]{16}$/.test(account.username) ||
    typeof account.password !== 'string' ||
    !/^[a-f0-9]{64}$/.test(account.password)
  )
    invalid();
  return account;
}

async function install(env) {
  const {
    ONEPAY_DB: file,
    ONEPAY_VAULT_KEY: vaultKey,
    ONEPAY_API_KEY: apiKey,
    ONEPAY_PUBLIC_URL: origin,
  } = env;
  checkConfig(file, vaultKey, apiKey, origin);
  if (!validateBeta(env)) invalid();
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (lstatSync(file + suffix, { throwIfNoEntry: false })) invalid();
  }
  const { username, password } = await readAccount(process.stdin);
  if (password === vaultKey || 'op_test_' + password === apiKey) invalid();

  // Stage inside the volume. A hard link publishes a fully closed database
  // atomically without replacing any existing install, even on concurrent runs.
  const directory = mkdtempSync(join(dirname(file), '.beta-init-'));
  try {
    const temp = join(directory, 'new.sqlite');
    const ledger = openLedger({ file: temp, origin, apiKey });
    try {
      const accounts = createAccounts({ db: ledger.db });
      const { token, user } = await accounts.register(username, password, 'bootstrap');
      accounts.logout(token);
      ledger.db.prepare('INSERT INTO meta(name,value) VALUES (?,?)').run(
        marker,
        JSON.stringify({
          id: user.id,
          proof: binding(vaultKey, apiKey, origin, user.id),
        }),
      );
      ledger.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      ledger.close();
    }
    loadBetaOperator(temp, vaultKey, apiKey, origin);
    linkSync(temp, file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    if (process.argv.length !== 2) invalid();
    await install(process.env);
    console.log('已离线创建运营账号。请将初始凭据存入密码管理器。');
  } catch {
    console.error(
      '初始化失败。请检查专用空卷、邀请制配置及标准输入中的运营账号文件。已有实例无需再次初始化。',
    );
    process.exitCode = 1;
  }
}
