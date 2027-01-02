'use client';

import { useEffect, useRef, useState } from 'react';

const channels = { alipay: '支付宝', wechat: '微信支付', creem: 'Creem' };
const statuses = {
  active: '订阅中',
  cancelled: '期末取消已登记',
  expired: '已到期',
  refunded: '已退款',
};
const filters = { all: '全部状态', expiring: '7 天内到期', ...statuses };
const pageSize = 10;
type Item = {
  orderId: string;
  channel: keyof typeof channels;
  status: keyof typeof statuses;
  periodStart: string;
  periodEnd: string;
  remaining: number;
  expiring: boolean;
};
type Report = { asOf: string; items: Item[] };
type Filter = keyof typeof filters;
type Props = { id: string; busy: boolean; onRefresh: () => void };

const local = (iso: string) => new Date(iso).toLocaleString('zh-CN', { hour12: false });
const matches = (item: Item, filter: Filter) =>
  filter === 'all' || (filter === 'expiring' ? item.expiring : item.status === filter);

function download(items: Item[], asOf: string) {
  // Export only server-validated order IDs, fixed labels, ISO UTC dates and counts.
  const lines = items.map((item) =>
    [
      item.orderId,
      channels[item.channel],
      statuses[item.status],
      item.periodStart,
      item.periodEnd,
      item.remaining,
      item.expiring ? '是' : '否',
      asOf,
    ].join(','),
  );
  lines.unshift('订单编号,渠道,状态,本期开始 UTC,原定到期 UTC,剩余次数,7 天内到期,统计时间 UTC');
  const url = URL.createObjectURL(
    new Blob(['\uFEFF' + lines.join('\r\n') + '\r\n'], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'onepay-subscriptions-' + asOf.slice(0, 10) + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export default function Subscriptions({ id, busy, onRefresh }: Props) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<Report>();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);
  const disabled = busy || loading;

  async function update(order?: Item) {
    if (busy || active.current) return;
    if (
      order &&
      !confirm(
        '确认期末取消订单 ' +
          order.orderId +
          ' 的月订阅？本期权益保留至 ' +
          local(order.periodEnd) +
          '（本地时间），不会退款。',
      )
    )
      return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setError('');
    if (order) setNotice('');
    const timer = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('/console/projects/' + id + '/subscriptions', {
        method: order ? 'POST' : 'GET',
        headers: order ? { 'Content-Type': 'application/json' } : {},
        body: order ? JSON.stringify({ action: 'cancel', orderId: order.orderId }) : undefined,
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
      const result = (await response.json()) as { data: Report; error?: { message?: string } };
      if (active.current !== controller) return;
      if (!response.ok) {
        setReport(undefined);
        setError(result.error?.message || '请刷新订阅后重试。');
        return;
      }
      setReport(result.data);
      if (order) {
        setNotice('已登记期末取消，订单尾号 ' + order.orderId.slice(-8) + ' 的剩余次数可用至到期。');
        onRefresh();
      }
    } catch {
      if (active.current === controller) {
        setReport(undefined);
        setError(order ? '未能确认取消结果，请刷新订阅后核对。' : '暂时无法读取订阅，请稍后刷新。');
      }
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
      }
    }
  }

  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [id],
  );

  useEffect(() => {
    function focus() {
      if (location.hash !== '#subscriptions') return;
      setOpen(true);
      document.getElementById('subscriptions')?.scrollIntoView({ block: 'start' });
    }
    focus();
    window.addEventListener('hashchange', focus);
    return () => window.removeEventListener('hashchange', focus);
  }, [id]);

  useEffect(() => {
    if (open && !busy) void update();
  }, [id, open, busy]);

  const items = report?.items ?? [];
  const needle = query.trim().toLowerCase();
  const rows = items.filter((item) => matches(item, filter) && item.orderId.includes(needle));
  const pages = Math.ceil(rows.length / pageSize);
  const current = Math.max(0, Math.min(page, pages - 1));
  const start = current * pageSize;
  return (
    <section className="card op-subscriptions" id="subscriptions" aria-labelledby="subscriptions-title">
      <div className="between">
        <h2 id="subscriptions-title">订阅管理</h2>
        <div className="actions">
          {open && (
            <button
              type="button"
              className="link"
              disabled={disabled}
              onClick={() => {
                setNotice('');
                void update();
              }}
            >
              刷新订阅
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            aria-expanded={open}
            aria-controls="subscriptions-list"
            onClick={() => {
              setOpen(!open);
              setNotice('');
              setError('');
              setReport(undefined);
            }}
          >
            {open ? '收起订阅' : '查看订阅'}
          </button>
        </div>
      </div>
      <p className="sub">
        每位买家仅显示最近一期，按订单号查找。到期后手动续订，未用次数不结转，不会自动扣款。
      </p>
      <div id="subscriptions-list" hidden={!open}>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="note" role="status">
          {loading ? '正在更新订阅…' : notice}
        </div>
        {report && (
          <>
            <div className="op-sub-tools">
              <select
                aria-label="订阅状态"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value as Filter);
                  setPage(0);
                }}
              >
                {(Object.keys(filters) as Filter[]).map((key) => (
                  <option key={key} value={key}>
                    {filters[key]} · {items.filter((item) => matches(item, key)).length}
                  </option>
                ))}
              </select>
              <input
                type="search"
                aria-label="查找订阅订单"
                placeholder="输入本期订单号或尾号"
                autoComplete="off"
                maxLength={36}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
              <button
                type="button"
                disabled={disabled || !rows.length}
                onClick={() => download(rows, report.asOf)}
              >
                导出订阅 CSV
              </button>
            </div>
            <div className="between sub op-sub-caption">
              <span role="status">
                匹配 {rows.length} 条 · 7 天内到期 {rows.filter((item) => item.expiring).length} 条
              </span>
              <span>{local(report.asOf)} 本地时间 · 导出全部匹配项</span>
            </div>
            {!rows.length && (
              <p>
                {items.length
                  ? '没有符合条件的订阅，请检查订单号或切换状态。'
                  : '还没有订阅。买家首次模拟付款后会出现在这里。'}
              </p>
            )}
            {rows.slice(start, start + pageSize).map((item) => (
              <article key={item.orderId} data-order-id={item.orderId} data-status={item.status}>
                <div>
                  <div className="actions">
                    <strong>{channels[item.channel]}</strong>
                    <small>{statuses[item.status]}</small>
                    {item.expiring && <span className="op-sub-soon">7 天内到期</span>}
                  </div>
                  <code>{item.orderId}</code>
                </div>
                <div>
                  <b>剩余 {item.remaining} 次</b>
                  <p className="sub">
                    {item.status === 'refunded' ? '原定到期' : '到期'}{' '}
                    <time dateTime={item.periodEnd}>{local(item.periodEnd)}</time>
                  </p>
                </div>
                {item.status === 'active' && (
                  <button type="button" disabled={disabled} onClick={() => void update(item)}>
                    期末取消
                  </button>
                )}
              </article>
            ))}
            {pages > 1 && (
              <div className="actions op-sub-pages">
                <button type="button" disabled={!current} onClick={() => setPage(current - 1)}>
                  上一页
                </button>
                <span className="sub">
                  第 {current + 1} / {pages} 页
                </span>
                <button
                  type="button"
                  disabled={current === pages - 1}
                  onClick={() => setPage(current + 1)}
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
