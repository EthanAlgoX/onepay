'use client';

import { PLAN_PRICE } from './tiers.mjs';
import { useCallback, useEffect, useRef, useState } from 'react';

const states = {
  registered: '已注册',
  pending: '待发放',
  settled: '已发放',
  reversed: '已撤销',
  clawback: '待冲回',
  recovered: '已冲回',
};
const metrics = {
  invited: '邀请注册',
  converted: '首次开通',
  pending: '待发放',
  settled: '已发放',
  clawback: '待冲回',
  reversed: '已撤销',
  recovered: '已冲回',
};
type Referral = {
  bps: number;
  id: string;
  merchantId?: string;
  status: keyof typeof states;
  amount: number;
  createdAt: string;
  updatedAt: string;
};
type Report = {
  referralBps: number;
  code?: string | null;
  items: Referral[];
  totals: Record<keyof typeof metrics, number>;
  nextCursor: string | null;
};
type Action = { generate: true } | { row: Referral; kind: 'settle' | 'recover' };
const usd = (cents: number) => 'US$' + (cents / 100).toFixed(2);
const localTime = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false });
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const refId = (id: string) => typeof id === 'string' && /^ref_[0-9a-f]{32}$/.test(id);
const isoTime = (s: string) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/.test(s) && Number.isFinite(Date.parse(s));

// Only export canonical, non-user-supplied fields. A referral link, signup
// email or unvalidated string must never end up in the downloadable report.
function valid(report: Report, operator: boolean) {
  return (
    (operator ||
      report.code === null ||
      (typeof report.code === 'string' && /^[0-9A-F]{16}$/.test(report.code))) &&
    (report.nextCursor === null || refId(report.nextCursor)) &&
    Object.keys(metrics).every((key) => count(report.totals[key as keyof typeof metrics])) &&
    Array.isArray(report.items) &&
    report.items.every(
      (row) =>
        refId(row.id) &&
        (!operator || (typeof row.merchantId === 'string' && /^m_[a-f0-9]{16}$/.test(row.merchantId))) &&
        typeof row.status === 'string' &&
        Object.hasOwn(states, row.status) &&
        count(row.amount) &&
        isoTime(row.createdAt) &&
        isoTime(row.updatedAt),
    )
  );
}

function exportRows(rows: Referral[], operator: boolean) {
  const heading = [
    'referralId',
    ...(operator ? ['merchantId'] : []),
    'status',
    'amountUSDCents',
    'registeredAtUTC',
    'updatedAtUTC',
  ];
  const records = rows.map((row) => [
    row.id,
    ...(operator ? [row.merchantId] : []),
    row.status,
    row.amount,
    row.createdAt,
    row.updatedAt,
  ]);
  const csv = [heading, ...records].map((line) => line.join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv, '\r\n'], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'onepay-referrals-' + new Date().toISOString().slice(0, 10) + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Share({
  code,
  busy,
  generate,
  rate,
}: {
  rate: number;
  code?: string | null;
  busy: boolean;
  generate: () => void;
}) {
  const [message, notify] = useState('');
  const link = code ? window.location.origin + '/signup?ref=' + code : '';
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      notify(label + '已复制。');
    } catch {
      notify('浏览器未允许复制，请选中' + label + '手动复制。');
    }
  }
  return (
    <section className="ref-share" aria-label="邀请新商户">
      <div className="card ref-offer">
        <span>首次开通永久 Pro · 模拟返佣比例</span>
        <strong>{rate / 100}%</strong>
        <p>
          新受邀商户首次模拟支付 {usd(PLAN_PRICE)} 开通永久 Pro，你将获得{' '}
          <b>{usd(Math.round((PLAN_PRICE * rate) / 10000))}</b> 模拟返佣。
        </p>
      </div>
      <div className="card stack ref-link">
        {code ? (
          <>
            {[
              ['邀请链接', link, '复制链接'],
              ['邀请码', code, '复制邀请码'],
            ].map(([label, value, caption]) => (
              <div key={label}>
                <label>
                  {label}
                  <input readOnly value={value} onFocus={(event) => event.currentTarget.select()} />
                </label>
                <button disabled={busy} onClick={() => void copy(value, label)}>
                  {caption}
                </button>
              </div>
            ))}
            <p className="sub" role="status">
              {message || '仅新商户在邮箱注册时可以绑定一次。'}
            </p>
          </>
        ) : (
          <>
            <h2>邀请新商户</h2>
            <p className="sub">
              把专属链接或邀请码分享给开发者。对方使用邮箱注册时绑定一次，已有账号无法补填。
            </p>
            <div>
              <button className="primary" disabled={busy} onClick={generate}>
                生成邀请链接
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function Totals({ totals }: { totals: Report['totals'] }) {
  return (
    <section className="card ref-totals" aria-label="全部邀请汇总">
      <dl>
        {(Object.keys(metrics) as (keyof typeof metrics)[]).map((k) => (
          <div key={k}>
            <dt>{metrics[k]}</dt>
            <dd data-ref-total={k}>
              {k === 'invited' || k === 'converted' ? totals[k] + ' 人' : usd(totals[k])}
            </dd>
          </div>
        ))}
      </dl>
      <p className="sub">汇总全部邀请。首次开通人数包含已退款商户，每笔返佣只计入当前状态。</p>
    </section>
  );
}

function RecordRow({
  row,
  operator,
  busy,
  confirm,
}: {
  row: Referral;
  operator: boolean;
  busy: boolean;
  confirm: (row: Referral) => void;
}) {
  return (
    <li className="ref-row" data-status={row.status}>
      <div>
        {operator && (
          <div>
            邀请方 <code>{row.merchantId}</code>
          </div>
        )}
        <code>{row.id}</code>
        <p className="sub">
          返佣 {row.bps / 100}% · 注册于 <time dateTime={row.createdAt}>{localTime(row.createdAt)}</time>
        </p>
      </div>
      <div>
        <div className="ref-balance">
          <span>{states[row.status]}</span>
          <b>{row.status === 'registered' ? '—' : usd(row.amount)}</b>
        </div>
        <p className="sub">
          更新于 <time dateTime={row.updatedAt}>{localTime(row.updatedAt)}</time>
        </p>
      </div>
      {operator && (
        <div>
          {(row.status === 'pending' || row.status === 'clawback') && (
            <button disabled={busy} onClick={() => confirm(row)}>
              {row.status === 'pending' ? '模拟发放' : '模拟冲回'}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function ReferralPanel({ onExpired }: { onExpired?: () => void }) {
  const operator = !!onExpired;
  const [report, setReport] = useState<Report>();
  const [pages, setPages] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [expired, setExpired] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const records = useRef<HTMLHeadingElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (error || notice || expired) heading.current?.scrollIntoView({ block: 'nearest' });
  }, [error, notice, expired]);
  const request = useCallback(
    async (cursors: string[] = [], action?: Action) => {
      if (active.current) return;
      const ctrl = new AbortController();
      active.current = ctrl;
      const timer = window.setTimeout(() => ctrl.abort(), 20000);
      setBusy(true);
      setNotice('');
      setError('');
      try {
        const cursor = cursors.at(-1);
        let path = operator ? '/ops-api/referrals' : '/console/referrals';
        let body;
        if (action && 'row' in action) {
          path += '/' + action.row.id + '/' + action.kind;
          body = { amount: action.row.amount, confirm: true };
        } else if (action) body = {};
        else if (cursor) path += '?cursor=' + encodeURIComponent(cursor);
        const res = await fetch(path, {
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          signal: ctrl.signal,
          ...(body && {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
        });
        if (active.current !== ctrl) return;
        if (res.status === 401) {
          setReport(undefined);
          setExpired(true);
          onExpired?.();
          return;
        }
        if (res.status === 409 || res.status === 403) {
          setError(
            res.status === 409
              ? '返佣状态已变化，或当前账号参与了这次邀请。请用独立运营身份刷新核对。'
              : '当前身份无法执行此操作，请核对运营权限。',
          );
          return;
        }
        if (!res.ok) throw Error();
        const { data } = (await res.json()) as { data: Report };
        if (!valid(data, operator)) throw Error();
        if (active.current !== ctrl) return;
        setReport(data);
        setExpired(false);
        setPages(cursors);
        if (action && 'row' in action) {
          setNotice(
            (action.kind === 'settle' ? '已模拟发放 ' : '已模拟冲回 ') +
              usd(action.row.amount) +
              '。记录已刷新至第一页。',
          );
        }
      } catch {
        if (active.current === ctrl)
          setError(action ? '操作结果待确认，请刷新记录后核对。' : '暂时无法读取邀请记录，请刷新重试。');
      } finally {
        window.clearTimeout(timer);
        if (active.current === ctrl) {
          active.current = null;
          setBusy(false);
        }
      }
    },
    [operator, onExpired],
  );

  useEffect(() => {
    void request();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [request]);

  async function turnPage(cursors: string[]) {
    await request(cursors);
    records.current?.focus();
  }
  function confirm(row: Referral) {
    const kind = row.status === 'pending' ? 'settle' : 'recover';
    const verb = kind === 'settle' ? '模拟发放' : '模拟冲回';
    if (
      !window.confirm(
        '确认' +
          verb +
          ' ' +
          usd(row.amount) +
          '？\n邀请方 ' +
          row.merchantId +
          '\n记录 ' +
          row.id +
          '\n仅更新测试记录，不转账、不扣款。',
      )
    )
      return;
    void request([], { row, kind });
  }
  const locked = busy || !!error;
  return (
    <div className="ref-panel stack" aria-busy={busy} data-operator={operator}>
      <div className="between">
        <div className="actions">
          <h1>邀请返佣</h1>
          <span className="pill">模拟模式</span>
        </div>
        <button disabled={busy} onClick={() => void request()}>
          刷新记录
        </button>
      </div>
      {expired && (
        <p role="alert" className="alert">
          登录已过期，请<a href="/login?next=referrals">重新登录</a>。
        </p>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="note">
          {notice}
        </p>
      )}
      {busy && !report && <p role="status">正在读取邀请记录…</p>}
      {report && (
        <>
          {!operator && (
            <Share
              code={report.code}
              rate={report.referralBps}
              busy={locked}
              generate={() => void request([], { generate: true })}
            />
          )}
          <Totals totals={report.totals} />
          <section className="card ref-history">
            <div className="between">
              <h2 ref={records} tabIndex={-1}>
                邀请记录
              </h2>
              <button
                disabled={locked || !report.items.length}
                onClick={() => {
                  try {
                    exportRows(report.items, operator);
                  } catch {
                    setError('导出失败，请刷新记录后重试。');
                  }
                }}
              >
                导出 CSV
              </button>
            </div>
            <p className="sub">
              按注册时间从新到旧排列，显示本地时间。CSV 只导出本页，时间为 UTC，金额单位为美分。
            </p>
            {!report.items.length ? (
              <p className="ref-empty">
                {operator ? '暂无邀请记录。' : '新商户通过邀请注册后，可在这里跟踪开通和返佣状态。'}
              </p>
            ) : (
              <ul>
                {report.items.map((row) => (
                  <RecordRow
                    key={row.id}
                    row={row}
                    operator={operator}
                    busy={locked}
                    confirm={confirm}
                  />
                ))}
              </ul>
            )}
            {(report.nextCursor || pages.length > 0) && (
              <div className="between ref-pages">
                <span className="sub" role="status">
                  第 {pages.length + 1} 页 · 本页 {report.items.length} 人
                </span>
                <div className="actions">
                  <button
                    disabled={locked || !pages.length}
                    onClick={() => void turnPage(pages.slice(0, -1))}
                  >
                    上一页
                  </button>
                  <button
                    disabled={locked || !report.nextCursor}
                    onClick={() => void turnPage([...pages, report.nextCursor!])}
                  >
                    下一页
                  </button>
                </div>
              </div>
            )}
          </section>
          <div className="sub ref-rules">
            <h2>返佣规则</h2>
            <p>
              新商户仅可在邮箱注册时绑定一位邀请人。30 天方案不参与返佣。首次模拟开通永久 Pro 后，按
              注册时的比例计佣，由运营员确认模拟发放。当前新注册比例为 {report.referralBps / 100}%。
            </p>
            <p>发放前退款会撤销返佣，发放后退款需运营员确认模拟冲回。再次开通不重复返佣。</p>
            <p>所有金额仅供测试，不可提现，不发邮件，不影响项目订单及佣金。</p>
          </div>
        </>
      )}
    </div>
  );
}

export default function Referrals() {
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  return (
    <div className="op-referrals">
      <header>
        <div className="bar">
          <a className="brand" href="/">
            <img src="/favicon.svg" width="32" height="32" alt="" />
            OnePay<span>商户中心</span>
          </a>
          <a href="/merchant">返回工作台</a>
        </div>
      </header>
      <main>
        <ReferralPanel />
      </main>
    </div>
  );
}
