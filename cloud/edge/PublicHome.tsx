'use client';

import { useState } from 'react';
import { parsePrompt, type Offer as Pack } from '../../lib/prompt';
import { cloudPricing } from './pricing.mjs';
type Offer = Pack & { monthly: boolean; wechat: boolean };

const examples = [
  ['20 次包', '每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。'],
  ['50 次包', '每人免费 3 次，每包 50 次，国内支付宝 39 元，海外 Creem 6.99 美元。'],
  ['100 次包', '不免费，每包 100 次，国内支付宝 69 元，海外 Creem 9.99 美元。'],
  ['月订阅', '每人终身免费 1 次，每月 20 次，国内支付宝和微信支付 19.90 元，海外 Creem 4.99 美元。'],
];
const methods = { cny: '国内 · 支付宝', wechat: '国内 · 微信支付', usd: '海外 · Creem' };
type Method = keyof typeof methods;
const docs = 'https://github.com/EthanAlgoX/onepay/tree/main/packages/';

function readOffer(text: string) {
  try {
    const { pricing, monthly, wechat } = cloudPricing(text);
    return { ...parsePrompt(pricing), monthly, wechat };
  } catch (error) {
    return error instanceof Error ? error.message : '请检查免费次数、每包次数和两地价格。';
  }
}

// Keep a single tab-local quote across the sign-in redirect. Never store the user's text.
function stageOffer(offer?: Offer) {
  try {
    sessionStorage.removeItem('onepay.offer');
    if (!offer) return;
    const { free, pack, cny, usd, monthly, wechat } = offer;
    sessionStorage.setItem(
      'onepay.offer',
      JSON.stringify({ [Date.now()]: { free, pack, cny, usd, monthly, wechat } }),
    );
  } catch {
    // Storage may be disabled. Sign-in and manual setup still work.
  }
}

const icons = {
  forward: 'M4 12h16m-6-6 6 6-6 6',
  external: 'M6 18 18 6M7 6h11v11',
  chevron: 'm9 6 6 6-6 6',
  reset: 'M3 4v6h6M3.5 10a8.5 8.5 0 1 1 .8 6.4',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  prompt: 'm4 6 6 6-6 6 M12 18h8',
  spark: 'M10 3c0 6-2 9-8 9 6 0 8 3 8 9 0-6 2-9 8-9-6 0-8-3-8-9Zm9 0v5m-2.5-2.5h5',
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

function Checkout({ offer }: { offer: Offer }) {
  const [credits, setCredits] = useState(offer.free);
  const [method, setMethod] = useState<Method | null>(null);
  const [result, setResult] = useState('');
  const [subscribed, subscribe] = useState(false);
  const price = (key: Method) =>
    key === 'usd' ? '$' + (offer.usd / 100).toFixed(2) : '¥' + (offer.cny / 100).toFixed(2);

  function useCredit() {
    if (!credits) return;
    setCredits(credits - 1);
    setResult(
      credits === 1
        ? offer.monthly
          ? subscribed
            ? '本期用量已耗尽，可重置预览。'
            : '免费次数已用完，请选择月订阅。'
          : '次数已用完，请选择次数包继续。'
        : '调用成功，已扣除 1 次。',
    );
  }

  function confirm() {
    if (!method) return;
    setCredits(credits + offer.pack);
    if (offer.monthly) subscribe(true);
    setResult(methods[method] + ' 模拟支付成功，已增加 ' + offer.pack + ' 次。');
    setMethod(null);
  }

  function reset() {
    setCredits(offer.free);
    subscribe(false);
    setMethod(null);
    setResult('');
  }

  return (
    <>
      <div className="op-line">
        <h2>收银台预览</h2>
        <button className="op-reset" onClick={reset}>
          <Icon name="reset" /> 重置
        </button>
      </div>
      <div className="op-balance">
        <div className="op-line">
          <span>
            <Icon name="spark" /> 可用次数
          </span>
          <span>每人免费 {offer.free} 次</span>
        </div>
        <div className="op-line">
          <strong>{credits}</strong>
          <button disabled={!credits || !!method} onClick={useCredit}>
            使用 1 次
          </button>
        </div>
      </div>
      <p className="op-feedback" role="status">
        {result || (credits ? '试用一次，看看额度如何变化。' : '选择支付方式，模拟购买。')}
      </p>
      <div className="op-ticket">
        <div className="op-line">
          <h3>
            {offer.monthly ? '月订阅 · ' : ''}
            {offer.pack} 次{offer.monthly ? '/月' : '使用包'}
          </h3>
          <span>{offer.monthly ? '到期手动续订' : '一次性购买'}</span>
        </div>
        {subscribed ? (
          <p>已模拟开通，本期未用次数到期清零。重置后可重新体验。</p>
        ) : method ? (
          <>
            <div className="op-line op-confirm">
              <b>{methods[method]}</b>
              <strong>{price(method)}</strong>
            </div>
            <div className="op-buttons">
              <button onClick={() => setMethod(null)}>返回</button>
              <button className="primary" onClick={confirm}>
                确认模拟支付
              </button>
            </div>
          </>
        ) : (
          (offer.wechat ? (['cny', 'wechat', 'usd'] as const) : (['cny', 'usd'] as const)).map((key) => (
            <button className="op-method" key={key} onClick={() => setMethod(key)}>
              <span className={'op-currency op-' + key} aria-hidden="true">
                {key !== 'usd' ? '¥' : '$'}
              </span>
              {methods[key]}
              <strong>{price(key)}</strong>
              <Icon name="chevron" />
            </button>
          ))
        )}
      </div>
    </>
  );
}

export default function PublicHome({ signIn, signUp }: { signIn: string; signUp: string }) {
  const [text, setText] = useState(examples[0][1]);
  const offer = readOffer(text);
  return (
    <div className="onepay-home">
      <header>
        <nav className="op-width op-line">
          <div className="op-logo">
            <img src="/favicon.svg" width="34" height="34" alt="" />
            OnePay
          </div>
          <a className="op-login" href={signIn} target="_top" onClick={() => stageOffer()}>
            登录控制台 <Icon name="forward" />
          </a>
        </nav>
      </header>
      <main className="op-width">
        <section className="op-intro">
          <h1>
            说一句话，
            <br />
            <span>给 AI 应用定价</span>
          </h1>
          <p>写下免费次数和两地售价，预览支付宝、微信支付和 Creem 的模拟收费流程。</p>
          <div className="op-editor">
            <label htmlFor="op-sentence">
              <Icon name="prompt" /> 一句话定价
            </label>
            <textarea
              id="op-sentence"
              rows={3}
              maxLength={1000}
              spellCheck={false}
              value={text}
              onChange={(event) => setText(event.target.value)}
              aria-invalid={typeof offer === 'string'}
              aria-describedby={typeof offer === 'string' ? 'op-hint' : undefined}
            />
            <div className="op-presets">
              <span>试试</span>
              {examples.map(([label, sentence]) => (
                <button key={label} onClick={() => setText(sentence)} aria-pressed={text === sentence}>
                  {label}
                </button>
              ))}
              <a href="#op-preview">预览 ↓</a>
            </div>
          </div>
          {typeof offer === 'string' && (
            <p role="status" id="op-hint">
              {offer}
            </p>
          )}
          <div className="op-join">
            <a
              href={typeof offer === 'string' ? '#op-sentence' : signUp}
              target={typeof offer === 'string' ? undefined : '_top'}
              aria-describedby={typeof offer === 'string' ? 'op-hint' : undefined}
              onClick={() => stageOffer(typeof offer === 'string' ? undefined : offer)}
            >
              免费创建项目 <Icon name="forward" />
            </a>
            <span>
              {typeof offer === 'string' ? '请先修正上方定价' : '用邮箱或 ChatGPT 创建独立项目'}
            </span>
          </div>
        </section>
        <section id="op-preview" aria-label="模拟收银台">
          <div className="op-sheet">
            {typeof offer === 'string' ? (
              <div className="op-empty">
                <Icon name="prompt" />
                <h2>等待完整定价</h2>
                <p>补全定价句子，或选择一个示例次数包。</p>
                <button onClick={() => setText(examples[0][1])}>使用默认示例</button>
              </div>
            ) : (
              <Checkout key={JSON.stringify(offer)} offer={offer} />
            )}
            <p className="op-safety">
              <Icon name="lock" /> 测试模式 · 仅在本机模拟，不会真实扣款
            </p>
          </div>
        </section>
      </main>
      <footer className="op-width">
        <span>OnePay · 开源计次收费工具</span>
        <div>
          <a href="/developer">接入向导</a>
          <a href="/usage">用量统计</a>
          <a href="/ops">运营后台</a>
          <a href={docs + 'sdk'} target="_blank" rel="noopener noreferrer">
            Node.js SDK <Icon name="external" />
          </a>
          <a href={docs + 'mcp'} target="_blank" rel="noopener noreferrer">
            MCP Server <Icon name="external" />
          </a>
        </div>
      </footer>
    </div>
  );
}
