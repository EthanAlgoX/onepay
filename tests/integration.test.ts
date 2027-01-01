import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { inspectProject, prepareProject, verifyProject } from '../lib/integration';
import { guardRoute, addBridge } from '../lib/integration/syntax';
import { readProject, saveProject } from '../lib/integration/files';

const prompt = '每人免费 1 次，每包 20 次，国内支付宝 19.9 元，海外 Creem 4.99 美元';
const make = (t: TestContext, app = 'src/app') => {
  const root = mkdtempSync(join(tmpdir(), 'onepay-integrate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'source'),
    output = join(root, 'paid');
  function put(name: string, text: string) {
    const file = join(project, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const layout = app + '/layout.tsx',
    handler = app + '/api/work/route.ts';
  put(
    'package.json',
    JSON.stringify({
      name: 'original-app',
      dependencies: { next: '16.5.3', react: '19.3.1' },
      devDependencies: { typescript: '5.9.3' },
      scripts: { postinstall: 'exit 17' },
    }),
  );
  put('tsconfig.json', '{"compilerOptions":{},/* tsconfig allows comments */}');
  put(
    layout,
    'export default function Layout({children}: any){return <html><body>{children}</body></html>}',
  );
  put(app + '/page.tsx', 'export default function Home(){return <div>Hello</div>}');
  put(
    handler,
    "// preserve my comment on POST\nexport const POST = async (request: Request) => Response.json(await request.json());\nexport function GET(){return new Response('OK')}",
  );
  return { project, output, root, put, layout, handler };
};

test('inspect 只读识别 Next.js 路由，不执行应用代码，支持 app 和 src/app', (t) => {
  for (const app of ['src/app', 'app']) {
    const { project, put, output } = make(t, app);
    put('next.config.mjs', "throw Error('must not execute config')");
    put(app + '/api/users/[id]/route.ts', 'export async function POST(){}');
    put(app + '/api/edge/route.ts', "export const runtime = 'edge'; export function POST(){}");
    const report = inspectProject({ project });
    assert.equal(report.app, app);
    assert.deepEqual(report.routes, ['/api/work']);
    assert.equal(report.skippedRoutes.length, 2);
    assert.equal(report.issues.length, 0);
    assert.equal(report.warnings.length, 1);
    assert.ok(!existsSync(output));
  }
});

test('只改 POST 函数声明，保留注释、字符串及其他方法，不自动改造动态、流式或有歧义的入口', () => {
  const file = 'src/app/api/action/route.ts';
  const code =
    "// export function POST(){}\nexport const label='POST';\nexport async function POST(req: Request){return new Response('POST')}\nexport function DELETE(){}";
  const result = guardRoute(file, code);
  assert.ok(
    result.includes('// export function POST(){}') &&
      result.includes("label='POST'") &&
      result.includes('export function DELETE(){}'),
  );
  assert.ok(result.includes("from '../../../../onepay/runtime'"));
  assert.ok(result.includes('async function onePayOriginalPost(req: Request)'));
  assert.equal(result.match(/export const POST =/g)?.length, 1);
  for (const unsupported of [
    'export const POST = handler',
    "export { POST } from './handlers'",
    'export function POST(req: Request, ctx: unknown){}',
    'export function POST(){return new Response(new ReadableStream())}',
    'export function POST(){return POST()}',
    'export async function POST(req: Request){',
    'export function POST(){}; const onePayWithBilling = 1',
    "export function POST(){return fetch('/api/checkout')}",
    'export function POST(){}; export { POST as GET };',
  ])
    assert.throws(() => guardRoute(file, unsupported));
  const layout = 'app/layout.tsx';
  assert.equal(
    addBridge(layout, 'export default function Layout(){return null}', '/api/action'),
    undefined,
  );
  assert.equal(
    addBridge(layout, 'export default function Layout(){return x?<body/>:<body/>}', '/api/action'),
    undefined,
  );
  const inserted = addBridge(
    layout,
    'export default function Layout(){return <body>Test</body>}',
    '/api/action',
  );
  assert.match(inserted!, /<OnePayBridge route="\/api\/action" \/><\/body>/);
  assert.equal(addBridge(layout, inserted!, '/api/action'), undefined);
});

test('跳过私有文件、数据和链接，拒绝硬编码凭证与嵌套输出', (t) => {
  const { project, root, output, put } = make(t);
  const secrets = [
    '.env',
    '.env.local',
    '.npmrc',
    'credentials.json',
    'user_private.pem',
    '.data/ledger.sqlite',
    '.git/config',
    'db.sqlite-wal',
    'secrets/api.ts',
    'data.db',
    'public/db.sqlite.json',
    'auth-state.json',
    'build/old.ts',
    'node_modules/group/index.ts',
  ];
  secrets.forEach((f) => put(f, 'not part of the application'));
  writeFileSync(join(root, 'original.txt'), 'do not copy');
  linkSync(join(root, 'original.txt'), join(project, 'hardlink.txt'));
  symlinkSync(join(root, 'original.txt'), join(project, 'link.txt'));
  symlinkSync(project, join(root, 'linked'));
  put('public/asset.svg', '<svg></svg>');
  const { files, root: realRoot } = readProject(project);
  assert.ok(files.has('public/asset.svg'));
  for (const name of [...secrets, 'hardlink.txt', 'link.txt']) assert.ok(!files.has(name), name);
  assert.throws(() => readProject(join(root, 'linked')), /链接/);
  assert.throws(() => saveProject(realRoot, join(project, 'output'), files), /之外/);
  assert.throws(() => saveProject(realRoot, join(root, 'linked', 'copy'), files), /之外/);
  assert.throws(() => saveProject(realRoot, root, files), /已存在/);
  for (const prefix of ['op_test_', 'op_admin_', 'op_direct_']) {
    put('app/client.ts', "export const value = '" + prefix + 'a'.repeat(64) + "'");
    assert.throws(() => readProject(project), /凭证/);
  }
  put('app/client.ts', "export const apiKey = 'fixture-secret-do-not-copy'");
  assert.throws(
    () => prepareProject({ project, prompt, output }),
    (e) => e instanceof Error && /凭证/.test(e.message) && !e.message.includes('fixture-secret'),
  );
  assert.ok(!existsSync(output));
});

test('支付冲突、无效路径、多个候选、有歧义指令均不写入副本', (t) => {
  const { project, put, output } = make(t);
  const apply = (extra = {}) => prepareProject({ project, prompt, output, ...extra });
  assert.throws(() => apply({ route: '/api/../../other' }), /静态路由/);
  assert.throws(() => apply({ route: '/api/other' }), /没有找到/);
  assert.throws(() => apply({ prompt: '每月充值' }), /不支持/);
  assert.throws(() => apply({ userModule: '../identity.ts' }), /身份模块/);
  put('src/lib/session.ts', "'use client'; export function userFor(){return 'me'}");
  assert.throws(() => apply({ userModule: 'src/lib/session.ts' }), /服务端/);
  put('src/app/api/other/route.ts', 'export function POST(){return Response.json({})}');
  assert.throws(() => apply(), /多个/);
  put('src/app/api/checkout/route.ts', 'export function POST(){}');
  assert.throws(() => apply({ route: '/api/work' }), /已有支付/);
  assert.ok(!existsSync(output));
});

test('生成可检查的独立副本，复用稳定身份，保留原站，拒绝覆盖并识别改动', (t) => {
  const { project, layout, handler, put, output } = make(t);
  const userModule = 'src/lib/session.ts';
  put(userModule, 'export async function userFor(req: Request): Promise<string|null> {return null;}');
  const read = (p: string, file: string) => readFileSync(join(p, file), 'utf8');
  const opts = { project, prompt, userModule };
  const plan = prepareProject(opts);
  assert.ok(!existsSync(output));
  assert.equal(plan.route, '/api/work');
  assert.deepEqual(plan.offer, { free: 1, pack: 20, cny: 1990, usd: 499 });
  assert.ok(plan.bridge);
  const done = prepareProject({ ...opts, output });
  assert.deepEqual(done.changes, plan.changes);
  assert.ok(!read(project, handler).includes('onePayOriginalPost'));
  assert.ok(read(output, handler).includes('onePayOriginalPost'));
  assert.equal(read(project, 'src/app/page.tsx'), read(output, 'src/app/page.tsx'));
  assert.ok(read(output, 'src/app/api/onepay/route.ts').includes('../../../../onepay/runtime'));
  assert.ok(read(output, 'src/app/onepay/page.tsx').includes('../../../onepay/PayPage'));
  assert.ok(read(output, layout).includes('../../onepay/Bridge'));
  assert.ok(read(output, 'onepay/config.ts').includes("export { userFor } from '../src/lib/session'"));
  assert.equal(verifyProject(output).verified, true);
  assert.throws(() => prepareProject({ ...opts, output }), /已存在/);
  assert.throws(() => prepareProject({ project: output, prompt }), /已有/);
  writeFileSync(join(output, layout), 'changed');
  assert.throws(() => verifyProject(output), /不一致/);
});

test('真实 CLI 接受标准输入，给 CopyLab 新增支付页和桥接组件', (t) => {
  const { root, output } = make(t);
  const project = join(root, 'copylab');
  cpSync('example/copylab', project, {
    recursive: true,
    filter: (p) => !p.includes('node_modules') && !p.includes('.next'),
  });
  const command = (...args: string[]) =>
    JSON.parse(
      execFileSync(process.execPath, ['--import', 'tsx', resolve('bin/onepay.ts'), ...args], {
        input: prompt,
        encoding: 'utf8',
      }),
    );
  const original = readFileSync(join(project, 'app/api/rewrite/route.ts'), 'utf8');
  const done = command('apply', '-', '--project', project, '--route', '/api/rewrite', '--out', output);
  assert.equal(done.route, '/api/rewrite');
  assert.ok(done.bridge);
  assert.equal(command('verify', '--project', output).verified, true);
  assert.equal(readFileSync(join(project, 'app/api/rewrite/route.ts'), 'utf8'), original);
  assert.equal(
    readFileSync(join(project, 'app/page.tsx'), 'utf8'),
    readFileSync(join(output, 'app/page.tsx'), 'utf8'),
  );
});

test('生成的 src/app 处理器复用服务端 Cookie，业务结果只交付给原用户，重复提交不复扣', async (t) => {
  // Only use our own synthetic fixture, never import the user's project.
  const { project, output, put, handler } = make(t);
  put(
    'package.json',
    JSON.stringify({ type: 'module', dependencies: { next: '16.5.3', typescript: '5.9.3' } }),
  );
  put(
    'src/lib/session.ts',
    `import type { NextRequest } from 'next/server';
    const sessions=new Map([['sample1','a'],['sample2','b']]);
    export function userFor(req: NextRequest) {
      return sessions.get(req.cookies.get('fixture')?.value||'')??null;
    }`,
  );
  put(
    handler,
    `export async function POST(req: Request){
      const value=await req.json();
      if(!value.text)return Response.json({error:'missing'},{status:400});
      return Response.json({result:value.text});
    }`,
  );
  prepareProject({ project, output, prompt, userModule: 'src/lib/session.ts' });
  symlinkSync(resolve('node_modules'), join(output, 'node_modules'), 'junction');
  const before = { ...process.env };
  process.env.DEMO_DB = ':memory:';
  process.env.ONEPAY_ALLOW_SANDBOX = '0';
  delete process.env.ONEPAY_LOCAL_KEY;
  delete process.env.ONEPAY_CLOUD_KEY;
  delete process.env.ONEPAY_CLOUD_URL;
  t.after(() => {
    process.env = before;
  });
  const { NextRequest } = await import('next/server');
  const { POST } = await import(join(output, handler));
  const { GET, POST: purchase } = await import(join(output, 'src/app/api/onepay/route.ts'));
  const base = 'http://127.0.0.1:3193';
  function request(user: string, body?: unknown, id = 'job', path = '/api/onepay') {
    return new NextRequest(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        host: '127.0.0.1:3193',
        origin: base,
        'content-type': 'application/json',
        cookie: 'fixture=' + user,
        'Idempotency-Key': id,
      },
      body: JSON.stringify(body),
    });
  }
  const task = (user: string, text: string, id = 'job') =>
    POST(request(user, { text, userId: 'a' }, id, '/api/work'));
  const state = async (user: string) => await (await GET(request(user))).json();
  assert.equal((await task('unknown', 'unauthorized')).status, 401);
  assert.equal((await GET(request('unknown'))).status, 401);
  assert.equal((await task('sample1', '', 'bad')).status, 400);
  assert.equal((await state('sample1')).free, 1);
  assert.equal((await (await task('sample1', 'message')).json()).result, 'message');
  assert.equal((await state('sample1')).free, 0);
  assert.equal((await state('sample2')).free, 1);
  assert.equal((await (await task('sample2', 'private')).json()).result, 'private');
  assert.equal((await (await task('sample1', 'message')).json()).result, 'message');
  assert.equal((await task('sample1', 'new', 'second')).status, 402);
  await purchase(
    request('sample1', { action: 'checkout', id: 'purchase', channel: 'creem', taskId: 'second' }),
  );
  assert.equal((await purchase(request('sample2', { action: 'pay', id: 'purchase' }))).status, 400);
  assert.equal((await purchase(request('sample1', { action: 'pay', id: 'purchase' }))).status, 200);
  const [a, b] = await Promise.all([task('sample1', 'new', 'second'), task('sample1', 'new', 'second')]);
  assert.equal(a.headers.get('x-onepay-remaining'), '19');
  assert.equal(b.headers.get('x-onepay-remaining'), '19');
  assert.equal((await state('sample2')).creem, 0);
  assert.ok(!JSON.stringify(await state('sample1')).includes('message'));
});
