'use strict';

const { basename, delimiter, isAbsolute, join } = require('node:path');
const { existsSync } = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const {
  Issue,
  valid,
  frameworks,
  checkedTools,
  checkedProject,
  locations,
  inspect,
  verify,
  run,
} = require('./runner.cjs');

const localPrompt = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const cloudSlot = 'onepay.testProject';
const toolsSlot = 'onepay.trustedTools';

function suggestedNode() {
  const exe = process.platform === 'win32' ? 'node.exe' : 'node';
  return (
    (process.env.PATH || '')
      .split(delimiter)
      .filter(isAbsolute)
      .map((dir) => join(dir, exe))
      .find(existsSync) || ''
  );
}

function summaryText(info) {
  const cny = (info.cny / 100).toFixed(2);
  const usd = (info.usd / 100).toFixed(2);
  return [
    frameworks[info.framework] + ' · POST ' + info.route,
    '每人终身免费 ' + info.free + ' 次　·　' + (info.billing ? '每月 ' : '每包 ') + info.pack + ' 次',
    '支付宝' +
      (info.wechat ? '和微信支付' : '') +
      ' ¥' +
      cny +
      '　·　Creem' +
      (info.stripe ? ' 和 Stripe' : '') +
      ' US$' +
      usd,
    ...(info.billing ? ['到期手动续订，不会自动扣款。'] : []),
    info.bridge ? '自动接入购买弹窗。' : '需要按副本说明手动接入购买弹窗。',
    '浏览器 Cookie 识别用户，仅供模拟演示。',
  ].join('\n');
}

function register(vscode, context) {
  const { window, workspace } = vscode;
  let busy = false;

  function folders() {
    const list = workspace.workspaceFolders;
    if (
      !workspace.isTrusted ||
      vscode.env.remoteName ||
      !list?.length ||
      list.some((f) => f.uri.scheme !== 'file')
    )
      throw new Issue('请先打开并信任本机的 Next.js、Express 或 Hono 项目。');
    return list.map((f) => f.uri.fsPath);
  }
  const confirm = async (message, detail, action) =>
    (await window.showWarningMessage(message, { modal: true, detail }, action)) === action;

  async function configure() {
    const selected = await window.showOpenDialog({
      title: '选择可信 OnePay 仓库根目录（已安装依赖）',
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: '选择仓库',
    });
    if (!selected?.length || selected[0].scheme !== 'file') return;
    const node = await window.showInputBox({
      title: 'Node.js 22.13 或更高版本',
      value: suggestedNode(),
      prompt: '请核对本机 node 可执行文件的绝对路径。请勿填写命令或参数。',
      validateInput: (v) => (isAbsolute(v) ? undefined : '请填写绝对路径。'),
    });
    if (!node) return;
    const { repo, node: binary } = checkedTools({ repo: selected[0].fsPath, node }, folders());
    if (
      !(await confirm(
        '信任以下接入工具？',
        '插件会用此 Node 运行该仓库的接入脚本及依赖。请先审阅工具来源。\n\n' + binary + '\n' + repo,
        '保存工具',
      ))
    )
      return;
    const tools = { repo, node: binary };
    await context.globalState.update(toolsSlot, tools);
    return tools;
  }

  async function getTools() {
    const saved = context.globalState.get(toolsSlot);
    if (!saved) return configure();
    checkedTools(saved, folders());
    return saved;
  }

  async function saveProject(tools) {
    const origin = await window.showInputBox({
      title: '云端测试项目 · 1/3',
      prompt: '输入已核对的 OnePay 服务源地址，不带 /v1。仅本机允许 HTTP。',
      placeHolder: 'https://onepay-beta.firmsaffron7.chatgpt.site',
      validateInput: (v) => (valid.origin(v) ? undefined : '请填写 HTTPS 源地址或本机环回地址。'),
    });
    if (!origin || !valid.origin(origin)) return;
    const id = await window.showInputBox({
      title: '云端测试项目 · 2/3',
      prompt: '输入工作台显示的项目编号。',
      placeHolder: 'prj_…',
      validateInput: (v) => (valid.id(v) ? undefined : '请填写有效的项目编号。'),
    });
    if (!id || !valid.id(id)) return;
    const url = new URL(origin).origin;
    if (
      !(await confirm(
        '把测试密钥绑定到这个项目？',
        url + '\n' + id + '\n\n密钥仅存入 VS Code SecretStorage。保存后替换先前项目，此时不联网。',
        '继续填写密钥',
      ))
    )
      return;
    const key = await window.showInputBox({
      title: '云端测试项目 · 3/3',
      password: true,
      ignoreFocusOut: true,
      prompt: '仅填写此项目的 op_test_ 测试密钥。',
      validateInput: (v) => (valid.key(v) ? undefined : '只接受项目测试密钥。'),
    });
    if (!key || !valid.key(key)) return;
    const record = { ...tools, origin: url, id, key };
    await context.secrets.store(cloudSlot, JSON.stringify(record));
    return record;
  }

  async function selectProject() {
    const project =
      folders().length === 1
        ? workspace.workspaceFolders[0]
        : await window.showWorkspaceFolderPick({ placeHolder: '选择本机应用根目录' });
    if (!project) return;
    const original = project.uri.fsPath;
    const input = checkedProject(original);
    const tools = await getTools();
    if (!tools) return;
    // Check trust and workspace membership after every interactive pause.
    return {
      input,
      tools,
      progress: (title, action) =>
        window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: 'OnePay 正在' + title + '…',
          },
          () => {
            const roots = folders();
            if (!roots.includes(original) || checkedProject(original) !== input)
              throw new Issue('项目目录已变更，请重新检查。');
            return action({ tools, roots, input });
          },
        ),
    };
  }

  const status = ({ route, verifiedFiles, bridge }) =>
    'POST ' +
    route +
    ' · 静态验证通过 ' +
    verifiedFiles +
    ' 个接入文件\n' +
    (bridge ? '已接入购买弹窗。' : '请按 onepay/README.md 手动接入同源购买弹窗。') +
    '\n未运行应用或发起付款。';

  async function verifyCopy() {
    const project = await selectProject();
    if (!project) return;
    const result = await project.progress('只读验证副本', verify);
    await window.showInformationMessage('OnePay 副本已通过静态验证', {
      modal: true,
      detail: status(result) + '\n\n' + project.input,
    });
  }

  async function discover(readOnly) {
    const project = await selectProject();
    if (!project) return;
    const info = await project.progress('静态检查项目与 POST 路由', inspect);
    const { framework, routes, problem, warnings, skipped } = info;
    const notes = [
      ...(framework !== 'next' ? ['仅支持本地模拟。'] : []),
      ...(framework === 'next' && readOnly ? ['可选本地模拟或云端测试项目。'] : []),
      ...(skipped ? ['已跳过 ' + skipped + ' 个不支持的路由文件。'] : []),
      ...(warnings ? ['有 ' + warnings + ' 条提醒，请审阅安装脚本和中间件。'] : []),
    ].join('\n');
    if (readOnly) {
      const detail = [
        ...(problem ? [problem] : [frameworks[framework] + ' · ' + notes]),
        ...routes.slice(0, 12).map((route) => 'POST ' + route),
        ...(routes.length > 12 ? ['其余路径可在接入时查看。'] : []),
        ...(!problem ? ['运行「OnePay: 一句话接入模拟收费」继续。'] : []),
        '本次检查未创建副本或访问云端。',
      ].join('\n');
      await window.showInformationMessage(
        problem ? 'OnePay 暂不能自动接入' : 'OnePay 发现 ' + routes.length + ' 个可选入口',
        { modal: true, detail },
      );
      return;
    }
    if (problem) throw new Issue(problem);
    const route =
      routes.length === 1
        ? routes[0]
        : (
            await window.showQuickPick(
              routes.map((route) => ({ label: 'POST ' + route, route })),
              {
                title: frameworks[framework] + ' · 选择一个需要收费的 POST 入口',
                placeHolder: '仅改造选中的静态路由',
              },
            )
          )?.route;
    if (!routes.includes(route)) return;
    return { ...project, framework, route, notes };
  }

  async function connect() {
    const selected = await discover(false);
    if (!selected) return;
    const { input, tools, progress, framework, route, notes } = selected;
    const mode =
      framework === 'next'
        ? await window.showQuickPick(
            [
              { label: '本地模拟', description: '离线 · 支付宝和 Creem 次数包', cloud: false },
              {
                label: '云端测试项目',
                description: '核对已创建的项目，可选微信支付、Stripe 和月订阅',
                cloud: true,
              },
            ],
            { title: '选择接入方式' },
          )
        : { cloud: false };
    if (!mode) return;

    let cloud;
    if (mode.cloud) {
      const saved = await context.secrets.get(cloudSlot);
      cloud = saved ? JSON.parse(saved) : await saveProject(tools);
      if (!cloud) return;
      if (
        cloud.repo !== tools.repo ||
        cloud.node !== tools.node ||
        !valid.origin(cloud.origin) ||
        !valid.id(cloud.id) ||
        !valid.key(cloud.key)
      )
        throw new Issue('工具已变更或配置已失效，请重新保存云端测试项目。');
    }
    const prompt = await window.showInputBox({
      title: frameworks[framework] + ' · POST ' + route + ' · 一句话定价 (1/2)',
      value: cloud ? '' : localPrompt,
      placeHolder: localPrompt,
      prompt: cloud
        ? '粘贴该测试项目的接入指令。不要填写密钥。'
        : '本地模拟 · 修改报价或直接使用示例。不要填写密钥。',
      validateInput: (v) => (valid.prompt(v) ? undefined : '请仅填写 1000 字以内的定价指令。'),
    });
    if (!prompt) return;
    const suggested = basename(input) + '-onepay';
    const name = await window.showInputBox({
      title: '命名新副本 (2/2)',
      value: valid.folder(suggested) ? suggested : 'app-onepay',
      prompt: '新目录将位于原项目旁边，预检不会创建目录。',
      validateInput: (v) =>
        valid.folder(v) ? undefined : '请用中英文、数字、空格、下划线或短横线命名。',
    });
    if (!name) return;

    const { output } = locations(input, name);
    const destination = cloud ? cloud.origin + '\n' + cloud.id : '本地模拟 · 不联网';
    if (
      cloud &&
      !(await confirm(
        '允许向该服务核对测试项目？',
        destination +
          '\n\n预检和生成时，已配置的 OnePay CLI 将携带测试密钥读取 GET /v1/project。业务代码和定价指令只在本机处理。',
        '开始预检',
      ))
    )
      return;
    const execute = (check) =>
      progress(check ? '只读预检' : '生成并验证副本', (options) =>
        run({ ...options, name, prompt, route, framework, cloud }, check),
      );
    const summary = await execute(true);
    if (
      !(await confirm(
        '预检通过，生成独立副本？',
        [summaryText(summary), notes].filter(Boolean).join('\n') +
          '\n\n' +
          destination +
          '\n\n原项目　' +
          input +
          '\n新副本　' +
          output +
          '\n\n仅创建副本，不安装依赖、不启动应用、不付款。',
        '生成新副本',
      ))
    )
      return;
    const { verifiedFiles, ...actual } = await execute(false);
    if (!isDeepStrictEqual(actual, summary))
      throw new Issue('生成结果与预检不一致，使用前请核对新目录。');
    await window.showInformationMessage('OnePay 副本已通过静态验证', {
      modal: true,
      detail:
        status({ ...actual, verifiedFiles }) +
        '\n\n' +
        output +
        '\n\n先审阅 onepay/README.md 和业务脚本。依赖安装时不要注入密钥。' +
        (cloud ? '仅在审阅后启动时向后端提供 ONEPAY_CLOUD_URL 和 ONEPAY_CLOUD_KEY。' : ''),
    });
  }

  function command(id, action) {
    context.subscriptions.push(
      vscode.commands.registerCommand('onepay.' + id, async () => {
        if (busy) return;
        busy = true;
        try {
          if (id !== 'clearProject') folders();
          await action();
        } catch (error) {
          await window.showErrorMessage(
            error instanceof Issue
              ? error.message
              : '接入未完成，请检查工具配置、本机目录权限和测试项目。',
          );
        } finally {
          busy = false;
        }
      }),
    );
  }

  command('connect', connect);
  command('inspect', () => discover(true));
  command('verify', verifyCopy);
  command('configure', async () => {
    if (await configure()) await window.showInformationMessage('已保存 OnePay 工具配置。');
  });
  command('saveProject', async () => {
    const tools = await getTools();
    if (tools && (await saveProject(tools))) await window.showInformationMessage('云端测试项目已保存。');
  });
  command('clearProject', async () => {
    if (
      !(await confirm(
        '从当前 VS Code 移除已保存项目？',
        '此操作仅清除插件持有的测试密钥和项目配置，云端项目与账本保持不变。',
        '清除本地记录',
      ))
    )
      return;
    await context.secrets.delete(cloudSlot);
    await window.showInformationMessage('已清除插件保存的云端测试项目。');
  });
}

exports.activate = (context) => register(require('vscode'), context);
exports.register = register;
