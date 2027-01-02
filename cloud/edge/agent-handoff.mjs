// Only fixed choices and canonical prices enter the exported handoff. The
// merchant's identity, local paths and real connection settings stay outside.
import { offerText, validRoute, hasCredential } from './onboarding.ts';

export const frameworks = { next: 'Next.js App Router', express: 'Express 5', hono: 'Hono 4' };
export const clients = {
  cursor: { name: 'Cursor', file: '.cursor/mcp.json' },
  claude: { name: 'Claude Code', file: '.mcp.json' },
  codex: { name: 'Codex CLI', file: '.codex/config.toml' },
  gemini: { name: 'Gemini CLI', file: '.gemini/settings.json' },
};
export const endpoints = {
  auto: '自动识别唯一入口',
  '/api/rewrite': '/api/rewrite',
  '/api/generate': '/api/generate',
  '/api/translate': '/api/translate',
  '/api/chat': '/api/chat',
  custom: '其他 · 在本机指定',
};
const known = (list, key) => typeof key === 'string' && Object.hasOwn(list, key);

function localConfig(client, endpoint) {
  const env = {
    ONEPAY_CONNECT_PROJECT: '/path/to/app',
    ONEPAY_CONNECT_OUT: '/path/to/app-paid',
    ...(endpoint === 'auto'
      ? {}
      : { ONEPAY_CONNECT_ROUTE: endpoint === 'custom' ? '/api/replace-me' : endpoint }),
  };
  const args = ['/path/to/onepay/packages/mcp/workflow.js'];
  if (client === 'codex')
    return [
      '[mcp_servers.onepay-workflow]',
      'command = "node"',
      'args = ' + JSON.stringify(args),
      '',
      '[mcp_servers.onepay-workflow.env]',
      ...Object.entries(env).map(([key, value]) => key + ' = ' + JSON.stringify(value)),
    ].join('\n');
  return JSON.stringify(
    {
      mcpServers: {
        'onepay-workflow': {
          ...(client === 'claude' ? { type: 'stdio' } : {}),
          command: 'node',
          args,
          env,
        },
      },
    },
    null,
    2,
  );
}

export function handoff(plan, choice) {
  const { framework, client, mode, endpoint } = choice;
  if (
    !known(frameworks, framework) ||
    !known(clients, client) ||
    !known(endpoints, endpoint) ||
    !['local', 'cloud'].includes(mode)
  )
    return { issue: '请选择受支持的工具、框架、接口和模拟环境。' };
  const channels = plan.channels;
  const price = plan.offer && Array.isArray(channels) && offerText(plan.offer, plan);
  if (
    !price ||
    !Array.isArray(channels) ||
    new Set(channels).size !== channels.length ||
    !channels.includes('alipay') ||
    !channels.includes('creem') ||
    channels.some((c) => !['alipay', 'wechat', 'creem', 'stripe'].includes(c)) ||
    (plan.billing !== undefined && plan.billing !== 'monthly')
  )
    return { issue: '无法还原完整报价，请刷新项目后再试。' };
  const cloud = mode === 'cloud';
  if (plan.enabled !== true || plan.blocked) return { issue: '项目已暂停，请恢复后核对最新报价。' };
  if (!cloud && (plan.billing === 'monthly' || channels.length !== 2))
    return {
      issue:
        '本机验收只支持支付宝和 Creem 的一次性次数包。要保留本项目的周期和渠道，请选择 Next.js 与云端测试项目。',
    };
  if (cloud && framework !== 'next')
    return {
      issue:
        'Express 和 Hono 的自动接入目前只支持本机双渠道次数包。使用云端报价时请选择 Next.js，其他框架可手动接入服务端 SDK。',
    };

  const route = endpoint.startsWith('/') ? endpoint : null;
  const destination = route
    ? '静态 POST ' + route
    : endpoint === 'auto'
      ? '唯一的静态 POST 入口'
      : '本机预设的静态 POST 入口';
  const clientSpec = clients[client];
  const tools = cloud ? ['onepay_check_connect', 'onepay_connect'] : ['onepay_plan', 'onepay_integrate'];
  const setup = cloud
    ? '在商户工作台进入「接入向导与 API 调试」的「接入应用」页。选择「AI 助手」和 ' +
      clientSpec.name +
      '，填写本机路径，为已有云端测试项目生成 onepay-connect 配置。仅在本机私有环境文件中保存测试密钥。'
    : '使用源码版 onepay-workflow。替换示例中的绝对路径，输出目录须独立且尚不存在。不要传入云端配置。';
  const routeSetup = route
    ? '设置 ONEPAY_CONNECT_ROUTE 为 ' + route + '。'
    : endpoint === 'auto'
      ? '只有一个候选 POST 入口时可自动选择。多个入口时，请先在本机指定一个。'
      : '请在本机设置 ONEPAY_CONNECT_ROUTE 为目标接口的静态路径，替换所有示例值。';
  const instruction =
    '请先用 ' +
    tools[0] +
    ' 核对预设项目的 ' +
    frameworks[framework] +
    '、' +
    destination +
    '、' +
    (cloud ? '云端测试' : '本机模拟') +
    '模式和报价。仅在 ready 为 true 且全部匹配' +
    (cloud ? '' : '、state 为 missing 或 verified') +
    '时调用 ' +
    tools[1] +
    ' 生成并验证独立副本。两个工具都只将以下原句传给 prompt：「' +
    price +
    '」' +
    '请返回最终工具的 structuredContent。遇到差异立即停止，保留原项目和已有副本，不安装依赖、不启动应用、不付款。';

  const acceptance = cloud
    ? '确认 mode 为 cloud、verified 为 true，核对框架、入口、计费周期、渠道、报价和验证文件数。副本运行时还要在服务端注入匹配的项目环境变量。'
    : '确认 mode 为 local、verified 和 acceptance.sourceMatched 为 true，且 simulations 中 alipay 与 creem 均为 passed。演练仅使用本机内存账本。';
  const failure = cloud
    ? '预检失败时核对项目编号、密钥归属、报价与目标路径。不要把凭据发给助手。若输出目录已存在，请保留副本并选择新的输出目录。'
    : '如发现副本差异，请停止并保留所有文件，检查原项目和旧副本。确认后可另选一个新输出目录重新接入。';
  const config = cloud ? null : localConfig(client, endpoint);
  const installer = cloud
    ? null
    : 'npm run ai:install -- ' +
      client +
      ' --deps --project "/path/to/app"' +
      (endpoint === 'auto' ? '' : ' --route ' + (route || '/api/replace-me'));
  const doctor = cloud ? null : 'npm run ai:install -- ' + client + ' --doctor';
  const guide =
    [
      '# OnePay 模拟接入任务',
      clientSpec.name +
        ' · ' +
        frameworks[framework] +
        ' · ' +
        destination +
        ' · ' +
        (cloud ? '云端测试项目' : '本机模拟'),
      '## 在电脑上准备',
      '准备 Node.js 22.13+ 和 [OnePay 源码](https://github.com/EthanAlgoX/onepay)，在 OnePay 仓库根目录执行命令。',
      ...(installer
        ? [
            '替换应用目录和接口占位符。命令仅在 OnePay 仓库安装缺少的依赖，自动预检后创建独立的助手工作区。',
            '```sh\n' + installer + '\n```',
            '审阅生成的配置，用助手打开 build/onepay-workflow-' +
              client +
              '。遇到问题可用 `' +
              doctor +
              '` 诊断。[修复与回退说明](https://github.com/EthanAlgoX/onepay/blob/main/docs/ai-install.md)',
            '### 可选的手工配置（已自动安装时跳过）',
          ]
        : ['```sh\nnpm ci\nnpm --prefix packages/mcp ci --ignore-scripts\n```']),
      setup,
      routeSetup,
      '在单独的可信工作区将配置合并到 `' + clientSpec.file + '`，保留原有设置。重启助手，核对工具列表。',
      ...(config ? ['```' + (client === 'codex' ? 'toml' : 'json') + '\n' + config + '\n```'] : []),
      '## 仅将这段话发给助手',
      instruction,
      '## 检查回执',
      acceptance,
      '金额单位为分和美分。bridge 为 false 时，需要自行处理 HTTP 402 和购买弹窗。结果只供测试，不能用于正式交付。',
      failure,
    ].join('\n\n') + '\n';
  return {
    guide,
    installer,
    doctor,
    instruction,
    setup,
    routeSetup,
    acceptance,
    failure,
    config,
    tools,
    file: clientSpec.file,
  };
}

function invalid(message) {
  return { ok: false, message };
}
export function checkReceipt(plan, choice, source) {
  const task = handoff(plan, choice);
  if (task.issue) return invalid(task.issue);
  if (typeof source !== 'string' || source.length > 16384 || hasCredential.test(source))
    return invalid('只粘贴不含密钥的最终工具结果，最多 16384 字符。');
  let result;
  try {
    const parsed = JSON.parse(source);
    if (parsed?.isError || parsed?.error) return invalid(task.failure);
    result = parsed?.structuredContent ?? parsed;
  } catch {
    return invalid('请粘贴最终工具的 structuredContent，使用完整的 JSON 对象。');
  }
  if (result?.error) return invalid(task.failure);
  if (
    result?.verified !== true ||
    result.productionReady === true ||
    result.executedApplication === true ||
    !['browser', 'server'].includes(result.identity) ||
    !Number.isSafeInteger(result.verifiedFiles) ||
    result.verifiedFiles < 1 ||
    typeof result.bridge !== 'boolean'
  )
    return invalid('缺少副本验收结果。请使用 ' + task.tools[1] + ' 的最终回执，预检结果不能替代验收。');
  if (
    result.framework !== choice.framework ||
    result.mode !== choice.mode ||
    !validRoute(result.route) ||
    (choice.endpoint.startsWith('/') && choice.endpoint !== result.route)
  )
    return invalid('框架、目标环境或接口不匹配，请核对本机配置。');
  if (
    ['free', 'pack', 'cny', 'usd'].some((k) => result.offer?.[k] !== plan.offer[k]) ||
    result.billing !== plan.billing ||
    ['wechat', 'stripe'].some((c) => result[c] !== (plan.channels.includes(c) ? true : undefined))
  )
    return invalid('周期、渠道或价格不一致，请核对当前项目报价。');
  if (
    choice.mode === 'local' &&
    (result.acceptance?.sourceMatched !== true ||
      result.productionReady !== false ||
      result.executedApplication !== false ||
      result.simulations?.alipay !== 'passed' ||
      result.simulations?.creem !== 'passed')
  )
    return invalid('本机文件比对或双渠道演练未通过，请核对完整的 onepay_integrate 回执。');
  return {
    ok: true,
    message:
      '回执字段匹配，工具报告已验证 ' +
      result.verifiedFiles +
      ' 个文件。' +
      (choice.endpoint.startsWith('/') ? '' : '请另行核对返回的实际入口。') +
      (result.bridge ? '请审阅副本后再运行。' : '请自行处理 HTTP 402 和购买弹窗。'),
  };
}
