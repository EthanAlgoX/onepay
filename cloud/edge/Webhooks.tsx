'use client';
import { useEffect, useRef, useState } from 'react';

const statusNames = { queued: '待投递', sending: '投递中', delivered: '已送达', failed: '投递失败' };
type Item = {
  event: { id: string; type: string; createdAt: string; data: Record<string, unknown> };
  status: keyof typeof statusNames;
  attempts: number;
  nextAt: number;
  lastCode?: number;
};
type Ledger = { active: boolean; revision: number; dropped: number; events: Item[] };
type Action = 'enable' | 'disable' | 'rotate' | 'test' | 'retry';
const confirmations = {
  disable: '停用后，转发令牌立即失效。停用期间不记录新事件，重新启用后继续投递原队列。',
  enable: '启用后，项目将记录新的模拟事件，供你的转发器领取。不记录以往订单。',
  rotate: '旧令牌将立即失效，请更新运行中的转发器。未确认的事件可能再次投递。',
  retry: '重新投递此事件？事件编号不变，不会再次执行订单操作。',
  test: '',
};

export default function Webhooks({ id, busy }: { id: string; busy: boolean }) {
  const [data, setData] = useState<Ledger>();
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(0);
  const panel = useRef<HTMLDetailsElement>(null);
  const pending = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const [source, setSource] = useState('');

  useEffect(() => {
    setSource(location.origin);
    function open() {
      if (location.hash === '#webhooks' && panel.current) {
        panel.current.open = true;
        panel.current.scrollIntoView({ block: 'start' });
      }
    }
    open();
    window.addEventListener('hashchange', open);
    return () => {
      window.removeEventListener('hashchange', open);
      pending.current?.abort();
    };
  }, [id]);
  useEffect(() => {
    if (!token) return;
    const clear = () => setToken('');
    const timeout = setTimeout(clear, 60000);
    window.addEventListener('pagehide', clear);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('pagehide', clear);
    };
  }, [token]);

  const disabled = busy || loading;
  async function load(action?: Action, eventId?: string) {
    if (pending.current || (action && (!data || busy))) return;
    if (action && confirmations[action] && !confirm(confirmations[action])) return;
    const ctrl = new AbortController();
    pending.current = ctrl;
    const version = generation.current;
    const timer = setTimeout(() => ctrl.abort(), 15000);
    setLoading(true);
    setError('');
    setNote('');
    try {
      const r = await fetch('/console/projects/' + id + '/webhooks', {
        method: action ? 'POST' : 'GET',
        headers: action ? { 'Content-Type': 'application/json' } : undefined,
        body: action ? JSON.stringify({ action, revision: data?.revision, eventId }) : undefined,
        cache: 'no-store',
        redirect: 'error',
        signal: ctrl.signal,
        credentials: 'same-origin',
      });
      const result = (await r.json()) as {
        data: Ledger & { token?: string };
        error?: { message: string };
      };
      if (!r.ok) {
        setError(result.error?.message || '通知状态已变化，请刷新。');
        return;
      }
      const next = result.data;
      const { token: issued, ...ledger } = next;
      if (!ledger.active || issued)
        setToken(panel.current?.open && version === generation.current ? (issued ?? '') : '');
      setPage(0);
      setData(ledger);
      if (action === 'test' || action === 'retry')
        setNote('事件已排队。启动转发器后刷新通知，查看投递结果。');
    } catch {
      setError('未能确认结果，请刷新通知后再操作。');
    } finally {
      clearTimeout(timer);
      pending.current = null;
      setLoading(false);
    }
  }
  const waiting =
    data?.events.filter((x) => x.status === 'queued' || x.status === 'sending').length ?? 0;
  return (
    <details
      id="webhooks"
      ref={panel}
      className="card op-hooks"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
        else {
          generation.current++;
          setToken('');
        }
      }}
    >
      <summary>Webhook 事件通知{data && (data.active ? ' · 已开启' : ' · 已停用')}</summary>
      <div className="stack">
        <p className="sub">
          将模拟订单、退款、订阅和结算事件转发到你的应用。目标地址与签名密钥仅在你自己的转发器配置。
        </p>
        <div className="actions">
          {data &&
            (data.active ? (
              <>
                <button className="primary" disabled={disabled} onClick={() => load('test')}>
                  发送测试事件
                </button>
                <button disabled={disabled} onClick={() => load('rotate')}>
                  轮换转发令牌
                </button>
                <button disabled={disabled} onClick={() => load('disable')}>
                  停用通知
                </button>
              </>
            ) : (
              <button disabled={disabled} className="primary" onClick={() => load('enable')}>
                开启通知
              </button>
            ))}
          <button disabled={loading} onClick={() => load()}>
            {loading ? '读取中…' : '刷新通知'}
          </button>
        </div>
        {token && (
          <aside className="card secure">
            <strong>保存转发令牌</strong>
            <p className="sub">
              仅此一次可见，60 秒后或收起面板后隐藏。请勿写入代码、聊天或浏览器配置。
            </p>
            <details>
              <summary>显示转发令牌</summary>
              <code>{token}</code>
            </details>
            <div className="actions">
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(token);
                    setNote('已复制转发令牌。');
                  } catch {
                    setError('复制失败，请展开令牌并手动保存。');
                  }
                }}
              >
                复制转发令牌
              </button>
              <button onClick={() => setToken('')}>隐藏转发令牌</button>
            </div>
          </aside>
        )}
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        {note && (
          <p className="note" role="status">
            {note}
          </p>
        )}
        <div className="op-hook-start">
          <b>先用本机接收测试事件</b>
          <p>在终端运行命令，按提示粘贴转发令牌。保持终端运行，点击「发送测试事件」后刷新通知。</p>
          <code>
            ONEPAY_WEBHOOK_SOURCE={source} npx https://onepay.runs-at.dev/cli.tgz webhook --demo
          </code>
          <p>演示模式仅领取 webhook.test。要接收订单、退款等事件，请配置应用接收端。</p>
          <a
            href="https://github.com/EthanAlgoX/onepay/blob/main/docs/webhooks.md"
            target="_blank"
            rel="noreferrer"
          >
            配置应用接收端与签名验证
          </a>
        </div>
        {data && (
          <>
            <div className="between">
              <h3>通知记录 · {data.events.length} / 50</h3>
              <span className="sub">
                待处理 {waiting} · 失败 {data.events.filter((i) => i.status === 'failed').length}
              </span>
            </div>
            {data.dropped > 0 && (
              <p role="alert" className="alert">
                队列曾满，累计有 {data.dropped} 条通知未入队。请核对订单并补齐业务记录。
              </p>
            )}
            {!data.events.length && <p className="sub">暂无通知。仅记录开启后的新事件。</p>}
            {data.events
              .slice(page * 5, page * 5 + 5)
              .map(({ event, status, attempts, nextAt, lastCode }) => (
                <details className="op-hook-row" key={event.id}>
                  <summary>
                    <span>{event.type}</span> <span data-status={status}>{statusNames[status]}</span>
                    <span>{event.createdAt.slice(0, 19).replace('T', ' ')} UTC</span>
                  </summary>
                  <div className="between">
                    <p className="sub">
                      已尝试 {attempts} 次{' '}
                      {lastCode === undefined
                        ? ''
                        : lastCode === 0
                          ? '· 连接失败或超时'
                          : '· HTTP ' + lastCode}
                      {status === 'queued' && attempts > 0
                        ? ' · 可重试时间 ' + new Date(nextAt).toISOString().slice(11, 19) + ' UTC'
                        : ''}
                    </p>
                    {(status === 'failed' || status === 'delivered') && data.active && (
                      <button disabled={disabled} onClick={() => load('retry', event.id)}>
                        重新投递
                      </button>
                    )}
                  </div>
                  <pre>{JSON.stringify(event, null, 2)}</pre>
                </details>
              ))}
            {data.events.length > 5 && (
              <div className="actions">
                <button disabled={page === 0} onClick={() => setPage(page - 1)}>
                  上一页
                </button>
                <span>第 {page + 1} 页</span>
                <button
                  disabled={(page + 1) * 5 >= data.events.length}
                  onClick={() => setPage(page + 1)}
                >
                  下一页
                </button>
              </div>
            )}
            <p className="sub">
              最多保留 50 条，优先清理已送达的事件。请保持转发器运行，投递失败最多尝试 5
              次。接收端应按事件编号去重。
            </p>
          </>
        )}
      </div>
    </details>
  );
}
