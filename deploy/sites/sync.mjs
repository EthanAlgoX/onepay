// Copy only reviewed sources to a dedicated, initialized Sites Vinext starter.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
if (process.argv.length !== 3) throw Error('Pass the path of the dedicated OnePay Sites checkout');
const path = resolve(process.argv[2]);
const manifest = JSON.parse(await readFile(resolve(path, '.openai/hosting.json'), 'utf8'));
if (
  !manifest.project_id ||
  manifest.d1 !== 'DB' ||
  manifest.static ||
  root === path ||
  path === resolve(root)
)
  throw Error('Expected a dedicated Worker site with a DB binding');
const app = JSON.parse(await readFile(resolve(path, 'package.json'), 'utf8'));
if (!app.devDependencies?.vinext) throw Error('Expected a Vinext Sites project');
async function emit(file, source) {
  const out = resolve(path, file);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, source);
}
for (const file of [
  'cloud/edge/api.mjs',
  'cloud/edge/book.mjs',
  'cloud/edge/Workspace.tsx',
  'cloud/pages.mjs',
  'cloud/settlements.mjs',
  'lib/prompt.ts',
]) {
  const dest = resolve(path, 'onepay', file);
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(resolve(root, file), dest);
}
const source = await readFile(resolve(root, 'example/copylab/app/api/rewrite/route.ts'), 'utf8');
await emit(
  'onepay/rewrite.ts',
  source.split('export async function POST(')[0] + '\nexport {rewrite};\n',
);
await copyFile(resolve(root, 'app/icon.svg'), resolve(path, 'public/favicon.svg'));
await copyFile(resolve(root, 'cloud/edge/workspace.css'), resolve(path, 'app/globals.css'));
await copyFile(resolve(root, 'cloud/edge/schema.ts.txt'), resolve(path, 'db/schema.ts'));
await emit(
  'app/layout.tsx',
  `import "./globals.css";
export const metadata = { title:"OnePay · 云端工作台",description:"在云端创建模拟项目，测试双渠道收费、额度和退款。",robots:{index:false,follow:false},icons:{icon:"/favicon.svg"} };
export default function Layout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body>{children}</body></html>}
`,
);
await emit(
  'app/page.tsx',
  `import {requireChatGPTUser} from './chatgpt-auth';
import Workspace from '../onepay/cloud/edge/Workspace';
export const dynamic='force-dynamic';
export default async function Home(){await requireChatGPTUser('/'); return <Workspace/>;}
`,
);
await emit(
  'app/[...onepay]/route.ts',
  `import {env} from 'cloudflare:workers';
import {getChatGPTUser} from '../chatgpt-auth';
import {handle} from '../../onepay/cloud/edge/api.mjs';
import {parsePrompt} from '../../onepay/lib/prompt';
import {rewrite} from '../../onepay/rewrite';
export const dynamic='force-dynamic';
async function dispatch(req:Request) {
  const owner = (await getChatGPTUser())?.userId;
  return handle(req, env.DB, owner, parsePrompt, rewrite);
}
export const GET=dispatch;
export const POST=dispatch;
`,
);
console.log(
  'Copied OnePay Worker sources. Generate and inspect migrations before the first deployment.',
);
