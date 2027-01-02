// Copy only reviewed sources to a dedicated, initialized Sites Vinext starter.
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { originOf } from './check-domain.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const publicBeta = process.argv[3] === '--public-beta';
// Only opt-in builds can read provisioning credentials, even if the host retains an old binding.
const serviceGrants = publicBeta && process.argv[4] === '--service-grants';
if (process.argv.length !== (serviceGrants ? 5 : publicBeta ? 4 : 3))
  throw Error(
    'Usage: node deploy/sites/sync.mjs <dedicated-site-directory> [--public-beta [--service-grants]]',
  );
// Pick one trusted origin at build time. Never derive published URLs from request headers.
const canonical =
  publicBeta && process.env.ONEPAY_PUBLIC_ORIGIN ? originOf(process.env.ONEPAY_PUBLIC_ORIGIN) : null;
const publicPages = [
  '/',
  '/pricing',
  '/integrations',
  '/docs',
  '/deploy',
  '/en',
  '/en/pricing',
  '/marketplace',
  '/en/marketplace',
  '/start',
  '/en/start',
];
function indexing(slug) {
  const data = { robots: { index: true, follow: true } };
  if (canonical) {
    data.alternates = { canonical: canonical + slug };
    if (
      [
        '/',
        '/pricing',
        '/en',
        '/en/pricing',
        '/marketplace',
        '/en/marketplace',
        '/start',
        '/en/start',
      ].includes(slug)
    ) {
      const suffix = slug.replace(/^\/en(?=\/|$)/, '').replace(/^\/$/, '');
      data.alternates.languages = {
        'zh-CN': canonical + (suffix || '/'),
        en: canonical + '/en' + suffix,
      };
    }
    data.openGraph = { url: canonical + slug, siteName: 'OnePay', type: 'website' };
  }
  return JSON.stringify(data);
}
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
  'cloud/edge/environment.mjs',
  'cloud/payment-core.mjs',
  'cloud/edge/PaymentLab.tsx',
  'cloud/edge/PaymentEnvironment.tsx',
  'cloud/edge/Enrollment.tsx',
  'cloud/edge/Refunds.tsx',
  'cloud/edge/Reconciliation.tsx',
  'cloud/edge/reconciliation.mjs',
  'cloud/edge/tiers.mjs',
  'cloud/edge/commission.mjs',
  'cloud/edge/CheckoutBrand.tsx',
  'cloud/edge/pricing.mjs',
  'cloud/edge/quote.ts',
  'cloud/edge/usage.mjs',
  'cloud/edge/meter.mjs',
  'cloud/edge/CustomDomain.tsx',
  'cloud/edge/book.mjs',
  'cloud/edge/events.mjs',
  'cloud/edge/notice-events.mjs',
  'cloud/edge/Notifications.tsx',
  'cloud/edge/FirstSteps.tsx',
  'packages/sdk/channels.js',
  'packages/sdk/channels.d.ts',
  'cloud/edge/Diagnostics.tsx',
  'cloud/edge/Webhooks.tsx',
  'cloud/edge/Workspace.tsx',
  'cloud/edge/AgentHandoff.tsx',
  'cloud/edge/agent-handoff.mjs',
  'cloud/edge/PaymentLinks.tsx',
  'cloud/edge/Subscriptions.tsx',
  'cloud/edge/MerchantSetup.tsx',
  'cloud/edge/onboarding.ts',
  'cloud/edge/StoreCard.tsx',
  ...(publicBeta
    ? [
        'cloud/edge/PublicHome.tsx',
        'cloud/edge/Marketing.tsx',
        'cloud/edge/Marketplace.tsx',
        'cloud/edge/Integrations.tsx',
        'cloud/edge/Docs.tsx',
        'cloud/edge/links.mjs',
        'cloud/edge/enrollment.mjs',
        'cloud/edge/refunds.mjs',
        'cloud/edge/dashboard.mjs',
        'cloud/edge/brand.mjs',
        'cloud/edge/monitor.mjs',
        'cloud/edge/subscriptions.mjs',
        'cloud/edge/Referrals.tsx',
        'cloud/edge/referrals.mjs',
        'cloud/edge/Developer.tsx',
        'cloud/edge/Usage.tsx',
        'cloud/edge/ApiMeter.tsx',
        'cloud/edge/ApiWallet.tsx',
        'cloud/edge/domains.mjs',
        'cloud/edge/shop-worker.mjs',
        'cloud/edge/Analytics.tsx',
        'cloud/edge/merchant-insights.mjs',
        'cloud/edge/Commercial.tsx',
        'cloud/edge/growth.mjs',
        'cloud/edge/Growth.tsx',
        'cloud/edge/payment-lab.mjs',
        'cloud/edge/SelfDeploy.tsx',
        'cloud/edge/QuickStart.tsx',
        'cloud/edge/quick-start.mjs',
        'cloud/edge/commercial.mjs',
        'cloud/edge/analytics.mjs',
        'cloud/edge/Plans.tsx',
        'cloud/edge/plan-orders.mjs',
        'cloud/edge/explorer.mjs',
        'cloud/edge/diagnostics.mjs',
        'cloud/edge/webhooks.mjs',
        'cloud/edge/Access.tsx',
        'cloud/edge/access-paths.ts',
        'cloud/edge/Security.tsx',
        'cloud/edge/account-security.mjs',
        'cloud/edge/account-common.mjs',
        'cloud/edge/mail.mjs',
        'cloud/edge/notifications.mjs',
        'cloud/edge/Operations.tsx',
        'cloud/edge/portfolio.mjs',
        'cloud/edge/email.mjs',
        'cloud/edge/store.mjs',
        'cloud/edge/platform.mjs',
      ]
    : []),
  'cloud/pages.mjs',
  'cloud/settlements.mjs',
  'lib/prompt.ts',
  'lib/agent-route.mjs',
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
const styles = [
  'workspace.css',
  ...(publicBeta
    ? [
        'public-home.css',
        'merchant-setup.css',
        'environment.css',
        'enrollment.css',
        'refunds.css',
        'reconciliation.css',
        'first-steps.css',
        'diagnostics.css',
        'webhooks.css',
        'marketing.css',
        'marketplace.css',
        'integrations.css',
        'docs.css',
        'links.css',
        'checkout-brand.css',
        'subscriptions.css',
        'referrals.css',
        'access.css',
        'operations.css',
        'security.css',
        'developer.css',
        'usage.css',
        'api-meter.css',
        'plans.css',
        'analytics.css',
        'commercial.css',
        'self-deploy.css',
        'quick-start.css',
        'payment-lab.css',
        'handoff.css',
      ]
    : []),
];
await emit(
  'app/globals.css',
  (await Promise.all(styles.map((file) => readFile(resolve(root, 'cloud/edge', file), 'utf8')))).join(
    '\n',
  ),
);
const schemas = [
  'schema',
  ...(publicBeta
    ? [
        'email-schema',
        'store-schema',
        'ops-schema',
        'plan-schema',
        'referral-schema',
        'commercial-schema',
        'growth-schema',
      ]
    : []),
];
await emit(
  'db/schema.ts',
  (
    await Promise.all(
      schemas.map((file) => readFile(resolve(root, 'cloud/edge', file + '.ts.txt'), 'utf8')),
    )
  ).join('\n'),
);
await emit(
  'app/layout.tsx',
  `import "./globals.css";
export const metadata = { title:"OnePay · ${publicBeta ? 'AI 应用模拟收费' : '云端工作台'}",description:"在云端创建模拟项目，测试双渠道收费、额度和退款。",robots:{index:false,follow:false},icons:{icon:"/favicon.svg"} };
export default function Layout({children}:{children:React.ReactNode}){return <html lang="zh-CN"><body>{children}</body></html>}
`,
);
if (publicBeta) {
  await emit(
    'app/identity.ts',
    `import {headers} from 'next/headers';
import {env} from 'cloudflare:workers';
import {emailUser} from '../onepay/cloud/edge/email.mjs';
export async function merchantEmail(){return emailUser({headers:await headers()},env.DB)}
`,
  );
  await emit(
    'app/merchant/page.tsx',
    `import {getChatGPTUser,chatGPTSignOutPath} from '../chatgpt-auth';
import {redirect} from 'next/navigation';
import {merchantEmail} from '../identity';
import {accessPaths, type PageQuery} from '../../onepay/cloud/edge/access-paths';
import Workspace from '../../onepay/cloud/edge/Workspace';
export const dynamic='force-dynamic';
export default async function Merchant({searchParams}:{searchParams:Promise<PageQuery>}){
  const account=await merchantEmail();
  if(!account && !(await getChatGPTUser()))redirect(accessPaths('merchant',(await searchParams).project).login);
  return <Workspace email={account?.email} signOut={chatGPTSignOutPath('/')}/>;
}
`,
  );
  await emit(
    'app/developer/page.tsx',
    `import {getChatGPTUser} from '../chatgpt-auth';
import {redirect} from 'next/navigation';
import {merchantEmail} from '../identity';
import {accessPaths, type PageQuery} from '../../onepay/cloud/edge/access-paths';
import Developer from '../../onepay/cloud/edge/Developer';
export const dynamic='force-dynamic';
export default async function DeveloperPage({searchParams}:{searchParams:Promise<PageQuery>}){
  if(!(await merchantEmail()) && !(await getChatGPTUser()))redirect(accessPaths('developer',(await searchParams).project).login);
  return <Developer/>;
}
`,
  );
  await emit(
    'app/usage/page.tsx',
    `import {getChatGPTUser} from '../chatgpt-auth';
import {redirect} from 'next/navigation';
import {merchantEmail} from '../identity';
import {accessPaths, type PageQuery} from '../../onepay/cloud/edge/access-paths';
import Developer from '../../onepay/cloud/edge/Developer';
export const dynamic='force-dynamic';
export default async function UsagePage({searchParams}:{searchParams:Promise<PageQuery>}){
  if(!(await merchantEmail()) && !(await getChatGPTUser()))redirect(accessPaths('usage',(await searchParams).project).login);
  return <Developer usage/>;
}
`,
  );
  for (const page of ['Plans', 'Analytics', 'Referrals']) {
    const slug = page.toLowerCase();
    await emit(
      'app/' + slug + '/page.tsx',
      `import {getChatGPTUser} from '../chatgpt-auth';
import {redirect} from 'next/navigation';
import {merchantEmail} from '../identity';
import ${page} from '../../onepay/cloud/edge/${page}';
export const dynamic='force-dynamic';
export default async function MerchantPage(){
  if(!(await merchantEmail()) && !(await getChatGPTUser()))redirect('/login?next=${slug}');
  return <${page}/>;
}
`,
    );
  }
  await emit(
    'app/demo/page.tsx',
    `import {getChatGPTUser} from '../chatgpt-auth';
import {merchantEmail} from '../identity';
import PublicHome from '../../onepay/cloud/edge/PublicHome';
export const dynamic='force-dynamic';
export const metadata={title:'交互演示 · OnePay',description:'写下一句定价规则，模拟购买次数包和月订阅。'};
export default async function Demo(){
  const signedIn=await merchantEmail()||await getChatGPTUser();
  return <PublicHome signIn={signedIn?'/merchant':'/login'} signUp={signedIn?'/merchant':'/signup'}/>;
}
`,
  );
  await emit(
    'app/pricing/page.tsx',
    `import Marketing from '../../onepay/cloud/edge/Marketing';
export const metadata={title:'公开定价 · OnePay',description:'比较 Free 和 Pro，试算支付宝、微信支付和 Creem 的模拟服务费和净额。',...${indexing('/pricing')}};
import {env} from 'cloudflare:workers';
import {publicRates} from '../../onepay/cloud/edge/commercial.mjs';
export const dynamic='force-dynamic';
export default async function Pricing(){return <Marketing pricing rates={await publicRates(env.DB)}/>;}
`,
  );
  await emit(
    'app/en/page.tsx',
    `import Marketing from '../../onepay/cloud/edge/Marketing';
export const metadata={title:'OnePay · Billing for AI apps',description:'Add a free trial, credit packs and simulated checkout to an AI app with one pricing prompt.',...${indexing('/en')}};
import {env} from 'cloudflare:workers';
import {publicRates} from '../../onepay/cloud/edge/commercial.mjs';
export const dynamic='force-dynamic';
export default async function Home(){return <Marketing english rates={await publicRates(env.DB)}/>;}
`,
  );
  await emit(
    'app/en/pricing/page.tsx',
    `import Marketing from '../../../onepay/cloud/edge/Marketing';
export const metadata={title:'Pricing · OnePay',description:'Compare Free and Pro, then estimate simulated fees and net revenue in CNY or USD.',...${indexing('/en/pricing')}};
import {env} from 'cloudflare:workers';
import {publicRates} from '../../../onepay/cloud/edge/commercial.mjs';
export const dynamic='force-dynamic';
export default async function Pricing(){return <Marketing english pricing rates={await publicRates(env.DB)}/>;}
`,
  );
  await emit(
    'app/start/page.tsx',
    `import QuickStart from '../../onepay/cloud/edge/QuickStart';
export const metadata={title:'一句话接入 · OnePay',description:'从中英文报价生成命令，在本机验收支付宝与 Creem 模拟收费。',...${indexing('/start')}};
export default function Start(){return <QuickStart/>;}
`,
  );
  await emit(
    'app/en/start/page.tsx',
    `import QuickStart from '../../../onepay/cloud/edge/QuickStart';
export const metadata={title:'Quick start · OnePay',description:'Generate one command to add and verify mock billing locally.',...${indexing('/en/start')}};
export default function Start(){return <QuickStart english/>;}
`,
  );
  await emit(
    'app/deploy/page.tsx',
    `import SelfDeploy from '../../onepay/cloud/edge/SelfDeploy';
export const metadata={title:'自助部署 · OnePay',description:'本机运行或使用 Docker 自助部署 OnePay 模拟支付服务。',...${indexing('/deploy')}};
export default function Deploy(){return <SelfDeploy/>;}
`,
  );
  await emit(
    'app/marketplace/page.tsx',
    `import Marketplace from '../../onepay/cloud/edge/Marketplace';
export const metadata={title:'开发者应用市场 · OnePay',description:'按框架或场景选择示例应用、收银台组件和开发工具，复制本地接入命令。',...${indexing('/marketplace')}};
export default function Catalog(){return <Marketplace/>;}
`,
  );
  await emit(
    'app/en/marketplace/page.tsx',
    `import Marketplace from '../../../onepay/cloud/edge/Marketplace';
export const metadata={title:'Developer marketplace · OnePay',description:'Browse example apps, checkout components and developer tools, then copy the setup commands for your stack.',...${indexing('/en/marketplace')}};
export default function Catalog(){return <Marketplace english/>;}
`,
  );
  await emit(
    'app/docs/page.tsx',
    `import Docs from '../../onepay/cloud/edge/Docs';
export const metadata={title:'开发者文档 · OnePay',description:'从模拟支付到事件通知，查找 OnePay 的命令、API、SDK 和 MCP 接入示例。',...${indexing('/docs')}};
export default function Documentation(){return <Docs/>;}
`,
  );
  await emit(
    'app/integrations/page.tsx',
    `import Integrations from '../../onepay/cloud/edge/Integrations';
export const metadata={title:'AI 开发工具接入 · OnePay',description:'为 Cursor、Claude Code、Codex CLI 和 Gemini CLI 配置本地 OnePay MCP 工具。',...${indexing('/integrations')}};
export default function Tools(){return <Integrations/>;}
`,
  );
  for (const intent of ['signup', 'login']) {
    await emit(
      'app/' + intent + '/page.tsx',
      `import {chatGPTSignInPath} from '../chatgpt-auth';
import {accessPaths, type PageQuery} from '../../onepay/cloud/edge/access-paths';
import Access from '../../onepay/cloud/edge/Access';
export const dynamic='force-dynamic';
export default async function Account({searchParams}:{searchParams:Promise<PageQuery>}){
  const {next,project}=await searchParams;
  const destination=accessPaths(next,project);
  return <Access signup={${intent === 'signup'}} chat={chatGPTSignInPath(destination.returnTo)} destination={destination}/>;
}
`,
    );
  }
  await emit(
    'app/security/page.tsx',
    `import {merchantEmail} from '../identity';
import {redirect} from 'next/navigation';
import Security from '../../onepay/cloud/edge/Security';
export const dynamic='force-dynamic';
export default async function Settings(){
  if(!(await merchantEmail()))redirect('/login');
  return <Security recover={false}/>;
}
`,
  );
  await emit(
    'app/recover/page.tsx',
    `import Security from '../../onepay/cloud/edge/Security';
export const dynamic='force-dynamic';
export default function Recover(){return <Security recover={true}/>;}
`,
  );
  await emit(
    'app/ops/page.tsx',
    `import Operations from '../../onepay/cloud/edge/Operations';
export const dynamic='force-dynamic';
export default function Ops(){return <Operations/>;}
`,
  );
}
await emit(
  'app/page.tsx',
  publicBeta
    ? `import Marketing from '../onepay/cloud/edge/Marketing';
export const metadata={title:'OnePay · 一句话给 AI 应用接入收费',description:'开源支付接入工具，帮开发者为已有应用添加免费试用、次数包和月订阅，模拟支付宝、微信支付和 Creem 收费。',...${indexing('/')}};
import {env} from 'cloudflare:workers';
import {publicRates} from '../onepay/cloud/edge/commercial.mjs';
export const dynamic='force-dynamic';
export default async function Home(){return <Marketing rates={await publicRates(env.DB)}/>;}
`
    : `import {requireChatGPTUser} from './chatgpt-auth';
import Workspace from '../onepay/cloud/edge/Workspace';
export const dynamic='force-dynamic';
export default async function Home(){await requireChatGPTUser('/'); return <Workspace/>;}
`,
);
// Serve discovery files through the existing route, so removing the setting also
// removes the old sitemap, without touching unrelated files in public/.
const discovery = canonical
  ? [
      ['/robots.txt', 'text/plain', 'User-agent: *\nAllow: /\nSitemap: ' + canonical + '/sitemap.xml\n'],
      [
        '/sitemap.xml',
        'application/xml',
        [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          ...publicPages.map((slug) => '  <url><loc>' + canonical + slug + '</loc></url>'),
          '</urlset>',
          '',
        ].join('\n'),
      ],
    ]
      .map(
        ([url, type, content]) =>
          `  if(path==='${url}' && (req.method==='GET'||req.method==='HEAD'))return new Response(req.method==='HEAD'?null:${JSON.stringify(content)}, {headers:{'Content-Type':'${type}; charset=utf-8','Cache-Control':'public, max-age=300'}});\n`,
      )
      .join('')
  : '';
// One immutable release target per deployment. Never forward query parameters,
// headers or authentication from the Site to the download host.
const cliRedirect = publicBeta
  ? `  if(path==='/cli.tgz' && (req.method==='GET'||req.method==='HEAD'))return new Response(null,{status:302,headers:{Location:'https://github.com/EthanAlgoX/onepay/releases/download/v2.1.0/cli.tgz','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});\n`
  : '';
const adapter = publicBeta
  ? "import {publicApi} from '../../onepay/cloud/edge/platform.mjs';"
  : "import {handle} from '../../onepay/cloud/edge/api.mjs';";
const call = publicBeta
  ? `const runtime=env as {ONEPAY_OPS_HASH?:string;ONEPAY_RESEND_KEY?:string;ONEPAY_MAIL_FROM?:string;ONEPAY_EVENT_MAIL?:string;${serviceGrants ? 'ONEPAY_SERVICE_GRANTS?:string;' : ''}};
  return publicApi(req,env.DB,owner,parsePrompt,rewrite,{defer:waitUntil,${canonical ? 'shopOrigin:' + JSON.stringify(canonical) + ',' : ''}mailKey:runtime.ONEPAY_RESEND_KEY,mailFrom:runtime.ONEPAY_MAIL_FROM,eventMail:runtime.ONEPAY_EVENT_MAIL,operatorHash:runtime.ONEPAY_OPS_HASH${serviceGrants ? ',serviceGrants:runtime.ONEPAY_SERVICE_GRANTS' : ''}});`
  : 'return handle(req,env.DB,owner,parsePrompt,rewrite);';
await emit(
  'app/[...onepay]/route.ts',
  `import {env${publicBeta ? ',waitUntil' : ''}} from 'cloudflare:workers';
import {getChatGPTUser} from '../chatgpt-auth';
import {environmentGuard} from '../../onepay/cloud/edge/environment.mjs';
${adapter}
import {parsePrompt} from '../../onepay/lib/prompt';
import {rewrite} from '../../onepay/rewrite';
export const dynamic='force-dynamic';
async function dispatch(req:Request) {
  const path=new URL(req.url).pathname;
${discovery}${cliRedirect}  const blocked=environmentGuard(req,env);
  if(blocked) return blocked;
  const owner = path.startsWith('/console/')||path.startsWith('/ops-api/')||path==='/account/signup' ? (await getChatGPTUser())?.userId : undefined;
  ${call}
}
export const GET=dispatch;
export const POST=dispatch;
`,
);
console.log('Copied OnePay Worker sources. Inspect migration changes before deployment.');
