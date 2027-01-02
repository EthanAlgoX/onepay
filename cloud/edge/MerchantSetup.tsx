'use client';
import { channelLabels as labels, usesUsd } from './pricing.mjs';
import { useEffect, useRef, useState } from 'react';
import { FirstSteps } from './FirstSteps';
import type { Project } from './onboarding';

type Channel = keyof typeof labels;
type Status = 'running' | 'passed' | 'expired' | 'unavailable' | 'mismatch' | 'failed';
type Trace = { scope: string; steps: { status: number; result: Record<string, unknown> }[] };

const messages = {
  running: '验收中…',
  passed: '已通过',
  expired: '请重新登录',
  unavailable: '请刷新项目',
  mismatch: '请核对报价',
  failed: '失败，点击重试',
};

async function verify(project: Project, channel: Channel, signal: AbortSignal): Promise<Status> {
  try {
    const r = await fetch('/console/projects/' + project.id + '/explore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      body: JSON.stringify({ action: 'flow', channel }),
      signal,
    });
    if (r.status === 401) return 'expired';
    if (r.status === 403 || r.status === 404) return 'unavailable';
    if (!r.ok) return 'failed';
    const { data } = (await r.json()) as { data: Trace };
    if (data.scope !== 'isolated' || data.steps?.length !== 7) return 'failed';
    const [empty, order, paid, hold, commit, replay, balance] = data.steps;
    const usd = usesUsd(channel);
    if (
      paid.result.channel !== channel ||
      paid.result.currency !== (usd ? 'USD' : 'CNY') ||
      paid.result.amount !== (usd ? project.offer.usd : project.offer.cny) ||
      paid.result.pack !== project.offer.pack ||
      paid.result.billing !== project.billing
    )
      return 'mismatch';
    // Check the simulated payment and its one-time use against the displayed offer.
    return empty.status === 402 &&
      data.steps.slice(1).every((step) => step.status === 200) &&
      order.result.status === 'pending' &&
      order.result.id === paid.result.id &&
      paid.result.status === 'paid' &&
      hold.result.source === channel &&
      hold.result.id === commit.result.id &&
      commit.result.status === 'committed' &&
      replay.result.id === commit.result.id &&
      replay.result.status === 'committed' &&
      balance.result.available === project.offer.pack - 1 &&
      balance.result.reserved === 0
      ? 'passed'
      : 'failed';
  } catch {
    return 'failed';
  }
}

type FirstSaleProps = {
  orders: {
    id: string;
    channel: Channel;
    status: 'pending' | 'cancelled' | 'paid' | 'refunded';
    customerId: string;
    amount: number;
    currency: 'CNY' | 'USD';
  }[];
  available: number;
  checkoutBusy: boolean;
  onFirstOrder: (channel: string, requestId: string) => void;
  onFirstDecision: (id: string, action: 'pay' | 'cancel') => void;
};
type SetupProps = FirstSaleProps & { project: Project; busy: boolean; hasSale: boolean };

function FirstSale({
  project,
  orders,
  available,
  checkoutBusy,
  busy,
  hasSale,
  onFirstOrder,
  onFirstDecision,
}: SetupProps) {
  const channels = (Object.keys(labels) as Channel[]).filter((c) => project.channels?.includes(c));
  const [selection, select] = useState<Channel>(channels[0]);
  const monthly = project.billing === 'monthly';
  const pack = (monthly ? '每月 ' : '每包 ') + project.offer.pack + ' 次';
  // Only a pending checkout for the demo customer can be confirmed here.
  // Always reconstruct its price and channel from the merchant's server snapshot.
  const demo = orders.filter((order) => order.customerId === 'demo-buyer');
  const pending = demo.find((order) => order.status === 'pending');
  const paid = demo.find((order) => order.status === 'paid');
  const format = (currency: 'CNY' | 'USD', amount: number) =>
    (currency === 'USD' ? 'US$' : '¥') + (amount / 100).toFixed(2);
  if (hasSale)
    return (
      <div id="first-sale" className="op-first-sale op-first-success">
        <div>
          <h3>首单演练已完成</h3>
          <p>
            {paid
              ? 'CopyLab 当前可用 ' + available + ' 次，含剩余试用次数。'
              : '模拟收款已记入项目，请在订单明细核对后续状态。'}
          </p>
        </div>
        <a href="#reconciliation">核对首单账目</a>
      </div>
    );
  if (checkoutBusy)
    return (
      <div id="first-sale" className="op-first-sale">
        <p>请在 CopyLab 继续已开始的模拟购买。</p>
        <a href="#demo">回到当前操作</a>
      </div>
    );
  const price = (channel: Channel) =>
    usesUsd(channel) ? format('USD', project.offer.usd) : format('CNY', project.offer.cny);
  // One key per checkout attempt across tabs. Only a cancelled order rotates
  // the intent, so reloading or retrying a lost response cannot double-create.
  const previous = demo.find((order) => order.status === 'cancelled');
  const requestId = 'first-sale:' + project.id + ':' + (previous?.id ?? 'start');
  return (
    <section id="first-sale" className="op-first-sale" aria-label="模拟首单">
      {pending ? (
        <>
          <div aria-live="polite">
            <h3>
              首单待确认 · {labels[pending.channel]} · {format(pending.currency, pending.amount)}
            </h3>
            <p>
              {pack} · 订单尾号 {pending.id.slice(-8)}。{monthly ? '本期有效一个月，不自动续费。' : ''}
              确认后写入项目模拟账本，不会真实扣款。
            </p>
          </div>
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => onFirstDecision(pending.id, 'cancel')}>
              取消这笔首单
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy || !project.enabled}
              onClick={() => onFirstDecision(pending.id, 'pay')}
            >
              确认模拟首单
            </button>
          </div>
        </>
      ) : (
        <>
          <div>
            <h3>模拟首单 · {pack}</h3>
            <p>{previous ? '上一笔已取消。' : ''}保留免费次数，先创建待确认订单。无需登录支付平台。</p>
          </div>
          <div className="actions">
            <select
              aria-label="模拟首单渠道"
              disabled={busy || !project.enabled}
              value={selection}
              onChange={(e) => select(e.target.value as Channel)}
            >
              {channels.map((channel) => (
                <option key={channel} value={channel}>
                  {labels[channel]} · {price(channel)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="primary"
              disabled={busy || !project.enabled || !channels.includes(selection)}
              onClick={() => onFirstOrder(selection, requestId)}
            >
              创建模拟首单
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export default function MerchantSetup(props: SetupProps) {
  const { project, busy, hasSale } = props;
  const channels = (Object.keys(labels) as Channel[]).filter((c) => project.channels?.includes(c));
  const [results, setResults] = useState<Partial<Record<Channel, Status>>>({});
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (location.hash === '#first-sale')
      document.getElementById('first-sale')?.scrollIntoView({ block: 'center' });
  }, [project.id]);
  useEffect(() => {
    setResults({});
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [
    project.id,
    project.enabled,
    project.billing,
    project.offer.pack,
    project.offer.cny,
    project.offer.usd,
  ]);
  const passed = channels.filter((c) => results[c] === 'passed').length;
  const running = channels.some((c) => results[c] === 'running');
  const disabled = busy || running || !project.enabled;
  async function run(selected: Channel[]) {
    if (disabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const timeout = setTimeout(() => controller.abort(), 18000);
    await Promise.all(
      selected.map(async (channel) => {
        setResults((prev) => ({ ...prev, [channel]: 'running' }));
        const status = await verify(project, channel, controller.signal);
        if (active.current === controller) setResults((prev) => ({ ...prev, [channel]: status }));
      }),
    );
    clearTimeout(timeout);
    if (active.current === controller) active.current = null;
  }

  if (!channels.length) return null;
  return (
    <section className="card op-setup" aria-labelledby="setup-title">
      <div className="between">
        <div className="actions">
          <h2 id="setup-title">模拟渠道验收</h2>
          <strong role="status" className="pill">
            已通过 {passed} / {channels.length}
          </strong>
        </div>
        <button type="button" className="primary" disabled={disabled} onClick={() => run(channels)}>
          一键验收全部渠道
        </button>
      </div>
      <FirstSteps
        project={project}
        hasSale={hasSale}
        disabled={disabled}
        passed={passed === channels.length}
        run={run}
      />
      <p className="sub">
        {!project.enabled
          ? '项目已暂停，恢复后可重新验收。'
          : passed === channels.length
            ? '各渠道均已模拟付款并扣除 1 次，重复提交未多扣。项目余额和账单不变。'
            : '按下方报价模拟付款、扣次和重复提交。无需登录支付平台，不扣款，也不写入项目账单。'}
      </p>
      <div className="op-setup-grid" aria-live="polite">
        {channels.map((channel) => {
          const usd = usesUsd(channel);
          const status = results[channel];
          return (
            <button
              key={channel}
              type="button"
              disabled={disabled}
              aria-label={'验收' + labels[channel]}
              aria-describedby={'setup-' + channel + ' state-' + channel}
              data-state={status}
              onClick={() => run([channel])}
            >
              <span>{labels[channel]}</span>
              <span id={'setup-' + channel}>
                {usd ? '$' : '¥'}
                {((usd ? project.offer.usd : project.offer.cny) / 100).toFixed(2)}
                {project.billing === 'monthly' ? ' / 月' : ' / 包'}
              </span>
              <b id={'state-' + channel}>{status ? messages[status] : '单独验收'}</b>
            </button>
          );
        })}
      </div>
      <FirstSale {...props} busy={busy || running} />
      <div className="between">
        {hasSale ? (
          <a href="#statements">已完成模拟首单，查看对账单</a>
        ) : (
          <a href="#demo">体验 CopyLab 试用与购买</a>
        )}
        <div className="actions">
          <a href={'/developer?project=' + project.id}>查看调试步骤</a>
          {project.billing !== 'monthly' && (
            <a
              href="#creem-store"
              onClick={() => {
                const store = document.getElementById('creem-store');
                if (store instanceof HTMLDetailsElement) store.open = true;
              }}
            >
              查看 Creem 店铺
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
