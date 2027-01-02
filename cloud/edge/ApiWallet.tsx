'use client';
import { useEffect, useState, useRef, useCallback } from 'react';

type Wallet = {
  mode: 'test';
  currency: 'CNY';
  revision: number;
  enabled: boolean;
  credited: number;
  spent: number;
  balance: number;
  depositLimit: number;
  deposits: { amount: number; created: string }[];
  months: { month: string; amount: number }[];
};
type Change =
  { action: 'topup'; amount: number; requestId: string } | { action: 'mode'; enabled: boolean };
const money = (n: number) => '¥' + (n / 100).toFixed(2);

export default function ApiWallet({ id }: { id: string }) {
  const [wallet, setWallet] = useState<Wallet>();
  const [draft, setDraft] = useState<Change>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);
  const load = useCallback(
    async (change?: Change, revision?: number) => {
      if (active.current) return;
      const ctrl = new AbortController();
      active.current = ctrl;
      const timeout = window.setTimeout(() => ctrl.abort(), 20000);
      setBusy(true);
      setMessage('');
      try {
        const response = await fetch('/console/projects/' + id + '/wallet', {
          signal: ctrl.signal,
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'error',
          ...(change && {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...change, revision, confirm: true }),
          }),
        });
        if ([401, 403, 404].includes(response.status)) {
          if (active.current === ctrl) setWallet(undefined);
          throw new Error();
        }
        if (!response.ok) throw new Error();
        const { data: w } = (await response.json()) as { data: Wallet };
        if (
          w?.mode !== 'test' ||
          w.currency !== 'CNY' ||
          typeof w.enabled !== 'boolean' ||
          ![w.balance, w.credited, w.spent, w.revision].every(
            (n) => Number.isSafeInteger(n) && n >= 0,
          ) ||
          w.balance !== w.credited - w.spent ||
          !Array.isArray(w.deposits) ||
          !Array.isArray(w.months)
        )
          throw new Error();
        if (ctrl !== active.current) return;
        setWallet(w);
        setDraft(undefined);
        setError(false);
        if (change)
          setMessage(
            change.action === 'topup'
              ? '已模拟充值 ' + money(change.amount) + '。'
              : w.enabled
                ? '已开启预付模式。'
                : '已关闭预付模式，余额保留。',
          );
      } catch {
        if (ctrl !== active.current) return;
        setError(true);
        setDraft(undefined);
        setMessage(
          change ? '变更结果未确认，请刷新余额核对记录。' : '暂时无法获取余额，请刷新或重新登录。',
        );
      } finally {
        window.clearTimeout(timeout);
        if (ctrl === active.current) {
          active.current = null;
          setBusy(false);
        }
      }
    },
    [id],
  );
  useEffect(() => {
    void load();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [load]);
  const select = (change: Change) => {
    setDraft(change);
    setMessage('');
  };
  return (
    <section aria-labelledby="wallet-title" id="api-wallet" className="card op-meter">
      <div className="between">
        <div className="actions">
          <h2 id="wallet-title">API 预付余额</h2>
          <span className="pill">模拟模式</span>
        </div>
        <button disabled={busy} onClick={() => void load()}>
          刷新余额
        </button>
      </div>
      {wallet && (
        <>
          <div className="meter-grid">
            <div>
              <span>当前余额 · {wallet.enabled ? '预付已开启' : '预付已关闭'}</span>
              <strong>{money(wallet.balance)}</strong>仅限本项目，跨月保留
            </div>
            <div>
              <span>累计模拟充值</span>
              <strong>{money(wallet.credited)}</strong>
              {wallet.deposits.length} / {wallet.depositLimit} 笔
            </div>
            <div>
              <span>累计抵扣</span>
              <strong>{money(wallet.spent)}</strong>仅计开启后的超额用量
            </div>
          </div>
          <p>
            每个 UTC 月前 100 次免费。开启后，新建 API 订单或预留超出免费额度时，每次抵扣
            ¥0.01。余额不足会暂停新的超额请求，已有订单和预留仍可处理。不会真实扣款。
          </p>
          {wallet.enabled && wallet.balance <= 10 && (
            <p className="wallet-warning" role="status">
              {wallet.balance
                ? '余额偏低，还可抵扣 ' + wallet.balance + ' 次。'
                : '余额为零，无法接收新的超额请求。'}
              可模拟充值或关闭预付模式。
            </p>
          )}
          {draft ? (
            <div className="wallet-confirm">
              <b>
                {draft.action === 'topup'
                  ? '确认模拟充值 ' + money(draft.amount) + '？'
                  : draft.enabled
                    ? '确认开启预付模式？'
                    : '确认关闭预付模式？'}
              </b>
              <p>
                {draft.action === 'topup'
                  ? '仅增加测试余额，不改变预付开关。'
                  : draft.enabled
                    ? '仅影响之后的超额用量，不追扣之前的费用。'
                    : '超额用量只做估算，已设的每月上限继续生效。'}
              </p>
              <div className="actions">
                <button disabled={busy} onClick={() => setDraft(undefined)}>
                  取消
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void load(draft, wallet.revision)}
                >
                  {draft.action === 'topup' ? '确认模拟充值' : '确认变更'}
                </button>
              </div>
            </div>
          ) : (
            <div className="between">
              <div className="actions">
                {[100, 500, 1000].map((amount) => (
                  <button
                    key={amount}
                    disabled={busy || error || wallet.deposits.length >= wallet.depositLimit}
                    onClick={() => select({ action: 'topup', amount, requestId: crypto.randomUUID() })}
                  >
                    模拟充值 {money(amount)}
                  </button>
                ))}
              </div>
              <button
                className={wallet.enabled ? '' : 'primary'}
                disabled={busy || error}
                onClick={() => select({ action: 'mode', enabled: !wallet.enabled })}
              >
                {wallet.enabled ? '关闭' : '开启'}预付模式
              </button>
            </div>
          )}
          <details>
            <summary>充值与抵扣记录</summary>
            <p>充值按本地时间显示。抵扣列出最近 12 个有抵扣的 UTC 月份，累计金额涵盖全部月份。</p>
            {!wallet.deposits.length && <p>暂时没有交易记录。</p>}
            {wallet.months.map((row) => (
              <div className="between" key={row.month}>
                <span>{row.month} UTC · 超额用量</span>
                <b>−{money(row.amount)}</b>
              </div>
            ))}
            {wallet.deposits.map((row, i) => (
              <div className="between" key={i}>
                <span>
                  {new Date(row.created).toLocaleString('zh-CN', { hour12: false })} · 模拟充值
                </span>
                <b>+{money(row.amount)}</b>
              </div>
            ))}
          </details>
        </>
      )}
      {(busy || message) && <p role={error ? 'alert' : 'status'}>{busy ? '正在核对余额…' : message}</p>}
    </section>
  );
}
