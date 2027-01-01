#!/usr/bin/env node
// A separate stdio process with one pre-authorized source and destination.
// The agent can supply a price, never a path, credential, command or URL.
import { spawn } from 'node:child_process';
import { lstatSync, realpathSync, existsSync } from 'node:fs';
import { dirname, basename, join, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const root = fileURLToPath(new URL('../../', import.meta.url));
const secret =
  /(?:op_(?:test|direct|admin|invite)_|creem_(?:live|test)_|-----BEGIN|[A-Za-z0-9_-]{40,})/i;
const route = z
  .string()
  .regex(/^\/api\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
  .max(250);
const count = z.number().int().nonnegative().safe();
const resultSchema = z.object({
  mode: z.enum(['local', 'cloud']),
  route,
  verified: z.literal(true),
  bridge: z.boolean(),
  verifiedFiles: count,
  offer: z.object({ free: count, pack: count, cny: count, usd: count }),
  identity: z.enum(['browser', 'server']),
});
const reply = (data, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
  ...(isError && { isError: true }),
});
const failed = (code, message) => reply({ error: { code, message } }, true);
function inside(base, child) {
  const path = relative(base, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep));
}
function config(env) {
  const input = env.ONEPAY_CONNECT_PROJECT,
    output = env.ONEPAY_CONNECT_OUT;
  if (!isAbsolute(input) || !isAbsolute(output) || !lstatSync(input).isDirectory()) throw Error();
  const source = realpathSync(input),
    parent = realpathSync(dirname(output));
  const dest = join(parent, basename(output));
  if (
    source === resolve(source, sep) ||
    !lstatSync(parent).isDirectory() ||
    inside(source, dest) ||
    inside(dest, source) ||
    lstatSync(dest, { throwIfNoEntry: false })
  )
    throw Error();
  if (env.ONEPAY_CONNECT_ROUTE) route.parse(env.ONEPAY_CONNECT_ROUTE);
  if (env.ONEPAY_CONNECT_CLOUD && !['0', '1'].includes(env.ONEPAY_CONNECT_CLOUD)) throw Error();
  const cloud = env.ONEPAY_CONNECT_CLOUD === '1';
  const childEnv = {};
  if (cloud) {
    for (const k of ['ONEPAY_CLOUD_URL', 'ONEPAY_CLOUD_KEY', 'ONEPAY_SITES_TOKEN'])
      if (env[k]) childEnv[k] = env[k];
    if (!childEnv.ONEPAY_CLOUD_URL || !childEnv.ONEPAY_CLOUD_KEY) throw Error();
  }
  const args = [
    '--import',
    import.meta.resolve('tsx'),
    join(root, 'bin/onepay.ts'),
    'connect',
    '-',
    '--project',
    source,
    '--out',
    dest,
    '--json',
  ];
  if (env.ONEPAY_CONNECT_ROUTE) args.push('--route', env.ONEPAY_CONNECT_ROUTE);
  if (env.ONEPAY_CONNECT_USER_MODULE) args.push('--user-module', env.ONEPAY_CONNECT_USER_MODULE);
  if (cloud) args.push('--cloud');
  return { args, childEnv, dest, source, parent, cloud };
}

function run(settings, prompt) {
  const { args, childEnv, dest, source, parent, cloud } = settings;
  if (existsSync(dest) || realpathSync(source) !== source || realpathSync(parent) !== parent)
    throw Error();
  return new Promise((done, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: childEnv,
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 60000,
    });
    let raw = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (s) => {
      if (raw.length + s.length > 65536) {
        child.kill();
        reject(Error());
        return;
      }
      raw += s;
    });
    child.once('error', reject);
    child.stdin.once('error', reject);
    child.once('close', (code) => {
      try {
        if (code !== 0) throw Error();
        const data = resultSchema.parse(JSON.parse(raw));
        if (data.mode !== (cloud ? 'cloud' : 'local') || secret.test(data.route)) throw Error();
        done(data);
      } catch {
        reject(Error());
      }
    });
    child.stdin.end(prompt);
  });
}
async function main() {
  const settings = config(process.env);
  const server = new McpServer(
    { name: 'onepay-connect', version: '0.8.0' },
    {
      instructions:
        'Generate one independent Next.js project copy only when requested. Never ask for keys or execute any generated code. Prices are in fen and cents.',
    },
  );
  let busy = false,
    complete = false;
  server.registerTool(
    'onepay_connect',
    {
      description:
        '根据中文定价指令，给预先选定的 Next.js 项目副本添加支付宝和 Creem 模拟次数包。只写一次，不替换原项目，不执行安装或付款。返回金额为分和美分。',
      inputSchema: z.strictObject({ prompt: z.string().trim().min(1).max(1000) }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: settings.cloud,
      },
    },
    async ({ prompt }) => {
      if (busy || complete)
        return failed('already_started', '本次接入正在进行或已完成，请检查预设输出目录。');
      if (secret.test(prompt) || /[\u0000-\u0008]/.test(prompt))
        return failed('pricing_only', '只需提供定价，请勿发送密钥。');
      busy = true;
      try {
        const data = await run(settings, prompt);
        complete = true;
        return reply({
          ...data,
          nextStep:
            (data.mode === 'cloud'
              ? '请审阅生成的副本，并在服务端提供已核对的项目环境变量。'
              : '请审阅生成的副本。运行后可在 /onepay 测试两种模拟支付。') +
            (data.bridge ? '' : '未自动添加购买弹窗，请按副本内 onepay/README.md 接入 OnePayBridge。') +
            (data.identity === 'browser' ? '当前身份基于浏览器 Cookie，仅供演示。' : ''),
        });
      } catch {
        return failed(
          'connect_failed',
          '未能验证副本。请检查项目兼容性、收费指令、云端报价及目标目录，勿覆盖已有文件。',
        );
      } finally {
        busy = false;
      }
    },
  );
  await server.connect(
    new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 1024 * 1024 }),
  );
}
main().catch(() => {
  process.stderr.write(
    'OnePay Connect startup failed. Check the absolute project path, unused output path, installed dependencies and optional cloud configuration.\n',
  );
  process.exitCode = 1;
});
