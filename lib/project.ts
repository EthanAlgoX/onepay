import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parsePrompt, type Offer } from './prompt';
export const seed = 'example/briefly';
const files = [
  'components/Briefly.tsx',
  'app/globals.css',
  'public/report.svg',
  'app/page.tsx',
  'app/layout.tsx',
  'app/api/generate/route.ts',
  'lib/report.ts',
  'package.json',
  'tsconfig.json',
  'next.config.mjs',
];
const runtime = [
  'lib/http.ts',
  'lib/ledger.ts',
  'lib/gateways.ts',
  'next.config.mjs',
  'lib/sandbox/config.ts',
  'lib/sandbox/types.ts',
  'lib/sandbox/alipay.ts',
  'lib/sandbox/creem.ts',
  'app/api/webhooks/[provider]/route.ts',
  'bin/alipay-keys.mjs',
  'bin/creem-sandbox.mjs',
  'bin/setup.mjs',
  'bin/reconcile.ts',
  '.gitignore',
  '.env.example',
  'SANDBOX.md',
  'lib/client.ts',
  'lib/types.ts',
  'lib/prompt.ts',
  'components/Workspace.tsx',
  'app/globals.css',
];
const content = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8');
export type Sources = Record<string, string>;
export function original(dir = resolve(seed)): Sources {
  const result: Sources = {};
  for (const file of files) {
    const parts = file.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const name = join(dir, ...parts.slice(0, i));
      if (!existsSync(name) || lstatSync(name).isSymbolicLink())
        throw new Error('样例文件缺失或为链接，已停止接入。');
    }
    result[file] = content(dir, file);
  }
  return result;
}
export function buildSources(offer: Offer, dir = resolve(seed)) {
  const old = original(dir);
  if (
    !old['app/api/generate/route.ts'].includes('generateReport(topic.trim())') ||
    !old['app/page.tsx'].includes('<Briefly') ||
    !old['lib/report.ts'].includes('export function generateReport(')
  )
    throw new Error('未匹配 Briefly 的生成入口，已停止。');
  const pkg = JSON.parse(old['package.json']);
  if (!pkg.dependencies?.next || !pkg.devDependencies?.typescript)
    throw new Error('需要 Next.js + TypeScript。');
  const rootPkg = JSON.parse(content(process.cwd(), 'package.json'));
  const after = { ...old };
  for (const dep of ['lucide-react', 'alipay-sdk', 'creem', '@fontsource-variable/inter'])
    pkg.dependencies[dep] = rootPkg.dependencies[dep];
  pkg.scripts.dev = pkg.scripts.dev.replace('3190', '3191');
  pkg.scripts.start = pkg.scripts.start.replace('3190', '3191');
  pkg.devDependencies.tsx = rootPkg.devDependencies.tsx;
  for (const script of ['setup', 'sandbox:keys', 'sandbox:creem', 'sandbox:verify'])
    pkg.scripts[script] = rootPkg.scripts[script];
  after['package.json'] = JSON.stringify(pkg, null, 2) + '\n';
  for (const name of runtime) after[name] = content(process.cwd(), name);
  after['billing.config.ts'] =
    '// 默认本地模拟，官方沙箱需单独启用，cny 和 usd 使用分和美分。\nexport const offer = ' +
    JSON.stringify(offer, null, 2) +
    ' as const;\n';
  after['app/page.tsx'] = `import Workspace from '../components/Workspace';
export default function Page() {
  return <Workspace standalone />;
}
`;
  for (const action of ['generate', 'billing']) {
    const handler = `import type { NextRequest } from 'next/server';
import { handle } from '../../../lib/http';
import { offer } from '../../../billing.config';
export const runtime = 'nodejs';
export function POST(req: NextRequest) {
  return handle(req, { fixed: offer${action === 'generate' ? ', generate: true' : ''} });
}
`;
    after['app/api/' + action + '/route.ts'] =
      handler + (action === 'billing' ? 'export const GET = POST;\n' : '');
  }
  after['README.md'] =
    '# Briefly + OnePay\n\nNode.js 22.13+。运行 npm install 后执行 npm run dev，访问 http://127.0.0.1:3191 。\n\n这是本地演示副本。报价在 billing.config.ts 中，数据在 .data/ledger.sqlite。默认本地模拟，无需登录或配置。仅在需要联调时按 SANDBOX.md 单独启用官方沙箱，密钥与订单不会随工程导出。不要部署到公网。报告由本地模板生成。每个浏览器分配独立演示身份。\n';
  return { old, after };
}
export function integrate(text: string, dir = resolve(seed)) {
  const offer = parsePrompt(text);
  const { old, after } = buildSources(offer, dir);
  const ordered = [
    'billing.config.ts',
    'app/api/generate/route.ts',
    'app/api/billing/route.ts',
    'app/page.tsx',
    ...Object.keys(after),
  ];
  const changes = Array.from(new Set(ordered))
    .filter((k) => after[k] !== old[k])
    .map((path) => ({ path, before: old[path] || '', after: after[path] }));
  return { offer, changes, after };
}
