'use strict';

const { spawn } = require('node:child_process');
const { constants, accessSync, lstatSync, realpathSync } = require('node:fs');
const { basename, dirname, isAbsolute, join, relative, sep } = require('node:path');
const { pathToFileURL } = require('node:url');

const unsafe =
  /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|op_(?:test|direct|admin|live|invite|ops|service|recovery)_|oplocal_|op_hook_|whsec_|ghp_|github_pat_|sk_(?:test|live)_|(?:^|[^a-z0-9])sk-[\w-]{10,}|creem_(?:live|test|claim)_|-----BEGIN/i;
const route = /^\/api\/[\w-]+(?:\/[\w-]+)*$/;
const key = /^op_test_[a-f0-9]{64}$/;
const projectId = /^prj_(?:default|[a-f0-9]{32})$/;

const frameworks = { next: 'Next.js', express: 'Express', hono: 'Hono' };

const valid = {
  prompt: (v) => v.trim() && v.length <= 1000 && !unsafe.test(v) && !/[\w-]{40,}/.test(v),
  route: (v) =>
    typeof v === 'string' &&
    v.length <= 250 &&
    route.test(v) &&
    !unsafe.test(v) &&
    !/[\w-]{40,}/.test(v),
  folder: (v) => /^[\p{L}\p{N}_-][\p{L}\p{N}_ -]{0,95}$/u.test(v) && !unsafe.test(v) && v === v.trim(),
  key: (v) => key.test(v),
  id: (v) => projectId.test(v),
  origin(v) {
    if (!/^https?:\/\/[a-z0-9.\-:\[\]]+\/?$/.test(v) || unsafe.test(v)) return false;
    try {
      const u = new URL(v);
      return (
        u.origin === v.replace(/\/$/, '') &&
        (u.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
      );
    } catch {
      return false;
    }
  },
};

class Issue extends Error {}
const errors = {
  invalid_source: '请选择本机的 Next.js、Express 或 Hono 项目根目录，不要使用符号链接。',
  invalid_output: '请换一个同级目录名，目录必须不存在且允许写入。',
  credentials_found: '请移除指令和路径中的凭据。',
  invalid_pricing: '请写明终身试用次数、付费次数、人民币及美元价格。本地模式只支持双渠道次数包。',
  incompatible_project: '请重新运行“检查项目与 POST 路由”，确认项目框架和所选入口未变更。',
  local_only: 'Express 和 Hono 只支持本地模拟。云端测试请选择 Next.js App Router 项目。',
  inspect:
    '检查失败。请选择单个含 package.json 的应用目录，确认没有硬编码凭据或过大文件，并核对 OnePay 仓库依赖。',
  verify:
    '副本静态验证失败。请打开含 onepay/manifest.json 的副本根目录，检查文件缺失或变更。必要时从原项目生成新副本，保留当前目录。',
  invalid_config: '请重新检查原项目、所选路由和副本目录，并核对云端项目编号。',
  cloud_config: '请重新保存云端测试项目，核对服务地址和测试密钥。',
  cloud_unavailable: '请核对已保存的测试服务地址、测试密钥与访问权限。',
  project_unavailable: '请启用测试项目的支付宝和 Creem 模拟渠道。',
  project_mismatch: '云端项目编号与密钥不匹配。',
  plan_mismatch: '计费周期或支付渠道不符，请复制目标项目的最新指令。',
  offer_mismatch: '免费次数、付费次数或报价与测试项目不符。',
};

function inside(root, file) {
  const r = relative(root, file);
  return !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep);
}

function checkedTools({ repo, node }, roots) {
  try {
    if (!isAbsolute(repo) || !isAbsolute(node)) throw Error();
    repo = realpathSync(repo);
    node = realpathSync(node);
    const script = join(repo, 'bin', 'onepay.ts');
    const loader = join(repo, 'node_modules', 'tsx', 'dist', 'loader.mjs');
    const folders = roots.map((p) => realpathSync(p));
    // Do not execute tools inside any opened project or let the workspace
    // include code imported by the CLI. The bundled apps are data fixtures.
    const demos = ['copylab', 'express', 'hono'].map((name) => join(repo, 'example', name));
    if (folders.some((root) => inside(root, repo) || (inside(repo, root) && !demos.includes(root))))
      throw Error();
    for (const file of [node, script, loader]) {
      if (
        unsafe.test(file) ||
        !lstatSync(file).isFile() ||
        file !== realpathSync(file) ||
        folders.some((root) => inside(root, file))
      )
        throw Error();
    }
    if (!/^node(?:\.exe)?$/i.test(basename(node))) throw Error();
    accessSync(node, constants.X_OK);
    return { repo, node, script, loader };
  } catch {
    throw new Issue(
      '请用“配置接入工具”选择可信的 OnePay 仓库和独立 Node 程序，确保仓库已安装依赖，接入工具须在工作区外。',
    );
  }
}

function checkedProject(input) {
  if (!isAbsolute(input) || !lstatSync(input, { throwIfNoEntry: false })?.isDirectory())
    throw new Issue(errors.invalid_source);
  const project = realpathSync(input);
  if (unsafe.test(project) || dirname(project) === project) throw new Issue(errors.invalid_source);
  return project;
}

function locations(input, name) {
  const project = checkedProject(input);
  if (!valid.folder(name)) throw new Issue(errors.invalid_output);
  const output = join(dirname(project), name);
  if (lstatSync(output, { throwIfNoEntry: false })) throw new Issue(errors.invalid_output);
  return { project, output };
}

// Only expose validated static paths, counts and known labels to the UI.
// File names, source code and raw CLI diagnostics may contain sensitive data.
function readInspection({ framework, routes, issues, warnings, skippedRoutes, payments }) {
  if (
    typeof framework !== 'string' ||
    !Object.hasOwn(frameworks, framework) ||
    ![routes, issues, warnings, skippedRoutes, payments?.routes, payments?.packages].every(Array.isArray)
  )
    throw Error();
  if (!routes.every(valid.route))
    throw new Issue('路由名称包含不支持的字符、超长标识或疑似凭据。请先检查 /api/ 下的静态路径。');
  if (new Set(routes).size !== routes.length) throw new Issue('请移除重复的 POST 路由后再接入。');
  let problem;
  if (payments.routes.length || payments.packages.length)
    problem =
      '检测到支付依赖或路由，请先审阅已有收费逻辑，避免重复接入。如果这是 OnePay 副本，请运行“验证已有副本”。';
  else if (issues.some((issue) => typeof issue === 'string' && issue.includes('OnePay')))
    problem = '发现已有 OnePay 文件或同名接口。请在副本运行“验证已有副本”，或选择未接入的原项目。';
  else if (issues.length || !routes.length)
    problem =
      framework === 'next'
        ? '请打开未接入的 Next.js App Router 项目，检查 TypeScript、tsconfig.json、根布局及 app/api 或 src/app/api 下导出 POST 的静态 route.ts。'
        : '请打开未接入的 Express 5 或 Hono 4 项目，在 ESM 入口顶层用 const 创建单一应用，并直接注册静态 app.post("/api/...", handler)。';
  return { framework, routes, problem, warnings: warnings.length, skipped: skippedRoutes.length };
}

function readVerification({ verified, verifiedFiles, route, bridge }) {
  if (
    verified !== true ||
    !Number.isSafeInteger(verifiedFiles) ||
    verifiedFiles < 1 ||
    !valid.route(route) ||
    typeof bridge !== 'boolean'
  )
    throw Error();
  return { verifiedFiles, route, bridge };
}

function readSummary(data, { route: selected, framework, cloud }, check, output) {
  const mode = cloud ? 'cloud' : 'local';
  const { offer, route, bridge, identity, billing, wechat, stripe } = data;
  if (
    data.mode !== mode ||
    data.framework !== framework ||
    route !== selected ||
    !valid.route(route) ||
    typeof bridge !== 'boolean' ||
    identity !== 'browser' ||
    (billing !== undefined && billing !== 'monthly') ||
    (wechat !== undefined && wechat !== true) ||
    (stripe !== undefined && stripe !== true) ||
    (!cloud && (billing || wechat || stripe)) ||
    (check
      ? data.ready !== true
      : data.verified !== true || data.output !== output || data.projectId !== (cloud?.id ?? null))
  )
    throw Error();
  const { free, pack, cny, usd } = offer;
  if (
    ![free, pack, cny, usd].every(Number.isSafeInteger) ||
    free < 0 ||
    free > 100000 ||
    pack < 1 ||
    pack > 100000 ||
    cny < 1 ||
    cny > 99999999 ||
    usd < 1 ||
    usd > 99999999
  )
    throw Error();
  return {
    framework,
    mode,
    route,
    bridge,
    identity,
    billing,
    wechat,
    stripe,
    free,
    pack,
    cny,
    usd,
    ...(!check && { verifiedFiles: readVerification(data).verifiedFiles }),
  };
}

function inspect(options) {
  return invoke(options, ['inspect'], readInspection, errors.inspect);
}

function verify(options) {
  return invoke(options, ['verify'], readVerification, errors.verify);
}

function run(options, check) {
  const { input, name, prompt, route, framework, cloud } = options;
  const { output } = locations(input, name);
  if (!valid.prompt(prompt) || !valid.route(route) || !Object.hasOwn(frameworks, framework))
    throw new Issue(errors.incompatible_project);
  if (cloud && framework !== 'next') throw new Issue(errors.local_only);
  const args = ['connect', '-', '--out', output, '--route', route];
  if (check) args.push('--check');
  return invoke(
    options,
    args,
    (data) => readSummary(data, options, check, output),
    check
      ? '预检失败，请检查 Node 版本、仓库依赖和接入工具配置。'
      : '未能验证生成结果。请保留新目录，使用“验证已有副本”检查接入文件。',
    { prompt, cloud, check },
  );
}

async function invoke({ tools, roots, input }, command, parse, failure, { prompt, cloud, check } = {}) {
  const { node, repo, loader, script } = checkedTools(tools, roots);
  if (
    node !== tools.node ||
    repo !== tools.repo ||
    checkedProject(input) !== input ||
    !roots.some((root) => checkedProject(root) === input)
  )
    throw new Issue('项目目录或工具已变更，请重新检查。');
  const args = [
    '--import',
    pathToFileURL(loader).href,
    script,
    ...command,
    '--json',
    '--project',
    input,
  ];
  // The child inherits no environment-based loaders, project settings or keys.
  const env = { TSX_DISABLE_CACHE: '1' };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  if (cloud) {
    if (
      cloud.repo !== repo ||
      cloud.node !== node ||
      !valid.origin(cloud.origin) ||
      !valid.key(cloud.key) ||
      !valid.id(cloud.id)
    )
      throw new Issue('请重新保存云端测试项目。');
    args.push('--cloud');
    Object.assign(env, {
      ONEPAY_CLOUD_URL: cloud.origin,
      ONEPAY_CLOUD_KEY: cloud.key,
      ONEPAY_CONNECT_PROJECT_ID: cloud.id,
    });
  }

  return new Promise((resolve, reject) => {
    const child = spawn(node, args, {
      cwd: repo,
      env,
      windowsHide: true,
      shell: false,
      timeout: 60000,
      stdio: ['pipe', 'pipe', check ? 'pipe' : 'ignore'],
    });
    const fail = () => reject(new Issue(failure));
    child.once('error', fail);
    child.stdin.once('error', fail);
    const buffers = { stdout: '', stderr: '' };
    for (const stream of ['stdout', 'stderr']) {
      child[stream]?.setEncoding('utf8').on('data', (chunk) => {
        if (buffers[stream].length + chunk.length > 65536) {
          child.kill();
          fail();
        } else buffers[stream] += chunk;
      });
    }
    child.once('close', (code) => {
      try {
        // Never echo diagnostics, arbitrary server text or subprocess errors.
        if (check && code === 1) {
          const reason = JSON.parse(buffers.stderr).error?.code;
          if (Object.hasOwn(errors, reason)) return reject(new Issue(errors[reason]));
        }
        if (code !== 0) return fail();
        resolve(parse(JSON.parse(buffers.stdout)));
      } catch (error) {
        if (error instanceof Issue) reject(error);
        else fail();
      }
    });
    child.stdin.end(prompt);
  });
}

module.exports = {
  Issue,
  valid,
  frameworks,
  checkedTools,
  checkedProject,
  locations,
  inspect,
  verify,
  run,
};
