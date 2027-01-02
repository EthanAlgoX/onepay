'use client';

import { useEffect, useRef, useState } from 'react';
type Entry = {
  domain: string;
  record: string;
  value: string;
  verified: boolean;
  expiresAt: number | null;
  worker: string | null;
};
type Report = { revision: number; entry: Entry | null };

function download(source: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([source], { type: 'text/javascript;charset=utf-8' }));
  link.download = 'onepay-checkout-worker.js';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export default function CustomDomain({ id, busy }: { id: string; busy: boolean }) {
  const [report, setReport] = useState<Report>();
  const [host, setHost] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );
  const disabled = busy || loading;
  const entry = report?.entry;
  async function update(action?: 'configure' | 'verify' | 'remove') {
    if (request.current) return;
    if (
      action === 'remove' &&
      !window.confirm('移除域名后，此域名上的收银链接将立即停止工作。继续移除？')
    )
      return;
    setError('');
    setLoading(true);
    const ctl = new AbortController();
    request.current = ctl;
    const timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const res = await fetch('/console/projects/' + id + '/domain', {
        signal: ctl.signal,
        cache: 'no-store',
        redirect: 'error',
        credentials: 'same-origin',
        ...(action
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action,
                revision: report?.revision,
                ...(action === 'configure'
                  ? { domain: host, confirm: true }
                  : action === 'remove'
                    ? { confirm: true }
                    : {}),
              }),
            }
          : {}),
      });
      const data = (await res.json()) as { data?: Report; error?: { message: string } };
      if (!res.ok || !data.data) {
        if ([401, 403, 404].includes(res.status)) setReport(undefined);
        setError(data.error?.message ?? '无法更新域名，请刷新核对。');
        return;
      }
      setReport(data.data);
      if (action === 'remove') setHost('');
    } catch {
      setError('连接失败，请刷新域名核对设置。');
    } finally {
      clearTimeout(timer);
      setLoading(false);
      request.current = null;
    }
  }
  return (
    <details
      className="op-domain"
      onToggle={(e) => {
        if (e.currentTarget.open) void update();
      }}
    >
      <summary>自有域名收银台</summary>
      <div className="between">
        <p>为这个项目准备专用 HTTPS 子域名。验证通过后，在自己的 Cloudflare 账号部署收银台 Worker。</p>
        <button type="button" className="link" disabled={disabled} onClick={() => void update()}>
          刷新域名
        </button>
      </div>
      {report &&
        (!entry ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void update('configure');
            }}
          >
            <label>
              收银台子域名
              <input
                value={host}
                placeholder="pay.example.com"
                maxLength={235}
                autoComplete="off"
                required
                disabled={disabled}
                onChange={(e) => setHost(e.target.value)}
              />
            </label>
            <button className="primary" disabled={disabled || !host.trim()}>
              生成 TXT 记录
            </button>
          </form>
        ) : (
          <>
            <strong>
              {entry.domain} · {entry.verified ? '已验证' : entry.expiresAt ? '验证已过期' : '待验证'}
            </strong>
            <p>
              在 DNS 服务商添加 TXT 记录。部分服务商会自动补全主域名。只需填写一次完整域名。验证时会向
              Google 公共 DNS 查询此记录。
            </p>
            <div className="op-domain-dns">
              <label>
                记录名称
                <input readOnly value={entry.record} onFocus={(e) => e.target.select()} />
              </label>
              <label>
                记录内容
                <input readOnly value={entry.value} onFocus={(e) => e.target.select()} />
              </label>
            </div>
            <div className="actions">
              <button type="button" disabled={disabled} onClick={() => void update('verify')}>
                {entry.verified ? '重新验证' : '验证域名'}
              </button>
              <button type="button" disabled={disabled} onClick={() => void update('remove')}>
                移除域名
              </button>
            </div>
            {entry.verified && entry.expiresAt && (
              <>
                <p>
                  验证有效至 {new Date(entry.expiresAt).toISOString().slice(0, 10)} UTC。请保留 TXT
                  记录并在到期前重新验证。
                </p>
                {entry.worker ? (
                  <button type="button" onClick={() => download(entry.worker!)}>
                    下载收银台 Worker
                  </button>
                ) : (
                  <p>请在 HTTPS 站点下载 Worker。</p>
                )}
                <p>
                  部署后回到「支付链接与优惠码」，刷新列表后点「复制自有域名链接」。域名验证不会自动修改
                  DNS 或部署服务。
                </p>
              </>
            )}
          </>
        ))}
      {(loading || error) && <p role="status">{loading ? '正在核对域名…' : error}</p>}
      <a
        href="https://github.com/EthanAlgoX/onepay/blob/main/docs/custom-domain.md"
        target="_blank"
        rel="noreferrer"
      >
        查看域名接入与解绑步骤
      </a>
    </details>
  );
}
