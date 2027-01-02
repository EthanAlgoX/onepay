// Run from a trusted working directory. No shell, .env loading or provider credentials.
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  unlinkSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  options,
  profile,
  operatorInput,
  snapshotName,
  requireCheck,
  DeploymentError,
} from './profile.mjs';

process.umask(0o077);
const root = fileURLToPath(new URL('../../', import.meta.url));
const pjson = process.argv.includes('--json');
const log = (obj) => console.log(pjson ? JSON.stringify(obj) : obj.message);
const dockerIssue =
  '请启动 Docker 并确认 Compose v2 可用，检查本机端口与镜像构建。无 Docker 时可用 serve。';
const failedHealth = '未通过 test/mock 健康检查，请核对端口、域名或服务状态。';
function output(p, message, extra = {}) {
  log({
    ok: true,
    action: p.action,
    profile: p.type,
    origin: p.origin,
    dir: p.dir,
    mode: 'test',
    planMode: 'mock',
    message,
    ...extra,
  });
}
function environment(p) {
  return {
    ...Object.fromEntries(
      ['HOME', 'USERPROFILE', 'PATH', 'SystemRoot', 'TMPDIR', 'TMP', 'TEMP', 'LANG']
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    ),
    ONEPAY_API_KEY: p.apiKey,
    ONEPAY_PUBLIC_URL: p.origin,
    SELF_PORT: p.port,
    ...(p.domain ? { ONEPAY_BETA_DOMAIN: p.domain, ONEPAY_VAULT_KEY: p.vaultKey } : {}),
  };
}
function compose(p, args, opt = {}, message = dockerIssue) {
  const file = join(root, 'deploy', p.domain ? 'beta' : 'self', 'compose.yaml');
  const run = spawnSync(
    'docker',
    [
      'compose',
      '--env-file',
      process.platform === 'win32' ? 'NUL' : '/dev/null',
      '-f',
      file,
      '-p',
      p.project,
      ...args,
    ],
    {
      env: environment(p),
      encoding: 'utf8',
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 600000,
      ...opt,
    },
  );
  requireCheck(run.status === 0, message);
  return run.stdout;
}
function check(p) {
  const raw = compose(p, ['config', '--format', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const config = JSON.parse(raw),
    api = config.services.api,
    e = api.environment,
    caddy = config.services.caddy;
  requireCheck(
    config.name === p.project &&
      e.ONEPAY_API_KEY === p.apiKey &&
      e.ONEPAY_PUBLIC_URL === p.origin &&
      e.ONEPAY_PLAN_MODE === 'mock' &&
      e.ONEPAY_ENABLE_LIVE === '0' &&
      e.ONEPAY_DIRECT_ENABLE_LIVE === '0' &&
      (e.ONEPAY_PAYMENT_ENV ?? 'test') === 'test' &&
      !e.ONEPAY_CREEM_API_KEY &&
      !e.ONEPAY_FEE_TEST_API_KEY &&
      !e.ONEPAY_MERCHANTS_FILE &&
      !e.ONEPAY_ADMIN_KEY &&
      api.read_only &&
      api.volumes?.length === 1 &&
      api.volumes[0].target === '/data' &&
      api.volumes[0].type === 'volume' &&
      (p.domain
        ? !api.ports &&
          caddy?.ports?.length === 2 &&
          e.ONEPAY_REGISTRATION === 'invite' &&
          e.ONEPAY_PUBLIC_BETA === '1' &&
          e.ONEPAY_VAULT_KEY === p.vaultKey
        : !caddy &&
          api.ports?.length === 1 &&
          api.ports[0].host_ip === '127.0.0.1' &&
          String(api.ports[0].published) === p.port &&
          Number(api.ports[0].target) === 8787),
    '部署配置与模拟模式不符，请核对仓库中的 Compose 文件。',
  );
}
async function health(origin) {
  const result = await fetch(origin + '/healthz', {
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
    headers: { 'X-OnePay-Environment': 'test' },
  });
  const h = await result.json();
  return (
    result.ok &&
    result.headers.get('X-OnePay-Environment') === 'test' &&
    h.ok === true &&
    h.mode === 'test' &&
    h.planMode === 'mock'
  );
}
async function probe(p) {
  if (!p.node) {
    compose(
      p,
      [
        'exec',
        '-T',
        'api',
        'node',
        '--input-type=module',
        '-e',
        'if(!await (' + health.toString() + ")('http://127.0.0.1:8787'))process.exit(1);",
      ],
      {},
      failedHealth,
    );
  }
  if (!p.domain) requireCheck(await health(p.origin).catch(() => false), failedHealth);
  if (p.action === 'publish') {
    // Caddy may still be negotiating the first certificate; never follow redirects.
    for (let attempt = 0; attempt < 8; attempt++) {
      if (await health(p.origin).catch(() => false)) return;
      await new Promise((resolve) => setTimeout(resolve, 2500));
    }
    throw new DeploymentError(
      '外部 HTTPS 健康检查未通过。网关可能已启动，请核对 DNS、端口与证书。若需关闭网关，请用 stop 停止此实例。',
    );
  }
}
async function serve(p) {
  const { createCloud } = await import('../../cloud/server.mjs');
  const server = createCloud({
    origin: p.origin,
    apiKey: p.apiKey,
    file: resolve(p.ledger),
    registration: true,
    paymentEnvironment: 'test',
    billing: { mode: 'mock' },
  });
  try {
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(Number(p.port), '127.0.0.1', done);
    });
    await probe(p);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
    output(p, '本机模拟服务已就绪 ' + p.origin + '/portal ，按 Ctrl+C 停止。私有配置在 ' + p.dir, {
      healthy: true,
    });
  } catch {
    server.close();
    throw new DeploymentError('本机服务启动失败，请检查端口是否已被占用。');
  }
}
function archive(p) {
  const restore = p.action === 'restore';
  const destination = restore ? join(p.dir, 'backups', p.snapshot) : snapshotName(p.dir);
  const partial = destination + '.partial';
  if (restore) {
    const dir = lstatSync(join(p.dir, 'backups'));
    const source = lstatSync(destination);
    requireCheck(
      dir.isDirectory() &&
        source.isFile() &&
        source.nlink === 1 &&
        (process.platform === 'win32' || !((source.mode | dir.mode) & 0o077)),
      '请使用当前实例私有目录内的原始备份。',
    );
  }
  const stream = openSync(restore ? destination : partial, restore ? 'r' : 'wx+', 0o600);
  const stdio = restore ? [stream, 'ignore', 'ignore'] : ['ignore', stream, 'ignore'];
  const message =
    '账本操作失败。请检查磁盘和原始配置。恢复只接受同一实例的有效备份，目标必须无数据库文件。';
  const script = readFileSync(new URL('./snapshot.mjs', import.meta.url), 'utf8');
  const command = ['--input-type=module', '-e', script, p.action];
  try {
    if (p.node) {
      const result = spawnSync(process.execPath, command, {
        cwd: root,
        env: { ...environment(p), ONEPAY_DB: resolve(p.ledger) },
        stdio,
        timeout: 120000,
      });
      requireCheck(result.status === 0, message);
    } else {
      const prefix = restore ? ['run', '--rm', '--no-deps', '-T'] : ['exec', '-T'];
      if (restore) compose(p, ['build', 'api']);
      compose(p, [...prefix, 'api', 'node', ...command], { stdio }, message);
    }
    if (!restore) {
      // Ensure a Compose subprocess did not prefix the binary stream with logs.
      const magic = Buffer.alloc(16);
      requireCheck(
        readSync(stream, magic, 0, magic.length, 0) === magic.length &&
          magic.toString() === 'SQLite format 3\0',
        message,
      );
      fsyncSync(stream);
      linkSync(partial, destination);
    }
  } finally {
    closeSync(stream);
    if (!restore) unlinkSync(partial);
  }
  output(
    p,
    (restore
      ? '已恢复空账本，重新启动服务后请核对数据。'
      : '已生成私有账本快照，请将其与配置分开保管。') +
      ' ' +
      destination,
    { snapshot: basename(destination) },
  );
}

async function main() {
  const p = profile(options(process.argv.slice(2)));
  if (p.action === 'prepare')
    return output(
      p,
      (p.fresh ? '已生成' : '沿用') + '私有配置 ' + p.dir + ' 。请勿粘贴到聊天或提交至 Git。',
      { fresh: p.fresh },
    );
  if (p.action === 'serve') return serve(p);
  if (!p.node) check(p);
  switch (p.action) {
    case 'check':
      return output(
        p,
        '配置检查通过 · ' + p.type + ' · test/mock · ' + p.origin + ' 。尚未检查服务是否启动。',
      );
    case 'stop':
      compose(p, ['stop']);
      return output(p, '已停止本实例容器，数据卷保留。');
    case 'backup':
    case 'restore':
      return archive(p);
    case 'up':
      compose(p, ['build', 'api']);
      if (p.domain) {
        // Bootstrap only if the volume is empty. Existing installs are validated by loadBetaOperator on startup.
        compose(
          p,
          [
            'run',
            '--rm',
            '--no-deps',
            '-T',
            'api',
            'sh',
            '-ec',
            'if [ ! -e /data/cloud.sqlite ]; then exec node cloud/beta-init.mjs; fi',
          ],
          { stdio: ['pipe', 'ignore', 'ignore'], input: operatorInput(p) },
          '运营账号初始化失败，请核对原始配置、运营文件及挂载卷。',
        );
      }
      compose(p, ['up', '-d', '--wait', '--wait-timeout', '90', 'api']);
      break;
    case 'publish':
      await probe({ ...p, action: 'status' });
      compose(p, ['up', '-d', '--no-deps', '--wait', '--wait-timeout', '90', 'caddy']);
      break;
  }
  await probe(p);
  output(
    p,
    p.domain && p.action !== 'publish'
      ? '内部 API 已通过 test/mock 检查，网关状态未检查。私有配置在 ' + p.dir
      : '模拟服务已就绪 ' + p.origin + '/portal ，私有配置在 ' + p.dir,
    { healthy: true, scope: p.domain && p.action !== 'publish' ? 'internal' : 'origin' },
  );
}
try {
  await main();
} catch (e) {
  const message =
    e instanceof DeploymentError
      ? e.message
      : '操作失败。请检查本机权限、实例配置和运行环境，保留原有数据。';
  log({ ok: false, message });
  process.exitCode = 1;
}
