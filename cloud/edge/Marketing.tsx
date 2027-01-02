'use client';

import { createContext, useContext, useState, type ComponentProps } from 'react';
import { FREE_LIMIT, PLAN_PRICE, PRO_LIMIT } from './tiers.mjs';

const github = 'https://github.com/EthanAlgoX/onepay';
const proPrice = 'US$' + (PLAN_PRICE / 100).toFixed(2);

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

// In a static export only these three pages can be served locally.
// The full Worker leaves links relative to the current origin.
export const AppOrigin = createContext('');
export function ProductLink({ href, ...props }: ComponentProps<'a'> & { href: string }) {
  const origin = useContext(AppOrigin);
  const url =
    !origin || href === '/'
      ? href
      : /^\/(pricing|integrations)(#|$)/.test(href)
        ? href.replace(/^\/[^#]+/, '$&/')
        : origin + href;
  return <a {...props} href={url} />;
}

function Logo() {
  return (
    <ProductLink className="mk-logo" href="/">
      <img src="/favicon.svg" width="34" height="34" alt="" />
      OnePay
    </ProductLink>
  );
}

export function Header({ current }: { current: 'home' | 'pricing' | 'integrations' | 'docs' }) {
  const [open, setOpen] = useState(false);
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
          aria-label={open ? '关闭导航' : '打开导航'}
          onClick={() => setOpen(!open)}
        >
          <Icon name={open ? 'close' : 'menu'} size={22} />
        </button>
        <nav id="mk-nav" aria-label="产品导航" data-open={open}>
          <ProductLink href="/demo">产品演示</ProductLink>
          <ProductLink href="/pricing" aria-current={current === 'pricing' ? 'page' : undefined}>
            定价
          </ProductLink>
          <ProductLink
            href="/integrations"
            aria-current={current === 'integrations' ? 'page' : undefined}
          >
            AI 工具
          </ProductLink>
          <ProductLink href="/docs" aria-current={current === 'docs' ? 'page' : undefined}>
            开发文档
          </ProductLink>
          <ProductLink href="/referrals">邀请返佣</ProductLink>
          <a href={github} rel="noreferrer" target="_blank">
            GitHub
          </a>
        </nav>
        <div className="mk-sign">
          <ProductLink href="/login">登录</ProductLink>
          <ProductLink href="/signup" className="mk-action">
            免费注册
          </ProductLink>
        </div>
      </div>
    </header>
  );
}

const methods = [
  { name: '支付宝', icon: '支', price: '¥19.90' },
  { name: '微信支付', icon: '微', price: '¥19.90' },
  { name: 'Creem', icon: 'C', price: '$4.99' },
];

// Local interactive illustration. No checkout token, requests or storage.
function Preview() {
  const [active, setActive] = useState(0);
  const [paid, setPaid] = useState(false);
  const method = methods[active];
  return (
    <section className="mk-preview" aria-label="一句话收费示例">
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
          <Icon name="prompt" /> 给 AI 的指令
        </div>
        <p>每人免费 1 次，每包 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。</p>
      </div>
      <div className="mk-checkout">
        <div className="mk-receipt-head">
          <strong>文案精简工具</strong>
          <span>
            <i /> 模拟收银台
          </span>
        </div>
        <div aria-live="polite">
          {paid ? (
            <div className="mk-confirm">
              <span>
                <Icon name="check" size={24} />
              </span>
              <b>模拟支付成功</b>
              <p>
                {method.name} · {method.price}
              </p>
              <p>文案已精简，20 次使用包还剩 19 次。</p>
            </div>
          ) : (
            <>
              <div className="mk-amount">
                <strong>{method.price}</strong>
                <span> / 20 次</span>
              </div>
              <p>免费次数已用完，购买后继续当前任务。</p>
              <div className="mk-methods" role="group" aria-label="模拟支付渠道">
                {methods.map(({ name, icon }, i) => (
                  <button key={name} aria-pressed={active === i} onClick={() => setActive(i)}>
                    <i aria-hidden="true">{icon}</i>
                    {name}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button className="mk-action" onClick={() => setPaid(!paid)}>
          {paid ? '重新体验' : '模拟支付 ' + method.price} {paid && <Icon name="redo" />}
        </button>
      </div>
    </section>
  );
}

function Landing() {
  return (
    <>
      <div className="mk-sky">
        <div className="mk-wrap mk-hero">
          <section>
            <div className="mk-eyebrow">
              <i /> 开源 · AI 应用收费工具
            </div>
            <h1>
              一句话，给 AI 应用
              <wbr />
              <em>
                接入收费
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
              告诉 AI
              免费次数和售价，给现有项目加上付费墙。用户购买次数包或月订阅后，就能继续刚才的任务。
            </p>
            <div className="mk-buttons">
              <ProductLink className="mk-action" href="/demo">
                <Icon name="play" /> 体验模拟收银台
              </ProductLink>
              <ProductLink className="mk-action mk-light" href="/pricing">
                查看定价
              </ProductLink>
            </div>
            <div className="mk-safe">
              <Icon name="shield" size={16} /> 演示免登录，无需银行卡，不会真实扣款
            </div>
          </section>
          <Preview />
        </div>
      </div>
      <section className="mk-tools">
        <div className="mk-wrap">
          <h2>在熟悉的工具里接入</h2>
          <div>
            <ProductLink href="/integrations#cursor">Cursor</ProductLink>
            <ProductLink href="/integrations#claude">Claude Code</ProductLink>
            <ProductLink href="/integrations#codex">Codex CLI</ProductLink>
            <ProductLink href="/integrations#gemini">Gemini CLI</ProductLink>
            <ProductLink href="/developer">VS Code</ProductLink>
          </div>
          <ProductLink href="/integrations">全部工具</ProductLink>
        </div>
      </section>
      <section className="mk-wrap mk-guide">
        <h2>从一句报价到第一笔模拟订单</h2>
        <div>
          <article>
            <span>
              <Icon name="prompt" size={23} />
            </span>
            <h3>写下定价规则</h3>
            <p>
              选择免费次数、每包或每月的用量。国内用支付宝或微信支付，海外用
              Creem，人民币和美元分别定价。
            </p>
            <ProductLink href="/demo">试写一条报价</ProductLink>
          </article>
          <article>
            <span>
              <Icon name="layers" size={23} />
            </span>
            <h3>接入已有项目</h3>
            <p>让 AI 先检查 Next.js 项目，再生成带付费墙的独立副本。其他后端也能通过 SDK 接入。</p>
            <ProductLink href="/developer">打开接入向导</ProductLink>
          </article>
          <article>
            <span>
              <Icon name="pulse" size={23} />
            </span>
            <h3>核对订单和用量</h3>
            <p>在工作台模拟付款，检查任务能否继续、退款后剩余次数是否收回。按项目查看成交额与佣金。</p>
            <ProductLink href="/merchant">进入商户工作台</ProductLink>
          </article>
        </div>
      </section>
    </>
  );
}

const benefits = [
  ['项目上限', FREE_LIMIT + ' 个', PRO_LIMIT + ' 个'],
  ['支付宝、微信支付、Creem', '模拟', '模拟'],
  ['次数包与月订阅', '支持', '支持'],
  ['SDK 和 MCP 接入', '支持', '支持'],
  ['经营分析与 CSV 导出', '支持', '支持'],
  ['新项目默认模拟费率', '1.00%', '1.00%'],
];

function Plan({ pro = false }: { pro?: boolean }) {
  return (
    <article className={pro ? 'mk-pro' : ''}>
      <h2>{pro ? 'Pro' : 'Free'}</h2>
      <p>{pro ? '给需要更多独立项目的开发者' : '从第一个模拟项目开始'}</p>
      <div>
        <b>{pro ? proPrice : 'US$0'}</b> {pro ? '一次性模拟支付' : '免费使用'}
      </div>
      <ul>
        <li>
          <Icon name="check" /> 最多 {pro ? PRO_LIMIT : FREE_LIMIT} 个测试项目
        </li>
        <li>
          <Icon name="check" /> 三种模拟支付渠道、SDK 和 MCP
        </li>
        <li>
          <Icon name="check" /> {pro ? '支持模拟退款，无自动续费' : '无需银行卡，随时模拟升级'}
        </li>
      </ul>
      <ProductLink href={pro ? '/plans' : '/signup'} className={'mk-action' + (pro ? '' : ' mk-light')}>
        {pro ? '模拟升级 Pro' : '免费创建账号'}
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

function Calculator() {
  const [usd, setUsd] = useState(false);
  const [prices, setPrices] = useState({ CNY: '19.90', USD: '4.99' });
  const [count, setCount] = useState('100');
  const [rate, setRate] = useState('1.00');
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
    ? '单价范围为 0.01 至 999999.99，最多两位小数。'
    : invalidCount
      ? '订单数量须为 1 至 100000 的整数。'
      : invalidRate
        ? '费率范围为 0 至 10%，最多两位小数。'
        : '';
  const money = (value: number) =>
    error
      ? '—'
      : symbol +
        (value / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <section id="estimate" className="mk-calc" aria-labelledby="mk-estimate">
      <div className="mk-calc-head">
        <h2 id="mk-estimate">模拟服务费试算</h2>
        <div role="group" aria-label="试算币种">
          <button aria-pressed={!usd} onClick={() => setUsd(false)}>
            人民币
          </button>
          <button aria-pressed={usd} onClick={() => setUsd(true)}>
            美元
          </button>
        </div>
      </div>
      <p>新项目默认费率为 1%，运营员可在 0% 到 10% 之间按项目调整。原订单保留下单时的费率。</p>
      <div className="mk-inputs">
        <label>
          订单单价
          <input
            inputMode="decimal"
            value={prices[currency]}
            aria-invalid={invalidPrice}
            onChange={(e) => setPrices({ ...prices, [currency]: e.target.value })}
          />
        </label>
        <label>
          订单数量
          <input
            inputMode="numeric"
            value={count}
            aria-invalid={invalidCount}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
        <label>
          服务费率（%）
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
          <dt>模拟成交额</dt>
          <dd>{money(gross)}</dd>
        </div>
        <div>
          <dt>模拟服务费</dt>
          <dd>{money(fee)}</dd>
        </div>
        <div>
          <dt>预计净额</dt>
          <dd data-testid="estimated-net">{money(gross - fee)}</dd>
        </div>
      </dl>
      <p>
        按单笔四舍五入到{usd ? '美分' : '分'}后合计。假设每笔均已支付且未退款。试算不会修改项目费率。
      </p>
    </section>
  );
}

function Pricing() {
  const [compare, setCompare] = useState(false);
  return (
    <div className="mk-price">
      <div className="mk-wrap">
        <h1>按项目数量选套餐</h1>
        <p>两种套餐都能完整测试收费流程。所有交易均为模拟，不会真实扣款。</p>
        <div className="mk-plans">
          <Plan />
          <Plan pro />
        </div>
        <div className="mk-options">
          <button aria-controls="mk-table" aria-expanded={compare} onClick={() => setCompare(!compare)}>
            比较权益 <Icon name="down" size={16} />
          </button>
          <a href="#estimate">试算服务费</a>
        </div>
        <table id="mk-table" hidden={!compare}>
          <thead>
            <tr>
              <th scope="col">套餐权益</th>
              <th scope="col">Free</th>
              <th scope="col">Pro</th>
            </tr>
          </thead>
          <tbody>
            {benefits.map(([key, free, pro]) => (
              <tr key={key}>
                <th scope="row">{key}</th>
                <td>{free}</td>
                <td>{pro}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Calculator />
        <section className="mk-faq">
          <h2>常见问题</h2>
          <details>
            <summary>升级 Pro 会改变客户的收费方式吗？</summary>
            <p>
              不会。开发者套餐只影响当前账号的项目上限。客户购买的次数包和月订阅、已有订单及项目费率都保持不变。
            </p>
          </details>
          <details>
            <summary>模拟退款后，超过免费上限的项目怎么办？</summary>
            <p>
              在<ProductLink href="/plans">开发者套餐</ProductLink>里完成模拟退款后，账号恢复
              Free。已有项目都能继续使用。达到或超过 {FREE_LIMIT} 个项目时，需重新升级才能新建项目。
            </p>
          </details>
          <details>
            <summary>客户付款后会真的扣款吗？</summary>
            <p>
              这个公网测试站不会扣款、代收或转账。模拟订单只用于验证流程，请勿据此交付真实商品或有成本的服务。
            </p>
          </details>
        </section>
      </div>
    </div>
  );
}

function Invitation() {
  return (
    <section className="mk-wrap mk-invite">
      <span>
        <Icon name="invite" size={31} />
      </span>
      <div>
        <h2>
          邀请开发者，<span>体验 20% 模拟返佣</span>
        </h2>
        <p>
          好友通过你的链接用邮箱注册，首次模拟开通 Pro 后，你将获得 US$1.98
          模拟返佣。退款即撤销，不重复计佣，不可提现。
        </p>
      </div>
      <ProductLink className="mk-action" href="/referrals">
        获取邀请链接
      </ProductLink>
    </section>
  );
}

export default function Marketing({ pricing = false }: { pricing?: boolean }) {
  return (
    <div className="mk">
      <Header current={pricing ? 'pricing' : 'home'} />
      <main>
        {pricing ? <Pricing /> : <Landing />}
        <Invitation />
      </main>
      <footer className="mk-wrap">
        <Logo />
        <div>
          <ProductLink href="/demo">模拟收银台</ProductLink>
          <ProductLink href="/pricing">公开定价</ProductLink>
          <ProductLink href="/developer">接入向导</ProductLink>
          <ProductLink href="/merchant">商户工作台</ProductLink>
          <ProductLink href="/plans">开发者套餐</ProductLink>
          <ProductLink href="/ops">运营后台</ProductLink>
          <a href={github} rel="noreferrer" target="_blank">
            开源代码
          </a>
        </div>
      </footer>
    </div>
  );
}
