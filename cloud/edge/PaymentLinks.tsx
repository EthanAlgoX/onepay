'use client';
import { useEffect, useRef, useState } from 'react';

const labels = {
  active: '可用',
  scheduled: '未开始',
  paused: '已暂停',
  full: '名额已满',
  expired: '已过期',
  disabled: '已停用',
};
const notices = {
  disable: '已永久停用。',
  pause: '已暂停。恢复后，买家需要重新预览报价。',
  resume: '已恢复，仍按原定时间生效。',
  link: '支付链接已创建，下方可复制。',
  coupon: '优惠码已创建，适用于本项目所有支付链接。',
  campaign: '优惠活动已创建。请将支付链接和优惠码一起分享给测试买家。',
};
type Entry = { id: string; limit: number; used: number; expiresAt: number; status: keyof typeof labels };
type Link = Entry & { url: string; customUrl?: string };
type Totals = { paid: number; refunded: number; amount: number; discount: number };
type Coupon = Entry & {
  code: string;
  percentOff: number;
  name?: string;
  startsAt?: number;
  totals?: Record<'CNY' | 'USD', Totals>;
};
type Report = { revision: number; links: Link[]; coupons: Coupon[] };
type Props = { id: string; busy: boolean; enabled: boolean };
const date = (time: number) => new Date(time).toLocaleString('zh-CN', { hour12: false });
function results(item: Coupon) {
  if (!item.totals) return null;
  return (
    <div className="op-coupon-results">
      <progress aria-label={item.code + ' 名额使用量'} max={item.limit} value={item.used} />
      {Object.entries(item.totals).map(([currency, row]) => {
        if (!row.paid && !row.refunded) return null;
        const money = (value: number) => (currency === 'CNY' ? '¥' : 'US$') + (value / 100).toFixed(2);
        return (
          <p key={currency}>
            <strong>{currency}</strong> · 已付 {row.paid} 单 · 实付 {money(row.amount)} · 减免{' '}
            {money(row.discount)} · 已退 {row.refunded} 单
          </p>
        );
      })}
    </div>
  );
}

export default function PaymentLinks({ id, busy, enabled }: Props) {
  const [report, setReport] = useState<Report>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [framework, setFramework] = useState('html');
  const [manual, setManual] = useState('');
  const [mode, setMode] = useState<'link' | 'coupon' | 'campaign'>('link');
  const panel = useRef<HTMLDetailsElement>(null);
  const pending = useRef<AbortController | null>(null);
  const ready = !busy && !loading;
  useEffect(() => {
    function focus() {
      if (location.hash === '#links' && panel.current) {
        panel.current.open = true;
        panel.current.scrollIntoView({ block: 'start' });
      }
    }
    focus();
    window.addEventListener('hashchange', focus);
    return () => {
      window.removeEventListener('hashchange', focus);
      pending.current?.abort();
    };
  }, [id]);

  async function update(data?: { action: keyof typeof notices } & Record<string, unknown>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    setLoading(true);
    setNotice('');
    setError('');
    setManual('');
    try {
      const response = await fetch('/console/projects/' + id + '/links', {
        signal: controller.signal,
        cache: 'no-store',
        redirect: 'error',
        ...(data
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...data, revision: report?.revision }),
            }
          : {}),
      });
      if ([401, 403, 404].includes(response.status)) setReport(undefined);
      const result = (await response.json()) as { data?: Report; error?: { message: string } };
      if (!response.ok || !result.data) throw Error(result.error?.message || '暂时无法获取列表。');
      setReport(result.data);
      if (data) setNotice(notices[data.action]);
    } catch (e) {
      if (controller.signal.aborted) setError('请求超时，请刷新列表核对最新状态。');
      else setError(e instanceof Error ? e.message : '加载失败，请刷新列表。');
    } finally {
      window.clearTimeout(timeout);
      pending.current = null;
      setLoading(false);
    }
  }

  function snippet(url: string) {
    const src = new URL(url);
    if (
      src.origin !== location.origin ||
      !/^\/pay\/prj_[0-9a-f]{32}\.[0-9a-f]{48}$/.test(src.pathname) ||
      src.search ||
      src.hash
    )
      throw Error('支付链接格式错误');
    if (framework !== 'html') {
      const component =
        '<OnePayCheckout link="' + src.origin + src.pathname + '" origin="' + src.origin + '" />';
      const statement = "import { OnePayCheckout } from '@onepay-dev/checkout/" + framework + "';";
      return framework === 'react'
        ? statement + '\n\nexport default function Pay() {\n  return ' + component + ';\n}'
        : '<script setup>\n' + statement + '\n</script>\n\n<template>\n  ' + component + '\n</template>';
    }
    return (
      '<iframe title="OnePay 模拟收银台" src="' +
      location.origin +
      src.pathname.replace('/pay/', '/embed/') +
      '" width="100%" height="680" style="border:0;max-width:460px" loading="lazy" referrerpolicy="no-referrer"></iframe>'
    );
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('已复制。');
      setManual('');
    } catch {
      setManual(value);
      setNotice('请选中下方内容手动复制。');
    }
  }

  function entry(item: Link | Coupon) {
    const link = 'url' in item;
    const paused = item.status === 'paused';
    const editable = item.status === 'active' || item.status === 'scheduled' || paused;
    const subject = link ? '链接' : item.name ? '活动' : '优惠码';
    return (
      <article key={item.id} className="between" data-status={item.status}>
        <div>
          {!link && item.name && <h4>{item.name}</h4>}
          <b>
            {link ? '支付链接 · ' + item.id.slice(-6) : item.code + ' · 减免 ' + item.percentOff + '%'}
          </b>
          <span>{labels[item.status]}</span>
          <p>
            已用 {item.used} / {item.limit} ·{' '}
            {!link && item.startsAt && date(item.startsAt) + ' 开始 · '}
            {date(item.expiresAt)} 到期
          </p>
          {!link && results(item)}
        </div>
        {editable && (
          <div className="actions">
            {link && enabled && (
              <a href={item.url} target="_blank" rel="noreferrer">
                打开收银页 ↗
              </a>
            )}
            {!paused && (
              <button
                disabled={!ready || !enabled}
                onClick={() => void copy(link ? item.url : item.code)}
              >
                {link ? '复制链接' : '复制优惠码'}
              </button>
            )}
            {!link && (
              <button
                disabled={!ready || !enabled}
                onClick={() => void update({ action: paused ? 'resume' : 'pause', id: item.id })}
              >
                {paused ? '恢复' : '暂停'}
                {subject}
              </button>
            )}
            {link && enabled && item.customUrl && (
              <button disabled={!ready} onClick={() => void copy(item.customUrl!)}>
                复制自有域名链接
              </button>
            )}
            {link && enabled && (
              <button disabled={!ready} onClick={() => void copy(snippet(item.url))}>
                复制嵌入代码
              </button>
            )}
            <button
              className="link"
              disabled={!ready}
              onClick={() => {
                if (confirm('永久停用此' + subject + '？已支付订单不受影响。'))
                  void update({ action: 'disable', id: item.id });
              }}
            >
              停用{subject}
            </button>
          </div>
        )}
      </article>
    );
  }
  const coupon = mode !== 'link';
  const campaign = mode === 'campaign';
  return (
    <details
      id="links"
      ref={panel}
      className="card op-links"
      onToggle={(e) => {
        if (e.currentTarget.open) void update();
        else {
          setManual('');
          setNotice('');
        }
      }}
    >
      <summary>支付链接与优惠码</summary>
      <div className="between">
        <p>把同一链接分享给多位测试买家。先预览折后价，再模拟支付，全程不扣款。</p>
        <button className="link" disabled={!ready} onClick={() => void update()}>
          刷新列表
        </button>
      </div>
      {!enabled && <p className="alert">项目已暂停，仅可查看或停用。</p>}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {report && (
        <>
          {report.links.some((item) => item.status === 'active') && (
            <div className="actions op-format">
              <label>
                组件框架{' '}
                <select
                  value={framework}
                  onChange={(e) => {
                    setFramework(e.target.value);
                    setManual('');
                    setNotice('');
                  }}
                >
                  <option value="html">HTML</option>
                  <option value="react">React</option>
                  <option value="vue">Vue 3</option>
                </select>
              </label>
              <p>
                {framework === 'html' ? '可直接嵌入 HTML。' : '请先安装 @onepay-dev/checkout。'}
                在下方复制嵌入代码。<a href="/docs#embed">查看接入说明</a>
              </p>
            </div>
          )}
          <div className="op-links-create">
            <div className="actions">
              <button aria-pressed={!coupon} onClick={() => setMode('link')}>
                支付链接
              </button>
              <button aria-pressed={mode === 'coupon'} onClick={() => setMode('coupon')}>
                优惠码
              </button>
              <button aria-pressed={campaign} onClick={() => setMode('campaign')}>
                优惠活动
              </button>
            </div>
            {campaign && (
              <p>
                按本地时间（{Intl.DateTimeFormat().resolvedOptions().timeZone}
                ）排期。开始时间留空即刻生效，可提前 90 天排期，活动最长 30 天。
              </p>
            )}
            <form
              key={mode}
              className={campaign ? 'op-campaign-form' : undefined}
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                const start = String(form.get('startsAt') ?? '');
                const startsAt = start ? new Date(start).getTime() : null;
                // Invalid dates become null in JSON, which means "start now" on the server.
                if (Number.isNaN(startsAt)) {
                  setNotice('');
                  setError('请填写有效的开始时间，立即开始请留空。');
                  return;
                }
                void update({
                  action: mode,
                  ...(campaign
                    ? {
                        name: form.get('name'),
                        startsAt,
                        expiresAt: new Date(String(form.get('expiresAt'))).getTime(),
                      }
                    : { days: Number(form.get('days')) }),
                  limit: Number(form.get('limit')),
                  ...(coupon
                    ? { code: form.get('code'), percentOff: Number(form.get('discount')) }
                    : {}),
                });
              }}
            >
              {campaign && (
                <label>
                  活动名称（买家可见）
                  <input
                    name="name"
                    required
                    maxLength={32}
                    autoComplete="off"
                    placeholder="如 新春限时特惠"
                  />
                </label>
              )}
              {coupon && (
                <>
                  <label>
                    优惠码名称
                    <input
                      name="code"
                      required
                      autoComplete="off"
                      maxLength={20}
                      pattern="[A-Za-z][A-Za-z0-9]{3,19}"
                      placeholder="如 WELCOME20"
                    />
                  </label>
                  <label>
                    减免比例（%）
                    <input name="discount" required type="number" min={1} max={90} defaultValue={20} />
                  </label>
                </>
              )}
              {!campaign && (
                <label>
                  有效期
                  <select name="days" defaultValue="7">
                    {[1, 7, 30].map((n) => (
                      <option key={n} value={n}>
                        {n} 天
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                可用名额
                <input name="limit" required type="number" min={1} max={100} defaultValue={10} />
              </label>
              {campaign && (
                <>
                  <label>
                    开始时间（选填）
                    <input name="startsAt" type="datetime-local" />
                  </label>
                  <label>
                    结束时间
                    <input name="expiresAt" type="datetime-local" required />
                  </label>
                </>
              )}
              <button className="primary" disabled={!ready || !enabled}>
                {campaign ? '创建活动' : coupon ? '创建优惠码' : '创建支付链接'}
              </button>
            </form>
            <p>
              {coupon
                ? '字母开头，4 至 20 位英文字母和数字。所有链接通用，最多减免 90%。'
                : '使用项目当前定价。按浏览器区分匿名买家，不会为应用账号充值。'}{' '}
              每项 1 至 100 个名额，退款不退名额。
            </p>
          </div>
          <p role="status">{loading ? '正在更新…' : notice}</p>
          {manual && (
            <input aria-label="手动复制" readOnly value={manual} onFocus={(e) => e.target.select()} />
          )}
          {report.links.length + report.coupons.length === 0 ? (
            <p>尚未创建。每个项目最多创建 24 条链接和 24 个优惠码。</p>
          ) : (
            <>
              {!!report.links.length && (
                <section>
                  <h3>支付链接 · {report.links.length} / 24</h3>
                  {report.links.map(entry)}
                </section>
              )}
              {!!report.coupons.length && (
                <section>
                  <h3>项目优惠码与活动 · {report.coupons.length} / 24</h3>
                  <p className="op-coupon-info">
                    刷新列表查看最新状态。实付和减免按币种统计，已剔除退款订单。暂停后，旧报价失效。
                  </p>
                  {report.coupons.map(entry)}
                </section>
              )}
            </>
          )}
        </>
      )}
    </details>
  );
}
