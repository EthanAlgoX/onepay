'use client';

import { useEffect, useRef, useState } from 'react';
import { Header, ProductLink } from './Marketing';

const repo = 'https://github.com/EthanAlgoX/onepay';
const cliUrl = 'https://onepay.runs-at.dev/cli.tgz';
const clients = [
  {
    id: 'cursor',
    name: 'Cursor',
    file: '.cursor/mcp.json',
    start: '在 Cursor 中打开该文件夹',
    trust: '请单独打开生成的工作区，在本机 MCP 列表确认服务已启用。',
    url: 'https://cursor.com/docs/context/mcp',
    art: 'M12 2 22 8v10l-10 5L2 18V8l10-6ZM2 8l10 5 10-5M12 13v10M12 2v11',
  },
  {
    id: 'claude',
    name: 'Claude Code',
    file: '.mcp.json',
    start: '进入该目录，运行 claude',
    trust: '请在生成的工作区内启动交互会话，审阅项目级 MCP 配置并批准服务。可用 /mcp 检查状态。',
    url: 'https://code.claude.com/docs/en/mcp',
    art: 'M3 5h18v14H3zM7 9l3 3-3 3m6 0h4',
  },
  {
    id: 'codex',
    name: 'Codex CLI',
    file: '.codex/config.toml',
    start: '进入该目录，运行 codex',
    trust:
      'Codex 仅加载受信任目录的项目配置。请从生成目录启动，检查父级仓库配置后再决定是否信任。在同一目录运行 codex mcp list 可确认服务。',
    url: 'https://developers.openai.com/codex/mcp',
    art: 'M7 6l-5 6 5 6m10-12 5 6-5 6M14 3l-4 18',
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    file: '.gemini/settings.json',
    start: '进入该目录，运行 gemini',
    trust:
      '请从生成的工作区启动。若 Gemini 提示信任文件夹，请先核对文件。受限模式可能无法加载项目设置，可通过 /mcp 检查。',
    url: 'https://geminicli.com/docs/tools/mcp-server/',
    art: 'M12 2q1 9 10 10-9 1-10 10-1-9-10-10Q11 11 12 2Z',
  },
];
const prompt =
  '请先调用 onepay_check_connect，预检通过后调用 onepay_connect，为原项目生成独立的模拟收费副本。每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
function Glyph({ path }: { path: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="23"
      height="23"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

function Snippet({ label, value }: { label: string; value: string }) {
  const [notice, setNotice] = useState('');
  const code = useRef<HTMLElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('已复制');
    } catch {
      if (code.current) {
        const range = document.createRange();
        range.selectNodeContents(code.current);
        const selected = window.getSelection();
        selected?.removeAllRanges();
        selected?.addRange(range);
      }
      setNotice('请手动复制');
    }
  }
  return (
    <div className="ai-snippet">
      <code ref={code}>
        {value.split(/(\s+)/).map((part, i) => (i % 2 ? part : <span key={i}>{part}</span>))}
      </code>
      <button onClick={copy} aria-live="polite">
        <Glyph path={notice === '已复制' ? 'M4 12l5 5L20 6' : 'M8 8h12v13H8zM4 16V3h12'} />
        {notice || label}
      </button>
    </div>
  );
}

export default function Integrations() {
  const [which, setWhich] = useState(0);
  const [demo, setDemo] = useState(false);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const select = () => {
      const index = clients.findIndex((item) => location.hash === '#' + item.id);
      setWhich(index < 0 ? 0 : index);
    };
    select();
    window.addEventListener('hashchange', select);
    return () => window.removeEventListener('hashchange', select);
  }, []);
  const tool = clients[which];
  const command =
    (installed ? 'onepay' : 'npx ' + cliUrl) + ' init --client ' + tool.id + (demo ? ' --demo' : '');
  const folder = demo ? 'copylab-onepay' : '<项目名>-onepay';
  const workspace = folder + '/workspace';
  const output = folder + '/paid';
  return (
    <div className="ai-tools">
      <div className="mk">
        <Header current="integrations" />
      </div>
      <main>
        <div className="ai-title">
          <span>
            <i />
            本地 MCP · 无需密钥
          </span>
          <h1>
            选一个工具，<em>让 AI 接入收费</em>
          </h1>
          <p>给 Next.js、Express 或 Hono 副本接入支付宝和 Creem 模拟收费。原项目保持不变。</p>
          <ProductLink href="/start">直接生成接入命令 →</ProductLink>
        </div>
        <div className="ai-select" role="group" aria-label="选择 AI 开发工具">
          {clients.map((item, i) => (
            <button
              key={item.id}
              aria-pressed={i === which}
              onClick={() => {
                setWhich(i);
                location.hash = item.id;
              }}
            >
              <Glyph path={item.art} />
              {item.name}
              <span />
            </button>
          ))}
        </div>
        <div className="ai-columns">
          <section className="ai-box ai-install">
            <h2>
              <b>01</b>准备 {tool.name} 工作区
            </h2>
            <p>
              需要 Node.js 22.13+ 和 npm。
              {demo ? '在空目录中运行以下命令。' : '在可信项目的根目录运行以下命令。'}
            </p>
            <div className="ai-inputs">
              <div role="group" aria-label="选择项目">
                <button aria-pressed={!demo} onClick={() => setDemo(false)}>
                  我的项目
                </button>
                <button aria-pressed={demo} onClick={() => setDemo(true)}>
                  示例项目
                </button>
              </div>
              <label>
                <input
                  type="checkbox"
                  checked={installed}
                  onChange={(e) => setInstalled(e.target.checked)}
                />
                已安装 CLI
              </label>
            </div>
            <Snippet key={command} label="复制接入命令" value={command} />
            <p className="ai-memo">
              {demo
                ? '使用内置 CopyLab 的 /api/rewrite 接口。工作区会创建在当前目录下。'
                : '支持 Next.js（TypeScript App Router）、Express 5 和 Hono 4（Node.js ESM）。如有多个静态 POST 接口，按序号选择一个。输出目录与原项目同级。'}
            </p>
          </section>
          <section className="ai-box ai-prompt">
            <h2>
              <b>02</b>把这句话发给 AI
            </h2>
            <p>预检通过后，{tool.start}。核对工作区与本地 onepay-connect 服务后再授权。</p>
            <div className="ai-folder">
              <Glyph path="M2 6h7l2 2h11v12H2zM2 10h20" />
              <code>{workspace}</code>
            </div>
            <Snippet label="复制指令" value={prompt} />
            <p className="ai-memo">
              助手返回 <code>verified: true</code> 后，先审阅 <code>{output}</code> 中的代码、安装脚本和{' '}
              <code>onepay/README.md</code>。
            </p>
          </section>
          <section className="ai-box ai-try">
            <h2>
              <b>03</b>
              {demo ? '用 CopyLab 模拟支付' : '验证项目副本'}
            </h2>
            {!demo ? (
              <>
                <p>
                  审阅代码后，在未配置支付、同步与云端凭据的终端中进入 <code>{output}</code>
                  。按项目自己的脚本安装依赖，仅在本机启动副本，使用它实际监听的端口。
                </p>
                <p>
                  免费次数用完后再次调用所选接口，应返回 HTTP
                  402。若没有自动弹出收银台，请按副本说明接入弹窗，或在副本的 <code>/onepay</code>{' '}
                  页面模拟购买。
                </p>
              </>
            ) : (
              <>
                <p>确认副本可信后，在没有支付密钥的终端中回到运行接入命令的目录，启动示例副本。</p>
                <Snippet
                  key={output}
                  label="复制启动命令"
                  value={'cd ' + output + ' && npm install && npm run dev'}
                />
                <p>
                  打开 <code>http://127.0.0.1:3192/</code>
                  ，点「精简文案」。第一次免费，点「换个示例」再精简一次。选支付宝或
                  Creem，点「确认模拟支付」。任务会自动继续，打开 <code>/onepay</code> 应看到
                  <strong>剩余 19 次</strong>。
                </p>
              </>
            )}
          </section>
        </div>
        <details className="ai-extra">
          <summary>查看 {tool.name} 配置、CLI 安装与清理方法</summary>
          <p>
            在工作区内核对 <code>{tool.file}</code>。里面只有本机启动命令和路径，请勿公开。
            <a href={tool.url} target="_blank" rel="noreferrer">
              {tool.name} 官方配置文档
            </a>
          </p>
          <p>{tool.trust}</p>
          <p>
            临时使用时，取消勾选「已安装 CLI」即可复制 <code>npx</code> 命令。若经常使用，可先核对{' '}
            <a href={repo + '/releases/tag/v2.1.0'}>GitHub v2.1.0 发布包</a>
            ，再全局安装 CLI。安装后勾选「已安装 CLI」即可使用短命令。npm 上的同名包属于其他项目。
          </p>
          <Snippet label="复制安装命令" value={'npm install -g ' + cliUrl} />
          <p>
            已知接口时，可在命令末尾加 <code>--route /api/rewrite</code>
            ，替换为实际路由。已有目录不会被覆盖， 加 <code>--name demo2</code> 可另建{' '}
            <code>{folder}-demo2</code>。启动时请以终端显示的路径为准。
          </p>
          <p>
            OnePay 不改动原项目或 AI 工具的全局配置。清理时先关闭助手，将需要保留的副本移到其他目录，
            再删除本次创建的输出目录。
          </p>
          <p>
            <a href={repo + '/blob/main/docs/ai-tools.md'}>查看完整说明与限制</a>
          </p>
        </details>
        <p className="ai-more">
          想测试月订阅或微信支付？<ProductLink href="/developer">前往云端接入向导</ProductLink>，也可先
          <ProductLink href="/demo">体验模拟收银台</ProductLink>。
        </p>
      </main>
    </div>
  );
}
