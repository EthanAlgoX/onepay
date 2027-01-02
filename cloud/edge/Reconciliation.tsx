'use client';

import { useEffect, useState } from 'react';
import { compareStatement, maxFileSize, reportCSV } from './reconciliation.mjs';

type Unit = 'CNY' | 'USD';
type Totals = {
  sales: number;
  refunds: number;
  gross: number;
  reversed: number;
  fee: number;
  net: number;
};
type Issue = {
  code: string;
  orderId?: string;
  batchId?: string;
  kind?: string;
  currency?: Unit;
  field?: string;
  expected?: number;
  recorded?: number | null;
  fields?: string[];
};
type Entry = {
  orderId: string;
  batchId: string | null;
  kind: 'sale' | 'refund';
  currency: Unit;
  amount: number;
  fee: number;
  net: number;
  createdAt: string | null;
};
type Report = {
  mode: 'test';
  asOf: string;
  batchCount: number;
  posted: Record<Unit, Totals>;
  pending: Record<Unit, Totals>;
  rows: Entry[];
  issues: Issue[];
};
type Comparison = { batchId: string; matched: number; issues: Issue[] };

const names: Record<string, string> = {
  duplicate_batch: '批次重复',
  duplicate_order: '订单重复',
  unexpected_entry: '状态与出账记录冲突',
  refund_before_sale: '退款早于收款出账',
  missing_batch: '找不到关联批次',
  empty_batch: '空批次',
  total_mismatch: '批次汇总不符',
  duplicate: '重复行',
  extra: '多余行',
  changed: '内容不符',
  missing: '缺少明细',
  sales: '收款笔数',
  refunds: '退款笔数',
  gross: '收款',
  reversed: '退款',
  fee: '服务费',
  net: '净额',
  amount: '金额',
  currency: '币种',
  createdAt: '出账时间',
};
const money = (unit: Unit, n: number) =>
  (n < 0 ? '−' : '') + (unit === 'CNY' ? '¥' : 'US$') + (Math.abs(n) / 100).toFixed(2);
const kindName = (kind: string) => (kind === 'sale' ? '收款' : '退款');
const status = (row: Entry) => (!row.batchId ? '待入账' : row.createdAt ? '已出账' : '批次缺失');

function download(report: Report) {
  const blob = new Blob([reportCSV(report)], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'onepay-reconciliation-' + report.asOf.slice(0, 10) + '.csv';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function Issues({ issues }: { issues: Issue[] }) {
  const [limit, setLimit] = useState(5);
  if (!issues.length) return null;
  return (
    <div className="rc-issues">
      {issues.slice(0, limit).map((issue, i) => (
        <div key={i}>
          <b>{names[issue.code]}</b> {issue.kind && kindName(issue.kind)}{' '}
          {issue.fields?.map((f) => names[f]).join('、')}
          {issue.field && (
            <span>
              {issue.currency} · {names[issue.field]} · 重算 {issue.expected}，批次{' '}
              {issue.recorded ?? '无效'}
              {['sales', 'refunds'].includes(issue.field) ? ' 笔' : '（分或美分）'}
            </span>
          )}
          {issue.batchId && <code>{issue.batchId}</code>}
          {issue.orderId && <code>{issue.orderId}</code>}
        </div>
      ))}
      {issues.length > limit && (
        <button onClick={() => setLimit(limit + 10)}>更多差异（余 {issues.length - limit} 项）</button>
      )}
    </div>
  );
}

function LocalCheck({ report }: { report: Report }) {
  const [comparison, setComparison] = useState<Comparison>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function compare(file: File) {
    setComparison(undefined);
    setError('');
    if (file.size > maxFileSize) {
      setError('请选择不超过 2 MB 的明细 CSV。');
      return;
    }
    setBusy(true);
    try {
      const source = await file.text();
      try {
        setComparison(compareStatement(report, source));
      } catch (e) {
        setError(e instanceof Error ? e.message : '无法识别文件，请重新下载明细 CSV。');
      }
    } catch {
      setError('文件读取失败，请重新选择。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rc-check">
      <div>
        <h3>复核单批次明细 CSV</h3>
        <p className="sub">
          选择在「最近对账单」下载的原始文件，最大 2 MB。只在浏览器内比对，不上传文件。
        </p>
      </div>
      <input
        type="file"
        accept=".csv,text/csv"
        aria-label="选择单批次明细 CSV"
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void compare(file);
        }}
      />
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {busy && <p role="status">正在比对…</p>}
      {comparison && (
        <div>
          <p role="status">
            批次尾号 {comparison.batchId.slice(-8)} · CSV 一致 {comparison.matched} 行 · 差异{' '}
            {comparison.issues.length} 项
          </p>
          <Issues issues={comparison.issues} />
        </div>
      )}
    </div>
  );
}

function Entries({ rows }: { rows: Entry[] }) {
  const [filter, setFilter] = useState('全部明细');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const needle = query.trim().toLowerCase();
  const matches = rows.filter(
    (row) =>
      (filter === '全部明细' || filter === status(row) || filter === kindName(row.kind)) &&
      (row.orderId.includes(needle) || row.batchId?.includes(needle)),
  );
  const start = page * 8;
  return (
    <details className="rc-details">
      <summary>核对明细 · {rows.length} 条</summary>
      <div className="rc-tools">
        <select
          aria-label="筛选核对明细"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(0);
          }}
        >
          {['全部明细', '已出账', '待入账', '收款', '退款', '批次缺失'].map((label) => (
            <option key={label}>{label}</option>
          ))}
        </select>
        <input
          value={query}
          placeholder="搜索订单或批次编号"
          aria-label="搜索订单或批次编号"
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
      </div>
      {!matches.length && <p className="sub">没有匹配的明细。</p>}
      {matches.slice(start, start + 8).map((row, i) => (
        <article key={i}>
          <div className="between">
            <b>
              {kindName(row.kind)} {money(row.currency, row.amount)} · {status(row)}
            </b>
            <span>
              服务费 {money(row.currency, row.fee)} · 净额 {money(row.currency, row.net)}
            </span>
          </div>
          <code>{row.orderId}</code>
          {row.batchId && <code>{row.batchId}</code>}
        </article>
      ))}
      {matches.length > 8 && (
        <div className="actions">
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          <span>
            {page + 1} / {Math.ceil(matches.length / 8)}
          </span>
          <button disabled={start + 8 >= matches.length} onClick={() => setPage(page + 1)}>
            下一页
          </button>
        </div>
      )}
    </details>
  );
}

function Result({ report }: { report: Report }) {
  const count =
    report.pending.CNY.sales +
    report.pending.CNY.refunds +
    report.pending.USD.sales +
    report.pending.USD.refunds;
  return (
    <>
      <div className="between">
        <div>
          <b role="status" className={report.issues.length ? 'rc-warning' : 'rc-good'}>
            {report.batchCount} 批已核对 · {report.issues.length} 项差异 · {count} 条待入账
          </b>
          <p className="sub">
            {new Date(report.asOf).toLocaleString('zh-CN', { hour12: false })} · 本地时间
          </p>
        </div>
        <button disabled={!report.rows.length && !report.issues.length} onClick={() => download(report)}>
          导出核对结果 CSV
        </button>
      </div>
      <Issues issues={report.issues} />
      <div className="rc-cards">
        {(['CNY', 'USD'] as const).map((unit) => {
          const item = report.posted[unit],
            pending = report.pending[unit];
          return (
            <section key={unit} aria-label={unit + ' 核对汇总'}>
              <h3>{unit} · 已出账净额</h3>
              <strong>{money(unit, item.net)}</strong>
              <div className="between">
                <span>收款 {item.sales} 笔</span>
                <b>{money(unit, item.gross)}</b>
              </div>
              <div className="between">
                <span>退款 {item.refunds} 笔</span>
                <b>{money(unit, item.reversed)}</b>
              </div>
              <div className="between">
                <span>服务费净额</span>
                <b>{money(unit, item.fee)}</b>
              </div>
              <div className="between">
                <span>待入账净额 · {pending.sales + pending.refunds} 条</span>
                <b>{money(unit, pending.net)}</b>
              </div>
            </section>
          );
        })}
      </div>
      {report.issues.length > 0 && (
        <p className="sub">以上为按订单重算的金额。批次缺失的明细单列，请先核实差异再申请模拟结算。</p>
      )}
      {!!count && (
        <p className="sub">
          待入账明细不计入差异，可在<a href="#statements">模拟对账</a>中生成对账单。
        </p>
      )}
      {!!report.rows.length && <Entries rows={report.rows} />}
      {!!report.batchCount && <LocalCheck report={report} />}
    </>
  );
}

function Snapshot({ id }: { id: string }) {
  const [report, setReport] = useState<Report>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    const timeout = window.setTimeout(() => ctrl.abort(), 20000);
    let active = true;
    (async () => {
      try {
        const response = await fetch('/console/projects/' + id + '/reconciliation', {
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'error',
          signal: ctrl.signal,
        });
        if (!response.ok) throw Error();
        const { data } = (await response.json()) as { data?: Report };
        if (
          data?.mode !== 'test' ||
          !data.pending ||
          !data.posted ||
          !Array.isArray(data.rows) ||
          !Array.isArray(data.issues)
        )
          throw Error();
        if (active) setReport(data);
      } catch {
        if (active) setFailed(true);
      } finally {
        window.clearTimeout(timeout);
      }
    })();
    return () => {
      active = false;
      window.clearTimeout(timeout);
      ctrl.abort();
    };
  }, [id]);
  if (failed)
    return (
      <p className="alert" role="alert">
        无法读取核对结果，请检查登录状态后重新核对。
      </p>
    );
  return report ? (
    <Result report={report} />
  ) : (
    <p className="sub" role="status">
      正在逐笔核对…
    </p>
  );
}

export default function Reconciliation({
  id,
  refreshKey,
}: {
  id: string;
  refreshKey?: string | number;
}) {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const focus = () => {
      if (location.hash !== '#reconciliation') return;
      setOpen(true);
      document.getElementById('reconciliation')?.scrollIntoView({ block: 'start' });
    };
    focus();
    window.addEventListener('hashchange', focus);
    return () => window.removeEventListener('hashchange', focus);
  }, [id]);
  return (
    <section className="card op-rc" id="reconciliation" aria-labelledby="reconciliation-title">
      <div className="between">
        <h2 id="reconciliation-title">自动核对账单</h2>
        <div className="actions">
          {open && <button onClick={() => setVersion((v) => v + 1)}>重新核对</button>}
          <button className={open ? '' : 'primary'} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? '收起核对' : '开始核对'}
          </button>
        </div>
      </div>
      <p className="sub">
        按每笔模拟交易的实付金额和下单费率，复算全部批次的收款、退款和服务费。只读核对 OnePay
        账本，不连接支付渠道。
      </p>
      {open && <Snapshot key={id + '/' + refreshKey + '/' + version} id={id} />}
    </section>
  );
}
