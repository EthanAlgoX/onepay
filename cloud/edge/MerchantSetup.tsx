'use client';
import { useEffect, useRef, useState } from 'react';
import { FirstSteps } from './FirstSteps';
import type { Project } from './onboarding';

const labels = { alipay: '支付宝', wechat: '微信支付', creem: 'Creem' };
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
    const usd = channel === 'creem';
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

export default function MerchantSetup({
  project,
  busy,
  hasSale,
}: {
  project: Project;
  busy: boolean;
  hasSale: boolean;
}) {
  const channels = (Object.keys(labels) as Channel[]).filter((c) => project.channels?.includes(c));
  const [results, setResults] = useState<Partial<Record<Channel, Status>>>({});
  const active = useRef<AbortController | null>(null);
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
          const usd = channel === 'creem';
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
      <div className="between">
        {hasSale ? (
          <a href="#statements">已完成模拟首单，查看对账单</a>
        ) : (
          <a href="#demo">去 CopyLab 模拟首单</a>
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
