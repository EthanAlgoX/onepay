'use client';

import { useEffect, useRef, useState } from 'react';
import { channelLabels } from './pricing.mjs';

const reasons = { customer: '买家申请', duplicate: '重复购买', delivery: '交付问题', test: '测试回退' };
const statuses = { all: '全部状态', paid: '可退款', held: '有预留', refunded: '已退款' };
type Reason = keyof typeof reasons;
type Item = {
  orderId: string;
  channel: keyof typeof channelLabels;
  status: 'paid' | 'refunded';
  currency: 'CNY' | 'USD';
  amount: number;
  feeBps: number;
  fee: number;
  remaining: number;
  reserved: number;
  createdAt: string;
  monthly: boolean;
  salePosted: boolean;
  refundPosted: boolean;
  refund: { reason: Reason; refundedAt: string; reclaimed: number } | null;
};
type Receipt = { mode: 'test'; orderId: string } & NonNullable<Item['refund']>;
type Report = {
  mode: 'test';
  revision: number;
  automatic: boolean;
  pendingRequests: number;
  asOf: string;
  items: Item[];
};
const pageSize = 8;
const money = (row: Item, value = row.amount) =>
  (row.currency === 'USD' ? 'US$' : '¥') + (value / 100).toFixed(2);
const local = (timestamp: string) => new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
const statusOf = (row: Item) => (row.reserved ? 'held' : row.status);

function download(rows: Item[], asOf: string) {
  // The server supplies only validated IDs, fixed labels, dates and integers.
  const lines = rows.map((r) =>
    [
      r.orderId,
      r.createdAt,
      r.refund?.refundedAt ?? '',
      channelLabels[r.channel],
      r.currency,
      r.amount,
      r.feeBps,
      r.fee,
      r.refund?.reclaimed ?? '',
      r.refund ? reasons[r.refund.reason] : '未记录',
      r.refundPosted ? '已出账' : '待出账',
    ].join(','),
  );
  lines.unshift(
    '订单编号,下单时间 UTC,退款时间 UTC,渠道,币种,退款金额（分或美分）,下单费率（基点）,冲回服务费（分或美分）,收回次数,退款原因,冲销状态',
  );
  const link = document.createElement('a');
  link.download = 'onepay-refunds-' + asOf.slice(0, 10) + '.csv';
  link.href = URL.createObjectURL(
    new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }),
  );
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

type Props = { id: string; busy: boolean; onRefresh: () => void };
export default function Refunds({ id, busy, onRefresh }: Props) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<Report>();
  const [selected, select] = useState('');
  const [reason, setReason] = useState<Reason | ''>('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<keyof typeof statuses>('all');
  const [channel, setChannel] = useState<string>('all');
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  const disabled = busy || loading;
  function reset() {
    select('');
    setReason('');
    setPage(0);
    setNotice('');
  }
  async function update(order?: Item) {
    if (active.current || busy) return;
    if (
      order &&
      (!report ||
        !reason ||
        order.reserved ||
        order.status !== 'paid' ||
        !window.confirm(
          '确认模拟全额退款 ' +
            money(order) +
            '？\n订单 ' +
            order.orderId +
            '\n' +
            reasons[reason] +
            '，将收回本单 ' +
            order.remaining +
            ' 次。确认后无法撤销，不发生真实资金转移。',
        ))
    )
      return;
    const ctrl = new AbortController();
    active.current = ctrl;
    const timer = window.setTimeout(() => ctrl.abort(), 20000);
    setLoading(true);
    setError('');
    select('');
    setReason('');
    if (order) setNotice('');
    try {
      const response = await fetch('/console/projects/' + id + '/refunds', {
        cache: 'no-store',
        redirect: 'error',
        credentials: 'same-origin',
        signal: ctrl.signal,
        ...(order && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: order.orderId,
            remaining: order.remaining,
            revision: report?.revision,
            reason,
            confirm: true,
          }),
        }),
      });
      const { data, error } = (await response.json()) as {
        data?: Report | Receipt;
        error?: { message: string };
      };
      if (ctrl !== active.current) return;
      if (!response.ok) {
        setReport(undefined);
        setError(error?.message || '无法确认当前状态，请刷新退款列表。');
        return;
      }
      if (data?.mode !== 'test') throw Error();
      if (order) {
        const receipt = data as Receipt;
        if (
          receipt.orderId !== order.orderId ||
          receipt.reason !== reason ||
          receipt.reclaimed !== order.remaining
        )
          throw Error();
        setNotice(
          '订单尾号 ' +
            order.orderId.slice(-8) +
            ' 已模拟退款 ' +
            money(order) +
            '，收回 ' +
            receipt.reclaimed +
            ' 次。',
        );
        setReport(undefined);
        onRefresh();
      } else {
        const list = data as Report;
        if (!Array.isArray(list.items) || !Number.isSafeInteger(list.revision)) throw Error();
        setReport(list);
      }
    } catch {
      if (ctrl === active.current) {
        setReport(undefined);
        setError(
          order ? '退款结果尚未确认，请刷新退款列表核对。' : '暂时无法读取订单，请刷新退款列表。',
        );
      }
    } finally {
      window.clearTimeout(timer);
      if (ctrl === active.current) {
        active.current = null;
        setLoading(false);
      }
    }
  }
  useEffect(() => {
    function focus() {
      if (location.hash !== '#refunds') return;
      setOpen(true);
      document.getElementById('refunds')?.scrollIntoView({ block: 'start' });
    }
    focus();
    window.addEventListener('hashchange', focus);
    return () => {
      window.removeEventListener('hashchange', focus);
      active.current?.abort();
      active.current = null;
    };
  }, [id]);
  useEffect(() => {
    if (open && !busy) void update();
  }, [id, open, busy]);

  const needle = query.trim().toLowerCase();
  const rows = (report?.items ?? []).filter(
    (r) =>
      (filter === 'all' || statusOf(r) === filter) &&
      (channel === 'all' || r.channel === channel) &&
      r.orderId.includes(needle),
  );
  const history = rows.filter((r) => r.status === 'refunded');
  const pages = Math.ceil(rows.length / pageSize);
  const current = Math.max(0, Math.min(page, pages - 1));
  return (
    <section className="card op-refunds" id="refunds" aria-labelledby="refunds-title">
      <div className="between">
        <h2 id="refunds-title">退款管理</h2>
        <div className="actions">
          {open && (
            <button
              className="link"
              disabled={disabled}
              onClick={() => {
                setNotice('');
                void update();
              }}
            >
              刷新退款列表
            </button>
          )}
          <button
            disabled={disabled}
            aria-expanded={open}
            aria-controls="refunds-list"
            onClick={() => {
              reset();
              setError('');
              setReport(undefined);
              setOpen(!open);
            }}
          >
            {open ? '收起列表' : '查看退款'}
          </button>
        </div>
      </div>
      <p className="sub">查找全部已支付和已退款的测试订单。仅支持模拟全额退款，不会转移真实资金。</p>
      <div hidden={!open} id="refunds-list" aria-busy={loading}>
        {notice && (
          <p role="status" className="note">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        {loading && (
          <p role="status" className="sub">
            正在核对退款记录…
          </p>
        )}
        {report && (
          <>
            <div className="refund-filters">
              <input
                aria-label="查找退款订单"
                placeholder="查找订单编号或尾号"
                type="search"
                value={query}
                disabled={disabled}
                onChange={(e) => {
                  reset();
                  setQuery(e.target.value);
                }}
              />
              <select
                aria-label="退款状态"
                value={filter}
                disabled={disabled}
                onChange={(e) => {
                  reset();
                  setFilter(e.target.value as keyof typeof statuses);
                }}
              >
                {Object.entries(statuses).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="退款渠道"
                value={channel}
                disabled={disabled}
                onChange={(e) => {
                  reset();
                  setChannel(e.target.value);
                }}
              >
                <option value="all">全部渠道</option>
                {Object.entries(channelLabels).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                disabled={disabled || !history.length}
                onClick={() => download(history, report.asOf)}
              >
                导出退款 CSV
              </button>
            </div>
            <div className="between sub refund-caption">
              <span>
                匹配 {rows.length} 笔 · 可导出已退款 {history.length} 笔
              </span>
              <span>更新于 {local(report.asOf)} · 本地时间</span>
            </div>
            {!rows.length && (
              <p className="sub">
                {report.items.length
                  ? '没有匹配的订单，请调整搜索条件。'
                  : '还没有已支付或已退款的订单。'}
              </p>
            )}
            {rows.slice(current * pageSize, (current + 1) * pageSize).map((row) => (
              <article key={row.orderId} data-order-id={row.orderId}>
                <div className="refund-row">
                  <div>
                    <div className="actions">
                      <b>
                        {channelLabels[row.channel]} · {money(row)}
                      </b>
                      <small data-status={statusOf(row)}>{statuses[statusOf(row)]}</small>
                    </div>
                    <code>{row.orderId}</code>
                  </div>
                  <div className="sub">
                    <p>
                      {row.monthly ? '月订阅' : '次数包'} · 下单于 {local(row.createdAt)}
                    </p>
                    {row.status === 'refunded' ? (
                      <>
                        <p>
                          {row.refundPosted ? '已出账' : '待出账'} ·{' '}
                          {row.refund
                            ? reasons[row.refund.reason] + ' · 已收回 ' + row.refund.reclaimed + ' 次'
                            : '原因与收回次数未记录'}
                        </p>
                        {row.refund && <p>退款于 {local(row.refund.refundedAt)}</p>}
                      </>
                    ) : (
                      <p>
                        剩余 {row.remaining} 次
                        {row.reserved > 0 ? ' · 请先完成或释放 ' + row.reserved + ' 个预留任务' : ''}
                      </p>
                    )}
                  </div>
                  {row.status === 'paid' && (
                    <button
                      disabled={disabled}
                      aria-expanded={selected === row.orderId}
                      onClick={() => {
                        select(selected === row.orderId ? '' : row.orderId);
                        setReason('');
                        setNotice('');
                      }}
                    >
                      {selected === row.orderId ? '收起预览' : '预览退款'}
                    </button>
                  )}
                </div>
                {selected === row.orderId && row.status === 'paid' && (
                  <div className="refund-preview">
                    <div className="refund-impact">
                      <div>
                        模拟退回实付金额<b>{money(row)}</b>
                      </div>
                      <div>
                        收回本单余量<b>{row.remaining} 次</b>
                      </div>
                      <div>
                        冲回服务费 · {(row.feeBps / 100).toFixed(2)}%<b>{money(row, row.fee)}</b>
                      </div>
                    </div>
                    <p>
                      {row.monthly ? '本期剩余权益将失效。' : ''}已完成任务保留。
                      {row.salePosted ? '原收款批次保持不变。' : '收款和退款将一并入账。'}
                      {report.automatic ? '自动生成冲销对账单。' : '请在退款后生成对账单。'}
                    </p>
                    {!!report.pendingRequests && (
                      <p>退款后，当前 {report.pendingRequests} 个待审核结算申请会失效，需要重新申请。</p>
                    )}
                    {row.reserved > 0 ? (
                      <p className="refund-hold">
                        此单仍有任务预留，处理完后请刷新退款列表，再核对可收回次数。
                      </p>
                    ) : (
                      <div className="actions">
                        <label>
                          退款原因
                          <select
                            value={reason}
                            disabled={disabled}
                            onChange={(e) => setReason(e.target.value as Reason | '')}
                          >
                            <option value="">请选择原因</option>
                            {Object.entries(reasons).map(([key, label]) => (
                              <option key={key} value={key}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          className="primary"
                          disabled={disabled || !reason}
                          onClick={() => void update(row)}
                        >
                          模拟全额退款
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </article>
            ))}
            {pages > 1 && (
              <div className="actions refund-pages">
                <button
                  disabled={disabled || !current}
                  onClick={() => {
                    reset();
                    setPage(current - 1);
                  }}
                >
                  上一页
                </button>
                <span>
                  {current + 1} / {pages}
                </span>
                <button
                  disabled={disabled || current + 1 >= pages}
                  onClick={() => {
                    reset();
                    setPage(current + 1);
                  }}
                >
                  下一页
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
