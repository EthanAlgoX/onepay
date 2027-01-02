import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { nodeRoutes } from './node-routes';
import { addNodeFiles, verifyNodeFiles } from './node-project';
import { parsePrompt, type Offer } from '../prompt';
import { jsonFile, readProject, saveProject, type Files } from './files';
import { addBridge, guardRoute, modulePath, validateUserModule } from './syntax';

const manifest = 'onepay/manifest.json';
const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const legacyAssets = [
  'adapter/runtime.ts',
  'adapter/PayPage.tsx',
  'adapter/PayPage.module.css',
  'adapter/Bridge.tsx',
  'lib/ledger.ts',
  'lib/gateways.ts',
  'lib/report.ts',
  'lib/prompt.ts',
  'lib/types.ts',
  'lib/sandbox/alipay.ts',
  'lib/sandbox/creem.ts',
  'lib/sandbox/config.ts',
  'lib/sandbox/types.ts',
];
export const assets = [
  ...legacyAssets,
  'adapter/cloud.ts',
  'packages/sdk/index.js',
  'packages/sdk/index.d.ts',
  'packages/sdk/LICENSE',
];
const copyName = (asset: string) => 'onepay/' + asset.replace(/^(adapter|packages)\//, '');
const paymentDeps = [
  'creem',
  '@creem_io/nextjs',
  'stripe',
  '@stripe/stripe-js',
  '@polar-sh/sdk',
  'paykeel',
  'alipay-sdk',
  '@paddle/paddle-node-sdk',
];
const authDeps = [
  '@clerk/nextjs',
  'next-auth',
  'better-auth',
  '@auth/core',
  '@supabase/ssr',
  '@supabase/supabase-js',
];
const dbDeps = [
  'pg',
  'postgres',
  '@prisma/client',
  'drizzle-orm',
  'better-sqlite3',
  '@vercel/postgres',
  '@neondatabase/serverless',
];
const routePattern = /^\/api(?:\/[a-zA-Z0-9_-]+)+$/;
const normalizedRoute = (route: string) => {
  const value = route.replace(/\/$/, '');
  if (!routePattern.test(value)) throw Error('请指定静态路由，例如 --route /api/rewrite。');
  return value;
};
type Options = { project: string; route?: string; userModule?: string };
// connect pins a single billing target. Older apply copies choose their target at runtime.
export type Binding =
  'local' | { projectId: string; originHash: string; billing?: 'monthly'; wechat?: true; stripe?: true };
type Prepare = Options & { prompt: string; output?: string; binding?: Binding };

function analyze(files: Files) {
  const pkg = jsonFile(files, 'package.json');
  const all = [...files.keys()];
  const deps = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
  const found = (group: string[]) => group.filter((name) => deps.has(name));
  const issues: string[] = [],
    warnings: string[] = [];
  if (
    Object.keys(pkg.scripts || {}).some((n) =>
      ['preinstall', 'install', 'postinstall', 'prepare'].includes(n),
    )
  )
    warnings.push('原项目有安装脚本，安装依赖前请审阅。');
  if (!deps.has('next') && (deps.has('express') || deps.has('hono'))) {
    const framework = deps.has('express') ? ('express' as const) : ('hono' as const);
    if (deps.has('express') && deps.has('hono')) issues.push('请选择只含一个服务框架的项目。');
    if (found(paymentDeps).length || all.some((n) => /^onepay(?:[./]|$)/i.test(n)))
      issues.push('发现已有支付依赖或 OnePay 文件，需先确认收费边界。');
    const scan = nodeRoutes(files, framework);
    issues.push(...scan.issues);
    return {
      framework,
      app: 'node',
      routes: scan.routes,
      matches: scan.matches,
      skippedRoutes: [],
      auth: found(authDeps),
      storage: found(dbDeps),
      payments: { packages: found(paymentDeps), routes: [] },
      issues,
      warnings,
    };
  }
  const appRoots = ['app', 'src/app'].filter((dir) => all.some((name) => name.startsWith(dir + '/')));
  if (
    !deps.has('next') ||
    !deps.has('typescript') ||
    appRoots.length !== 1 ||
    !files.has('tsconfig.json')
  )
    issues.push(
      '需要一个含 tsconfig.json 的 Next.js App Router + TypeScript 工程，使用 app 或 src/app 之一。',
    );
  const app = appRoots[0] || 'app';
  if (
    !all.some(
      (name) =>
        name === app + '/layout.tsx' || name === app + '/layout.jsx' || name === app + '/layout.js',
    )
  )
    issues.push('需要项目已有根布局 app/layout.tsx 或等价 JSX。');
  const config = files.get('tsconfig.json')?.toString();
  if (config) {
    const parsed = ts.parseConfigFileTextToJson('tsconfig.json', config);
    const root = parsed.config?.compilerOptions?.rootDir;
    if (parsed.error || (root && !['.', './'].includes(root)))
      issues.push('tsconfig.json 需允许项目根目录 onepay 下的源文件。');
  }
  if (
    all.some(
      (n) =>
        /^next\.config\.[jt]s$|^next\.config\.[cm][jt]s$/.test(n) &&
        /\b(?:basePath|pageExtensions)\s*:|\boutput\s*:\s*['"]export['"]/.test(files.get(n)!.toString()),
    )
  )
    issues.push('自定义路径、路由扩展名或纯静态站点需要单独适配。');
  const methodFiles = all.filter((n) => n.startsWith(app + '/') && /\/route\.[jt]sx?$/.test(n));
  const payments = methodFiles.filter((n) =>
    /\/(?:payments?|billing|checkout|alipay|stripe|creem|onepay)(?:[./_-]|$)/i.test(n),
  );
  if (found(paymentDeps).length || payments.length)
    issues.push('发现已有支付依赖或路由，需先确认收费边界。');
  if (
    all.some((n) =>
      /^(?:onepay\/|(?:src\/)?(?:app|pages)\/(?:\([^)]+\)\/)*(?:api\/)?onepay(?:\.|\/))/i.test(n),
    )
  )
    issues.push('已有 OnePay 文件或同名路由，已停止重复接入。');
  const routes: string[] = [],
    skippedRoutes: { file: string; reason: string }[] = [];
  for (const file of methodFiles) {
    const route = file.slice(app.length, -'/route.ts'.length);
    if (!file.endsWith('/route.ts') || !routePattern.test(route)) {
      skippedRoutes.push({ file, reason: '只自动改造静态 /api/.../route.ts。' });
      continue;
    }
    try {
      guardRoute(file, files.get(file)!.toString());
      routes.push(route);
    } catch (e) {
      skippedRoutes.push({ file, reason: e instanceof Error ? e.message : '无法处理该入口。' });
    }
  }
  if (all.some((n) => /^(?:src\/)?(?:middleware|proxy)\.[jt]s$/.test(n)))
    warnings.push('请核对中间件能否放行 /onepay 和 /api/onepay。');
  return {
    framework: 'next' as const,
    matches: undefined,
    app,
    routes,
    skippedRoutes,
    auth: found(authDeps),
    storage: found(dbDeps),
    payments: { packages: found(paymentDeps), routes: payments },
    issues,
    warnings,
  };
}

export function inspectProject(opts: Options) {
  const { files, skipped } = readProject(opts.project);
  const { matches: _matches, ...info } = analyze(files);
  return { ...info, includedFiles: files.size, skippedEntries: skipped };
}

function chooseRoute(info: ReturnType<typeof analyze>, requested?: string) {
  if (info.issues.length) throw Error(info.issues.join(' '));
  const route = requested
    ? normalizedRoute(requested)
    : info.routes.length === 1
      ? info.routes[0]
      : null;
  if (!route)
    throw Error(
      info.routes.length
        ? '有多个可收费入口，请用 --route 指定其中一个。'
        : '没有匹配的 POST 函数，运行 inspect 查看原因。',
    );
  if (!info.routes.includes(route)) {
    const skipped = info.skippedRoutes.find((item) => item.file === info.app + route + '/route.ts');
    throw Error(skipped?.reason || '没有找到对应的静态 POST 路由。');
  }
  return route;
}

function configuration(offer: Offer, route: string, userModule?: string, binding?: Binding | null) {
  const user = userModule
    ? "export { userFor } from '" + modulePath('onepay/config.ts', userModule) + "';"
    : 'export const userFor = undefined;';
  return [
    '// Generated local integration. Amounts are in fen and USD cents.',
    'export const offer = ' + JSON.stringify(offer, null, 2) + ' as const;',
    'export const route = ' + JSON.stringify(route) + ';',
    // Older manifests have no binding field. Reproduce their exact config for verify.
    ...(binding === undefined
      ? []
      : [
          (binding && binding !== 'local' && binding.stripe
            ? "export const binding: 'local' | { projectId: string; originHash: string; billing?: 'monthly'; wechat?: true; stripe?: true } | null = "
            : binding && binding !== 'local' && (binding.billing || binding.wechat)
              ? "export const binding: 'local' | { projectId: string; originHash: string; billing?: 'monthly'; wechat?: true } | null = "
              : "export const binding: 'local' | { projectId: string; originHash: string } | null = ") +
            JSON.stringify(binding) +
            ';',
        ]),
    user,
    '',
  ].join('\n');
}

function guide(route: string, layout: string, bridge: boolean, userModule?: string, binding?: Binding) {
  return [
    '# OnePay · 接入说明',
    '',
    '这是从指定项目生成的独立测试副本。原项目未修改，删除副本即可回退。不要将副本用于生产环境。',
    '',
    '- 受保护的操作为 POST ' +
      route +
      '。仅支持返回非流式 JSON 或文本的单次任务。原业务方法和未选路由保持不变。请检查其他端点是否也能触发该操作。',
    '- 打开 /onepay 查看额度、测试购买，接口为 /api/onepay。默认本地模拟，无真实扣款。不要把私钥写进前端或源码。',
    bridge
      ? '- 已在根布局插入 OnePayBridge，原页面以同源 fetch 请求该 POST 时遇到 402 将唤起购买界面。'
      : '- 在 ' +
        layout +
        ' 的 body 内手动加入 <OnePayBridge route="' +
        route +
        '" /> 并从 ' +
        modulePath(layout, 'onepay/Bridge') +
        ' 默认导入。手动客户端应处理 402，完成购买后重试原请求，保持同一 Idempotency-Key 或 X-OnePay-Task-Id 请求头。',
    userModule
      ? '- 用户身份来自 ' +
        userModule +
        ' 的服务端 userFor(req)，请验证未登录及跨账号场景，不能信任客户端自报的 ID。'
      : '- 当前使用浏览器演示身份，清除 Cookie 后会变化。要接入稳定登录，请在原项目添加服务端模块，导出 userFor(req: Request) 返回已认证的用户 ID 或 null，并以 --user-module 指定模块生成新副本。',
    '- 使用 Node.js 22.13+，先审阅保留的依赖和脚本，在副本内重新安装依赖更新锁文件，再按原项目方式启动。独立测试前补齐原业务所需的本机测试配置。不要从生产环境复制凭证。',
    ...(binding === 'local'
      ? [
          '- 此副本锁定本地模拟。启动时请清除云端密钥、云端地址、本地同步密钥和站点令牌，并保持 ONEPAY_ALLOW_SANDBOX=0。改用云端测试时请用 connect --cloud 生成新副本。',
        ]
      : binding
        ? [
            '- 此副本锁定云端测试项目 ' +
              binding.projectId +
              '。仅在审阅并信任业务代码后，通过服务端运行环境注入连接时使用的 ONEPAY_CLOUD_URL 和 ONEPAY_CLOUD_KEY。私有站点还需 ONEPAY_SITES_TOKEN。请勿在安装依赖时提供密钥。',
            '- 关闭沙箱并清除 ONEPAY_LOCAL_KEY。缺少配置或目标不匹配时会停止计费请求。付款在新窗口中模拟完成，回到应用查询付款结果。保留 .data 并只启动一个实例，便于用原任务号重试。',
          ]
        : [
            '- 可选同步模拟订单。在本机 http://127.0.0.1:3188/console 创建相同报价的项目，展开「连接独立应用」，把生成的 ONEPAY_LOCAL_KEY 配置行放进副本的 .env.local 并重启。同步时采用独立的项目账本，不上传原业务内容。请保持控制台服务运行。撤销后需更换密钥或移除该行并重启。控制台模拟退款在买家下次连接时冲销。',
            '- 可选使用 OnePay 测试 API 作为账户账本。在副本 .env.local 同时配置 ONEPAY_CLOUD_URL（服务源地址，不含 /v1）和 ONEPAY_CLOUD_KEY（项目测试密钥），重启副本。请勿与 ONEPAY_LOCAL_KEY 或官方沙箱混用。报价必须匹配，地址使用 HTTPS 或本机 HTTP。订单与额度在服务端独立管理，原本地额度不会迁移。',
            '- 仅连接私有 ChatGPT Site 时，还需在服务端设置 ONEPAY_SITES_TOKEN，并核对站点完整域名。浏览器访问私有模拟收银台需另有站点访问权限。不要在收银台链接、客户端代码或聊天中放令牌。',
            '- 云端模式只模拟交易。在新窗口确认模拟支付后，回当前页面点击「查询付款结果」。成功后自动重试原请求。副本会将用户标识和任务号散列后提交，结果保存在副本本机 SQLite。每个副本仅运行一个实例，保留 .data 以便扣次确认中断后用原任务号重试。业务确定失败会释放预留，下一次独立尝试请使用新任务号。',
          ]),
    '- 验收时验证剩余免费次数、用尽触发 402、付款后继续、失败不扣和相同任务不复扣。verify 只能检查接入文件完整性，不代表真实业务已验证。',
    '- 仅复制常见源码和静态资源，忽略隐藏目录、密钥、数据库、链接等。源码若含未识别的敏感信息，也会留在本地副本中。请在分享前单独审阅。',
    '',
  ].join('\n');
}

function buildProject(opts: Prepare) {
  const { root, files, skipped } = readProject(opts.project);
  const info = analyze(files);
  const route = chooseRoute(info, opts.route);
  const offer = parsePrompt(opts.prompt);
  const user = opts.userModule;
  if (info.framework !== 'next' && (user !== undefined || (opts.binding && opts.binding !== 'local')))
    throw Error('Express 和 Hono 目前仅支持本地模拟及 Cookie 演示身份。');
  if (user !== undefined) {
    const code = files.get(user)?.toString();
    if (!code)
      throw Error('请用 --user-module 指定项目内可读的服务端身份模块，例如 src/lib/server-user.ts。');
    validateUserModule(user, code);
  }
  const changes: { path: string; kind: 'M' | '+' }[] = [];
  function put(path: string, content: string, modify = false) {
    if (files.has(path) && !modify) throw Error('目标路径已有文件，请检查冲突。');
    changes.push({ path, kind: files.has(path) ? 'M' : '+' });
    files.set(path, Buffer.from(content));
  }
  if (!user) info.warnings.push('未指定身份模块，使用浏览器演示身份。');
  const ownRoot = process.cwd();
  const own = JSON.parse(readFileSync(resolve(ownRoot, 'package.json'), 'utf8'));
  const pkg = jsonFile(files, 'package.json');
  pkg.dependencies = {
    ...pkg.dependencies,
    'alipay-sdk': own.dependencies['alipay-sdk'],
    creem: own.dependencies.creem,
  };
  put('package.json', JSON.stringify(pkg, null, 2) + '\n', true);
  put(
    '.gitignore',
    (files.get('.gitignore')?.toString() || '').trimEnd() +
      '\n# OnePay local data\n.data/\n.env*\n*.pem\n*.key\n*.sqlite*\n.next/\nnode_modules/\n',
    true,
  );
  let app = info.app;
  let bridge: boolean;
  if (info.framework !== 'next') {
    const match = info.matches.get(route)!;
    app = match.file;
    bridge = addNodeFiles(files, info.framework, match, route, offer, put);
    if (!bridge)
      info.warnings.push('可在同源网页引入 /onepay/bridge.js 启用购买弹窗，详见 onepay/README.md。');
  } else {
    const handler = app + route + '/route.ts',
      page = app + '/onepay/page.tsx',
      api = app + '/api/onepay/route.ts';
    const layout = app + '/layout.tsx';
    const updatedLayout = files.has(layout)
      ? addBridge(layout, files.get(layout)!.toString(), route)
      : undefined;
    bridge = !!updatedLayout;
    if (updatedLayout) put(layout, updatedLayout, true);
    else info.warnings.push('未找到可安全编辑的 body，请按 onepay/README.md 手动引入 OnePayBridge。');
    put(handler, guardRoute(handler, files.get(handler)!.toString()), true);
    put('onepay/config.ts', configuration(offer, route, user, opts.binding ?? null));
    for (const asset of assets) put(copyName(asset), readFileSync(resolve(ownRoot, asset), 'utf8'));
    put(page, "export { default } from '" + modulePath(page, 'onepay/PayPage') + "';\n");
    put(
      api,
      "export const runtime = 'nodejs';\nexport { billing as GET, billing as POST } from '" +
        modulePath(api, 'onepay/runtime') +
        "';\n",
    );
    put('onepay/README.md', guide(route, layout, !!bridge, user, opts.binding));
  }
  const track = changes.map((c) => c.path);
  if (user) track.push(user);
  const checks = Object.fromEntries(track.map((name) => [name, digest(files.get(name)!)]));
  const details = {
    version: info.framework !== 'next' ? '1.0' : opts.binding ? '0.8' : '0.4',
    framework: info.framework,
    app,
    route,
    offer,
    userModule: user || null,
    bridge: !!bridge,
    binding: info.framework === 'next' ? (opts.binding ?? null) : 'local',
  };
  put(manifest, JSON.stringify({ ...details, checks }, null, 2) + '\n');
  const plan = {
    ...details,
    warnings: info.warnings,
    changes,
    skippedEntries: skipped,
    output: opts.output || null,
  };
  return { root, files, plan };
}

export function prepareProject(opts: Prepare) {
  const { root, files, plan } = buildProject(opts);
  if (opts.output) saveProject(root, opts.output, files);
  return plan;
}

// Compare against a fresh transformation of the trusted source, independently
// of the destination's own manifest. Never serialize source bytes to the agent.
export function prepareLocalIntegration(opts: Options & { prompt: string }) {
  const { root, files, plan } = buildProject({ ...opts, binding: 'local' });
  return {
    plan,
    write(output: string) {
      saveProject(root, output, files);
    },
    compare(output: string) {
      const actual = readProject(output).files;
      if (actual.size !== files.size) return null;
      for (const [file, content] of files) {
        if (!actual.get(file)?.equals(content)) return null;
      }
      const added = plan.changes.filter((change) => change.kind === '+').length;
      return {
        compared: files.size,
        added,
        modified: plan.changes.length - added,
        unchanged: files.size - plan.changes.length,
      };
    },
  };
}

export function verifyProject(project: string) {
  const { files } = readProject(project);
  const data = jsonFile(files, manifest);
  if (data.version === '1.0') return verifyNodeFiles(files, data);
  if (
    !['0.3', '0.4', '0.8'].includes(data.version) ||
    (data.version === '0.8' &&
      data.binding !== 'local' &&
      !(
        typeof data.binding?.projectId === 'string' &&
        /^prj_(?:default|[a-f0-9]{32})$/.test(data.binding.projectId) &&
        (data.binding.billing === undefined || data.binding.billing === 'monthly') &&
        (data.binding.wechat === undefined || data.binding.wechat === true) &&
        (data.binding.stripe === undefined || data.binding.stripe === true) &&
        typeof data.binding.originHash === 'string' &&
        /^[a-f0-9]{64}$/.test(data.binding.originHash)
      )) ||
    !['app', 'src/app'].includes(data.app) ||
    typeof data.route !== 'string' ||
    !routePattern.test(data.route) ||
    !data.checks ||
    typeof data.checks !== 'object'
  )
    throw Error('不支持的 OnePay 接入清单。');
  const { app, route } = data;
  const required = [
    ...(data.version === '0.3' ? legacyAssets : assets).map(copyName),
    'package.json',
    '.gitignore',
    'onepay/config.ts',
    'onepay/README.md',
    app + route + '/route.ts',
    app + '/api/onepay/route.ts',
    app + '/onepay/page.tsx',
  ];
  if (data.bridge) required.push(app + '/layout.tsx');
  if (data.userModule) required.push(data.userModule);
  if (
    required.length !== Object.keys(data.checks).length ||
    required.some((file) => !files.has(file) || digest(files.get(file)!) !== data.checks[file])
  )
    throw Error('接入文件缺失或与生成时不一致，请检查改动。');
  const config = configuration(data.offer, route, data.userModule || undefined, data.binding);
  if (
    files.get('onepay/config.ts')?.toString() !== config ||
    !files
      .get(app + route + '/route.ts')
      ?.toString()
      .includes('export const POST = onePayWithBilling(onePayOriginalPost)')
  )
    throw Error('收费规则或路由与清单不一致。');
  return {
    verified: true,
    route,
    verifiedFiles: required.length,
    bridge: !!data.bridge,
    note: '仅静态核对本地接入文件，不执行用户代码、不发起付款。',
  };
}
