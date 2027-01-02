import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

// Keep one immutable, bounded snapshot between inspection and writing. Neither
// project scripts nor project-provided configuration are executed by this CLI.
export type Files = Map<string, Buffer>;
const skipDirs =
  /^(node_modules|build|dist|coverage|out|target|tmp|temp|cache|logs?|backups?|private|secrets?|credentials?|keys?|certs?|uploads?|storage|dumps?|sessions?|__pycache__)$/i;
const privateFile =
  /(^|[._-])(private|secrets?|credentials?|cookies?|tokens?|keystore|service[-_]?account|id_rsa|passwords?|backup|dump|local|sandbox|auth[-_]?state|env|wallet)([._-]|$)|\.(?:pem|key|pfx|p12|crt|der|cer|sqlite\d*|db)(?:[.-]|$)/i;
const source =
  /\.(?:[cm]?[jt]sx?|jsonc?|css|scss|sass|less|styl|mdx?|yml|yaml|graphql|gql|prisma|html|txt|toml|lock|wasm|webmanifest|xml)$/i;
const asset = /\.(?:ico|avif|svg|png|jpe?g|webp|gif|woff2?|ttf|otf|mp4|webm|mp3|wav)$/i;
const creemSecret = /creem_(?:test|live|claim)_[\w-]{10,}/;
const secretValue =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|op_invite_[\w-]{32}|(?:oplocal|op_test|op_admin|op_direct|op_service|op_ops|op_recovery|op_hook_[0-9a-f]{32}|whsec)_[0-9a-f]{64}|(?:sk_(?:test|live)_|ghp_|github_pat_|sk-)[\w-]{12,}|(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s/]+:[^\s/]+@|(?:password|api[_-]?key|private[_-]?key|secret|access[_-]?token|authorization|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["'\x60](?!local-test-only["'\x60])[^"'\x60\r\n]{4,}/i;
const safeName = (name: string) =>
  !/[\\:\x00-\x1f\x7f]/.test(name) && name !== '..' && name !== '.' && name.normalize('NFKC') !== '..';

export function readProject(input: string) {
  const path = resolve(input);
  const rootStat = lstatSync(path, { throwIfNoEntry: false });
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink())
    throw Error('请选择实际项目目录，不接受链接。');
  const root = realpathSync(path);
  const files: Files = new Map();
  let skipped = 0,
    entries = 0,
    size = 0;
  function walk(dir: string, depth: number) {
    if (depth > 30) throw Error('项目目录层数过多，请选择单个应用。');
    for (const name of readdirSync(join(root, dir)).sort()) {
      if (++entries > 15000) throw Error('项目文件过多，请选择单个应用。');
      if (!safeName(name)) throw Error('项目包含不支持的文件名。');
      if (name.startsWith('.') && !(name === '.gitignore' && !dir)) {
        skipped++;
        continue;
      }
      const file = dir ? dir + '/' + name : name;
      const actual = join(root, file);
      const info = lstatSync(actual);
      if (info.isDirectory() && !skipDirs.test(name)) {
        walk(file, depth + 1);
        continue;
      }
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        privateFile.test(name) ||
        /^(?:session|sessions)\.(?:json|txt|log)$/i.test(name) ||
        !(
          source.test(name) ||
          asset.test(name) ||
          file === '.gitignore' ||
          /^(?:LICENSE|NOTICE|COPYING)$/i.test(name)
        )
      ) {
        skipped++;
        continue;
      }
      size += info.size;
      if (size > 80 * 1024 * 1024 || info.size > 16 * 1024 * 1024)
        throw Error('应用文件过大，请移除大型资源后再接入。');
      const bytes = readFileSync(actual);
      const text = bytes.toString('utf8');
      if (
        bytes.subarray(0, 16).toString() === 'SQLite format 3\x00' ||
        creemSecret.test(text) ||
        secretValue.test(text)
      )
        throw Error('发现疑似硬编码凭证或数据库内容，请将敏感数据移到应用源码之外再接入。');
      files.set(file, bytes);
    }
  }
  walk('', 0);
  return { root, files, skipped };
}

export function jsonFile(files: Files, name: string) {
  const raw = files.get(name);
  if (!raw || raw.length > 1024 * 1024) throw Error('缺少或无法读取 ' + name + '。');
  try {
    const data = JSON.parse(raw.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error();
    return data;
  } catch {
    throw Error('请检查 ' + name + ' 格式。');
  }
}

// Shared by connect --check and the writer. Resolve existing ancestors without
// creating a probe file or even the destination's missing parent directories.
export function checkOutput(root: string, output: string) {
  const target = resolve(output);
  if (lstatSync(target, { throwIfNoEntry: false }))
    throw Error('输出目录已存在，请指定一个新目录，原文件未覆盖。');
  let ancestor = dirname(target);
  while (!existsSync(ancestor)) {
    if (lstatSync(ancestor, { throwIfNoEntry: false })) throw Error('输出路径包含失效链接。');
    ancestor = dirname(ancestor);
  }
  if (!statSync(ancestor).isDirectory()) throw Error('输出路径的上级必须是目录。');
  const actual = resolve(realpathSync(ancestor), relative(ancestor, target));
  const rel = relative(root, actual);
  if (!rel.startsWith('..' + sep)) throw Error('输出目录必须位于原项目之外。');
  accessSync(ancestor, constants.W_OK | constants.X_OK);
  return target;
}

export function saveProject(root: string, output: string, files: Files) {
  const target = checkOutput(root, output);
  mkdirSync(dirname(target), { recursive: true });
  mkdirSync(target, { mode: 0o700 });
  try {
    for (const [name, content] of files) {
      if (!name.split('/').every((part) => part && safeName(part))) throw Error('输出路径不合法。');
      const path = join(target, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content, { flag: 'wx', mode: 0o600 });
    }
  } catch (error) {
    // Only this process's newly created, private output directory can be removed here.
    rmSync(target, { force: true, recursive: true });
    throw error;
  }
}
