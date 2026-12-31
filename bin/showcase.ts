import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { prepareProject, verifyProject } from '../lib/integration';

// Only the bundled, source-controlled CopyLab sample can be started by this
// command. User-supplied folders and downloaded bundles are never executed.
const root = process.cwd();
const next = resolve(root, 'node_modules/next/dist/bin/next');
const env = {
  ...process.env,
  ONEPAY_ALLOW_SANDBOX: '0',
  ONEPAY_LOCAL_KEY: '',
  NEXT_TELEMETRY_DISABLED: '1',
};
const children = new Set<ReturnType<typeof spawn>>();
mkdirSync('build', { recursive: true });
const temporary = mkdtempSync(resolve('build', 'showcase-'));
const output = resolve(temporary, 'app');
const demoEnv = { ...env, DEMO_DB: resolve(root, '.data/copylab-ledger.sqlite') };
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
prepareProject({
  project: resolve('example/copylab'),
  prompt: '每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。',
  route: '/api/rewrite',
  output,
});
verifyProject(output);
const build = spawnSync(process.execPath, [next, 'build', '--webpack'], {
  cwd: output,
  env: demoEnv,
  stdio: 'inherit',
});
if (build.status !== 0) process.exit(1);
if (!stopping) {
  if (!process.argv.includes('--example-only')) start(root, 3188, env);
  start(output, 3192, demoEnv);
}
