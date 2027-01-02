'use client';
import { channelLabels as labels } from './pricing.mjs';
import { useState } from 'react';
import { offerText, type Project } from './onboarding';
import { selectChannel, type Currency, type Channel } from '../../packages/sdk/channels.js';

const examples = [
  { name: 'AI 文案', description: '适合先试用，再按次购买', free: 3, pack: 20, cny: 1990, usd: 499 },
  {
    name: '图像生成',
    description: '两种人民币渠道可选',
    free: 1,
    pack: 10,
    cny: 2900,
    usd: 599,
    wechat: true,
  },
  {
    name: '会员订阅',
    description: '每月发放额度，手动续订',
    free: 5,
    pack: 100,
    cny: 4900,
    usd: 999,
    monthly: true,
  },
];

export function Templates({ busy, apply }: { busy: boolean; apply: (prompt: string) => void }) {
  return (
    <section className="card stack guide op-starters">
      <h2>从一份报价开始</h2>
      <p>可直接用当前报价创建项目，或选择下方模板替换收费指令。项目名会保留。</p>
      {examples.map((example) => (
        <button
          type="button"
          key={example.name}
          disabled={busy}
          onClick={() =>
            apply(
              offerText(example, {
                billing: example.monthly ? 'monthly' : undefined,
                channels: example.wechat ? ['wechat'] : [],
              }),
            )
          }
        >
          <span>
            {example.name} <small>{example.description}</small>
          </span>
          <strong>
            ¥{(example.cny / 100).toFixed(2)} · ${(example.usd / 100).toFixed(2)}
          </strong>
        </button>
      ))}
      <p>
        创建后先保存密钥，再试「模拟首单」。浏览器演练不用填写密钥。项目订单会保存，请用虚构信息，勿交付真实商品。
      </p>
      <a href="/docs#quickstart">先看接入教程 →</a>
    </section>
  );
}

const reasons = {
  preferred: '使用指定渠道',
  only_match: '只有一个匹配渠道',
  project_order: '按项目顺序选择',
  choose_channel: '请指定渠道，或允许按项目顺序选择',
  project_paused: '项目已暂停，请先恢复项目',
  no_channel: '没有匹配渠道',
  currency_mismatch: '指定渠道不支持该币种，请更改选择',
  preference_unavailable: '项目没有启用指定渠道',
};
type Props = {
  project: Project;
  passed: boolean;
  hasSale: boolean;
  disabled: boolean;
  run: (channels: Channel[]) => Promise<void>;
};
export function FirstSteps({ project, passed, hasSale, disabled, run }: Props) {
  const [currency, setCurrency] = useState<Currency>('CNY');
  const [preferred, setPreferred] = useState<Channel | ''>('');
  const [auto, setAuto] = useState(false);
  const result = selectChannel(
    { ...project, mode: 'test', channels: project.channels as Channel[] },
    { currency, preferred: preferred || undefined, auto },
  );
  const target = result.channel;
  const steps = [
    ['配置报价', true],
    ['本次验收全部渠道', passed],
    ['完成模拟首单', hasSale],
  ] as const;
  return (
    <>
      <ol className="op-steps" aria-label="接入进度">
        {steps.map(([title, done], i) => (
          <li key={title} data-done={done}>
            <span aria-hidden="true">{done ? '✓' : i + 1}</span>
            {title}
            <small>{done ? '已完成' : '待完成'}</small>
          </li>
        ))}
      </ol>
      <div className="op-next">
        {!project.enabled ? (
          '恢复项目后即可继续。'
        ) : hasSale ? (
          <a href="#links">下一步 · 创建支付链接，复制 React 或 Vue 组件</a>
        ) : !passed ? (
          '验收渠道后，可直接模拟首单，无需先用完免费次数。'
        ) : (
          <a href="#first-sale">下一步 · 选择首单渠道，核对金额</a>
        )}
        <span>
          <a href="/docs#sdk">后端 SDK</a> · <a href="/docs#mcp">AI 工具</a> ·{' '}
          <a href="#notifications">商户通知</a>
        </span>
      </div>
      <details className="op-route">
        <summary>预览 AI 选渠道</summary>
        <p>按项目原价试算，不创建订单。多个渠道匹配时，默认等买家选择。</p>
        <div className="actions">
          <label>
            结算币种
            <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
              <option value="CNY">CNY 人民币</option>
              <option value="USD">USD 美元</option>
            </select>
          </label>
          <label>
            指定渠道
            <select value={preferred} onChange={(e) => setPreferred(e.target.value as Channel | '')}>
              <option value="">不指定</option>
              {Object.entries(labels).map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="op-tick">
            <input
              type="checkbox"
              checked={!preferred && auto}
              disabled={!!preferred}
              onChange={(e) => setAuto(e.target.checked)}
            />
            允许按项目顺序选择
          </label>
        </div>
        <div className="between">
          <div aria-live="polite">
            {result.amount !== null && (
              <strong>
                {target ? labels[target] : result.candidates.map((c) => labels[c]).join(' / ')} ·{' '}
                {currency} {(result.amount / 100).toFixed(2)}
              </strong>
            )}
            <p>{reasons[result.reason]}</p>
          </div>
          {target && (
            <button type="button" disabled={disabled} onClick={() => void run([target])}>
              单独验收 · {labels[target]}
            </button>
          )}
        </div>
        <a href="/docs#sdk">在服务端使用 selectChannel</a>
      </details>
    </>
  );
}
