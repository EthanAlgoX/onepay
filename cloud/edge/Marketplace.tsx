'use client';

import { useEffect, useRef, useState } from 'react';
import { github, ProductLink, ProductPage } from './Marketing';

const paths = {
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  close: 'm5 5 14 14M5 19 19 5',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  check: 'm4 12 5 5L20 6',
  copylab: 'M13 4H4a1 1 0 0 0-1 1v15h16v-7M8 15l1-4 9-9 3 3-9 9z',
  express: 'M3 4h18v16H3zM3 9h18m-11 4-2 2 2 2m4-4 2 2-2 2',
  hono: 'm14 2-11 12h8l-1 8 11-12h-8z',
  flask: 'M8 3h8m-6 0v6l-6 10q-1 2 1 2h14q2 0 1-2L14 9V3m-7 12h10',
  react: 'M3 5h18v14H3zM3 10h18M7 15h3m5 0h2',
  vue: 'M3 4h5l4 7 4-7h5l-9 16z',
  cli: 'M3 6l6 6-6 6m9 0h9M17 3v7m-3.5-3.5h7',
  node: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10',
  python: 'M8 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h3m8-10h3a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-3M14 4l-4 16',
};

function SymbolIcon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

const categories = {
  all: ['全部', 'All'],
  app: ['示例应用', 'Example apps'],
  component: ['收银台组件', 'Checkout UI'],
  tool: ['开发工具', 'Developer tools'],
};
type Category = keyof typeof categories;
type Item = {
  id: keyof typeof paths;
  category: Exclude<Category, 'all'>;
  name: string;
  description: string;
  keywords: string;
  requirements: string;
  command: string;
  next: string;
  source: string;
};

const cli = 'npx https://onepay.runs-at.dev/cli.tgz init';
const release = github + '/releases/download/v2.0.0/';
const checkout = 'npm install ' + release + 'onepay-dev-checkout-0.1.0.tgz';

// Only curated commands appear here. Search text and URL fragments never enter the clipboard.
function catalog(en: boolean): Item[] {
  const appSetup = en
    ? 'In the OnePay repository root, with Node.js 22.13+ and npm.'
    : '在 OnePay 源码根目录运行，需 Node.js 22.13+ 和 npm。';
  const componentNext = en
    ? 'Create a public payment link in the merchant console. Pass it to the link prop of OnePayCheckout. Keep your project key on the server.'
    : '在商户工作台创建公开支付链接，传给 OnePayCheckout 的 link 属性。项目密钥只保存在服务端。';
  return [
    {
      id: 'copylab',
      category: 'app',
      name: 'CopyLab · Next.js',
      description: en
        ? 'Try one free rewrite, buy a pack of 20 credits and finish the pending rewrite.'
        : '免费精简一次文案，模拟购买 20 次包后，自动完成刚才的任务。',
      keywords: 'Next.js AI 支付宝 Alipay Creem React 文案',
      requirements: en
        ? 'Use an empty directory with Node.js 22.13+ and npm. No account required.'
        : '在空目录运行，需 Node.js 22.13+ 和 npm。无需账号。',
      command: cli + ' --demo',
      next: en
        ? 'Review copylab-onepay/paid. In that folder, run npm install and npm run dev. Open 127.0.0.1:3192 and try two rewrites.'
        : '检查 copylab-onepay/paid 下的代码，进入该目录，依次执行 npm install 和 npm run dev。在 127.0.0.1:3192 试两次精简文案。',
      source: 'tree/main/example/copylab',
    },
    {
      id: 'react',
      category: 'component',
      name: en ? 'React checkout' : 'React 收银台',
      description: en
        ? 'Embed a payment link on your pricing page. Preview channels and coupon discounts.'
        : '在定价页嵌入支付链接，让用户选择渠道、输入优惠码并预览折后价。',
      keywords: '支付链接 checkout 优惠码 coupons ESM',
      requirements: en
        ? 'Run in your React 18.2 or 19 project with npm.'
        : '在 React 18.2 或 19 项目目录使用 npm 安装。',
      command: checkout,
      next:
        (en ? 'Import from @onepay-dev/checkout/react. ' : '从 @onepay-dev/checkout/react 导入组件。') +
        componentNext,
      source: 'tree/main/packages/checkout#react',
    },
    {
      id: 'cli',
      category: 'tool',
      name: en ? 'AI coding assistants' : 'AI 编程助手',
      description: en
        ? 'Set up a dedicated MCP workspace for Cursor, Claude Code, Codex CLI or Gemini CLI.'
        : '为 Cursor、Claude Code、Codex CLI 或 Gemini CLI 创建独立的 MCP 工作区。',
      keywords: 'AI Agent MCP Next.js Express Hono',
      requirements: en
        ? 'In a trusted Next.js, Express 5 or Hono 4 project, with Node.js 22.13+ and npm.'
        : '在可信的 Next.js、Express 5 或 Hono 4 项目根目录运行，需 Node.js 22.13+ 和 npm。',
      command: cli,
      next: en
        ? 'Choose a client and a POST route. Open the generated workspace and ask your assistant to add simulated billing to a separate copy.'
        : '选择助手和 POST 接口，打开生成的工作区。让助手按你的定价生成独立模拟收费副本。请勿在提示词里填密钥。',
      source: 'blob/main/docs/ai-tools.md',
    },
    {
      id: 'express',
      category: 'app',
      name: 'Express 5',
      description: en
        ? 'Add a checkout dialog to a plain HTML page and retry a metered POST request.'
        : '为原生 HTML 页面加上收银台弹窗，模拟支付后重试文案接口。',
      keywords: 'Node.js API 轻写 支付宝 Alipay Creem',
      requirements: appSetup,
      command: 'cd example/express && ' + cli + ' --route /api/rewrite',
      next: en
        ? 'Choose option 5 and accept the default pricing. Review example/express-onepay/paid. Run npm install and npm run dev there, then open 127.0.0.1:3195.'
        : '选 5 直接生成副本，回车使用默认定价。检查 example/express-onepay/paid，在该目录依次执行 npm install 和 npm run dev，打开 127.0.0.1:3195。',
      source: 'tree/main/example/express',
    },
    {
      id: 'vue',
      category: 'component',
      name: en ? 'Vue 3 checkout' : 'Vue 3 收银台',
      description: en
        ? 'Show the order amount inside a Vue page, then open OnePay to confirm payment.'
        : '在 Vue 页面内核对订单金额，跳转至独立收银台确认模拟支付。',
      keywords: '支付链接 checkout 优惠码 coupons ESM',
      requirements: en
        ? 'Run in your Vue 3.3+ project with npm.'
        : '在 Vue 3.3+ 项目目录使用 npm 安装。',
      command: checkout,
      next:
        (en ? 'Import from @onepay-dev/checkout/vue. ' : '从 @onepay-dev/checkout/vue 导入组件。') +
        componentNext,
      source: 'tree/main/packages/checkout#vue-3',
    },
    {
      id: 'node',
      category: 'tool',
      name: 'Node.js SDK',
      description: en
        ? 'Create test orders, reserve credits before a job and check the balance when it finishes.'
        : '在服务端创建测试订单，任务开始前预留额度，完成后核对余额。',
      keywords: 'TypeScript JavaScript ESM API Webhook',
      requirements: en
        ? 'In your backend project, with Node.js 22.13+ and npm.'
        : '在后端项目目录运行，需 Node.js 22.13+ 和 npm。',
      command: 'npm install ' + release + 'onepay-dev-sdk-0.11.0.tgz',
      next: en
        ? 'Import OnePay from @onepay-dev/sdk. Set ONEPAY_BASE_URL and ONEPAY_API_KEY on your server. Use only an op_test_ key.'
        : '从 @onepay-dev/sdk 导入 OnePay，在服务端配置 ONEPAY_BASE_URL 和 ONEPAY_API_KEY。仅使用 op_test_ 项目测试密钥。',
      source: 'tree/main/packages/sdk',
    },
    {
      id: 'hono',
      category: 'app',
      name: 'Hono 4',
      description: en
        ? 'Meter a JSON API and inspect orders in the same browser session.'
        : '给纯 JSON 接口加上按次计费，在同一浏览器会话中查看订单。',
      keywords: 'Node.js API 服务端 支付宝 Alipay Creem',
      requirements: appSetup,
      command: 'cd example/hono && ' + cli + ' --route /api/rewrite',
      next: en
        ? 'Choose option 5 and accept the default pricing. Review example/hono-onepay/paid and run npm install and npm run dev there. Use 127.0.0.1:3196/onepay with same-origin POST requests.'
        : '选 5，回车使用默认定价。检查 example/hono-onepay/paid，在该目录依次执行 npm install 和 npm run dev。打开 127.0.0.1:3196/onepay，用同源请求测试接口。',
      source: 'tree/main/example/hono',
    },
    {
      id: 'flask',
      category: 'app',
      name: 'Flask + FastAPI',
      description: en
        ? 'Test both Python APIs locally, from an HTTP 402 response to a successful retry.'
        : '本地验证两个 Python 接口，从返回 402 到模拟付款和任务重试。',
      keywords: 'Python 支付宝 Alipay Creem',
      requirements: en
        ? 'Use the OnePay repository root with an active Python 3.12 virtual environment and Node.js 22.13+.'
        : '在 OnePay 源码根目录运行，先激活 Python 3.12 虚拟环境，需 Node.js 22.13+。',
      command:
        'python3 -m pip install ./packages/python -r packages/python/examples/requirements.txt &&\npython3 packages/python/examples/smoke.py',
      next: en
        ? 'Check the test output for 19 remaining credits. The script closes the local services and removes its temporary ledger.'
        : '查看终端输出，核对剩余 19 次。脚本会关闭临时服务并清理本次测试账本。',
      source: 'tree/main/packages/python/examples',
    },
    {
      id: 'python',
      category: 'tool',
      name: 'Python SDK',
      description: en
        ? 'Read balances, create simulated orders and verify webhook signatures in Python.'
        : '在 Python 服务中查余额、创建模拟订单并验证 Webhook 签名。',
      keywords: 'Python pip API webhook',
      requirements: en
        ? 'Activate a Python 3.9+ virtual environment with pip.'
        : '先激活 Python 3.9+ 虚拟环境，需 pip。',
      command: 'python3 -m pip install ' + release + 'onepay_dev-0.10.0-py3-none-any.whl',
      next: en
        ? 'Use from onepay import OnePay. Configure ONEPAY_CLOUD_URL and ONEPAY_CLOUD_KEY on the server with an op_test_ key.'
        : '用 from onepay import OnePay 导入。在服务端配置 ONEPAY_CLOUD_URL 和 ONEPAY_CLOUD_KEY，仅使用 op_test_ 项目测试密钥。',
      source: 'tree/main/packages/python',
    },
  ];
}

function ItemIcon({ item }: { item: Item }) {
  return (
    <span className={'market-icon market-' + item.category}>
      <SymbolIcon name={item.id} size={24} />
    </span>
  );
}

function Details({ item, en, close }: { item: Item; en: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const command = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState<'idle' | 'done' | 'manual'>('idle');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(item.command);
      setCopied('done');
    } catch {
      if (command.current) window.getSelection()?.selectAllChildren(command.current);
      setCopied('manual');
    }
  }
  return (
    <dialog className="market-details" ref={dialog} aria-labelledby="market-title" onClose={close}>
      <div className="market-row">
        <ItemIcon item={item} />
        <h2 id="market-title">{item.name}</h2>
        <button aria-label={en ? 'Close' : '关闭'} onClick={() => dialog.current?.close()}>
          <SymbolIcon name="close" />
        </button>
      </div>
      <p>{item.requirements}</p>
      <pre>
        <code ref={command}>{item.command}</code>
      </pre>
      <div className="market-row">
        <button className="mk-action" onClick={copy}>
          <SymbolIcon name={copied === 'done' ? 'check' : 'copy'} size={17} />
          {copied === 'done' ? (en ? 'Copied' : '已复制') : en ? 'Copy command' : '复制命令'}
        </button>
        <span role="status">
          {copied === 'manual'
            ? en
              ? 'Select and copy the command manually.'
              : '请选中命令手动复制。'
            : en
              ? 'Review before running locally.'
              : '请先检查命令，再在本机运行。'}
        </span>
      </div>
      <h3>{en ? 'Next step' : '下一步'}</h3>
      <p>{item.next}</p>
      <div className="market-links">
        <a href={github + '/' + item.source} rel="noreferrer" target="_blank">
          {en ? 'View on GitHub' : '查看源码'}
        </a>
        {item.id === 'cli' ? (
          <ProductLink href="/integrations">{en ? 'Setup guide (Chinese)' : '选择编程助手'}</ProductLink>
        ) : item.category === 'component' ? (
          <ProductLink href="/merchant#links">
            {en ? 'Payment links (sign in)' : '登录创建支付链接'}
          </ProductLink>
        ) : item.category === 'tool' ? (
          <ProductLink href="/developer">{en ? 'Setup wizard (Chinese)' : '打开接入向导'}</ProductLink>
        ) : (
          <ProductLink href={en ? '/en#checkout' : '/demo'}>
            {en ? 'Try checkout' : '体验模拟收银台'}
          </ProductLink>
        )}
      </div>
    </dialog>
  );
}

export default function Marketplace({ english: en = false }: { english?: boolean }) {
  const [category, setCategory] = useState<Category>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  useEffect(() => {
    const sync = () => setSelected(location.hash.slice(1));
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const items = catalog(en);
  const active = items.find((item) => item.id === selected);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = items.filter((item) => {
    const text = [item.name, item.description, item.keywords, ...categories[item.category]]
      .join(' ')
      .toLowerCase();
    return (
      (category === 'all' || item.category === category) && terms.every((word) => text.includes(word))
    );
  });
  return (
    <ProductPage english={en} current="marketplace">
      <div className="mk-sky">
        <div className="mk-wrap market-intro">
          <div>
            <span className="mk-eyebrow">
              <i />
              {en ? 'Simulated payments only' : '仅模拟支付，不会扣款'}
            </span>
            <h1>{en ? 'Developer marketplace' : '开发者应用市场'}</h1>
            <p>
              {en
                ? 'Choose your stack and copy a setup command to run locally.'
                : '选一个与你的项目匹配的示例或工具，复制接入命令，在本机试用。'}
            </p>
          </div>
          <label className="market-search">
            <SymbolIcon name="search" size={22} />
            <input
              type="search"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={en ? 'Search marketplace' : '搜索应用市场'}
              placeholder={en ? 'Search React, Python, MCP…' : '搜索 React、Python、MCP…'}
            />
          </label>
        </div>
      </div>
      <section className="mk-wrap market-catalog" aria-label={en ? 'Catalog' : '精选目录'}>
        <div className="market-filters">
          <div role="group" aria-label={en ? 'Filter by category' : '按分类筛选'}>
            {(Object.keys(categories) as Category[]).map((key) => (
              <button key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>
                {categories[key][en ? 1 : 0]}
              </button>
            ))}
          </div>
          <span role="status">
            {en
              ? matches.length + (matches.length === 1 ? ' result' : ' results')
              : '共 ' + matches.length + ' 项'}
          </span>
        </div>
        {matches.length === 0 ? (
          <div className="market-empty">
            <p>
              {en
                ? 'No matches. Try a different framework or category.'
                : '没有匹配项，试试其他框架或分类。'}
            </p>
            <button
              onClick={() => {
                setCategory('all');
                setQuery('');
              }}
            >
              {en ? 'Clear filters' : '清除筛选'}
            </button>
          </div>
        ) : (
          <div className="market-grid">
            {matches.map((item) => (
              <article key={item.id}>
                <div className="market-row">
                  <ItemIcon item={item} />
                  <span>{categories[item.category][en ? 1 : 0]}</span>
                </div>
                <h2>{item.name}</h2>
                <p>{item.description}</p>
                <a
                  href={'#' + item.id}
                  aria-haspopup="dialog"
                  aria-label={(en ? 'Set up ' : '接入 ') + item.name}
                >
                  {en ? 'View setup' : '查看接入步骤'} <SymbolIcon name="arrow" size={17} />
                </a>
              </article>
            ))}
          </div>
        )}
      </section>
      {active && (
        <Details
          key={active.id}
          en={en}
          item={active}
          close={() => {
            history.replaceState(history.state, '', location.pathname + location.search);
            setSelected('');
          }}
        />
      )}
    </ProductPage>
  );
}
