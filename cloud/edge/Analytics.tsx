'use client';
import { useEffect, useRef, useState } from 'react';
import { analyticsCSV, analyticsView } from './analytics.mjs';

type Currency = 'CNY' | 'USD';
type Channel = 'alipay' | 'wechat' | 'creem';
type Project = { id: string; name: string };
type Amounts = { orders: number; refunds: number; gross: number; refunded: number; fee: number };
type Row = Amounts & { projectId: string; day: string; channel: Channel };
type Summary = Amounts & { net: number };
type Totals = Record<Currency, Summary>;
type Day = Totals & { day: string };
type Report = { projects: Project[]; rows: Row[]; asOf: string };
type View = {
  projects: (Project & Totals)[];
  totals: Totals;
  days: Day[];
  channels: Record<Channel, Summary>;
  rows: Row[];
};
const currencies = ['CNY', 'USD'] as const;
const methods = { alipay: '支付宝', wechat: '微信支付', creem: 'Creem' };
const channels: Record<Currency, Channel[]> = { CNY: ['alipay', 'wechat'], USD: ['creem'] };
const money = (u: Currency, value: number) => (u === 'CNY' ? '¥' : '$') + (value / 100).toFixed(2);
const short = (date: string) => date.slice(5).replace('-', '/');

function download({ days, rows }: View) {
  const url = URL.createObjectURL(new Blob([analyticsCSV(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'onepay-analytics-' + days[0].day + '-' + days[days.length - 1].day + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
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
                    {days.length === 7 || i % 5 === 4 ? short(day.day) : ''}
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

function Dashboard({ report, refresh, busy }: { report: Report; refresh: () => void; busy: boolean }) {
  const [project, setProject] = useState('');
  const [range, setRange] = useState<7 | 30>(7);
  const [unit, setUnit] = useState<Currency>('CNY');
  const view: View = analyticsView(report, range, project);
  const { days, totals } = view;
  const summary = totals[unit];
  const projects = [...view.projects].sort((a, b) => b[unit].net - a[unit].net);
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
              <button key={n} aria-pressed={range === n} onClick={() => setRange(n)}>
                近 {n} 天
              </button>
            ))}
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
      <div className="an-totals">
        {currencies.map((currency) => {
          const total = totals[currency];
          return (
            <section className="card" key={currency} data-currency={currency}>
              <h2>
                {currency === 'CNY' ? '人民币' : '美元'}净额 · {currency}
              </h2>
              <strong data-metric="net">{money(currency, total.net)}</strong>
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
        <p className="sub">按币种查看趋势、渠道与项目排名</p>
        <div className="usage-tabs" role="group" aria-label="明细币种">
          {currencies.map((u) => (
            <button key={u} onClick={() => setUnit(u)} aria-pressed={unit === u}>
              {u}
            </button>
          ))}
        </div>
      </div>
      <div className="usage-grid">
        <Trend key={range + project + unit} days={days} unit={unit} />
        <section className="card an-sources">
          <h2>渠道成交额</h2>
          {channels[unit].map((key) => {
            const total = view.channels[key];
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
              </div>
            );
          })}
          <p className="sub">占比按该渠道成交额占本币种成交额的比例计算，含已退款订单。</p>
        </section>
      </div>
      <section className="card an-projects">
        <div className="between">
          <h2>项目净额排名 · {unit}</h2>
          <span className="sub">{projects.length} 个项目</span>
        </div>
        <div className="an-columns an-labels" aria-hidden="true">
          <span>项目</span>
          <span>成交额</span>
          <span>退款额</span>
          <span>佣金</span>
          <span>净额</span>
        </div>
        {projects.map((p) => (
          <div className="an-columns an-row" key={p.id} data-project={p.id}>
            <a href={'/usage?project=' + p.id} title="查看项目用量">
              {p.name}
            </a>
            <span>
              <small>成交额</small>
              {money(unit, p[unit].gross)}
            </span>
            <span>
              <small>退款额</small>
              {money(unit, p[unit].refunded)}
            </span>
            <span>
              <small>佣金</small>
              {money(unit, p[unit].fee)}
            </span>
            <b>
              <small>净额</small>
              {money(unit, p[unit].net)}
            </b>
          </div>
        ))}
      </section>
      <div className="sub usage-note">
        <p>
          {days[0].day} 至 {days[days.length - 1].day}，截至 {report.asOf.slice(11, 16)}{' '}
          UTC，含今天。按订单创建日归组，退款回计至原订单日期。
        </p>
        <p>
          成交额含已退款订单，不含待付款和已取消订单。佣金按下单时的费率逐笔取整，退款订单佣金清零。净额为成交额减退款额和佣金。
        </p>
        <p>CSV 导出所选项目和日期范围内两种币种的每日渠道汇总，以分或美分计。模拟数据仅供分析。</p>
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
          <Dashboard report={report} refresh={refresh} busy={busy} />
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
