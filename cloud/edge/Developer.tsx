'use client';
import { channelLabels, usesUsd } from './pricing.mjs';
import Usage from './Usage';
import { accessPaths } from './access-paths';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  agentPrompt,
  initialPaths,
  mcpConfig,
  offerText,
  projectId,
  pythonSample,
  sdkSample,
  validBuyer,
  validRoute,
  type McpClient,
  type Project,
} from './onboarding';

type Step = {
  method: 'GET' | 'POST';
  path: string;
  status: number;
  body?: unknown;
  result: Record<string, unknown>;
};
type Trace = { scope: 'project' | 'isolated'; steps: Step[]; requestId: string };
type Action = 'project' | 'orders' | 'balance';
type Tab = 'flow' | 'query' | 'connect';
const tabs: Record<Tab, string> = { flow: '支付演练', query: 'API 调试', connect: '接入应用' };
const endpoints: Record<Action, string> = {
  project: '项目配置',
  balance: '客户余额',
  orders: '最近订单',
};
const names = ['尝试预留', '创建订单', '模拟付款', '重试任务', '确认扣次', '重复请求', '查询余额'];
const hints = [
  '测试客户已用完免费额度。收到 402 后，应用应显示购买选项。',
  '相同购买请求重复提交时复用同一个 Idempotency-Key。调试器已隐藏收银台链接。',
  '这里模拟买家确认付款。应用应在服务端查询订单状态，确认已支付再继续。',
  '使用原来的任务编号重新预留 1 次，此时可执行任务。',
  '业务成功后提交预留。若执行失败，应释放这次预留。',
  '相同任务编号返回已提交的记录，不会重复扣次。',
  '本次只消耗 1 次。离开演练后，项目订单和测试客户余额保持不变。',
];
const repo = 'https://github.com/EthanAlgoX/onepay';
const price = (minor: number) => (minor / 100).toFixed(2);
function Copy({ value, label = '复制' }: { value: string; label?: string }) {
  const [state, setState] = useState('');
  const ref = useRef<number | undefined>(undefined);
  useEffect(() => {
    setState('');
    return () => window.clearTimeout(ref.current);
  }, [value]);
  return (
    <button
      type="button"
      className="dc-copy"
      disabled={!value}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState('已复制');
        } catch {
          setState('请手动复制');
        }
        window.clearTimeout(ref.current);
        ref.current = window.setTimeout(() => setState(''), 2800);
      }}
      aria-live="polite"
    >
      {state || label}
    </button>
  );
}

function Snippet({ title, value, copy = true }: { title: string; value: string; copy?: boolean }) {
  return (
    <div className="dc-snippet">
      <div className="between">
        <span>{title}</span>
        {copy && <Copy value={value} />}
      </div>
      <pre tabIndex={0}>{value}</pre>
    </div>
  );
}
function Options<T extends string>({
  choices,
  selected,
  onChange,
  label,
  disabled = false,
}: {
  choices: Partial<Record<T, string>>;
  selected: T;
  onChange: (s: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="dc-options" role="group" aria-label={label}>
      {(Object.keys(choices) as T[]).map((id) => (
        <button key={id} aria-pressed={selected === id} disabled={disabled} onClick={() => onChange(id)}>
          {choices[id]}
        </button>
      ))}
    </div>
  );
}

function Inspect({
  step,
  description,
  requestId,
}: {
  step: Step;
  description: string;
  requestId: string;
}) {
  const [view, setView] = useState<'response' | 'request'>('response');
  const special = step.path === '/checkout/[模拟确认]';
  const preview = [
    step.method + ' ' + step.path,
    ...(step.method === 'POST' && !special ? ['Content-Type: application/json'] : []),
    ...(step.path === '/v1/checkouts' ? ['Idempotency-Key: explorer-checkout'] : []),
    ...(step.body ? ['', JSON.stringify(step.body, null, 2)] : []),
  ].join('\n');
  const json = JSON.stringify(step.status === 402 ? step.result : { data: step.result }, null, 2);
  return (
    <div className="dc-inspect">
      <div className="dc-path">
        <b>{step.method}</b>
        <code>{step.path}</code>
        <strong className={step.status === 402 ? 'dc-warning' : ''}>{step.status}</strong>
      </div>
      <p>{description}</p>
      <div className="dc-code">
        <div className="between">
          <Options
            label="查看详情"
            choices={{ response: '响应', request: '请求' }}
            selected={view}
            onChange={setView}
          />
          <Copy value={view === 'request' ? preview : json} />
        </div>
        <pre tabIndex={0}>{view === 'request' ? preview : json}</pre>
      </div>
      <p className="dc-request">
        调试请求 ID <code>{requestId}</code>
      </p>
    </div>
  );
}

function Panel({ project, flow, next }: { project: Project; flow: boolean; next: () => void }) {
  const [action, setAction] = useState<Action>('project'),
    [channel, setChannel] = useState<keyof typeof channelLabels>('alipay');
  const [buyer, setBuyer] = useState('demo-buyer'),
    [limit, setLimit] = useState('5');
  const [trace, setTrace] = useState<Trace>(),
    [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  function reset() {
    setTrace(undefined);
    setError('');
    setSelected(0);
  }
  const invalid =
    !flow && action === 'balance' && !validBuyer(buyer)
      ? '请使用不含密钥的测试客户编号。'
      : !flow && action === 'orders' && !/^(?:[1-9]|10)$/.test(limit)
        ? '请输入 1 至 10 的整数。'
        : '';
  async function run() {
    if (busy || invalid || (flow && !project.enabled)) return;
    const input = flow
      ? { action: 'flow', channel }
      : action === 'balance'
        ? { action, customerId: buyer }
        : action === 'orders'
          ? { action, limit: Number(limit) }
          : { action };
    const controller = new AbortController();
    ctrl.current = controller;
    reset();
    setBusy(true);
    const timeout = setTimeout(() => controller.abort(), 18000);
    try {
      const r = await fetch('/console/projects/' + project.id + '/explore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        body: JSON.stringify(input),
        signal: controller.signal,
      });
      if (!r.ok) {
        setError(
          r.status === 401
            ? '登录已过期，请重新登录。'
            : r.status === 403
              ? '项目不可用，请刷新后核对项目状态。'
              : r.status === 404
                ? '当前账号无法访问此项目。'
                : '请求未完成，请检查参数并重试。',
        );
        return;
      }
      const { data } = (await r.json()) as { data: Trace };
      if (data.scope !== (flow ? 'isolated' : 'project') || data.steps?.length !== (flow ? 7 : 1))
        throw Error();
      setSelected(flow ? 6 : 0);
      setTrace({ ...data, requestId: r.headers.get('x-request-id') || '—' });
    } catch {
      setError('网络连接失败，请稍后重试。');
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }
  const step = trace?.steps[selected];
  const amount = !usesUsd(channel) ? '¥' + price(project.offer.cny) : '$' + price(project.offer.usd);
  const endpoint =
    action === 'balance'
      ? '/v1/customers/' + (validBuyer(buyer) ? buyer : '{id}') + '/balance'
      : action === 'orders'
        ? '/v1/orders?limit=' + (invalid ? 'N' : limit)
        : '/v1/project';
  return (
    <>
      <section className="dc-controls">
        {flow ? (
          <div className="dc-field">
            <h2>{project.billing === 'monthly' ? '模拟开通月订阅' : '模拟购买 1 个次数包'}</h2>
            <p>从试用额度用完开始，在临时账本完成付款和扣次。</p>
          </div>
        ) : (
          <div className="dc-field">
            <h2>查询项目账本</h2>
            <p>使用当前登录权限，只读查询。无需填写密钥。</p>
          </div>
        )}
        {flow ? (
          <Options
            label="支付渠道"
            choices={{
              alipay: '支付宝　¥' + price(project.offer.cny),
              ...(project.channels?.includes('wechat')
                ? { wechat: '微信支付　¥' + price(project.offer.cny) }
                : {}),
              creem: 'Creem　$' + price(project.offer.usd),
              ...(project.channels?.includes('stripe')
                ? { stripe: 'Stripe　$' + price(project.offer.usd) }
                : {}),
            }}
            selected={channel}
            disabled={busy}
            onChange={(x) => {
              reset();
              setChannel(x);
            }}
          />
        ) : (
          <select
            aria-label="选择接口"
            value={action}
            disabled={busy}
            onChange={(event) => {
              reset();
              setAction(event.target.value as Action);
            }}
          >
            {(Object.keys(endpoints) as Action[]).map((id) => (
              <option key={id} value={id}>
                {endpoints[id]}
              </option>
            ))}
          </select>
        )}
        {!flow && action === 'balance' && (
          <label>
            客户编号
            <input
              name="customer"
              maxLength={128}
              value={buyer}
              disabled={busy}
              autoComplete="off"
              onChange={(e) => {
                reset();
                setBuyer(e.target.value);
              }}
            />
          </label>
        )}
        {!flow && action === 'orders' && (
          <label>
            返回条数
            <input
              name="limit"
              value={limit}
              maxLength={2}
              disabled={busy}
              inputMode="numeric"
              onChange={(e) => {
                reset();
                setLimit(e.target.value);
              }}
            />
          </label>
        )}
        <button
          className="primary"
          disabled={busy || !!invalid || (flow && !project.enabled)}
          onClick={run}
        >
          {busy ? '运行中…' : flow ? '运行演练' : '发送请求'}
        </button>
      </section>
      {(error || invalid) && (
        <p className="alert" role="alert">
          {error || invalid}{' '}
          {error.includes('登录') && <a href={accessPaths('developer', project.id).login}>重新登录</a>}
        </p>
      )}
      <div role="status" className="dc-status">
        {trace &&
          (flow ? (
            <>
              <strong>演练通过</strong>
              <span>模拟支付 {amount}</span>
              <span>购入 {project.offer.pack} 次</span>
              <span>扣除 1 次</span>
              <b>剩余 {String(trace.steps[6].result.available)} 次</b>
            </>
          ) : (
            <>
              <strong>查询成功</strong>当前项目 · {endpoints[action]}
            </>
          ))}
      </div>
      <div className="dc-grid">
        <div className="card dc-rail">
          {flow ? (
            <>
              <div className="between">
                <h3>请求记录</h3>
                <span className="sub">{trace ? '7 步完成' : '共 7 步'}</span>
              </div>
              <div className="dc-steps">
                {names.map((name, i) => (
                  <button
                    key={name}
                    aria-pressed={!!trace && selected === i}
                    onClick={() => setSelected(i)}
                    disabled={!trace}
                  >
                    <span>{i + 1}</span>
                    {name}
                    <b className={i === 0 ? 'dc-warning' : ''}>{trace?.steps[i].status ?? '—'}</b>
                  </button>
                ))}
              </div>
              <p className="sub">402 表示额度已用完，应用此时应展示购买选项。</p>
            </>
          ) : (
            <>
              <h3>请求预览</h3>
              <pre>GET {endpoint}</pre>
              <p className="sub">浏览器使用商户会话。你的应用后端调用同一接口时需带上项目测试密钥。</p>
              <h3>在服务端复现</h3>
              <Snippet
                title={action === 'orders' ? 'cURL + jq' : 'cURL'}
                value={
                  invalid
                    ? ''
                    : `curl --fail-with-body \\
  -H "Authorization: Bearer $ONEPAY_CLOUD_KEY" \\
  "$ONEPAY_CLOUD_URL${endpoint}"` + (action === 'orders' ? " | jq 'del(.data.items[].checkoutUrl)'" : '')
                }
              />
              <p className="sub">
                请使用虚构客户编号。调试页会隐藏订单的收银台链接。订单示例使用 jq 过滤链接。
              </p>
            </>
          )}
        </div>
        <section className="card dc-view">
          {step && trace ? (
            <Inspect
              key={selected}
              step={step}
              description={
                flow
                  ? hints[selected]
                  : action === 'orders'
                    ? '金额以分或美分计，查询结果按新到旧排列。'
                    : action === 'balance'
                      ? 'available 是当前可用次数，reserved 是任务已预留的次数。'
                      : '确认项目编号、测试模式、渠道和报价与预期一致。'
              }
              requestId={trace.requestId}
            />
          ) : (
            <div className="dc-placeholder">
              <div aria-hidden="true">
                <span>{flow ? '402' : 'GET'}</span>
                <i />
                <img width="48" height="48" src="/favicon.svg" alt="" />
                <i />
                <span>200</span>
              </div>
              <h2>
                {busy ? '正在读取调试结果…' : flow ? '从额度不足到任务完成' : '查看接口返回的 JSON'}
              </h2>
              <p>
                {flow
                  ? '选择渠道并运行演练，逐步查看请求和响应。演练不产生项目订单、佣金或真实扣款。'
                  : '选择接口并发送请求，可切换查看请求参数和响应数据。查询不会修改项目账本。'}
              </p>
            </div>
          )}
        </section>
      </div>
      <div className="dc-next between">
        <span>
          {flow
            ? '接下来，查询当前项目的配置、客户余额和订单。'
            : '准备好后，给自己的应用接入模拟收费。'}
        </span>
        <button onClick={next}>{flow ? '调试 API' : '选择接入方式'}</button>
      </div>
    </>
  );
}

const clientNames: Record<McpClient, string> = {
  cursor: 'Cursor',
  claude: 'Claude Code',
  codex: 'Codex CLI',
  gemini: 'Gemini CLI',
};
const clientFiles: Record<McpClient, string> = {
  cursor: '.cursor/mcp.json',
  claude: '.mcp.json',
  codex: '.codex/config.toml',
  gemini: '.gemini/settings.json',
};

function Connect({ project }: { project: Project }) {
  const [kind, setKind] = useState<'agent' | 'cli' | 'sdk' | 'python' | 'vscode'>('agent');
  const [paths, setPaths] = useState(initialPaths);
  const prompt = agentPrompt(project.offer, project);
  const [client, setClient] = useState<McpClient>('cursor');
  const [route, setRoute] = useState('');
  const invalidRoute = route !== '' && !validRoute(route);
  const config = mcpConfig(location.origin, project.id, paths, client, route);
  const routeField = (
    <div className="dc-route">
      <label>
        收费接口（选填）
        <input
          autoComplete="off"
          spellCheck={false}
          placeholder="/api/rewrite"
          value={route}
          aria-invalid={invalidRoute}
          aria-describedby="dc-route-tip"
          onChange={(e) => setRoute(e.target.value)}
        />
      </label>
      {invalidRoute ? (
        <p id="dc-route-tip" role="alert" className="alert">
          请填写 /api/ 开头的静态路径。每段仅限字母、数字、下划线或连字符。请去掉网址、参数和密钥。
        </p>
      ) : (
        <p id="dc-route-tip">
          只有一个可用的 POST 接口时可留空。多个接口请指定一个，例如 /api/rewrite。
        </p>
      )}
    </div>
  );
  const command = `npm run onepay -- connect '${offerText(project.offer, project)}' \\
  --project example/copylab --out build/copylab-paid${route && !invalidRoute ? ' --route ' + route : ''} --cloud`;
  const env = `ONEPAY_CLOUD_URL=${location.origin}
ONEPAY_CONNECT_PROJECT_ID=${project.id}
ONEPAY_CLOUD_KEY=<仅在本机替换为项目测试密钥>`;
  const pathNames = {
    repository: 'OnePay 仓库',
    project: '已有 Next.js 项目',
    output: '新副本目录',
    variables: '专用环境文件',
  };
  return (
    <div className="dc-connect">
      <section className="card dc-setup">
        <Options
          label="接入方式"
          choices={{
            agent: 'AI 助手',
            vscode: 'VS Code',
            cli: '命令行',
            sdk: 'Node.js SDK',
            python: 'Python SDK',
          }}
          selected={kind}
          onChange={setKind}
        />
        {kind === 'vscode' ? (
          <>
            <h2>绑定云端测试项目</h2>
            <p>
              在扩展里使用以下两项设置。项目密钥请在 VS Code
              的保密输入框中单独输入，由编辑器的密钥存储保管。
            </p>
            <Snippet title="服务地址" value={location.origin} />
            <Snippet title="项目编号" value={project.id} />
          </>
        ) : (
          <>
            <h2>先配置服务端</h2>
            <p>
              {kind === 'python' ? '使用 Python 3.9 或更高版本。' : '使用 Node.js 22.13 或更高版本。'}
              把下面的变量保存到仓库和应用目录外的专用文件，限制为本人可读。运行示例前将变量注入服务端进程。
            </p>
            <Snippet title="onepay.env 模板" value={env} />
          </>
        )}
        <p>
          密钥只在创建项目时显示一次。若已遗失，可返回工作台轮换，旧密钥将失效。不要把密钥粘贴给 AI
          或填到本页。
        </p>
        <a href={repo + '/blob/main/docs/connect.md'} target="_blank" rel="noreferrer">
          完整接入文档
        </a>
      </section>
      <section className="card dc-recipe">
        {kind === 'agent' ? (
          <>
            <h2>让 AI 先检查，再生成副本</h2>
            <p>
              以下配置绑定当前云端项目。只想试用本地次数包？<a href="/integrations">用示例项目体验</a>。
            </p>
            <p>
              <a href={repo + '/archive/refs/heads/main.zip'}>下载 OnePay 源码</a>
              ，解压后在根目录安装依赖。准备好可信的原项目和全新的输出目录，输出目录的上级目录须已存在。
            </p>
            <Snippet title="安装依赖" value={'npm ci\nnpm --prefix packages/mcp ci --ignore-scripts'} />
            <Options
              label="选择 AI 开发工具"
              choices={clientNames}
              selected={client}
              onChange={setClient}
            />
            <details>
              <summary>设置本机路径并生成 MCP 配置</summary>
              <p>
                将示例路径改为本机绝对路径。路径只在此页处理，不上传。环境文件必须由你自己创建，只填写
                onepay.env 模板中的变量。
              </p>
              <div className="dc-paths">
                {(Object.keys(paths) as (keyof typeof paths)[]).map((key) => (
                  <label key={key}>
                    {pathNames[key]}
                    <input
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={500}
                      value={paths[key]}
                      onChange={(e) => setPaths({ ...paths, [key]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
              {routeField}
              {config ? (
                <Snippet
                  key={client}
                  title={'MCP 配置 · ' + (client === 'codex' ? 'TOML' : 'JSON')}
                  value={config}
                />
              ) : (
                !invalidRoute && (
                  <p role="alert" className="alert">
                    请核对绝对路径，去掉末尾斜线。源目录和副本不得相互包含，专用环境文件应在项目与仓库外。请勿输入密钥。
                  </p>
                )
              )}
            </details>
            <p>
              在单独的可信工作区，将配置合并到 <code>{clientFiles[client]}</code>，保留已有配置。 用{' '}
              {clientNames[client]} 打开该目录，核对并允许 <code>onepay-connect</code>{' '}
              服务。确认两个工具都已加载后，把这句话发给助手。
            </p>
            <div className="dc-instruction">
              <p>{prompt}</p>
              <Copy value={config ? prompt : ''} label="复制接入指令" />
            </div>
            <p>
              核对返回的 route、offer 和
              verified。生成后请审阅新副本，确认代码和依赖可信再启动。工具不会自动安装或执行项目。
            </p>
          </>
        ) : kind === 'vscode' ? (
          <>
            <h2>在 VS Code 里预检并生成副本</h2>
            <ol className="dc-guide">
              <li>
                按
                <a href={repo + '/tree/main/packages/vscode'} target="_blank" rel="noreferrer">
                  扩展安装说明
                </a>
                安装 VSIX。打开可信的 Next.js App Router 项目，需使用 TypeScript。
              </li>
              <li>
                在命令面板运行 <b>OnePay: 配置接入工具</b>，选择已安装依赖的 OnePay 仓库和 Node.js 22.13
                以上版本。
              </li>
              <li>
                运行 <b>OnePay: 保存云端测试项目</b>，核对服务地址和项目编号，按提示输入项目测试密钥。
              </li>
              <li>
                运行 <b>OnePay: 一句话接入模拟收费</b>，选择云端测试并使用下面的项目报价。
              </li>
            </ol>
            <div className="dc-instruction">
              <p>{offerText(project.offer, project)}</p>
              <Copy value={offerText(project.offer, project)} label="复制项目报价" />
            </div>
            <p>
              核对预检结果中的接口、渠道、周期和价格。确认后才会生成新副本，原工程保持不变。运行前请先审阅副本。
            </p>
          </>
        ) : kind === 'python' ? (
          <>
            <h2>用 Python 查询余额和用量</h2>
            <p>在已克隆的 OnePay 仓库根目录使用虚拟环境安装。以下命令从本地源码安装 SDK。</p>
            <Snippet title="安装 Python SDK" value="python3 -m pip install ./packages/python" />
            <Snippet title="Python · 只读查询" value={pythonSample(project.id)} />
            <p>
              确认可用次数与 API 调试中的 demo-buyer 一致。近 7 天的任务数来自整个项目，按 UTC 日期统计。
            </p>
            <a href={repo + '/tree/main/packages/python'} target="_blank" rel="noreferrer">
              查看预留、扣次与模拟下单示例
            </a>
          </>
        ) : kind === 'cli' ? (
          <>
            <h2>在命令行生成项目副本</h2>
            <p>
              进入 OnePay 仓库，先运行 npm ci，再给当前进程注入模板中的环境变量。以下命令以仓库内的
              CopyLab 为例，换成自己的项目时请同时修改源目录和输出目录。
            </p>
            {routeField}
            {!invalidRoute && route && route !== '/api/rewrite' && (
              <p className="notice">
                CopyLab 只提供 /api/rewrite。运行前，请将下面两条命令中的 example/copylab 和
                build/copylab-paid 换成你的原项目与新副本目录。
              </p>
            )}
            {!invalidRoute && (
              <>
                <Snippet title="只读预检" value={command + ' --check'} />
                <p>确认报价、路由和云端项目匹配后，再生成一个独立副本。原目录保持不变。</p>
                <Snippet title="生成副本" value={command} />
              </>
            )}
            <p>
              先审阅副本，在无密钥的环境中安装依赖。启动时仅在服务端注入上方配置，再打开副本的 /onepay
              页面核对余额。
            </p>
          </>
        ) : (
          <>
            <h2>用 SDK 核对项目和余额</h2>
            <p>
              按
              <a href={repo + '/tree/main/packages/sdk'} target="_blank" rel="noreferrer">
                本地安装指南
              </a>
              安装 SDK。把下面的 ESM 示例放在服务端运行，确认结果与 API 调试中 demo-buyer
              的可用次数相符。
            </p>
            <Snippet title="Node.js · 只读查询" value={sdkSample(project.id)} />
            <details>
              <summary>Express 与 Fetch 接入示例</summary>
              <p>
                复用上面的 client。请用自己的登录会话和任务记录实现 verifiedTask，返回可信的
                customerId、taskId 或 null。runTask 是你的业务逻辑。多个实例需配置共享 claim。
              </p>
              <Snippet
                title="Express / Fetch · 后端"
                value={`import { billExpress, billFetch } from '@onepay-dev/sdk/middleware';

const options = { client, identify: verifiedTask };
const handler = async (req, task) =>
  Response.json(await runTask(task));

app.post('/api/rewrite', billExpress(options, handler));
// 采用 Fetch 请求的 Node.js 路由也可单独使用
export const POST = billFetch(options, handler);`}
              />
              <a href={repo + '/tree/main/packages/sdk'}>查看身份校验和失败处理说明</a>
            </details>
            <p>
              实际接入时，从已验证的用户会话取得客户编号。预留成功再执行任务，成功后提交，失败则释放。收到
              402 时引导用户购买。月订阅在当前周期内不可重复购买。
            </p>
          </>
        )}
      </section>
    </div>
  );
}
function Frame({ children, back }: { children: ReactNode; back: string }) {
  return (
    <div className="dc">
      <header>
        <div className="bar">
          <a className="brand" href="/">
            <img width="32" height="32" src="/favicon.svg" alt="" />
            OnePay<span>开发者中心</span>
          </a>
          <a href={back}>返回工作台</a>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}

export default function Developer({ usage = false }: { usage?: boolean }) {
  const [projects, setProjects] = useState<Project[]>(),
    [current, setCurrent] = useState(''),
    [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<Tab>('flow');
  useEffect(() => {
    const ctrl = new AbortController();
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener('pageshow', restore);
    (async () => {
      const res = await fetch('/console/projects', {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: ctrl.signal,
      });
      if (!res.ok) throw Error();
      const {
        data: { projects: list },
      } = (await res.json()) as { data: { projects: Project[] } };
      if (!Array.isArray(list) || list.some((p) => !projectId.test(p.id) || !offerText(p.offer)))
        throw Error();
      if (ctrl.signal.aborted) return;
      const wanted = new URLSearchParams(location.search).get('project');
      setCurrent(wanted === null ? list[0]?.id || '' : list.find((p) => p.id === wanted)?.id || '');
      setProjects(list);
    })().catch(() => {
      if (!ctrl.signal.aborted) setFailed(true);
    });
    return () => {
      ctrl.abort();
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  const p = projects?.find((v) => v.id === current);
  const choose = (id: string) => {
    setCurrent(id);
    setTab('flow');
    history.replaceState(null, '', (usage ? '/usage' : '/developer') + '?project=' + id);
  };
  const nav = useRef<HTMLElement>(null);
  function go(target: Tab) {
    setTab(target);
    nav.current?.scrollIntoView({ block: 'start' });
    nav.current
      ?.querySelector<HTMLButtonElement>('[data-tab="' + target + '"]')
      ?.focus({ preventScroll: true });
  }
  return (
    <Frame back={p ? '/merchant?project=' + p.id : '/merchant'}>
      <div className="between dc-head">
        <div className="actions">
          <h1>{usage ? '用量统计' : '接入向导'}</h1>
          <span className="pill">模拟模式</span>
        </div>
        {projects && projects.length > 0 && (
          <label>
            测试项目{' '}
            <select aria-label="切换项目" value={current} onChange={(e) => choose(e.target.value)}>
              {!p && (
                <option disabled value="">
                  请选择
                </option>
              )}
              {projects.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {failed ? (
        <p role="alert" className="alert">
          暂时无法读取项目。请刷新页面或
          <a
            href={
              accessPaths(
                usage ? 'usage' : 'developer',
                new URLSearchParams(location.search).get('project'),
              ).login
            }
          >
            重新登录
          </a>
          。
        </p>
      ) : !projects ? (
        <p role="status">正在加载项目…</p>
      ) : !projects.length ? (
        <div className="card dc-setup">
          <h2>先创建一个测试项目</h2>
          <p>在工作台填写项目名和定价，保存测试密钥后即可在这里演练支付和接入应用。</p>
          <a href="/merchant">创建测试项目</a>
        </div>
      ) : !p ? (
        <p role="alert" className="alert">
          该项目不可用，请从列表选择自己的项目。
        </p>
      ) : usage ? (
        <>
          <p className="dc-caption">
            {p.name} · 模拟项目 <a href={'/developer?project=' + p.id}>接入向导</a>
          </p>
          <Usage key={p.id} projectId={p.id} />
        </>
      ) : (
        <>
          <p className="dc-caption">
            每人免费 {p.offer.free} 次　·　{p.billing === 'monthly' ? '每月' : '每包'} {p.offer.pack}{' '}
            次　·　支付宝{p.channels?.includes('wechat') ? ' / 微信支付' : ''} ¥{price(p.offer.cny)}
            　·　Creem{p.channels?.includes('stripe') ? ' / Stripe' : ''} ${price(p.offer.usd)}　·　
            <a href={'/usage?project=' + p.id}>用量统计</a>
          </p>
          <nav ref={nav} className="dc-nav" aria-label="开发步骤">
            {(Object.keys(tabs) as Tab[]).map((item, i) => (
              <button
                key={item}
                data-tab={item}
                aria-current={item === tab ? 'step' : undefined}
                onClick={() => setTab(item)}
              >
                <span>{i + 1}</span>
                {tabs[item]}
              </button>
            ))}
          </nav>
          {!p.enabled && (
            <p className="alert" role="alert">
              当前项目已暂停。可以查询配置与账本，恢复后再演练和接入。
            </p>
          )}
          <div key={p.id}>
            {tab === 'connect' ? (
              <Connect project={p} />
            ) : (
              <Panel
                key={tab}
                project={p}
                flow={tab === 'flow'}
                next={() => go(tab === 'flow' ? 'query' : 'connect')}
              />
            )}
          </div>
        </>
      )}
    </Frame>
  );
}
