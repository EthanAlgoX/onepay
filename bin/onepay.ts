import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { integrate, seed } from '../lib/project';
import { inspectProject, prepareProject, verifyProject } from '../lib/integration';

const guide = `OnePay · 本地接入工具
npm run onepay -- inspect --project example/copylab
npm run onepay -- plan '免费 3 次，每包 20 次，国内 19.90 元，海外 4.99 美元' --project example/copylab --route /api/rewrite
npm run onepay -- apply '收费指令' --project 原项目 --route /api/rewrite --out 新副本
npm run onepay -- verify --project 新副本

只有一个可用 POST 时可省略 --route。可加 --user-module src/lib/server-user.ts 指定 userFor(req)。
指令写成 - 可从标准输入读取。上述命令不执行用户脚本、不登录或付款。
Briefly 兼容命令为 npm run onepay -- plan|apply '收费指令' [输出目录] [Briefly 目录]。`;

function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      project: { type: 'string' },
      route: { type: 'string' },
      out: { type: 'string' },
      'user-module': { type: 'string' },
      json: { type: 'boolean' },
    },
  });
  const [cmd, arg, folder, from] = positionals;
  if (values.help || cmd === 'help') {
    console.log(guide);
    return;
  }
  if (!['inspect', 'verify', 'plan', 'apply'].includes(cmd)) throw Error(guide);
  const output = (data: unknown) => console.log(JSON.stringify(data, null, 2));
  if (cmd === 'inspect' || cmd === 'verify') {
    const path = values.project || arg;
    if (
      !path ||
      positionals.length > (values.project ? 1 : 2) ||
      values.out ||
      values.route ||
      values['user-module']
    )
      throw Error(guide);
    output(
      cmd === 'inspect' ? inspectProject({ project: resolve(path) }) : verifyProject(resolve(path)),
    );
    return;
  }
  if (!arg || positionals.length > 4) throw Error(guide);
  const prompt = arg === '-' ? readFileSync(0, 'utf8').trim() : arg;
  if (
    values.project !== undefined ||
    values.route !== undefined ||
    values.out !== undefined ||
    values['user-module'] !== undefined
  ) {
    if (
      !values.project ||
      positionals.length !== 2 ||
      (cmd === 'apply' && !values.out) ||
      (cmd === 'plan' && values.out !== undefined)
    )
      throw Error(guide);
    const project = resolve(values.project);
    const dest = values.out ? resolve(values.out) : undefined;
    process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
    const summary = prepareProject({
      project,
      prompt,
      output: dest,
      route: values.route,
      userModule: values['user-module'],
    });
    output(summary);
    return;
  }
  // Compatible with v0.2's Briefly-specific support and positional arguments.
  const dest = resolve(folder || 'build/briefly-paid');
  const source = from ? resolve(from) : undefined;
  process.chdir(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  const { offer, changes, after } = integrate(prompt, source ?? resolve(seed));
  if (cmd === 'apply') {
    if (existsSync(dest)) throw Error('输出目录已存在，请指定一个新目录，原文件未覆盖。');
    mkdirSync(dirname(dest), { recursive: true });
    mkdirSync(dest);
    for (const [file, source] of Object.entries(after)) {
      mkdirSync(dirname(join(dest, file)), { recursive: true });
      writeFileSync(join(dest, file), source, { flag: 'wx' });
    }
  }
  if (values.json) {
    output({ offer, changes: changes.map((c) => c.path), output: cmd === 'apply' ? dest : null });
  } else {
    console.log('Briefly  ·  Next.js App Router  /  默认本地模拟\n', offer);
    for (const file of changes) console.log(file.before ? 'M' : '+', file.path);
    if (cmd === 'apply')
      console.log('已生成独立工程 ' + dest + '\n在该目录执行 npm install && npm run dev');
  }
}
try {
  main();
} catch (err) {
  const error = err as NodeJS.ErrnoException;
  console.error(
    error.code?.startsWith('ERR_PARSE_ARGS')
      ? guide
      : error.code || error instanceof SyntaxError
        ? '文件或格式异常，请检查目录、权限及依赖。'
        : error.message,
  );
  process.exitCode = 1;
}
