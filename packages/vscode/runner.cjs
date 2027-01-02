'use strict';

const { spawn } = require('node:child_process');
const { constants, accessSync, lstatSync, realpathSync } = require('node:fs');
const { basename, dirname, isAbsolute, join, relative, sep } = require('node:path');
const { pathToFileURL } = require('node:url');

const unsafe =
  /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|op_(?:test|direct|admin|live|invite|ops|service|recovery)_|oplocal_|creem_(?:live|test|claim)_|-----BEGIN/i;
const route = /^\/api\/[\w-]+(?:\/[\w-]+)*$/;
const key = /^op_test_[a-f0-9]{64}$/;
const projectId = /^prj_(?:default|[a-f0-9]{32})$/;

const valid = {
  prompt: (v) => v.trim() && v.length <= 1000 && !unsafe.test(v) && !/[\w-]{40,}/.test(v),
  route: (v) => !v || (route.test(v) && v.length <= 250 && !unsafe.test(v)),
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
  invalid_source: '请选择本机的 Next.js 项目目录。',
  invalid_output: '请换一个同级目录名，目录必须不存在且允许写入。',
  credentials_found: '请移除指令和路径中的凭据。',
  invalid_pricing: '请写明终身试用次数、付费次数、人民币及美元价格。本地模式只支持双渠道次数包。',
  incompatible_project:
    '请检查 Next.js App Router、TypeScript 依赖、tsconfig.json 和静态 POST 入口。多个入口时请指定一个路由，并先移除硬编码凭据。',
  cloud_unavailable: '请核对已保存的测试服务地址、测试密钥与访问权限。',
  project_unavailable: '请启用测试项目的支付宝和 Creem 模拟渠道。',
  project_mismatch: '云端项目编号与密钥不匹配。',
  plan_mismatch: '计费周期或微信支付选项不符，请复制目标项目的最新指令。',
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
    // include code imported by the CLI. The bundled app is a data fixture.
    const demo = join(repo, 'example', 'copylab');
    if (folders.some((root) => inside(root, repo) || (inside(repo, root) && root !== demo)))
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

function locations(input, name) {
  if (!isAbsolute(input) || !lstatSync(input).isDirectory() || !valid.folder(name))
    throw new Issue(errors.invalid_source);
  const project = realpathSync(input);
  const output = join(dirname(project), name);
  if (unsafe.test(project) || dirname(project) === project) throw new Issue(errors.invalid_source);
  if (lstatSync(output, { throwIfNoEntry: false })) throw new Issue(errors.invalid_output);
  return { project, output };
}

function readSummary(data, mode, check, output, cloud) {
  const { offer, route, bridge, identity, billing, wechat, stripe } = data;
  if (
    data.mode !== mode ||
    !route ||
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
  return { mode, route, bridge, identity, billing, wechat, stripe, free, pack, cny, usd };
}

async function run({ tools, roots, input, name, prompt, route, cloud }, check) {
  const { node, repo, loader, script } = checkedTools(tools, roots);
  const { project, output } = locations(input, name);
  if (
    node !== tools.node ||
    repo !== tools.repo ||
    project !== input ||
    !valid.prompt(prompt) ||
    !valid.route(route)
  )
    throw Error();
  const args = [
    '--import',
    pathToFileURL(loader).href,
    script,
    'connect',
    '-',
    '--json',
    '--project',
    project,
    '--out',
    output,
  ];
  if (route) args.push('--route', route);
  if (check) args.push('--check');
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
    const fail = () =>
      reject(
        new Issue(
          check
            ? '预检失败，请检查 Node 版本、仓库依赖和接入工具配置。'
            : '未能验证生成结果。请检查新目录和云端配置，保留已有文件。',
        ),
      );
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
        const summary = readSummary(
          JSON.parse(buffers.stdout),
          cloud ? 'cloud' : 'local',
          check,
          output,
          cloud,
        );
        if (route && summary.route !== route) return fail();
        resolve(summary);
      } catch {
        fail();
      }
    });
    child.stdin.end(prompt);
  });
}

module.exports = { Issue, valid, checkedTools, locations, run };
