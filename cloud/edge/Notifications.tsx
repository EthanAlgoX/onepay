'use client';
import { useEffect, useState, useRef } from 'react';

const kinds = { orders: '付款与退款', subscriptions: '取消订阅', settlements: '结算审核' };
const statuses = {
  queued: '待发送',
  sending: '发送中',
  sent: '已交给邮件服务',
  failed: '投递失败',
  limited: '超过限额',
  preview: '仅预览',
  cancelled: '已取消',
};
type Topic = keyof typeof kinds;
type Preferences = { mode: 'off' | 'preview' | 'email'; topics: Topic[] };
type Report = Preferences & {
  revision: number;
  available: boolean;
  verifiedEmail: boolean;
  dropped: number;
  items: {
    id: string;
    subject: string;
    text: string;
    created: number;
    status: keyof typeof statuses;
    canRetry: boolean;
  }[];
};

export default function Notifications({ id, busy }: { id: string; busy: boolean }) {
  const [report, setReport] = useState<Report>();
  const [draft, setDraft] = useState<Preferences>({ mode: 'off', topics: [] });
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState('');
  const panel = useRef<HTMLDetailsElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    function focus() {
      if (location.hash === '#notifications' && panel.current) {
        panel.current.open = true;
        panel.current.scrollIntoView({ block: 'start' });
      }
    }
    focus();
    window.addEventListener('hashchange', focus);
    return () => {
      window.removeEventListener('hashchange', focus);
      request.current?.abort();
    };
  }, [id]);
  const changed = report && (draft.mode !== report.mode || draft.topics.join() !== report.topics.join());
  const canMail = report?.available && report.verifiedEmail;
  const locked = busy || loading;
  async function update(action?: 'save' | 'test' | 'retry', noticeId?: string) {
    if (request.current) return;
    const sending = action === 'save' ? draft.mode === 'email' : report?.mode === 'email';
    if (
      action &&
      sending &&
      !window.confirm(
        action === 'save'
          ? '开启真实邮件投递到当前账号的已验证邮箱？每个项目每天最多尝试 10 次。'
          : '现在发送一封真实邮件到当前账号的已验证邮箱？',
      )
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setInfo('');
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/console/projects/' + id + '/notifications', {
        signal: controller.signal,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        ...(action
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action,
                revision: report?.revision,
                ...(action === 'save' ? draft : {}),
                id: noticeId,
                confirm: sending,
              }),
            }
          : {}),
      });
      const result = (await response.json()) as { data?: Report; error?: { message: string } };
      if (!response.ok || !result.data) {
        if ([401, 403, 404].includes(response.status)) setReport(undefined);
        setInfo(result.error?.message || '读取失败，请刷新通知。');
        return;
      }
      const data: Report = result.data;
      setReport(data);
      setDraft({ mode: data.mode, topics: data.topics });
      if (action)
        setInfo(
          action === 'save'
            ? '通知设置已保存。'
            : sending
              ? '请刷新查看邮件投递状态。'
              : '已生成测试预览。',
        );
    } catch {
      setInfo('无法连接，请刷新通知核对状态。');
    } finally {
      clearTimeout(timeout);
      request.current = null;
      setLoading(false);
    }
  }
  return (
    <details
      className="card op-notices"
      id="notifications"
      ref={panel}
      onToggle={(e) => {
        if (e.currentTarget.open) void update();
      }}
    >
      <summary>商户通知与邮件预览</summary>
      <div className="between">
        <p>只接收开启后的事件，最多保留 30 条。关闭后保留历史记录。</p>
        <button type="button" className="link" disabled={locked} onClick={() => void update()}>
          刷新通知
        </button>
      </div>
      {report && (
        <>
          <div className="actions">
            <label>
              通知方式{' '}
              <select
                disabled={locked}
                value={draft.mode}
                onChange={(e) =>
                  setDraft({
                    mode: e.target.value as Preferences['mode'],
                    topics: e.target.value === 'off' ? report.topics : draft.topics,
                  })
                }
              >
                <option value="off">关闭</option>
                <option value="preview">仅工作台预览</option>
                <option disabled={!canMail} value="email">
                  发送到验证邮箱
                </option>
              </select>
            </label>
            {(Object.keys(kinds) as Topic[]).map((t) => (
              <label className="op-tick" key={t}>
                <input
                  type="checkbox"
                  disabled={locked || draft.mode === 'off'}
                  checked={draft.topics.includes(t)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      topics: e.target.checked
                        ? [...draft.topics, t]
                        : draft.topics.filter((k) => k !== t),
                    })
                  }
                />
                {kinds[t]}
              </label>
            ))}
          </div>
          {!report.available ? (
            <p>本站暂未开启邮件外发。选择预览即可查看通知，无需发信。</p>
          ) : !report.verifiedEmail ? (
            <p>
              外发仅支持已验证的独立邮箱账号。<a href="/security">查看账号安全</a>
            </p>
          ) : (
            <p>仅发至当前账号的验证邮箱。每个项目每天最多尝试 10 次，按 UTC 零点重置。</p>
          )}
          <div className="actions">
            <button
              type="button"
              className="primary"
              disabled={
                locked || !changed || !draft.topics.length || (draft.mode === 'email' && !canMail)
              }
              onClick={() => void update('save')}
            >
              保存通知设置
            </button>
            <button
              type="button"
              disabled={
                locked || changed || report.mode === 'off' || (report.mode === 'email' && !canMail)
              }
              onClick={() => void update('test')}
            >
              {report.mode === 'email' ? '发送测试邮件' : '生成测试预览'}
            </button>
          </div>
          {report.dropped > 0 && <p>通知队列已满，累计跳过 {report.dropped} 条。</p>}
        </>
      )}
      <p role="status">{loading ? '正在读取通知…' : info}</p>
      {report?.items.map((item) => (
        <details key={item.id} className="op-mail-item">
          <summary>
            {item.subject} · {statuses[item.status]}
            <time dateTime={new Date(item.created).toISOString()}>
              {new Date(item.created).toLocaleString('zh-CN')}
            </time>
          </summary>
          <p>{item.text}</p>
          {item.canRetry && (
            <button
              type="button"
              disabled={locked || changed}
              onClick={() => void update('retry', item.id)}
            >
              重试投递
            </button>
          )}
        </details>
      ))}
    </details>
  );
}
