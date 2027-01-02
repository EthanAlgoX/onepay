'use client';
import { useEffect, useRef, useState } from 'react';

const labels = { active: '可用', full: '名额已满', expired: '已过期', disabled: '已停用' };
type Entry = { id: string; limit: number; used: number; expiresAt: number; status: keyof typeof labels };
type Link = Entry & { url: string; customUrl?: string };
type Coupon = Entry & { code: string; percentOff: number };
type Report = { revision: number; links: Link[]; coupons: Coupon[] };
type Props = { id: string; busy: boolean; enabled: boolean };

export default function PaymentLinks({ id, busy, enabled }: Props) {
  const [report, setReport] = useState<Report>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [framework, setFramework] = useState('html');
  const [manual, setManual] = useState('');
  const [mode, setMode] = useState<'link' | 'coupon'>('link');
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

  async function update(data?: Record<string, unknown>) {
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
      const result = await response.json();
      if (!response.ok || !result.data) throw Error(result.error?.message || '暂时无法获取列表。');
      setReport(result.data);
      if (data)
        setNotice(
          data.action === 'disable'
            ? '已停用。'
            : data.action === 'link'
              ? '支付链接已创建，下方可复制。'
              : '优惠码已创建，适用于本项目所有支付链接。',
        );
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
    const active = item.status === 'active';
    const subject = link ? '链接' : '优惠码';
    return (
      <article key={item.id} className="between" data-status={item.status}>
        <div>
          <b>
            {link ? '支付链接 · ' + item.id.slice(-6) : item.code + ' · 减免 ' + item.percentOff + '%'}
          </b>
          <span>{labels[item.status]}</span>
          <p>
            已用 {item.used} / {item.limit} ·{' '}
            {new Date(item.expiresAt).toLocaleString('zh-CN', { hour12: false })} 到期
          </p>
        </div>
        {active && (
          <div className="actions">
            {link && enabled && (
              <a href={item.url} target="_blank" rel="noreferrer">
                打开收银页 ↗
              </a>
            )}
            <button disabled={!ready || !enabled} onClick={() => void copy(link ? item.url : item.code)}>
              复制{subject}
            </button>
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
  const coupon = mode === 'coupon';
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
              <button aria-pressed={coupon} onClick={() => setMode('coupon')}>
                优惠码
              </button>
            </div>
            <form
              key={mode}
              onSubmit={(e) => {
                e.preventDefault();
                const form = new FormData(e.currentTarget);
                void update({
                  action: mode,
                  days: Number(form.get('days')),
                  limit: Number(form.get('limit')),
                  ...(coupon
                    ? { code: form.get('code'), percentOff: Number(form.get('discount')) }
                    : {}),
                });
              }}
            >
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
              <label>
                可用名额
                <input name="limit" required type="number" min={1} max={100} defaultValue={10} />
              </label>
              <button className="primary" disabled={!ready || !enabled}>
                {coupon ? '创建优惠码' : '创建支付链接'}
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
                  <h3>项目优惠码 · {report.coupons.length} / 24</h3>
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
