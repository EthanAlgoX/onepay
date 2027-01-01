import { existsSync, mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { spawn, spawnSync } from 'node:child_process';
import { connectProject } from '../lib/connect';
import { prepareProject, verifyProject } from '../lib/integration';

// Only the bundled, source-controlled CopyLab sample can be started by this
// command. User-supplied folders and downloaded bundles are never executed.
const root = process.cwd();
const next = resolve(root, 'node_modules/next/dist/bin/next');
const sandbox = process.argv.includes('--creem-test');
const cloud = process.argv.includes('--cloud');
if (sandbox && cloud) throw Error('CopyLab 官方测试和云端模拟必须分开运行。');
const env: NodeJS.ProcessEnv = {
  ...process.env,
  ONEPAY_ALLOW_SANDBOX: '0',
  ONEPAY_LOCAL_KEY: '',
  ONEPAY_CLOUD_KEY: '',
  ONEPAY_CLOUD_URL: '',
  NEXT_TELEMETRY_DISABLED: '1',
};
delete env.ONEPAY_API_KEY;
delete env.ONEPAY_ADMIN_KEY;
delete env.ONEPAY_OPERATOR_ID;
delete env.ONEPAY_VAULT_KEY;
delete env.ONEPAY_FEE_TEST_API_KEY;
delete env.ONEPAY_FEE_TEST_PRODUCTS;
delete env.ONEPAY_SITES_TOKEN;
for (const key of Object.keys(env)) {
  if (/^(?:CREEM_|ONEPAY_CREEM_|ONEPAY_DIRECT_|ONEPAY_MERCHANTS_FILE|ALIPAY_|ONEPAY_WEBHOOK_)/i.test(key)) delete env[key];
}
// Only the generated app's server receives the allowlisted test settings, after the build.
function sandboxSettings() {
  try {
    const file = existsSync('.data/sandbox.json')
      ? JSON.parse(readFileSync('.data/sandbox.json', 'utf8'))
      : {};
    const local = existsSync('.env.local') ? parseEnv(readFileSync('.env.local', 'utf8')) : {};
    const setting = (k: string) => process.env[k]?.trim() || local[k]?.trim() || file[k]?.trim() || '';
    const key = setting('CREEM_TEST_API_KEY');
    const product = setting('CREEM_TEST_PRODUCT_ID');
    if (
      !/^creem_test_[a-zA-Z0-9_-]+$/.test(key) ||
      !/^prod_[a-zA-Z0-9_-]+$/.test(product) ||
      (setting('CREEM_TEST_PACK') || '20') !== '20'
    )
      throw Error();
    return {
      ONEPAY_ALLOW_SANDBOX: '1',
      CREEM_TEST_API_KEY: key,
      CREEM_TEST_PRODUCT_ID: product,
      CREEM_TEST_PACK: '20',
    };
  } catch {
    throw Error('先运行 npm run sandbox:creem，或配置 20 次、4.99 美元的 Creem 测试商品。');
  }
}
const settings = sandbox ? sandboxSettings() : {};
if (sandbox) process.umask(0o077);
const children = new Set<ReturnType<typeof spawn>>();
mkdirSync('build', { recursive: true });
const temporary = mkdtempSync(resolve('build', 'showcase-'));
const output = resolve(temporary, 'app');
const demoEnv = {
  ...env,
  DEMO_DB: resolve(root, sandbox ? '.data/copylab-creem.sqlite' : '.data/copylab-ledger.sqlite'),
};
if (cloud) {
  const config = parseEnv(readFileSync('.data/cloud.env', 'utf8'));
  if (!/^op_test_[0-9a-f]{64}$/.test(config.ONEPAY_API_KEY || ''))
    throw Error('Run npm run cloud:init and npm run cloud before starting the cloud example.');
  Object.assign(demoEnv, {
    ONEPAY_CLOUD_KEY: config.ONEPAY_API_KEY,
    ONEPAY_CLOUD_URL: 'http://127.0.0.1:8787',
  });
}
let stopping = false;
function stop(code: number) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
process.once('exit', () => rmSync(temporary, { recursive: true, force: true }));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
function start(cwd: string, port: number, opts: NodeJS.ProcessEnv) {
  const proc = spawn(process.execPath, [next, 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd,
    env: opts,
    stdio: 'inherit',
  });
  children.add(proc);
  proc.once('exit', (code) => {
    children.delete(proc);
    stop(code ?? 1);
  });
}
const sample = {
  project: resolve('example/copylab'),
  prompt: '每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  route: '/api/rewrite',
  output,
};
// Exercise the same project binding as the agent CLI for the hosted demo.
if (cloud) await connectProject({ ...sample, cloud: true }, demoEnv);
else {
  prepareProject(sample);
  verifyProject(output);
}
const build = spawnSync(process.execPath, [next, 'build', '--webpack'], {
  cwd: output,
  env,
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(1);
if (!stopping) {
  if (!sandbox && !process.argv.includes('--example-only')) start(root, 3188, env);
  if (sandbox) console.log('CopyLab · 仅 Creem 官方沙箱。请确认页面标注测试结账，只使用测试卡。');
  start(output, sandbox ? 3196 : cloud ? 3193 : 3192, { ...demoEnv, ...settings });
}
