'use client';

import { useEffect, useRef, useState } from 'react';
import { Header, ProductLink } from './Marketing';

const cli = 'npx https://onepay.runs-at.dev/cli.tgz ';
const source = 'https://github.com/EthanAlgoX/onepay';
const release = source + '/releases/download/v2.0.0/';
const quote = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';

const icons = {
  copy: 'M9 9H20V21H9ZM15 6V3H4V15H6',
  check: 'm4 12 5 5L20 6',
  search: 'M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0Zm-2 5 6 6',
  close: 'm6 6 12 12M6 18 18 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  list: 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6Zm0 0v14',
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}

function Code({ label, value }: { label: string; value: string }) {
  const block = useRef<HTMLElement>(null);
  const [status, setStatus] = useState('');
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('已复制');
    } catch {
      if (block.current) {
        const range = document.createRange();
        range.selectNodeContents(block.current);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setStatus('请手动复制');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setStatus(''), 2200);
  }
  return (
    <div className="docs-example">
      <div>
        <span>{label}</span>
        <button className="docs-copy" type="button" onClick={copy} aria-label={'复制' + label}>
          <Icon name={status === '已复制' ? 'check' : 'copy'} />
          <span aria-live="polite">{status || '复制'}</span>
        </button>
      </div>
      <pre>
        <code ref={block}>{value}</code>
      </pre>
    </div>
  );
}

const topics = [
  {
    id: 'quickstart',
    group: '开始使用',
    title: '快速开始',
    keywords: '体验 试用 入门 demo 新手 安装 快速上手 应用市场 模板',
    content: (
      <>
        <p>
          用自带的 CopyLab
          文案工具，看看用户用完免费次数后如何购买，再继续刚才的任务。全程无需账号或支付密钥。
        </p>
        <p>
          已经有项目？在 <ProductLink href="/marketplace">应用市场</ProductLink> 按框架挑选示例、组件或
          SDK，复制对应命令到本地运行。
        </p>
        <div className="docs-callout">
          <div>
            <strong>只想先看看收银台？</strong>
            <p>在浏览器里改价格，试试支付宝、微信支付、Creem 或 Stripe。</p>
          </div>
          <ProductLink href="/demo">
            在线体验 <Icon name="arrow" />
          </ProductLink>
        </div>
        <h3>1. 生成本地示例</h3>
        <p>准备 Node.js 22.13+ 和 npm，在空目录运行以下命令。请保留完整下载地址。</p>
        <Code label="终端 · 生成 CopyLab" value={cli + 'init --demo'} />
        <h3>2. 启动应用</h3>
        <p>检查生成的代码和安装脚本，然后在同一个终端运行。</p>
        <Code label="终端 · 启动副本" value={'cd copylab-onepay/paid\nnpm install\nnpm run dev'} />
        <h3>3. 核对剩余次数</h3>
        <p>
          打开 <a href="http://127.0.0.1:3192/">本机 CopyLab</a>
          ，依次点击「精简文案」「换个示例」「精简文案」。第一次免费，第二次选择支付宝或 Creem 模拟购买
          20 次。任务完成后，<a href="http://127.0.0.1:3192/onepay">次数与订单</a>应显示剩余{' '}
          <strong>19 次</strong>。按 Ctrl+C 停止服务。
        </p>
      </>
    ),
  },
  {
    id: 'one-command',
    group: '开始使用',
    title: '一句话接入与验收',
    keywords: 'integrate 生成命令 验收 CLI 中英文 报价 副本 复验',
    content: (
      <>
        <p>
          在 <ProductLink href="/start">一句话接入</ProductLink>{' '}
          输入报价，核对两地价格和次数。在空目录运行下方命令即可试用 CopyLab。需要 Node.js 22.13+ 和
          npm。
        </p>
        <Code
          label="生成并验收"
          value={
            cli +
            'integrate --demo --prompt "每人终身免费 3 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。" --json'
          }
        />
        <p>
          接入已有的 Next.js、Express 或 Hono 项目时，请在项目根目录去掉 <code>--demo</code>。多个 POST
          接口可用 <code>--route /api/rewrite</code> 选择。加 <code>--check</code> 只预检，加{' '}
          <code>--verify</code> 只复验。
        </p>
        <p>
          工具将副本与本次读取的源码快照比对，并在内存中演练支付宝和 Creem。把 JSON
          粘回向导查看结果。遇到差异会保留旧副本，用 <code>--name demo2</code>{' '}
          生成另一份。验收不会运行应用，也不会真实扣款。
        </p>
      </>
    ),
  },
  {
    id: 'first-sale',
    title: '首单演练与 AI 接入任务',
    keywords: '新商户 模拟首单 免费额度 邀请注册 任务单 回执',
    content: (
      <>
        <p>
          用 <ProductLink href="/signup">邮箱注册</ProductLink>，在商户工作台用「AI
          文案」创建项目，单独保存测试密钥。先在「模拟渠道验收」验证两个渠道，验收不会写入订单。
        </p>
        <ol>
          <li>
            在 <ProductLink href="/merchant#first-sale">模拟首单</ProductLink> 选择 Creem，创建一笔
            US$4.99 的模拟订单。核对金额后再确认购买，3 次免费额度加上 20 次付费额度，余额为 23 次。
          </li>
          <li>
            展开 <ProductLink href="/merchant#agent-handoff">按框架生成 AI 任务</ProductLink>
            ，选编程助手、应用框架和 POST 入口，复制任务或下载 Markdown。测试密钥只保存在自己的后端。
          </li>
          <li>
            配置好本机 MCP
            后，把任务交给助手。检查新副本，再在工作台核对工具回执。回执只在浏览器内检查字段，不能证明已上线或已收款。
          </li>
        </ol>
        <p>
          本机支持 Next.js App Router、Express 5 和 Hono 4 的双渠道次数包。云端测试项目生成副本目前支持
          Next.js App Router。
          <a href={source + '/blob/main/docs/agent-handoff.md'}>查看任务单和验收示例</a>
        </p>
      </>
    ),
  },
  {
    id: 'self-deploy',
    title: '自助部署与 AI 自动安装',
    keywords: 'Docker 安装 诊断 修复 回退 独立服务器 服务启动',
    content: (
      <>
        <p>
          先下载 <a href={source + '/releases/tag/v2.0.0'}>OnePay v2.0 源码</a>，解压后进入根目录。准备
          Node.js 22.13 或更新版本，按目标选择一条命令。
        </p>
        <h3>在本机运行模拟 API</h3>
        <Code label="本机模拟服务" value="npm run deploy:self -- serve" />
        <p>
          启动后打开 <a href="http://127.0.0.1:8787/portal">本机控制台</a>。如需
          Docker、独立域名或备份恢复，请使用 <ProductLink href="/deploy">自助部署向导</ProductLink>
          。自建实例有单独的账号和账本。
        </p>
        <h3>让编程助手接入 CopyLab</h3>
        <Code label="准备 Codex 工作区" value="npm run ai:install -- codex --deps" />
        <p>
          打开终端返回的工作区，核对并信任 MCP 配置后，再让助手生成模拟收费副本。将 codex 替换成
          cursor、claude 或 gemini 可切换工具。
        </p>
        <Code label="诊断工作区配置" value="npm run ai:install -- codex --doctor" />
        <p>
          先查看诊断结果，再决定是否使用 <code>--repair</code> 修复受管配置或 <code>--undo</code> 撤销。
          <a href={source + '/blob/main/docs/ai-install.md'}>接入自己的应用</a>
        </p>
      </>
    ),
  },
  {
    id: 'payment-recovery',
    title: '支付故障演练与回调恢复',
    keywords: '超时 验签 通知重放 失败队列 直连订单 恢复',
    content: (
      <>
        <p>
          在 <ProductLink href="/merchant#environment">支付环境</ProductLink>{' '}
          选择一个模拟渠道。七项演练覆盖重复建单、签名、金额与来源核对、超时、付款、重复通知和退款后迟到的付款。验证结果只存在临时账本，不发起渠道请求。
        </p>
        <p>
          单独自托管的 Creem 直连接口会将已验签通知写入队列，查询交易后记录订单事件。用 Node.js SDK 的{' '}
          <code>OnePayDirect.events()</code> 获取增量记录，<code>recovery()</code>{' '}
          查看失败原因。重试只核验旧单。
          <a href={source + '/blob/main/docs/payment-recovery.md'}>查看处理流程和恢复方法</a>
        </p>
      </>
    ),
  },
  {
    id: 'cli',
    title: 'CLI 接入已有项目',
    keywords: '命令行 生成 报价 定价',
    content: (
      <>
        <p>
          在已有的 Next.js App Router、Express 或 Hono 项目根目录检查可接入的静态 POST
          路由。示例假设项目名为 <code>my-app</code>。
        </p>
        <Code label="终端 · 只读检查" value={cli + 'inspect --json'} />
        <p>
          从 <code>routes</code> 里选定接口，用实际路径替换 <code>/api/rewrite</code>
          。想直接输入报价可用下面的命令，想让 AI 助手操作可跳到 <a href="#mcp">MCP 配置</a>。
        </p>
        <Code
          label="终端 · 创建副本"
          value={cli + "init --route /api/rewrite --prompt '" + quote + "'"}
        />
        <p>
          原项目保持不变。在同级目录找到 <code>my-app-onepay/paid</code>，检查其中的{' '}
          <code>onepay/README.md</code> 和改动，再启动应用。已有同名目录时可追加{' '}
          <code>--name demo2</code>。
        </p>
      </>
    ),
  },
  {
    id: 'mcp',
    title: 'MCP 与 AI 助手',
    keywords: 'Agent Codex Cursor Claude Gemini 一句话',
    content: (
      <>
        <p>
          以 Codex CLI 为例，在原项目根目录运行命令，指定要保护的接口。使用 Cursor、Claude Code 或 Gemini
          CLI 时，可在 <ProductLink href="/integrations">AI 工具页</ProductLink>复制对应命令。
        </p>
        <Code label="终端 · Codex 工作区" value={cli + 'init --client codex --route /api/rewrite'} />
        <p>
          单独打开终端提示的 <code>workspace</code> 目录，审阅配置后允许本地服务{' '}
          <code>onepay-connect</code>，向助手发送下面这句话。
        </p>
        <Code
          label="给 AI 的指令"
          value={
            '请先调用 onepay_check_connect，预检通过后调用 onepay_connect，为原项目生成独立的模拟收费副本。' +
            quote
          }
        />
        <p>
          预检应返回 <code>ready: true</code> 和 <code>mode: "local"</code>，生成后核对{' '}
          <code>verified: true</code>。本地副本只模拟支付宝和 Creem。要使用云端项目，请在{' '}
          <ProductLink href="/developer">接入向导</ProductLink>
          选择「接入应用」。密钥请留在服务端，别粘贴给助手。
        </p>
      </>
    ),
  },
  {
    id: 'workflow',
    title: 'Agent 验证与修复',
    keywords:
      'MCP 检查 自动修复 onepay_integrate onepay_plan onepay_apply onepay_verify onepay_repair 恢复 自动接入',
    content: (
      <>
        <p>
          本机项目使用 Next.js、Express 5 或 Hono 4 时，可以让助手先检查，再创建独立的模拟收费副本。按
          <a href={source + '/blob/main/docs/agent-repair.md'}>工作流安装说明</a>
          预设原项目、输出目录和可选的恢复目录。此功能使用仓库源码里的{' '}
          <code>packages/mcp/workflow.js</code>，需要单独配置。
        </p>
        <Code
          label="一步生成和验收 · 发送给 AI 助手"
          value={'请调用 onepay_integrate，给现有项目生成独立收费副本，验收后告诉我入口和结果。' + quote}
        />
        <p>
          工具会对照原项目检查副本。相同报价可重复验证，存在差异时会停下。需要单独决定是否重建时，再使用下面的分步指令。
        </p>
        <Code
          label="给 AI 的接入和修复指令"
          value={
            '用 onepay_plan 检查项目，缺少副本时用 onepay_apply 创建。用 onepay_verify 验证。如副本损坏，允许用 onepay_repair 在预设恢复目录重建再验证，保留原文件。' +
            quote
          }
        />
        <p>
          验证包括文件检查、两种模拟渠道的付款、扣次和退款演练。看到 <code>verified: true</code>{' '}
          后，仍需在本机运行副本做业务验收。工具不会执行你的应用或开启真实扣款。
        </p>
      </>
    ),
  },
  {
    id: 'api',
    group: '云端接入',
    title: 'REST API',
    keywords:
      'HTTP Bearer 鉴权 认证 创建订单 余额 任务号 Stripe API 计量 额度 上限 429 账单 预付 充值 api_prepaid_exhausted onepay_api_meter',
    content: (
      <>
        <p>
          在 <ProductLink href="/merchant">商户工作台</ProductLink>
          创建测试项目，把「保存项目密钥」中的两项配置安全注入后端环境。<code>
            ONEPAY_CLOUD_URL
          </code>{' '}
          填站点源地址，例如 <code>https://onepay.runs-at.dev</code>，末尾不加 <code>/v1</code>。
          <code>ONEPAY_CLOUD_KEY</code> 填项目测试密钥。
        </p>
        <Code
          label="cURL · 查询项目"
          value={
            'curl -sS "$ONEPAY_CLOUD_URL/v1/project" \\\n  -H "Authorization: Bearer $ONEPAY_CLOUD_KEY"'
          }
        />
        <p>
          成功后检查 <code>data.channels</code>，只展示项目已开通的渠道。人民币支持 <code>alipay</code>、
          <code>wechat</code>，美元支持 <code>creem</code>、<code>stripe</code>
          。金额单位为分或美分。在工作台创建项目时点击「加 Stripe」即可与 Creem 共用美元报价。
        </p>
        <h3>开发者 API 的模拟账单与额度</h3>
        <p>
          在<ProductLink href="/usage">用量统计</ProductLink>
          设置每月上限。从本版开始，项目密钥每成功新建一笔订单或预留计 1 单位，按 UTC 自然月结算。前 100
          单位免费，超出后按每单位 ¥0.01 模拟估算。不会实际扣费。重复请求、查询、失败和后续处理均不另计。
        </p>
        <p>
          用 <code>GET /v1/meter</code> 或只读工具 <code>onepay_api_meter</code> 查询。收到 429 和{' '}
          <code>api_quota_exceeded</code> 后暂停新建请求，等待下月重置或由商户调整上限。
        </p>
        <p>
          想测试余额不足的处理流程？在同一页开启「预付模式」。从此刻起，超额请求会抵扣项目的模拟余额。余额不足时会返回
          429 和 <code>api_prepaid_exhausted</code>。可模拟充值，或关闭预付模式。月度上限仍然生效。
        </p>
        <h3>一次任务如何扣次</h3>
        <ol>
          <li>
            从已验证的会话取得客户编号。在服务端为任务分配稳定的 <code>taskId</code>，用{' '}
            <code>POST /v1/reservations</code> 提交{' '}
            <code>{'{"customerId":"user_42","taskId":"rewrite_1"}'}</code>。
          </li>
          <li>若返回 402，等用户选好渠道并确认购买后再建单。以下示例适用于已开启支付宝的次数包项目。</li>
        </ol>
        <Code
          label="cURL · 创建模拟订单"
          value={
            'curl -sS "$ONEPAY_CLOUD_URL/v1/checkouts" \\\n  -H "Authorization: Bearer $ONEPAY_CLOUD_KEY" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: purchase_42_1" \\\n  -d \'{"customerId":"user_42","channel":"alipay"}\''
          }
        />
        <ol start={3}>
          <li>
            同一笔购买重试沿用同一幂等键，新购买换新键。仅向当前买家提供 <code>data.checkoutUrl</code>
            。服务端用 <code>GET /v1/orders/{'{id}'}</code> 核对订单归属和 <code>paid</code>{' '}
            状态，再按原任务号重试预留。
          </li>
          <li>
            只执行处于 <code>reserved</code> 的任务，应用需保证同一任务只有一个执行者。成功后向{' '}
            <code>POST /v1/reservations/{'{id}'}/commit</code> 发送空对象 <code>{'{}'}</code>
            。确定失败时把末尾改成 <code>release</code>，归还这次额度。
          </li>
        </ol>
        <p>
          可先用 <ProductLink href="/developer">接入向导</ProductLink>
          里的「支付演练」查看七步请求记录。演练与项目账本隔离。
        </p>
      </>
    ),
  },
  {
    id: 'sdk',
    title: 'Node.js SDK',
    keywords:
      'JavaScript TypeScript ESM npm balance reserve selectChannel onepay_select_channel 选渠道 币种',
    content: (
      <>
        <p>
          使用 Node.js 22.13+。进入你的业务应用目录，从 GitHub Release 安装固定版本。
          <a href={source + '/blob/main/docs/distribution.md'}>校验文件或从源码构建</a>
        </p>
        <Code
          label="终端 · 在业务应用安装"
          value={'npm install ' + release + 'onepay-dev-sdk-0.11.0.tgz'}
        />
        <p>
          沿用 <a href="#api">API 配置</a>的环境变量。将下面的代码保存为 <code>balance.mjs</code>
          ，在服务端运行 <code>node balance.mjs</code> 查询模拟客户余额。
        </p>
        <Code
          label="JavaScript · balance.mjs"
          value={[
            "import { OnePay } from '@onepay-dev/sdk';",
            '',
            'const client = new OnePay({',
            '  baseUrl: process.env.ONEPAY_CLOUD_URL,',
            '  apiKey: process.env.ONEPAY_CLOUD_KEY,',
            '});',
            "const balance = await client.balance('user_42');",
            'console.log(balance.available);',
          ].join('\n')}
        />
        <p>
          用 <code>const hold = await client.reserve({'{ customerId, taskId }'})</code>{' '}
          预留一次。执行成功调用 <code>client.commit(hold.id)</code>，确认失败调用{' '}
          <code>client.release(hold.id)</code>
          。提交超时时，先用 <code>client.getReservation(hold.id)</code> 查状态，避免重复执行。
          <a href={source + '/tree/main/packages/sdk'}>完整 SDK 示例</a>
        </p>
        <h3>按币种选择渠道</h3>
        <p>
          接在上面的示例之后。人民币渠道有多个时会返回 choose，请让买家选择。指定渠道与币种冲突时返回
          unavailable。预览不会创建订单。
        </p>
        <Code
          label="JavaScript · 预览渠道"
          value={[
            "import { selectChannel } from '@onepay-dev/sdk/channels';",
            "const choice = selectChannel(await client.project(), { currency: 'CNY' });",
            'console.log(choice.status, choice.channel, choice.candidates);',
          ].join('\n')}
        />
        <p>
          使用源码版 MCP 时，可以让助手调用 <code>onepay_select_channel</code>。
          <a href={source + '/blob/main/docs/channel-selection.md'}>查看参数和决策规则</a>
        </p>
      </>
    ),
  },
  {
    id: 'python',
    title: 'Python SDK 与 Web 框架',
    keywords: 'Flask FastAPI Python bill_task 验签 扣次',
    content: (
      <>
        <p>已有后端可以直接在虚拟环境中安装 Python 3.9+ 的 wheel。</p>
        <Code
          label="终端 · 只安装 Python SDK"
          value={'python3 -m pip install ' + release + 'onepay_dev-0.10.0-py3-none-any.whl'}
        />
        <p>
          要运行完整示例，请下载 <a href={source}>OnePay 源码</a>，在仓库根目录运行以下命令。示例推荐
          Python 3.12 和 Node.js 22.13 以上。SDK 本身只依赖标准库。
        </p>
        <Code
          label="终端 · 运行 Flask 和 FastAPI 示例"
          value={
            'python3 -m venv packages/python/.venv\n. packages/python/.venv/bin/activate\npython3 -m pip install ./packages/python -r packages/python/examples/requirements.txt\npython3 packages/python/examples/smoke.py'
          }
        />
        <p>
          两个服务分别用模拟支付宝和 Creem 跑完试用、购买和原任务重试。无需账号。购买 20
          次并用掉一次，余额应为 19。
        </p>
        <p>
          接入自有服务时，用 <code>bill_task</code> 包裹短时同步任务。多进程部署要为 <code>claim</code>{' '}
          提供共享、持久化的原子认领逻辑。
          <a href={source + '/tree/main/packages/python'}>扣次与验签示例</a>
        </p>
      </>
    ),
  },
  {
    id: 'webhook',
    title: 'Webhook 事件与验签',
    keywords: '通知 回调 转发器 签名 HMAC 重试 商户通知 邮箱 邮件 预览',
    content: (
      <>
        <p>
          只想自己查看提醒？打开
          <ProductLink href="/merchant#notifications">商户通知与邮件预览</ProductLink>
          ，选择「仅工作台预览」，保存后生成测试预览。无需启动转发器。开启后，付款、退款、取消订阅和结算审核可按项目订阅。公网测试站默认不发送邮件。
        </p>
        <h3>把事件发给应用</h3>
        <p>
          在工作台展开「Webhook
          事件通知」，点「开启通知」。保存仅显示一次的转发令牌。运行以下命令，按提示输入令牌，然后在工作台点「发送测试事件」和「刷新通知」。
        </p>
        <Code label="终端 · 验证测试事件" value={cli + 'webhook --demo'} />
        <p>
          终端显示「验签通过」且工作台显示「已送达」即验证成功。演示只接收 <code>webhook.test</code>，按
          Ctrl+C 结束。
        </p>
        <h3>接收订单事件</h3>
        <p>
          在商户环境启动常驻转发器。它从 OnePay 领取事件，签名后转给你的应用。配置{' '}
          <code>ONEPAY_WEBHOOK_TOKEN</code> 和自有 HTTPS 接收地址 <code>ONEPAY_WEBHOOK_URL</code>
          。转发器和接收端共用独立生成的 <code>ONEPAY_WEBHOOK_SECRET</code>，接收端再指定{' '}
          <code>ONEPAY_PROJECT_ID</code>。请按{' '}
          <a href={source + '/blob/main/docs/webhooks.md'}>密钥生成说明</a>{' '}
          配置，使用自部署站点时也要设置 <code>ONEPAY_WEBHOOK_SOURCE</code>。
        </p>
        <Code label="终端 · 持续转发" value={cli + 'webhook'} />
        <p>
          安装 <a href="#sdk">Node.js SDK</a> 后，在后端传入未经解析的原始请求字节。下面的函数接收标准
          Request 对象，验签失败返回 <code>null</code>。
        </p>
        <Code
          label="JavaScript · 校验请求"
          value={[
            "import { verifyWebhook } from '@onepay-dev/sdk/webhook';",
            '',
            'export async function readEvent(req) {',
            '  return verifyWebhook({',
            '    body: new Uint8Array(await req.arrayBuffer()),',
            "    timestamp: req.headers.get('x-onepay-timestamp'),",
            "    signature: req.headers.get('x-onepay-signature'),",
            "    secret: process.env.ONEPAY_WEBHOOK_SECRET ?? '',",
            "    projectId: process.env.ONEPAY_PROJECT_ID ?? '',",
            '  });',
            '}',
          ].join('\n')}
        />
        <p>
          拒绝无效请求。对有效事件用 <code>event.id</code> 持久化去重，保存成功后返回 2xx。
          <code>order.paid</code> 等事件仅代表模拟状态，不能据此真实发货。
          <a href={source + '/blob/main/docs/webhooks.md'}>查看完整接收端</a>
        </p>
      </>
    ),
  },
  {
    id: 'links',
    group: '商户工具',
    title: '支付链接与优惠码',
    keywords: '优惠券 折扣 收款链接 分享 促销 优惠活动 排期 coupon',
    content: (
      <>
        <p>
          想在写代码前先让别人体验购买流程？打开{' '}
          <ProductLink href="/merchant#links">商户工作台</ProductLink>
          ，选定测试项目，展开「支付链接与优惠码」。
        </p>
        <ol>
          <li>
            设置有效期和可用名额，点「创建支付链接」，再点「复制链接」。可在任意浏览器中打开生成的{' '}
            <code>/pay/…</code> 地址。
          </li>
          <li>
            选择「优惠码」，填写名称、减免比例、有效期和可用名额。例如创建 <code>WELCOME20</code>，减免
            20%，7 天内可兑 10
            次。同一项目的所有支付链接都可使用。需要指定起止时间时，选「优惠活动」。在列表中可暂停或恢复，并按币种查看实付和减免金额。
          </li>
          <li>
            选择渠道，按需输入优惠码，点「预览实付金额」。原价 ¥19.90 减免 20% 后应显示{' '}
            <strong>¥15.92</strong>
            。核对后点「确认模拟支付」。仅支付成功会占用名额，退款后不恢复。平台按优惠后的模拟实付金额计算服务费。
          </li>
        </ol>
        <p>
          支付链接用浏览器 Cookie
          区分匿名测试买家，无法关联应用登录账号。若要给指定客户增加测试次数，请按{' '}
          <a href="#api">API 建单流程</a>接入。
        </p>
      </>
    ),
  },
  {
    id: 'embed',
    title: '品牌与嵌入式收银台',
    keywords:
      'iframe 嵌入代码 品牌 主题色 网站 独立站 HTML React Vue 组件 预览 子域名 DNS TXT 白标 Worker',
    content: (
      <>
        <ol>
          <li>
            进入 <ProductLink href="/merchant#brand">收银台品牌设置</ProductLink>
            ，填写品牌名、简短说明和主题色，点「保存品牌」。同一项目的 API 订单和支付链接也会使用新样式。
          </li>
          <li>
            打开 <ProductLink href="/merchant#links">支付链接与优惠码</ProductLink>
            ，选择 HTML、React 或 Vue 3，点有效链接旁的「复制嵌入代码」。HTML 可直接粘贴到 HTTPS
            网页。框架用户请先安装下方组件。若网站限制外部框架，请允许链接所在站点。
          </li>
          <li>
            在自己网站选渠道和优惠码，点「预览实付金额」。核对折扣后，点「前往 OnePay
            确认」打开独立收银页，10 分钟内确认模拟支付。
          </li>
        </ol>
        <p>
          勾选「白标收银台」可隐藏 OnePay
          标识，模拟提示始终保留。需要使用商户域名时，展开「自有域名收银台」，在你的 DNS 中添加 TXT
          记录，验证后下载 Worker 部署到专用子域名。
          <a href={source + '/blob/main/docs/custom-domain.md'}>域名配置步骤</a>
        </p>
        <Code
          label="终端 · React 18.2+ 或 Vue 3.3+"
          value={'npm install ' + release + 'onepay-dev-checkout-0.1.0.tgz'}
        />
        <p>
          将复制的完整组件保存到你的项目。React 使用 <code>@onepay-dev/checkout/react</code>，Vue 使用{' '}
          <code>@onepay-dev/checkout/vue</code>。只传入工作台生成的公开支付链接。
          <a href={source + '/tree/main/packages/checkout'}>组件示例和自部署配置</a>
        </p>
        <p>
          组件内只展示报价，不读取买家身份。外层页面收不到支付凭据。按订单号在工作台核对记录，停用链接会同时关闭对应组件。请勿在页面中放入任何项目密钥。
        </p>
      </>
    ),
  },
  {
    id: 'subscriptions',
    title: '订阅与经营报表',
    keywords: '月订阅 续订 取消 经营分析 订单 用量统计 CSV 开发者套餐 Pro',
    content: (
      <>
        <p>
          商户可在 <ProductLink href="/plans">开发者套餐</ProductLink> 选择 30 天或永久 Pro。30
          天方案到期后可手动续期，不会自动扣费。此处只影响商户项目上限。
        </p>
        <p>
          管理买家订阅时，在 <ProductLink href="/merchant#subscriptions">工作台</ProductLink>{' '}
          选择月订阅项目，点「查看订阅」核对当前周期和剩余用量。确认要取消时，选择「期末取消」。本期余量保留至到期，届时需手动续订，不会自动扣款。
        </p>
        <p>
          在后端用 <code>client.subscription(customerId)</code>{' '}
          查状态。只有用户明确确认且核对了当前订单后，才调用{' '}
          <code>client.cancelSubscription(customerId, orderId)</code>。
        </p>
        <p>
          到 <ProductLink href="/analytics">经营分析</ProductLink>
          分币种查看模拟成交额和转化率。点击经营提醒核对订单，按项目比较两期表现，也可导出 CSV。报表按
          UTC 下单日归组，退款回计至原订单日期。要核对完成的任务次数，请看{' '}
          <ProductLink href="/usage">用量统计</ProductLink>。
        </p>
      </>
    ),
  },
  {
    id: 'merchant-review',
    title: '入驻、对账与退款',
    keywords:
      '入驻审核 支付环境 退回 账单核对 模拟退款 预留 退款管理 自动核对 CSV 隔离 X-OnePay-Environment',
    content: (
      <>
        <h3>确认当前环境</h3>
        <p>
          在 <ProductLink href="/merchant#environment">支付环境</ProductLink>{' '}
          核对项目是否可测试、入驻进度和自动出账状态。公网测试站仅模拟交易。调用 API 时可带上{' '}
          <code>X-OnePay-Environment: test</code>。环境不匹配会返回 409 和{' '}
          <code>environment_mismatch</code>，请先核对服务地址。
        </p>
        <h3>提交示例商品</h3>
        <p>
          在 <ProductLink href="/merchant#enrollment">商户入驻申请</ProductLink>{' '}
          选择类目，填写示例商品名，确认交付和退款规则。若申请被退回，按原因修改后重新提交。只填虚构信息，审核通过不会开启真实支付。
        </p>
        <h3>核对一笔退款</h3>
        <ol>
          <li>用模拟收银台购买次数包，生成对账单并下载明细 CSV。</li>
          <li>
            在 <ProductLink href="/merchant#refunds">退款管理</ProductLink>{' '}
            搜索订单编号，核对将收回的次数和冲回的服务费。先完成或释放仍在预留中的任务，再选择原因并确认全额模拟退款。
          </li>
          <li>
            打开 <ProductLink href="/merchant#reconciliation">自动核对账单</ProductLink>
            ，点「开始核对」。手动出账时，待入账的退款会单独显示。确认出账后再次核对，原收款批次保持不变。可选择一份已下载的明细
            CSV 在浏览器里比对。
          </li>
        </ol>
        <p>只核对 OnePay 账本和它生成的明细文件。支付宝与 Creem 的渠道账单未接入。</p>
      </>
    ),
  },
  {
    id: 'operations',
    title: '阶梯费率、续费与异常监控',
    keywords: '运营平台 佣金 手续费 告警 风控 高退款 暂停项目',
    content: (
      <>
        <p>
          在运营概览进入「增长与续费」，按商户查看项目转化、到期跟进和 7
          日续费率，试算扣除邀请返佣后的模拟金额。核对任务不会自动续订、发信或收款。
          <a href={source + '/blob/main/docs/ops-growth.md'}>了解统计口径</a>
        </p>
        <p>
          在「商业化配置」可预览并设置新项目服务费率和新邀请返佣比例，初始值为 1% 和
          20%。既有项目、历史订单和已经注册的邀请关系不受影响。
          <a href={source + '/blob/main/docs/commercial.md'}>查看试算与恢复步骤</a>
        </p>
        <p>
          运营员可按项目设置最多两档降费门槛。按 UTC
          当月创建、已付款且未退款的订单笔数计算。跨币种合计笔数，金额分别对账。
        </p>
        <p>
          例如满 10 笔后降至 0.80%，前 10 笔按原费率，第 11 笔新订单起按 0.80%
          试算。退款可能影响下一单所属档位。已创建订单的费率保持不变。
        </p>
        <p>
          运营员可到 <ProductLink href="/ops">运营后台</ProductLink>
          查看「异常监控」并复核订单突增、重复购买和高退款率的项目。可开启每分钟自动刷新。告警不会自动暂停商户。
          <a href={source + '/blob/main/deploy/sites/public-beta.md'}>查看规则和运营流程</a>
        </p>
      </>
    ),
  },
  {
    id: 'readiness',
    group: '验证与排错',
    title: '接入诊断与上线检查',
    keywords: '诊断 生产环境 production readiness 上线前检查',
    content: (
      <>
        <p>
          在原项目或生成的 <code>paid</code>{' '}
          目录执行只读检查。先核对框架、目标路由、项目配置和文件完整性，再单独检查生产环境限制。
        </p>
        <Code label="终端 · 接入诊断" value={cli + 'readiness --json'} />
        <Code label="终端 · 上线前检查" value={cli + 'readiness --production'} />
        <p>
          <code>integrationReady</code> 表示接入检查结果。模拟项目会被上线检查拦截，
          <code>productionReady</code> 为 <code>false</code>{' '}
          属于预期行为。这里所有示例都不会开通真实收款。
          <a href={source + '/blob/main/docs/readiness.md'}>检查项与退出码</a>
        </p>
      </>
    ),
  },
  {
    id: 'troubleshooting',
    title: '常见错误与排查',
    keywords: '故障 排障 问题 报错 失败 FAQ 错误码 HTTP 401 402 403 409',
    content: (
      <dl className="docs-errors">
        <dt>
          401 <code>unauthorized</code>
        </dt>
        <dd>
          检查服务地址和项目测试密钥是否匹配，确认 Bearer
          后有一个空格。轮换后需在后端更新密钥，旧值立即失效。
        </dd>
        <dt>
          402 <code>insufficient_credits</code>
        </dt>
        <dd>
          查询 <code>GET /v1/customers/{'{customerId}'}/balance</code>
          。次数包用完时提示购买，再用原任务号重试。月订阅仍在本期内时，先检查未完成的预留，或等到期后手动续订。
        </dd>
        <dt>
          403 <code>server_only</code>
        </dt>
        <dd>
          项目 API 拒绝带 Origin 的请求。让浏览器访问自己的后端，再由后端调用
          OnePay。如有密钥暴露，立即在工作台轮换。
        </dd>
        <dt>
          409 <code>idempotency_conflict</code>
        </dt>
        <dd>同一个建单幂等键被用于不同的客户或渠道。检查已保存的购买请求，只在新购买时创建新键。</dd>
        <dt>Webhook 验签失败</dt>
        <dd>
          核对请求原始字节、项目编号和签名密钥，检查两端时钟偏差是否超过 300
          秒。修复后对失败事件点「重新投递」。
        </dd>
      </dl>
    ),
  },
];

function Directory() {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(topics[0].id);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<typeof topics>([]);
  const search = useRef<HTMLInputElement>(null);
  const aside = useRef<HTMLElement>(null);
  const searching = !!query.trim();

  function close() {
    setOpen(false);
    setQuery('');
  }

  function filter(value: string) {
    setQuery(value);
    setOpen(false);
    const terms = value.trim().toLowerCase().split(/\s+/);
    const results = topics.filter(({ id, keywords }) => {
      const body = document.getElementById(id)?.textContent || '';
      const text = (id + ' ' + keywords + ' ' + body).toLowerCase();
      return terms.every((term) => text.includes(term));
    });
    // Rank titles and error codes above incidental mentions in longer examples.
    function score(topic: (typeof topics)[number]) {
      if (topic.title.toLowerCase().includes(terms[0])) return 2;
      return Number(topic.keywords.toLowerCase().split(' ').includes(terms[0]));
    }
    setMatches(results.sort((a, b) => score(b) - score(a)));
  }

  useEffect(() => {
    const sections = topics.map(({ id }) => document.getElementById(id)!);
    const target = sections.find(({ id }) => location.hash === '#' + id);
    if (target) target.scrollIntoView();
    function update() {
      const bottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const current = bottom
        ? sections.at(-1)
        : sections.filter((section) => section.getBoundingClientRect().top <= 115).at(-1);
      setActive((current ?? sections[0]).id);
    }
    function shortcut(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        close();
        search.current?.blur();
      }
      if (
        event.key === '/' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        event.target !== search.current
      ) {
        event.preventDefault();
        search.current?.focus();
      }
    }
    function outside(event: Event) {
      if (!aside.current?.contains(event.target as Node)) close();
    }
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    document.addEventListener('keydown', shortcut);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('keydown', shortcut);
      document.removeEventListener('pointerdown', outside);
    };
  }, []);

  return (
    <aside className="docs-side" ref={aside}>
      <div className="docs-controls">
        <div className="docs-search">
          <Icon name="search" />
          <input
            ref={search}
            type="search"
            id="docs-search"
            aria-label="搜索文档"
            aria-controls="docs-toc"
            placeholder="搜索文档"
            maxLength={80}
            autoComplete="off"
            value={query}
            onChange={(event) => filter(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && searching) {
                aside.current?.querySelector<HTMLAnchorElement>('.docs-results a')?.click();
                search.current?.blur();
              }
            }}
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                close();
                search.current?.focus();
              }}
              aria-label="清空搜索"
            >
              <Icon name="close" />
            </button>
          ) : (
            <kbd>/</kbd>
          )}
        </div>
        <button
          id="docs-menu"
          type="button"
          aria-expanded={searching || open}
          aria-controls="docs-toc"
          onClick={() => (searching ? close() : setOpen(!open))}
        >
          <Icon name={open || searching ? 'close' : 'list'} />
          目录
        </button>
      </div>
      <div
        id="docs-toc"
        role="navigation"
        aria-label="文档目录"
        data-open={open || searching}
        className={searching ? 'docs-results' : undefined}
      >
        {searching && (
          <strong role="status">
            {matches.length ? '找到 ' + matches.length + ' 个章节' : '未找到相关章节，请换个关键词'}
          </strong>
        )}
        {(searching ? matches : topics).map(({ id, group, title }) => (
          <div key={id}>
            {!searching && group && <strong>{group}</strong>}
            <a href={'#' + id} onClick={close} aria-current={active === id ? 'location' : undefined}>
              {title}
            </a>
          </div>
        ))}
      </div>
    </aside>
  );
}

export default function Docs() {
  return (
    <div className="mk op-docs" id="docs-top">
      <Header current="docs" />
      <main>
        <div className="docs-hero">
          <div className="mk-wrap">
            <div>
              <h1>
                开发者文档 <span>模拟环境</span>
              </h1>
              <p>从一句定价指令到第一次扣次。所有支付均为模拟，不会真实扣款。</p>
            </div>
            <ProductLink className="mk-action" href="/developer">
              打开接入向导 <Icon name="arrow" />
            </ProductLink>
          </div>
        </div>
        <div className="mk-wrap docs-layout">
          <Directory />
          <article>
            {topics.map(({ id, title, content }) => (
              <section key={id} id={id} tabIndex={-1}>
                <h2>
                  {title}
                  <a aria-label={'链接到' + title} href={'#' + id}>
                    #
                  </a>
                </h2>
                {content}
              </section>
            ))}
            <div className="docs-end">
              <a href={source + '/tree/main/docs'}>
                <Icon name="book" />
                GitHub 文档
              </a>
              <a href="#docs-top">返回顶部 ↑</a>
            </div>
          </article>
        </div>
      </main>
    </div>
  );
}
