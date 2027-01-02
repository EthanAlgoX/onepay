import { randomBytes, createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { betaDomain } from '../../cloud/beta-init.mjs';

export class DeploymentError extends Error {}
export function requireCheck(condition, message) {
  if (!condition) throw new DeploymentError(message);
}
const usage =
  '使用 prepare、check、up、serve、publish、status、backup、restore 或 stop。端口 1024–65535，域名模式仅使用 --domain。';
export function options(argv) {
  const [action, ...args] = argv;
  requireCheck(
    ['prepare', 'check', 'up', 'serve', 'publish', 'status', 'backup', 'restore', 'stop'].includes(
      action,
    ),
    usage,
  );
  const flags = new Set();
  let port = '8787',
    domain = '',
    snapshot = '';
  while (args.length) {
    const flag = args.shift();
    requireCheck(
      !flags.has(flag) && ['--port', '--domain', '--node', '--json', '--snapshot'].includes(flag),
      usage,
    );
    flags.add(flag);
    if (flag === '--port') port = args.shift();
    if (flag === '--snapshot') snapshot = args.shift();
    if (flag === '--domain') {
      try {
        domain = betaDomain(args.shift());
      } catch {
        throw new DeploymentError('请使用完整的小写域名，不带协议、端口或路径。');
      }
    }
  }
  requireCheck(
    action === 'restore' ? /^\d{13}-[0-9a-f]{8}\.sqlite$/.test(snapshot) : !flags.has('--snapshot'),
    '恢复时须提供 --snapshot 与当前实例的备份文件名。',
  );
  const node = action === 'serve' || flags.has('--node');
  requireCheck(/^[1-9]\d{3,4}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535, usage);
  requireCheck(
    !(domain && (node || flags.has('--port'))) &&
      !(action === 'publish' && !domain) &&
      !(node && ['up', 'publish', 'stop'].includes(action)),
    usage,
  );
  const type = domain ? 'invite' : node ? 'node' : 'docker';
  const origin = domain ? 'https://' + domain : 'http://127.0.0.1:' + port;
  const suffix = domain ? createHash('sha256').update(domain).digest('hex').slice(0, 16) : port;
  const dir = join('.data', 'self', type + '-' + suffix);
  return { action, port, domain, type, node, origin, dir, snapshot, json: flags.has('--json') };
}
function stat(path) {
  return lstatSync(path, { throwIfNoEntry: false });
}
function directory(path, initial, privateDir) {
  if (initial && !stat(path)) mkdirSync(path, { mode: 0o700 });
  const file = stat(path);
  requireCheck(
    file?.isDirectory() && (process.platform === 'win32' || !(file.mode & (privateDir ? 0o077 : 0o022))),
    '实例目录不存在、权限不足或不是普通目录。请先准备实例，并检查 .data/self 权限。',
  );
}
export function readPrivate(path) {
  const f = stat(path);
  requireCheck(
    f?.isFile() && f.nlink === 1 && f.size < 4096 && (process.platform === 'win32' || !(f.mode & 0o077)),
    '私有配置缺失或权限不符合要求，请找回原始文件并限制为仅当前用户可读写。',
  );
  return readFileSync(path, 'utf8');
}
function writePrivate(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
const random = (n = 32) => randomBytes(n).toString('hex');
export function profile(config) {
  const { action, dir, domain, origin, type } = config;
  const canInit = ['prepare', 'up', 'serve'].includes(action);
  directory('.data', canInit, false);
  directory(join('.data', 'self'), canInit, true);
  const file = join(dir, 'instance.json');
  const operator = join(dir, 'operator.json');
  const fresh = !stat(dir);
  if (fresh && canInit) {
    // Reserve the directory before writing. Never repair a partial profile by rotating its keys.
    mkdirSync(dir, { mode: 0o700 });
    writePrivate(file, {
      type,
      origin,
      project: 'onepay-self-' + random(8),
      apiKey: 'op_test_' + random(),
      ...(domain ? { vaultKey: random() } : {}),
    });
    if (domain) writePrivate(operator, { username: 'operator_' + random(8), password: random() });
  }
  directory(dir, false, true);
  const instance = JSON.parse(readPrivate(file));
  requireCheck(
    instance?.origin === origin &&
      instance.type === type &&
      /^onepay-self-[0-9a-f]{16}$/.test(instance.project) &&
      /^op_test_[0-9a-f]{64}$/.test(instance.apiKey) &&
      (domain
        ? /^[a-f0-9]{64}$/.test(instance.vaultKey) && instance.apiKey !== 'op_test_' + instance.vaultKey
        : instance.vaultKey === undefined) &&
      Object.keys(instance).length === (domain ? 5 : 4),
    '实例配置不匹配，请核对原有地址及私有文件。',
  );
  const ledger = join(dir, 'cloud.sqlite');
  if (config.node)
    for (const ext of ['', '-shm', '-wal', '-journal']) {
      const f = stat(ledger + ext);
      requireCheck(!f || (f.isFile() && f.nlink === 1), '账本文件异常，请保留原始文件并核对目录。');
    }
  return { ...config, ...instance, fresh, ledger, operator };
}
export function operatorInput(p) {
  if (!stat(p.operator)) return '';
  return readPrivate(p.operator);
}
export function snapshotName(dir) {
  const dest = join(dir, 'backups');
  directory(dest, true, true);
  return join(dest, Date.now() + '-' + random(4) + '.sqlite');
}
