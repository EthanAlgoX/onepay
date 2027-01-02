'use client';

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { FREE_LIMIT, PLAN_PRICE, PRO_LIMIT, TERM_PRICE } from './tiers.mjs';

export const github = 'https://github.com/EthanAlgoX/onepay';
const englishGuide = github + '/blob/main/README.en.md';
const English = createContext(false);
const proPrice = 'US$' + (PLAN_PRICE / 100).toFixed(2);
const termPrice = 'US$' + (TERM_PRICE / 100).toFixed(2);

const paths = {
  prompt: 'M4 6l6 6-6 6m9 0h7',
  check: 'm4 12 5 5L20 6',
  shield: 'M12 2 3.5 5v6c0 5 3.5 8.5 8.5 11 5-2.5 8.5-6 8.5-11V5L12 2Zm-4 10 3 3 5-6',
  layers: 'm2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  pulse: 'M2 13h5l3-9 4 16 3-9h5',
  invite: 'M12 8a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM1 20a6.5 6.5 0 0 1 13 0m1-10h7m-3.5-3.5v7',
  play: 'M8 5 19 12 8 19Z',
  redo: 'M3 4v6h6M3.5 10a8.5 8.5 0 1 1 .8 6.4',
  down: 'm6 9 6 6 6-6',
  menu: 'M3 6h18M3 12h18M3 18h18',
  close: 'm5 5 14 14M5 19 19 5',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c5 4 5 14 0 18-5-4-5-14 0-18Z',
};

function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      stroke="currentColor"
      fill="none"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

// Keep links to every page in the static export on the same origin.
// The full Worker leaves links relative to the current origin.
export const AppOrigin = createContext('');
export function ProductLink({ href, ...props }: ComponentProps<'a'> & { href: string }) {
  const origin = useContext(AppOrigin);
  const url =
    !origin || href === '/'
      ? href
      : /^\/(pricing|marketplace|start|integrations|en(?:\/(?:pricing|marketplace|start))?)(#|$)/.test(
            href,
          )
        ? href.replace(/^\/[^#]+/, '$&/')
        : origin + href;
  return <a {...props} href={url} />;
}

function Logo() {
  return (
    <ProductLink className="mk-logo" href={useContext(English) ? '/en' : '/'}>
      <img src="/favicon.svg" width="34" height="34" alt="" />
      OnePay
    </ProductLink>
  );
}

export function Header({
  current,
}: {
  current: 'home' | 'pricing' | 'marketplace' | 'start' | 'integrations' | 'docs';
}) {
  const [open, setOpen] = useState(false);
  const en = useContext(English);
  const slug =
    current === 'pricing' || current === 'marketplace' || current === 'start' ? '/' + current : '';
  const alternate = en ? slug || '/' : '/en' + slug;
  return (
    <header
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false);
      }}
    >
      <div className="mk-wrap mk-bar">
        <Logo />
        <button
          id="mk-menu"
          aria-expanded={open}
          aria-controls="mk-nav"
          aria-label={en ? (open ? 'Close menu' : 'Open menu') : open ? '关闭导航' : '打开导航'}
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? 'close' : 'menu'} size={22} />
        </button>
        <nav id="mk-nav" aria-label={en ? 'Product navigation' : '产品导航'} data-open={open}>
          <ProductLink href={en ? '/en#checkout' : '/demo'} onClick={() => setOpen(false)}>
            {en ? 'Demo' : '产品演示'}
          </ProductLink>
          <ProductLink
            href={en ? '/en/pricing' : '/pricing'}
            aria-current={current === 'pricing' ? 'page' : undefined}
          >
            {en ? 'Pricing' : '定价'}
          </ProductLink>
          <ProductLink
            href={en ? '/en/marketplace' : '/marketplace'}
            aria-current={current === 'marketplace' ? 'page' : undefined}
          >
            {en ? 'Marketplace' : '应用市场'}
          </ProductLink>
          <ProductLink
            href="/integrations"
            aria-current={current === 'integrations' ? 'page' : undefined}
          >
            {en ? 'AI tools' : 'AI 工具'}
          </ProductLink>
          {en ? (
            <a href={englishGuide} rel="noreferrer" target="_blank">
              Guide
            </a>
          ) : (
            <ProductLink href="/docs" aria-current={current === 'docs' ? 'page' : undefined}>
              开发文档
            </ProductLink>
          )}
          <ProductLink href="/referrals">{en ? 'Referrals' : '邀请返佣'}</ProductLink>
          <a href={github} rel="noreferrer" target="_blank">
            GitHub
          </a>
        </nav>
        <div className="mk-sign">
          {(current === 'home' ||
            current === 'pricing' ||
            current === 'marketplace' ||
            current === 'start') && (
            <ProductLink
              className="mk-lang"
              lang={en ? 'zh-CN' : 'en'}
              hrefLang={en ? 'zh-CN' : 'en'}
              href={alternate}
              aria-label={en ? '简体中文' : 'English'}
            >
              <Icon name="globe" size={16} />
              {en ? (
                '中文'
              ) : (
                <>
                  <span>English</span>
                  <span>EN</span>
                </>
              )}
            </ProductLink>
          )}
          <ProductLink href="/login">{en ? 'Log in' : '登录'}</ProductLink>
          <ProductLink href="/signup" className="mk-action">
            {en ? 'Sign up' : '免费注册'}
          </ProductLink>
        </div>
      </div>
    </header>
  );
}

const methods = [
  { name: '支付宝', label: 'Alipay', icon: '支', price: '¥19.90' },
  { name: '微信支付', label: 'WeChat Pay', icon: '微', price: '¥19.90' },
  { name: 'Creem', label: 'Creem', icon: 'C', price: '$4.99' },
  { name: 'Stripe', label: 'Stripe', icon: 'S', price: '$4.99' },
];

// Local interactive illustration. No checkout token, requests or storage.
function Preview() {
  const en = useContext(English);
  const [active, setActive] = useState(0);
  const [paid, setPaid] = useState(false);
  const method = methods[active];
  return (
    <section
      id="checkout"
      tabIndex={-1}
      className="mk-preview"
      aria-label={en ? 'Checkout demo' : '一句话收费示例'}
    >
      <svg viewBox="0 0 550 452" aria-hidden="true" className="mk-lines" fill="none">
        <path
          d="M414 59h57q26 0 26 26v130M50 285h-5q-26 0-26-26v-30q0-26 26-26h140M510 351h3q23 0 23-23V148q0-22-22-22h-18"
          stroke="#a399eb"
          strokeWidth="1.4"
          strokeDasharray="5 5"
        />
        <path
          d="M496 42c0 16 6 22 22 22-16 0-22 6-22 22 0-16-6-22-22-22 16 0 22-6 22-22ZM41 343c0 11 4 15 15 15-11 0-15 4-15 15 0-11-4-15-15-15 11 0 15-4 15-15Z"
          fill="#8878ff"
        />
        <circle cx="19" cy="246" r="6" fill="#fff" stroke="#9b8aff" strokeWidth="3" />
      </svg>
      <div className="mk-command">
        <div>
          <Icon name="prompt" /> {en ? 'Pricing prompt' : '给 AI 的指令'}
        </div>
        <p>
          {en
            ? 'Offer one free rewrite. Sell 20 more for ¥19.90 via Alipay or WeChat Pay, or $4.99 via Creem or Stripe.'
            : '每人免费 1 次，每包 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 和 Stripe 4.99 美元。'}
        </p>
      </div>
      <div className="mk-checkout">
        <div className="mk-receipt-head">
          <strong>{en ? 'CopyLab' : '文案精简工具'}</strong>
          <span>
            <i /> {en ? 'Test checkout' : '模拟收银台'}
          </span>
        </div>
        <div aria-live="polite">
          {paid ? (
            <div className="mk-confirm">
              <span>
                <Icon name="check" size={24} />
              </span>
              <b>{en ? 'Test payment complete' : '模拟支付成功'}</b>
              <p>
                {en ? method.label : method.name} · {method.price}
              </p>
              <p>
                {en ? 'Rewrite complete. 19 of 20 credits left.' : '文案已精简，20 次使用包还剩 19 次。'}
              </p>
            </div>
          ) : (
            <>
              <div className="mk-amount">
                <strong>{method.price}</strong>
                <span>{en ? ' / 20 credits' : ' / 20 次'}</span>
              </div>
              <p>
                {en
                  ? 'Trial used. Add credits to finish your rewrite.'
                  : '免费次数已用完，购买后继续当前任务。'}
              </p>
              <div
                className="mk-methods"
                role="group"
                aria-label={en ? 'Test payment method' : '模拟支付渠道'}
              >
                {methods.map(({ name, label, icon }, i) => (
                  <button key={name} aria-pressed={active === i} onClick={() => setActive(i)}>
                    <i aria-hidden="true">{en ? label[0] : icon}</i>
                    {en ? label : name}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button className="mk-action" onClick={() => setPaid(!paid)}>
          {paid
            ? en
              ? 'Try again'
              : '重新体验'
            : (en ? 'Simulate payment ' : '模拟支付 ') + method.price}{' '}
          {paid && <Icon name="redo" />}
        </button>
      </div>
    </section>
  );
}

function Landing() {
  const en = useContext(English);
  return (
    <>
      <div className="mk-sky">
        <div className="mk-wrap mk-hero">
          <section>
            <div className="mk-eyebrow">
              <i /> {en ? 'Open source · For AI developers' : '开源 · AI 应用收费工具'}
            </div>
            <h1>
              {en ? 'AI app billing ' : '一句话，给 AI 应用'}
              <wbr />
              <em>
                {en ? 'in one prompt' : '接入收费'}
                <svg viewBox="0 0 286 18" fill="none" aria-hidden="true">
                  <path
                    d="M3 14C62 5 183 -2 280 9"
                    stroke="#b7a8ff"
                    strokeWidth="6"
                    strokeLinecap="round"
                  />
                  <path d="M175 9Q245 6 268 13" stroke="#907aff" strokeWidth="3" strokeLinecap="round" />
                </svg>
              </em>
            </h1>
            <p>
              {en
                ? 'Describe your free trial and pricing. Your AI assistant adds a paywall so users can buy credits or a monthly plan and pick up where they left off.'
                : '告诉 AI 免费次数和售价，给现有项目加上付费墙。用户购买次数包或月订阅后，就能继续刚才的任务。'}
            </p>
            <div className="mk-buttons">
              <ProductLink className="mk-action" href={en ? '/en/start' : '/start'}>
                <Icon name="prompt" />
                {en ? 'Get started' : '生成接入命令'}
              </ProductLink>
              <ProductLink className="mk-action mk-light" href={en ? '/en#checkout' : '/demo'}>
                <Icon name="play" /> {en ? 'Try checkout' : '体验模拟收银台'}
              </ProductLink>
            </div>
            <div className="mk-safe">
              <Icon name="shield" size={16} />{' '}
              {en
                ? 'No login or card required. No real charges.'
                : '演示免登录，无需银行卡，不会真实扣款'}
            </div>
          </section>
          <Preview />
        </div>
      </div>
      <section className="mk-tools">
        <div className="mk-wrap">
          <h2>{en ? 'Works with' : '在熟悉的工具里接入'}</h2>
          <div>
            <ProductLink href="/integrations#cursor">Cursor</ProductLink>
            <ProductLink href="/integrations#claude">Claude Code</ProductLink>
            <ProductLink href="/integrations#codex">Codex CLI</ProductLink>
            <ProductLink href="/integrations#gemini">Gemini CLI</ProductLink>
            <ProductLink href="/developer">VS Code</ProductLink>
          </div>
          <ProductLink href="/integrations">{en ? 'All tools' : '全部工具'}</ProductLink>
        </div>
      </section>
      <section className="mk-wrap mk-guide">
        <h2>{en ? 'From pricing prompt to first test order' : '从一句报价到第一笔模拟订单'}</h2>
        <div>
          <article>
            <span>
              <Icon name="prompt" size={23} />
            </span>
            <h3>{en ? 'Set your prices' : '写下定价规则'}</h3>
            <p>
              {en
                ? 'Choose a trial and credits per pack or month. Set prices in CNY for Alipay and WeChat Pay, and in USD for Creem and Stripe.'
                : '选择免费次数、每包或每月的用量。国内用支付宝或微信支付，海外用 Creem 或 Stripe，人民币和美元分别定价。'}
            </p>
            <ProductLink href={en ? '/en/pricing#estimate' : '/demo'}>
              {en ? 'Estimate fees' : '试写一条报价'}
            </ProductLink>
          </article>
          <article>
            <span>
              <Icon name="layers" size={23} />
            </span>
            <h3>{en ? 'Connect your app' : '接入已有项目'}</h3>
            <p>
              {en
                ? 'Generate a separate copy of a Next.js, Express or Hono app with billing built in. You can also use the Node.js or Python SDK.'
                : '让 AI 先检查 Next.js、Express 或 Hono 项目，再生成带付费墙的独立副本。其他后端也能通过 SDK 接入。'}
            </p>
            {en ? (
              <a href={englishGuide + '#quick-start'} rel="noreferrer" target="_blank">
                Read the quick start
              </a>
            ) : (
              <ProductLink href="/developer">打开接入向导</ProductLink>
            )}
          </article>
          <article>
            <span>
              <Icon name="pulse" size={23} />
            </span>
            <h3>{en ? 'Verify a purchase' : '核对订单和用量'}</h3>
            <p>
              {en
                ? 'Check that a test order resumes a task and a refund removes unused credits. Review sales and fees for each project.'
                : '在工作台模拟付款，检查任务能否继续、退款后剩余次数是否收回。按项目查看成交额与佣金。'}
            </p>
            <ProductLink href="/merchant">
              {en ? 'Open the console (Chinese)' : '进入商户工作台'}
            </ProductLink>
          </article>
        </div>
      </section>
    </>
  );
}

const benefits = (fee: string) => [
  ['项目上限', FREE_LIMIT + ' 个', PRO_LIMIT + ' 个'],
  ['支付宝、微信支付、Creem、Stripe', '模拟', '模拟'],
  ['次数包与月订阅', '支持', '支持'],
  ['SDK 和 MCP 接入', '支持', '支持'],
  ['经营分析与 CSV 导出', '支持', '支持'],
  ['新项目默认模拟费率', fee, fee],
];

const englishBenefits = (fee: string) => [
  ['Project limit', String(FREE_LIMIT), String(PRO_LIMIT)],
  ['Alipay, WeChat Pay, Creem, Stripe', 'Test', 'Test'],
  ['Credit packs and monthly plans', 'Yes', 'Yes'],
  ['SDK and MCP support', 'Yes', 'Yes'],
  ['Analytics and CSV export', 'Yes', 'Yes'],
  ['Default fee for new projects', fee, fee],
];

function Plan({ pro = false }: { pro?: boolean }) {
  const en = useContext(English);
  const limit = pro ? PRO_LIMIT : FREE_LIMIT;
  return (
    <article className={pro ? 'mk-pro' : ''}>
      <h2>{pro ? 'Pro' : 'Free'}</h2>
      <p>
        {en
          ? pro
            ? 'Test more apps in one account'
            : 'Start with your first project'
          : pro
            ? '给需要更多独立项目的开发者'
            : '从第一个模拟项目开始'}
      </p>
      <div>
        <b>{pro ? proPrice : 'US$0'}</b>{' '}
        {en ? (pro ? 'One-time test' : 'Free to use') : pro ? '一次性模拟支付' : '免费使用'}
      </div>
      {pro && (
        <p className="mk-term">
          {en
            ? 'Or ' + termPrice + ' for 30 days. Renew manually after expiry.'
            : '也可选 ' + termPrice + ' / 30 天，到期后手动续期。'}
        </p>
      )}
      <ul>
        <li>
          <Icon name="check" />{' '}
          {en ? 'Up to ' + limit + ' test projects' : '最多 ' + limit + ' 个测试项目'}
        </li>
        <li>
          <Icon name="check" /> {en ? '4 test methods, SDKs and MCP' : '四种模拟支付渠道、SDK 和 MCP'}
        </li>
        <li>
          <Icon name="check" />{' '}
          {en
            ? pro
              ? 'Test refunds, no auto-renewal'
              : 'No card required'
            : pro
              ? '支持模拟退款，无自动续费'
              : '无需银行卡，随时模拟升级'}
        </li>
      </ul>
      <ProductLink href={pro ? '/plans' : '/signup'} className={'mk-action' + (pro ? '' : ' mk-light')}>
        {en
          ? pro
            ? 'Try a Pro upgrade'
            : 'Create a free account'
          : pro
            ? '模拟升级 Pro'
            : '免费创建账号'}
      </ProductLink>
    </article>
  );
}

// Parse a bounded decimal into minor units without floating-point rounding.
function minor(text: string) {
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, part = ''] = text.split('.');
  return Number(whole) * 100 + Number(part.padEnd(2, '0'));
}

function Calculator({ feeBps }: { feeBps: number }) {
  const en = useContext(English);
  const [usd, setUsd] = useState(false);
  const [prices, setPrices] = useState({ CNY: '19.90', USD: '4.99' });
  const [count, setCount] = useState('100');
  const [rate, setRate] = useState((feeBps / 100).toFixed(2));
  const currency = usd ? 'USD' : 'CNY';
  const symbol = usd ? '$' : '¥';
  const price = minor(prices[currency]);
  const n = /^\d{1,6}$/.test(count) ? Number(count) : 0;
  const bps = minor(rate);
  const invalidPrice = price === null || price < 1;
  const invalidCount = n < 1 || n > 100000;
  const invalidRate = bps === null || bps > 1000;
  const gross = (price ?? 0) * n;
  const fee = Math.floor(((price ?? 0) * (bps ?? 0) + 5000) / 10000) * n;
  const error = invalidPrice
    ? en
      ? 'Enter a price from 0.01 to 999,999.99 with up to two decimal places.'
      : '单价范围为 0.01 至 999999.99，最多两位小数。'
    : invalidCount
      ? en
        ? 'Enter a whole number of orders from 1 to 100,000.'
        : '订单数量须为 1 至 100000 的整数。'
      : invalidRate
        ? en
          ? 'Enter a rate from 0% to 10% with up to two decimal places.'
          : '费率范围为 0 至 10%，最多两位小数。'
        : '';
  const money = (value: number) =>
    error
      ? '—'
      : symbol +
        (value / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <section id="estimate" className="mk-calc" aria-labelledby="mk-estimate">
      <div className="mk-calc-head">
        <h2 id="mk-estimate">{en ? 'Fee estimator' : '模拟服务费试算'}</h2>
        <div role="group" aria-label={en ? 'Currency' : '试算币种'}>
          <button aria-pressed={!usd} onClick={() => setUsd(false)}>
            {en ? 'CNY' : '人民币'}
          </button>
          <button aria-pressed={usd} onClick={() => setUsd(true)}>
            {en ? 'USD' : '美元'}
          </button>
        </div>
      </div>
      <p>
        {en
          ? `New projects start at ${feeBps / 100}%. Operators can set project rates from 0% to 10%. Each order keeps the rate in effect when it was created.`
          : `新项目默认费率为 ${feeBps / 100}%，运营员可在 0% 到 10% 之间按项目调整。原订单保留下单时的费率。`}
      </p>
      <div className="mk-inputs">
        <label>
          {en ? 'Unit price' : '订单单价'}
          <input
            inputMode="decimal"
            value={prices[currency]}
            aria-invalid={invalidPrice}
            onChange={(e) => setPrices({ ...prices, [currency]: e.target.value })}
          />
        </label>
        <label>
          {en ? 'Orders' : '订单数量'}
          <input
            inputMode="numeric"
            value={count}
            aria-invalid={invalidCount}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
        <label>
          {en ? 'Fee rate (%)' : '服务费率（%）'}
          <input
            inputMode="decimal"
            value={rate}
            aria-invalid={invalidRate}
            onChange={(e) => setRate(e.target.value)}
          />
        </label>
      </div>
      {error && (
        <p className="mk-error" role="alert">
          {error}
        </p>
      )}
      <dl aria-live="polite">
        <div>
          <dt>{en ? 'Gross sales' : '模拟成交额'}</dt>
          <dd>{money(gross)}</dd>
        </div>
        <div>
          <dt>{en ? 'Service fees' : '模拟服务费'}</dt>
          <dd>{money(fee)}</dd>
        </div>
        <div>
          <dt>{en ? 'Estimated net' : '预计净额'}</dt>
          <dd data-testid="estimated-net">{money(gross - fee)}</dd>
        </div>
      </dl>
      <p>
        {en ? (
          'We round each order’s fee to the nearest ' +
          (usd ? 'cent' : 'fen') +
          ' before adding them up. This estimate assumes every order was paid with no refunds and leaves your project settings unchanged.'
        ) : (
          <>
            按单笔四舍五入到{usd ? '美分' : '分'}后合计。假设每笔均已支付且未退款。试算不会修改项目费率。
          </>
        )}
      </p>
    </section>
  );
}

function Pricing({ feeBps }: { feeBps: number }) {
  const en = useContext(English);
  const [compare, setCompare] = useState(false);
  return (
    <div className="mk-price">
      <div className="mk-wrap">
        <h1>{en ? 'Choose your project limit' : '按项目数量选套餐'}</h1>
        <p>
          {en
            ? 'Try the full billing flow on either plan. Every payment is simulated. No real charges.'
            : '两种套餐都能完整测试收费流程。所有交易均为模拟，不会真实扣款。'}
        </p>
        <div className="mk-plans">
          <Plan />
          <Plan pro />
        </div>
        <div className="mk-options">
          <button aria-controls="mk-table" aria-expanded={compare} onClick={() => setCompare(!compare)}>
            {en ? 'Compare plans' : '比较权益'} <Icon name="down" size={16} />
          </button>
          <a href="#estimate">{en ? 'Estimate fees' : '试算服务费'}</a>
        </div>
        <table id="mk-table" hidden={!compare}>
          <thead>
            <tr>
              <th scope="col">{en ? 'Feature' : '套餐权益'}</th>
              <th scope="col">Free</th>
              <th scope="col">Pro</th>
            </tr>
          </thead>
          <tbody>
            {(en ? englishBenefits : benefits)((feeBps / 100).toFixed(2) + '%').map(
              ([key, free, pro]) => (
                <tr key={key}>
                  <th scope="row">{key}</th>
                  <td>{free}</td>
                  <td>{pro}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        <Calculator feeBps={feeBps} />
        <section className="mk-faq">
          <h2>{en ? 'Frequently asked questions' : '常见问题'}</h2>
          <details>
            <summary>{en ? 'How do the two Pro options work?' : '两种 Pro 方案有什么区别？'}</summary>
            <p>
              {en
                ? 'The ' +
                  proPrice +
                  ' one-time test has no expiry. The ' +
                  termPrice +
                  ' test lasts 30 days and never renews automatically. When it expires, your account returns to Free. Existing projects keep working. You can purchase Pro again then.'
                : proPrice +
                  ' 一次性模拟支付的 Pro 没有到期日。' +
                  termPrice +
                  ' 方案有效期为 30 天，不会自动扣费。到期后账号恢复 Free，已有项目仍可使用，届时可再次模拟开通 Pro。'}
            </p>
          </details>
          <details>
            <summary>
              {en ? 'Does Pro change what my customers pay?' : '升级 Pro 会改变客户的收费方式吗？'}
            </summary>
            <p>
              {en
                ? 'No. Pro only raises your project limit. Credit packs, subscriptions, existing orders and project rates stay the same.'
                : '不会。开发者套餐只影响当前账号的项目上限。客户购买的次数包和月订阅、已有订单及项目费率都保持不变。'}
            </p>
          </details>
          <details>
            <summary>
              {en
                ? 'What if a Pro refund puts me above the Free limit?'
                : '模拟退款后，超过免费上限的项目怎么办？'}
            </summary>
            <p>
              {en ? (
                <>
                  After a simulated refund in <ProductLink href="/plans">Developer plans</ProductLink>,
                  your account returns to Free. Existing projects keep working. If you have {FREE_LIMIT}{' '}
                  or more, upgrade again before adding another.
                </>
              ) : (
                <>
                  在<ProductLink href="/plans">开发者套餐</ProductLink>里完成模拟退款后，账号恢复
                  Free。已有项目都能继续使用。达到或超过 {FREE_LIMIT} 个项目时，需重新升级才能新建项目。
                </>
              )}
            </p>
          </details>
          <details>
            <summary>{en ? 'Will customers be charged?' : '客户付款后会真的扣款吗？'}</summary>
            <p>
              {en
                ? 'No. The public beta never collects or transfers funds. Never use a simulated order to deliver goods or paid services.'
                : '这个公网测试站不会扣款、代收或转账。模拟订单只用于验证流程，请勿据此交付真实商品或有成本的服务。'}
            </p>
          </details>
        </section>
      </div>
    </div>
  );
}

function Invitation({ rate }: { rate: number }) {
  const reward = 'US$' + (Math.round((PLAN_PRICE * rate) / 10000) / 100).toFixed(2);
  const en = useContext(English);
  return (
    <section className="mk-wrap mk-invite">
      <span>
        <Icon name="invite" size={31} />
      </span>
      <div>
        <h2>
          {en ? (
            `Test a ${rate / 100}% referral reward`
          ) : (
            <>
              邀请开发者，<span>体验 {rate / 100}% 模拟返佣</span>
            </>
          )}
        </h2>
        <p>
          {en
            ? `Earn ${reward} in test credit when a friend signs up by email through your link and first tries the one-time Pro option. The 30-day option is excluded. Refunds reverse the credit. No cash value.`
            : `好友通过你的链接用邮箱注册，首次模拟购买一次性 Pro 后，你将获得 ${reward} 模拟返佣。30 天方案不计佣。退款即撤销，不重复计佣，不可提现。`}
        </p>
      </div>
      <ProductLink className="mk-action" href="/referrals">
        {en ? 'Get referral link' : '获取邀请链接'}
      </ProductLink>
    </section>
  );
}

export default function Marketing({
  rates = { feeBps: 100, referralBps: 2000 },
  pricing = false,
  english = false,
}: {
  pricing?: boolean;
  rates?: { feeBps: number; referralBps: number };
  english?: boolean;
}) {
  return (
    <ProductPage english={english} current={pricing ? 'pricing' : 'home'}>
      {pricing ? <Pricing feeBps={rates.feeBps} /> : <Landing />}
      <Invitation rate={rates.referralBps} />
    </ProductPage>
  );
}

export function ProductPage({
  english,
  current,
  children,
}: {
  english: boolean;
  current: 'home' | 'pricing' | 'marketplace' | 'start';
  children: ReactNode;
}) {
  useEffect(() => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = english ? 'en' : 'zh-CN';
    return () => {
      document.documentElement.lang = previous;
    };
  }, [english]);
  return (
    <English.Provider value={english}>
      <div className="mk" lang={english ? 'en' : 'zh-CN'}>
        <Header current={current} />
        <main>{children}</main>
        <footer className="mk-wrap">
          <Logo />
          <div>
            <ProductLink href={english ? '/en#checkout' : '/demo'}>
              {english ? 'Demo' : '模拟收银台'}
            </ProductLink>
            <ProductLink href={english ? '/en/pricing' : '/pricing'}>
              {english ? 'Pricing' : '公开定价'}
            </ProductLink>
            <ProductLink href={english ? '/en/start' : '/start'}>
              {english ? 'Quick start' : '一句话接入'}
            </ProductLink>
            <ProductLink href="/developer">{english ? 'Setup wizard' : '接入向导'}</ProductLink>
            <ProductLink href="/deploy">{english ? 'Self-host' : '自助部署'}</ProductLink>
            <ProductLink href="/merchant">{english ? 'Merchant console' : '商户工作台'}</ProductLink>
            <ProductLink href="/plans">{english ? 'Plans' : '开发者套餐'}</ProductLink>
            <ProductLink href="/ops">{english ? 'Operations' : '运营后台'}</ProductLink>
            <a href={github} rel="noreferrer" target="_blank">
              {english ? 'Source code' : '开源代码'}
            </a>
          </div>
        </footer>
      </div>
    </English.Provider>
  );
}
