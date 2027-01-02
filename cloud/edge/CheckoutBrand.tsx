'use client';

import { useEffect, useState, useRef } from 'react';
import CustomDomain from './CustomDomain';
import { themes } from '../pages.mjs';
import type { Project } from './onboarding';

type Theme = keyof typeof themes;
type Brand = { name: string; note: string; theme: Theme; whiteLabel?: boolean };
type Report = { revision: number; brand: Brand | null };
const empty: Brand = { name: '', note: '', theme: 'violet' };

export default function CheckoutBrand({ project, busy }: { project: Project; busy: boolean }) {
  const [report, setReport] = useState<Report>();
  const [draft, setDraft] = useState(empty);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const panel = useRef<HTMLDetailsElement>(null);
  const pending = useRef<AbortController | null>(null);
  const color = themes[draft.theme].color;
  const disabled = busy || loading;
  useEffect(() => {
    function focus() {
      if (location.hash === '#brand' && panel.current) {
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
  }, [project.id]);

  async function load(action?: 'save' | 'reset') {
    if (pending.current) return;
    if (action === 'reset' && !confirm('恢复 OnePay 默认收银台？项目价格和已创建的链接保持不变。'))
      return;
    const controller = new AbortController();
    pending.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 20000);
    setLoading(true);
    setNotice('');
    setError('');
    try {
      const response = await fetch('/console/projects/' + project.id + '/brand', {
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
        ...(action
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                action,
                revision: report?.revision,
                ...(action === 'save' ? draft : {}),
              }),
            }
          : {}),
      });
      const result = (await response.json()) as { data: Report; error?: { message: string } };
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) setReport(undefined);
        setError(result.error?.message || '请刷新后重试。');
        return;
      }
      setReport(result.data);
      setDraft(result.data.brand ?? empty);
      if (action) setNotice(action === 'save' ? '已保存，重新打开收银页即可查看。' : '已恢复默认样式。');
    } catch {
      setError('暂时无法确认设置，请刷新后核对。');
    } finally {
      window.clearTimeout(timer);
      pending.current = null;
      setLoading(false);
    }
  }
  const title = draft.name.trim() || '你的品牌';
  return (
    <details
      className="card op-brand"
      ref={panel}
      id="brand"
      onToggle={(e) => {
        if (e.currentTarget.open && !report) void load();
      }}
    >
      <summary>收银台品牌设置</summary>
      <div className="between">
        <p>设置项目的品牌名称、说明和主题色。支付链接、嵌入组件和 API 订单共用同一套样式。</p>
        <button className="link" disabled={disabled} onClick={() => void load()}>
          刷新设置
        </button>
      </div>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {report && (
        <div className="op-brand-grid">
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void load('save');
            }}
            onChange={() => setNotice('')}
          >
            <label>
              品牌名称
              <input
                value={draft.name}
                required
                maxLength={24}
                placeholder="例如 墨语工作室"
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              简短说明（选填）
              <input
                value={draft.note}
                maxLength={48}
                placeholder="例如 让每一句文案更精炼"
                onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              />
            </label>
            <fieldset>
              <legend>主题色</legend>
              <div className="actions">
                {(Object.keys(themes) as Theme[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={key === draft.theme}
                    onClick={() => {
                      setDraft({ ...draft, theme: key });
                      setNotice('');
                    }}
                  >
                    <i style={{ background: themes[key].color }} />
                    {themes[key].label}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="op-tick">
              <input
                type="checkbox"
                checked={draft.whiteLabel ?? false}
                onChange={(e) => setDraft({ ...draft, whiteLabel: e.target.checked })}
              />
              白标收银台 · 隐藏 OnePay 标识，保留模拟提示
            </label>
            <div className="actions">
              <button className="primary" disabled={disabled || !draft.name.trim()}>
                保存品牌
              </button>
              <button
                type="button"
                disabled={disabled || !report.brand}
                onClick={() => void load('reset')}
              >
                恢复默认
              </button>
            </div>
            <p role="status">{notice}</p>
          </form>
          <aside aria-label="品牌预览">
            <div className="op-brand-mock" style={{ borderTopColor: color }}>
              <b>
                <i style={{ background: color }}>{Array.from(title)[0]}</i>
                {title}
              </b>
              {draft.note.trim() && <p>{draft.note}</p>}
              <hr />
              <strong style={{ color }}>{project.name}</strong>
              <h3>选择模拟支付渠道</h3>
              <p>
                {project.offer.pack} 次 · {project.billing === 'monthly' ? '月订阅' : '一次性购买'}
              </p>
              <div>
                支付宝 <b>¥{(project.offer.cny / 100).toFixed(2)}</b>
              </div>
              {project.channels?.includes('wechat') && (
                <div>
                  微信支付 <b>¥{(project.offer.cny / 100).toFixed(2)}</b>
                </div>
              )}
              <div>
                Creem <b>US${(project.offer.usd / 100).toFixed(2)}</b>
              </div>
              {project.channels?.includes('stripe') && (
                <div>
                  Stripe <b>US${(project.offer.usd / 100).toFixed(2)}</b>
                </div>
              )}
              <span style={{ background: color }}>预览实付金额</span>
            </div>
            <p>{draft.whiteLabel ? '白标预览' : '样式预览'} · 不创建订单</p>
          </aside>
        </div>
      )}
      {report && <CustomDomain key={project.id} id={project.id} busy={disabled} />}
    </details>
  );
}
