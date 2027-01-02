'use client';
import {
  merchantInsights,
  insightSorts,
  projectComparisonCSV,
  sortInsights,
} from './merchant-insights.mjs';
import { channelLabels as methods } from './pricing.mjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  analyticsBounds,
  analyticsCSV,
  analyticsPeriod,
  analyticsView,
  conversionCSV,
  rate,
} from './analytics.mjs';

type Currency = 'CNY' | 'USD';
type Channel = keyof typeof methods;
type Project = { id: string; name: string };
type Amounts = { orders: number; refunds: number; gross: number; refunded: number; fee: number };
type Row = Amounts & { projectId: string; day: string; channel: Channel };
type Summary = Amounts & { net: number };
type Totals = Record<Currency, Summary>;
type Day = Totals & { day: string };
type Orders = { placed: number; pending: number; cancelled: number; paid: number; refunds: number };
type Conversion = Record<Currency, Orders>;
type Dates = { from: string; to: string };
type Range = 7 | 30 | Dates;
type Unpaid = Pick<Row, 'projectId' | 'day' | 'channel'> & Pick<Orders, 'pending' | 'cancelled'>;
type Report = { projects: Project[]; rows: Row[]; earlier: Row[]; unpaid: Unpaid[]; asOf: string };
type View = {
  projects: (Project & Totals & { conversion: Conversion })[];
  conversion: Conversion;
  byChannel: Record<Channel, Orders>;
  previous: { totals: Totals; conversion: Conversion };
  period: Dates & { priorFrom: string; priorTo: string };
  details: (Row & Unpaid)[];
  totals: Totals;
  days: Day[];
  channels: Record<Channel, Summary>;
  rows: Row[];
};
const currencies = ['CNY', 'USD'] as const;
const channels: Record<Currency, Channel[]> = { CNY: ['alipay', 'wechat'], USD: ['creem', 'stripe'] };
const money = (u: Currency, value: number) => (u === 'CNY' ? '¥' : '$') + (value / 100).toFixed(2);
const short = (date: string) => date.slice(5).replace('-', '/');

function download({ days, rows, details }: View, funnel = false) {
  const csv = funnel ? conversionCSV(details) : analyticsCSV(rows);
  saveCSV(
    csv,
    (funnel ? 'onepay-conversion-' : 'onepay-analytics-') +
      days[0].day +
      '-' +
      days[days.length - 1].day +
      '.csv',
  );
}
function saveCSV(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const percent = (numerator: number, denominator: number) =>
  denominator ? rate(numerator, denominator) + '%' : '—';

function netDelta(value: number, previous: number) {
  if (previous === value) return '与上期持平';
  if (!previous) return '上期无净额';
  return '环比' + (value > previous ? '增加 ' : '减少 ') + percent(Math.abs(value - previous), previous);
}

function rateDelta(current: Orders, prior: Pick<Orders, 'paid' | 'placed'>) {
  if (!current.placed || !prior.placed) return '暂无可比数据';
  const points = 100 * (current.paid / current.placed - prior.paid / prior.placed);
  if (Math.abs(points) < 0.05) return '与上期持平';
  return (points > 0 ? '环比提高 ' : '环比降低 ') + Math.abs(points).toFixed(1) + ' 个百分点';
}

function PeriodForm({
  report,
  range,
  choose,
  cancel,
}: {
  report: Report;
  range: Range;
  choose: (next: Dates) => void;
  cancel: () => void;
}) {
  const bounds = analyticsBounds(report);
  const [draft, setDraft] = useState<Dates>(() => analyticsPeriod(report, range));
  let valid = true;
  try {
    analyticsPeriod(report, draft);
  } catch {
    valid = false;
  }
  return (
    <form
      className="card an-dates"
      aria-label="自选统计日期"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) choose({ from: draft.from, to: draft.to });
      }}
    >
      {(['from', 'to'] as const).map((key) => (
        <label key={key}>
          {key === 'from' ? '起始日期' : '结束日期'}
          <input
            type="date"
            required
            min={bounds.min}
            max={bounds.max}
            value={draft[key]}
            onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
          />
        </label>
      ))}
      <div className="actions">
        <button className="primary" disabled={!valid}>
          应用日期
        </button>
        <button type="button" onClick={cancel}>
          取消
        </button>
      </div>
      <p className="sub" role="status">
        {valid ? '' : '日期无效。请按先后顺序选择。'}
        可选 {bounds.min} 至 {bounds.max}，含首尾，最多 {bounds.maxRange} 天。按 UTC 统计。
      </p>
    </form>
  );
}

function Funnel({ view, unit, busy }: { view: View; unit: Currency; busy: boolean }) {
  const current = view.conversion[unit];
  const previous = view.previous.conversion[unit];
  const stages = [
    ['paid', '已付款'],
    ['pending', '待付款'],
    ['cancelled', '已取消'],
  ] as const;
  return (
    <section id="conversion" className="card an-funnel" aria-label="订单转化">
      <div className="between">
        <h2>订单转化 · {unit}</h2>
        <button
          className="link"
          disabled={busy || !view.details.length}
          onClick={() => download(view, true)}
        >
          导出转化明细
        </button>
      </div>
      <div className="an-summary">
        <div>
          <span className="sub">创建订单</span>
          <strong data-metric="placed">{current.placed} 笔</strong>
          <span className="sub">上期 {previous.placed} 笔</span>
        </div>
        <div>
          <span className="sub">付款率</span>
          <strong data-metric="payment-rate">{percent(current.paid, current.placed)}</strong>
          <span className="sub">{rateDelta(current, previous)}</span>
        </div>
        <div>
          <span className="sub">付款后退款率</span>
          <strong data-metric="refund-rate">{percent(current.refunds, current.paid)}</strong>
          <span className="sub">已退款 {current.refunds} 笔</span>
        </div>
        <div className="an-composition">
          <div className="an-track" aria-hidden="true">
            {stages.map(([key]) => (
              <i
                key={key}
                data-stage={key}
                style={{ width: current.placed ? (current[key] / current.placed) * 100 + '%' : 0 }}
              />
            ))}
          </div>
          <div className="actions">
            {stages.map(([key, label]) => (
              <span key={key} data-metric={key}>
                <i data-stage={key} />
                {label} {current[key]}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p className="sub">
        付款率按已付款笔数除以下单笔数计算。已付款含后来退款的订单。退款率按退款笔数除以已付款笔数计算。
      </p>
    </section>
  );
}

function Trend({ days, unit }: { days: Day[]; unit: Currency }) {
  const [index, select] = useState(days.length - 1);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const area = scroll.current;
    if (area) area.scrollLeft = area.scrollWidth;
  }, []);
  const peak = Math.max(...days.map((day) => day[unit].gross));
  const current = days[index][unit];
  return (
    <section className="card an-trend">
      <div className="between">
        <h2>每日成交额</h2>
        <div className="actions sub">
          <span className="usage-key usage-paid">未退款</span>
          <span className="usage-key an-reversal">已退款</span>
        </div>
      </div>
      <div className="usage-plot">
        <div className="usage-axis" aria-hidden="true">
          <span>{money(unit, peak)}</span>
          <span>0</span>
        </div>
        <div ref={scroll} className="usage-scroll">
          <div className="usage-bars" data-days={days.length} role="group" aria-label="按日查看成交">
            {days.map((day, i) => {
              const { gross, refunded } = day[unit];
              const label = day.day + '，成交 ' + money(unit, gross) + '，退款 ' + money(unit, refunded);
              return (
                <button
                  type="button"
                  key={day.day}
                  onClick={() => select(i)}
                  aria-pressed={i === index}
                  aria-label={label}
                  title={label}
                >
                  <span className="usage-column" aria-hidden="true">
                    {refunded > 0 && (
                      <i className="an-reversal" style={{ height: (100 * refunded) / peak + '%' }} />
                    )}
                    {gross > refunded && (
                      <i
                        className="usage-paid"
                        style={{ height: (100 * (gross - refunded)) / peak + '%' }}
                      />
                    )}
                  </span>
                  <span className="usage-date">
                    {days.length <= 7 || (days.length - 1 - i) % 5 === 0 ? short(day.day) : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="usage-pick" aria-live="polite">
        <b>{short(days[index].day)}</b>
        <span>成交 {money(unit, current.gross)}</span>
        <span>退款 {money(unit, current.refunded)}</span>
        <span>净额 {money(unit, current.net)}</span>
      </div>
      <p className="sub">
        {peak ? '选择日期可查看当天创建的订单。' : '所选期间内暂无该币种的成交订单。'}
      </p>
    </section>
  );
}

const difference = (unit: Currency, delta: number) =>
  (delta > 0 ? '+' : delta < 0 ? '−' : '') + money(unit, Math.abs(delta));
type Comparison = Project &
  Summary & {
    placed: number;
    pending: number;
    cancelled: number;
    share: string;
    previous: number;
    change: number;
  };
type Insights = {
  projects: Comparison[];
  total: number;
  movement: Comparison;
  channel?: Orders & { key: Channel; prior: Pick<Orders, 'paid' | 'placed'>; delta: number | null };
  pending?: Comparison;
  refunds?: Comparison;
};

function Highlights({
  view,
  unit,
  insights,
  project,
  changeProject,
}: {
  view: View;
  unit: Currency;
  insights: Insights;
  project: string;
  changeProject: (id: string) => void;
}) {
  const { movement, channel, refunds, pending } = insights;
  const counts = view.conversion[unit];
  const noOrders = !counts.placed;
  const selected = project ? '/merchant?project=' + project : '/merchant';
  return (
    <section className="card an-insights" aria-label="经营提醒">
      <div className="between">
        <h2>经营提醒 · {unit}</h2>
        {project ? (
          <button className="link" onClick={() => changeProject('')}>
            返回全部项目
          </button>
        ) : (
          <span className="sub">
            本期有订单的项目 {insights.projects.filter((p) => p.placed > 0).length} /{' '}
            {insights.projects.length}
          </span>
        )}
      </div>
      {noOrders ? (
        <div className="an-insight-empty">
          <div>
            <b>本期暂无 {unit} 订单</b>
            <p>
              {view.previous.conversion[unit].placed
                ? '上期有 ' +
                  view.previous.conversion[unit].placed +
                  ' 笔订单，净额 ' +
                  money(unit, view.previous.totals[unit].net) +
                  '。'
                : '本期和上期均无下单记录。'}
              可以切换币种、调整统计日期或在工作台试下一单。
            </p>
          </div>
          <a href={selected}>打开工作台</a>
        </div>
      ) : (
        <div className="an-digest">
          <article>
            <h3>{project ? '项目净额变化' : movement.change ? '净额变化最大' : '项目净额持平'}</h3>
            <strong data-change={Math.sign(movement.change)}>{difference(unit, movement.change)}</strong>
            <p>
              {movement.name} · 上期 {money(unit, movement.previous)}，本期 {money(unit, movement.net)}。
            </p>
            {!project && insights.projects.length > 1 ? (
              <button className="link" onClick={() => changeProject(movement.id)}>
                只看该项目
              </button>
            ) : (
              <a href={'/usage?project=' + movement.id}>查看项目用量</a>
            )}
          </article>
          {channel && (
            <article>
              <h3>{methods[channel.key]} · 付款率</h3>
              <strong>{percent(channel.paid, channel.placed)}</strong>
              <p>
                下单 {channel.placed} 笔，已付 {channel.paid} 笔。{rateDelta(channel, channel.prior)}。
              </p>
              <a href="#channel-analysis">对比渠道</a>
            </article>
          )}
          <article>
            <h3>订单跟进</h3>
            <strong>
              {counts.pending} 笔待付 · {counts.refunds} 笔退款
            </strong>
            {refunds ? (
              <>
                <p>
                  {refunds.name} 有 {refunds.refunds} 笔退款，共 {money(unit, refunds.refunded)}
                  ，可复核冲回金额。
                </p>
                <a href={'/merchant?project=' + refunds.id + '#refunds'}>核对退款</a>
              </>
            ) : pending ? (
              <>
                <p>
                  {pending.name} 有 {pending.pending} 笔待付，可核对订单状态。
                </p>
                <a href={'/merchant?project=' + pending.id}>打开项目</a>
              </>
            ) : (
              <>
                <p>
                  {counts.cancelled
                    ? '本期另有 ' + counts.cancelled + ' 笔已取消订单。可按渠道复核下单与付款记录。'
                    : '本期订单均已付款，可按项目复核收款和服务费。'}
                </p>
                <a
                  href={
                    counts.cancelled
                      ? '#conversion'
                      : '/merchant?project=' + movement.id + '#reconciliation'
                  }
                >
                  {counts.cancelled ? '查看订单转化' : '核对账单'}
                </a>
              </>
            )}
          </article>
        </div>
      )}
      {channel && (
        <p className="sub an-insight-rule">
          {channel.delta === null
            ? '两期没有共同的下单渠道，优先显示本期待付款最多的渠道。'
            : channel.delta < 0
              ? '在两期均有下单的渠道中，优先显示付款率降幅最大的渠道。'
              : '可比较的渠道付款率均未下降，优先显示增幅最小的渠道。'}
          订单量少时，单笔交易也会明显影响比率。
        </p>
      )}
    </section>
  );
}

function Dashboard({ report, refresh, busy }: { report: Report; refresh: () => void; busy: boolean }) {
  const [project, setProject] = useState('');
  const [range, setRange] = useState<Range>(7);
  const [choosing, setChoosing] = useState(false);
  const [unit, setUnit] = useState<Currency>('CNY');
  const view: View = useMemo(() => analyticsView(report, range, project), [report, range, project]);
  const { days, totals } = view;
  const summary = totals[unit];
  const [order, setOrder] = useState('net');
  const insights: Insights = useMemo(() => merchantInsights(report, view, unit), [report, view, unit]);
  const projects: Comparison[] = sortInsights(insights.projects, order);
  return (
    <>
      <div className="between an-controls">
        <div className="actions">
          <select aria-label="选择项目" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">全部项目 · {report.projects.length}</option>
            {report.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <div className="usage-tabs" role="group" aria-label="统计范围">
            {([7, 30] as const).map((n) => (
              <button
                key={n}
                aria-pressed={range === n}
                onClick={() => {
                  setRange(n);
                  setChoosing(false);
                }}
              >
                近 {n} 天
              </button>
            ))}
            <button
              aria-pressed={typeof range === 'object'}
              aria-expanded={choosing}
              onClick={() => setChoosing(!choosing)}
            >
              自选日期
            </button>
          </div>
        </div>
        <div className="actions">
          <button disabled={busy} onClick={refresh}>
            {busy ? '刷新中…' : '刷新数据'}
          </button>
          <button
            className="primary"
            disabled={busy || !view.rows.length}
            onClick={() => download(view)}
          >
            导出 CSV
          </button>
        </div>
      </div>
      {choosing && (
        <PeriodForm
          report={report}
          range={range}
          cancel={() => setChoosing(false)}
          choose={(next) => {
            setRange(next);
            setChoosing(false);
          }}
        />
      )}
      <div className="an-period sub" role="status">
        <span>
          <b>本期</b> {view.period.from} 至 {view.period.to}
        </span>
        <span>
          <b>上期</b> {view.period.priorFrom} 至 {view.period.priorTo}
        </span>
        <span>截至 {report.asOf.slice(0, 16).replace('T', ' ')} UTC</span>
      </div>
      <div className="an-totals">
        {currencies.map((currency) => {
          const total = totals[currency];
          return (
            <section className="card" key={currency} data-currency={currency}>
              <h2>
                {currency === 'CNY' ? '人民币' : '美元'}净额 · {currency}
              </h2>
              <strong data-metric="net">{money(currency, total.net)}</strong>
              <p className="an-change">
                {netDelta(total.net, view.previous.totals[currency].net)} · 上期{' '}
                {money(currency, view.previous.totals[currency].net)}
              </p>
              <dl>
                <div>
                  <dt>成交 {total.orders} 笔</dt>
                  <dd data-metric="gross">{money(currency, total.gross)}</dd>
                </div>
                <div>
                  <dt>退款 {total.refunds} 笔</dt>
                  <dd data-metric="refunded">{money(currency, total.refunded)}</dd>
                </div>
                <div>
                  <dt>佣金</dt>
                  <dd data-metric="fee">{money(currency, total.fee)}</dd>
                </div>
              </dl>
            </section>
          );
        })}
      </div>
      <div className="between an-switch">
        <p className="sub">按币种查看经营提醒、转化与项目贡献</p>
        <div className="usage-tabs" role="group" aria-label="明细币种">
          {currencies.map((u) => (
            <button key={u} onClick={() => setUnit(u)} aria-pressed={unit === u}>
              {u}
            </button>
          ))}
        </div>
      </div>
      <Highlights
        view={view}
        unit={unit}
        insights={insights}
        project={project}
        changeProject={setProject}
      />
      <Funnel view={view} unit={unit} busy={busy} />
      <div className="usage-grid">
        <Trend key={view.period.from + view.period.to + project + unit} days={days} unit={unit} />
        <section id="channel-analysis" className="card an-sources">
          <h2>渠道成交额</h2>
          {channels[unit].map((key) => {
            const total = view.channels[key];
            const counts = view.byChannel[key];
            const share = summary.gross ? (100 * total.gross) / summary.gross : 0;
            return (
              <div key={key} data-channel={key}>
                <div className="between">
                  <b>{methods[key]}</b>
                  <b>{money(unit, total.gross)}</b>
                </div>
                <div className="usage-track">
                  <div style={{ width: share + '%' }} />
                </div>
                <p className="sub">
                  成交 {total.orders} 笔 · 占比 {share.toFixed(1)}% · 退款 {total.refunds} 笔
                </p>
                <p className="sub">
                  下单 {counts.placed} 笔 · 付款率 {percent(counts.paid, counts.placed)}
                </p>
              </div>
            );
          })}
          <p className="sub">占比按该渠道成交额占本币种成交额的比例计算，含已退款订单。</p>
        </section>
      </div>
      <section className="card an-projects">
        <div className="between">
          <h2>
            {order === 'net' ? '项目净额排名' : '项目对比'} · {unit}
          </h2>
          <div className="actions">
            <select aria-label="项目对比排序" value={order} onChange={(e) => setOrder(e.target.value)}>
              {Object.entries(insightSorts).map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            </select>
            <button
              disabled={busy || !projects.length}
              onClick={() =>
                saveCSV(
                  projectComparisonCSV(view.period, unit, projects),
                  'onepay-projects-' + unit + '-' + view.period.from + '-' + view.period.to + '.csv',
                )
              }
            >
              导出项目对比
            </button>
          </div>
        </div>
        <p className="sub">
          净额占比按本期全部项目的 {unit} 净额 {money(unit, insights.total)}{' '}
          计算。选择单个项目时仍使用全部项目作分母。
        </p>
        <div className="an-columns an-labels" aria-hidden="true">
          {['项目 / 净额占比', '付款率', '成交额', '退款额', '佣金', '净额', '较上期'].map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
        {projects.map((p) => (
          <div className="an-columns an-row" key={p.id} data-project={p.id}>
            <div className="an-share">
              <a href={'/usage?project=' + p.id} title="查看项目用量">
                {p.name}
              </a>
              <div>
                <div className="an-mini" aria-hidden="true">
                  <i style={{ width: (p.share || '0') + '%' }} />
                </div>
                <span data-project-share>{p.share ? p.share + '%' : '—'}</span>
              </div>
            </div>
            <span>
              <small>付款率</small>
              {percent(p.orders, p.placed)}
              <span className="an-reference">待付 {p.pending} 笔</span>
            </span>
            <span>
              <small>成交额</small>
              {money(unit, p.gross)}
            </span>
            <span>
              <small>退款额</small>
              {money(unit, p.refunded)}
            </span>
            <span>
              <small>佣金</small>
              {money(unit, p.fee)}
            </span>
            <b>
              <small>净额</small>
              {money(unit, p.net)}
            </b>
            <span>
              <small>较上期</small>
              <b data-change={Math.sign(p.change)}>{difference(unit, p.change)}</b>
              <span className="an-reference">上期 {money(unit, p.previous)}</span>
            </span>
          </div>
        ))}
      </section>
      <div className="sub usage-note">
        <p>
          按 UTC 下单日归组，退款回计至原订单日期。环比使用紧邻本期的等长日历区间。今日数据尚未完结。
        </p>
        <p>
          成交额含已退款订单，不含待付款和已取消订单。佣金按下单时的费率逐笔取整，退款订单佣金清零。净额为成交额减退款额和佣金。
        </p>
        <p>
          成交与转化 CSV 按项目、日期、渠道和币种汇总，包含两种货币。项目对比 CSV
          仅含所选币种和项目，按上表顺序导出。金额以分或美分计，无分母的比率留空。模拟数据仅供分析。
        </p>
      </div>
    </>
  );
}

export default function Analytics() {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [revision, reload] = useState(0);
  function refresh() {
    setError('');
    reload((n) => n + 1);
  }
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let active = true;
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 18000);
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener('pageshow', restore);
    setBusy(true);
    (async () => {
      const response = await fetch('/console/analytics', {
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
        signal: ctrl.signal,
      });
      if (!active) return;
      if (response.status === 401) {
        setReport(undefined);
        setError('登录已过期，请重新登录。');
        return;
      }
      if (!response.ok) throw Error();
      const { data } = (await response.json()) as { data: Report };
      if (
        !Array.isArray(data?.rows) ||
        !Array.isArray(data?.projects) ||
        !Number.isFinite(Date.parse(data.asOf))
      )
        throw Error();
      if (active) setReport(data);
    })()
      .catch(() => {
        if (active) {
          setReport(undefined);
          setError('暂时无法获取经营数据，请稍后重试。');
        }
      })
      .finally(() => {
        clearTimeout(timeout);
        if (active) setBusy(false);
      });
    return () => {
      active = false;
      ctrl.abort();
      clearTimeout(timeout);
      window.removeEventListener('pageshow', restore);
    };
  }, [revision]);
  return (
    <div className="op-analytics">
      <header>
        <div className="bar">
          <a className="brand" href="/">
            <img width="32" height="32" src="/favicon.svg" alt="" />
            OnePay<span>商户中心</span>
          </a>
          <a href="/merchant">返回工作台</a>
        </div>
      </header>
      <main className="op-usage">
        <div className="actions">
          <h1>经营分析</h1>
          <span className="pill">模拟模式</span>
        </div>
        {error ? (
          <div role="alert" className="alert between">
            <p>
              {error} {error.includes('登录') && <a href="/login?next=analytics">重新登录</a>}
            </p>
            <button onClick={refresh}>重试</button>
          </div>
        ) : report?.projects.length ? (
          <Dashboard key={report.asOf.slice(0, 10)} report={report} refresh={refresh} busy={busy} />
        ) : busy ? (
          <p role="status">正在读取经营数据…</p>
        ) : (
          <section className="card stack">
            <h2>还没有项目</h2>
            <p className="sub">先创建一个测试项目，完成模拟付款后即可查看经营数据。</p>
            <a href="/merchant">去创建项目</a>
          </section>
        )}
      </main>
    </div>
  );
}
