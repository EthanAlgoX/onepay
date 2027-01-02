'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { dashboardCSV, dashboardView, revenueCSV, revenueView, type dashboard } from './dashboard.mjs';
import { currentRate, validSteps } from './commission.mjs';
import Enrollment from './Enrollment';
import Commercial from './Commercial';
import Growth from './Growth';
import { ReferralPanel } from './Referrals';
import { monitorKeys } from './monitor.mjs';
import { compareProjects, feeFilters, portfolio, portfolioCSV } from './portfolio.mjs';

const units = ['CNY', 'USD'] as const;
type Unit = (typeof units)[number];
const statuses = { pending: '待审核', approved: '已通过', rejected: '已拒绝', suspended: '绑定暂停' };
const settlementStatuses = {
  pending: '待审结算',
  approved: '已模拟收讫',
  rejected: '已拒绝',
  withdrawn: '商户已撤回',
  stale: '账单变动，申请失效',
};
type SettlementRequest = {
  id: string;
  currency: Unit;
  amount: number;
  batchId: string;
  createdAt: string;
  status: keyof typeof settlementStatuses;
  resolvedAt?: string;
  receiptId?: string;
};
type Store = {
  id: string;
  source: 'demo' | 'creem';
  storeLabel: string;
  productLabel: string;
  amount: number;
  status: keyof typeof statuses;
  created: number;
  updated: number;
};
type Step = { after: number; bps: number };
type Project = {
  id: string;
  name: string;
  merchantId: string;
  enrollmentStatus: string;
  tier: 'free' | 'pro';
  enabled: boolean;
  blocked: boolean;
  feeBps: number;
  feeRevision: number;
  qualified: number;
  feePlan?: { base: number; steps: Step[]; count: number };
  audit: {
    action: string;
    at: number;
    steps?: Step[];
    previous?: Step[];
    fromBps?: number;
    toBps?: number;
    requestId?: string;
    currency?: Unit;
    amount?: number;
  }[];
  offer: { usd: number; cny: number; pack: number; free: number };
  store: Store | null;
  fees: {
    buckets: Record<Unit, { fee: number; collected: number; due: number; credit: number }>;
    batchId: string | null;
    receipts: { id: string; amount: number; currency: Unit; createdAt: string }[];
  };
  statement: { revision: string | null; pending: Record<Unit, { fee: number }> };
  settlement: {
    automatic: boolean;
    revision: number;
    requests: Partial<Record<Unit, SettlementRequest>>;
    history: SettlementRequest[];
  };
};
type Page = { items: Project[]; nextCursor: string | null };
type Action = 'status' | 'review' | 'close' | 'collect' | 'rate' | 'steps' | 'resolve';
type Update = (action: Action, data: object, confirmation: string, message: string) => void;
const money = (currency: Unit, cents: number) =>
  (cents < 0 ? '−' : '') + (currency === 'USD' ? '$' : '¥') + (Math.abs(cents) / 100).toFixed(2);
const percent = (bps: number) => (bps / 100).toFixed(2) + '%';
const fee = (cents: number, bps: number) => Math.floor((cents * bps + 5000) / 10000);
function parseBps(raw: string) {
  const value = raw.normalize('NFKC').trim().replace(',', '.');
  if (!/^(?:\d{1,2}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) return null;
  const [whole, decimals = ''] = value.split('.');
  const bps = Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
  return bps <= 1000 ? bps : null;
}
const time = (value: string | number) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const requestCount = (p: Project) => units.filter((u) => p.settlement.requests[u]).length;
const filters: Record<string, [string, (project: Project) => boolean]> = {
  all: ['全部项目', () => true],
  enrollment: ['入驻待审', (p) => p.enrollmentStatus === 'pending'],
  enrolled: ['入驻通过', (p) => p.enrollmentStatus === 'approved'],
  requests: ['结算待审', (p) => requestCount(p) > 0],
  pending: ['待审核', (p) => p.store?.status === 'pending'],
  approved: ['已通过', (p) => p.store?.status === 'approved'],
  rejected: ['已拒绝', (p) => p.store?.status === 'rejected'],
  suspended: ['绑定暂停', (p) => p.store?.status === 'suspended'],
  unposted: ['待对账', feeFilters.unposted],
  ready: ['待收讫', feeFilters.ready],
  credit: ['有抵扣', feeFilters.credit],
  settled: ['已结清', feeFilters.settled],
  idle: ['暂无账单', feeFilters.idle],
  due: ['有应收', feeFilters.due],
  paused: ['项目暂停', (p) => !p.enabled || p.blocked],
};

async function request<T>(path: string, body?: object): Promise<T> {
  const res = await fetch('/ops-api/' + path, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const value = (await res.json().catch(() => null)) as { data: T; error?: { message: string } } | null;
  if (!res.ok || !value)
    throw Object.assign(
      new Error(
        path === 'login'
          ? '登录失败，请核对运营口令或稍后重试。'
          : value?.error?.message || '操作未完成，请刷新后核对。',
      ),
      { status: res.status },
    );
  return value.data;
}

const auditNames: Record<string, string> = {
  approve: '通过申请',
  reject: '拒绝申请',
  suspend: '暂停绑定',
  pause: '暂停项目',
  resume: '恢复项目',
  close: '生成对账单',
  collect: '模拟收款',
  rate: '调整费率',
  steps: '调整阶梯费率',
};
const state = (p: Pick<Project, 'blocked' | 'enabled'>) =>
  p.blocked ? '平台暂停' : p.enabled ? '运行中' : '商户暂停';
function downloadCSV(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type DashboardData = Awaited<ReturnType<typeof dashboard>>;
const chartMetrics = {
  gross: '付款金额',
  placed: '订单数',
  paid: '付款笔数',
  refunded: '退款金额',
  fee: '服务费',
};
type Metric = keyof typeof chartMetrics;
const channelNames: Record<string, string> = {
  alipay: '支付宝',
  wechat: '微信支付',
  creem: 'Creem',
  stripe: 'Stripe',
};

const incomeMetrics = {
  net: '平台净收入',
  grossFee: '退款前服务费',
  reversedFee: '退款冲回服务费',
  plans: 'Pro 套餐净额',
  rewards: '应计邀请返佣',
};
type IncomeMetric = keyof typeof incomeMetrics;

function Revenue({ report, range, unit }: { report: DashboardData; range: number; unit: Unit }) {
  const [metric, setMetric] = useState<IncomeMetric>('net');
  const [selected, setSelected] = useState('');
  const { days, prior, totals, previous } = revenueView(report, range, unit);
  const index = days.findIndex((day) => day.day === selected);
  const active = index < 0 ? days.length - 1 : index;
  const usd = unit === 'USD';
  const peak = Math.max(...days.map((d) => d[metric]), ...prior.map((d) => d[metric]));
  const bar = (value: number) => (value ? Math.max(2, (value / peak) * 100) + '%' : 0);
  const amount = (value: number) => money(unit, value);
  const change = totals[metric] - previous[metric];
  const changeLabel = previous[metric]
    ? (change > 0 ? '+' : '') + ((change / previous[metric]) * 100).toFixed(1) + '%'
    : '上期为零';
  const lines = [
    ['退款前服务费', totals.grossFee],
    ['减 · 已退款订单服务费', -totals.reversedFee],
    ['服务费净额', totals.fee],
    ...(usd
      ? [
          ['Pro 套餐付款', totals.planGross],
          ['减 · 套餐退款', -totals.planRefund],
          ['减 · 应计邀请返佣', -totals.rewards],
          ['套餐扣除返佣后', totals.plans - totals.rewards],
        ]
      : []),
  ] as [string, number][];
  return (
    <div className="ops-dashboard-grid ops-revenue">
      <section className="card stack">
        <div className="between">
          <h2>模拟收入趋势</h2>
          <select
            aria-label="收入指标"
            value={metric}
            onChange={(e) => setMetric(e.target.value as IncomeMetric)}
          >
            {Object.entries(incomeMetrics)
              .filter(([key]) => usd || !['plans', 'rewards'].includes(key))
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
        </div>
        <div className="ops-income-head" aria-live="polite">
          <b data-testid="ops-income-total">{amount(totals[metric])}</b>
          <span>
            较上期 {change > 0 ? '+' : ''}
            {amount(change)} · {changeLabel}
          </span>
        </div>
        <div>
          <div className="between sub ops-revenue-key">
            <span>
              本期 {days[0].day.slice(5)} 至 {days.at(-1)?.day.slice(5)}
            </span>
            <span>
              上期 {prior[0].day.slice(5)} 至 {prior.at(-1)?.day.slice(5)} · {amount(previous[metric])}
            </span>
          </div>
          <div
            className="ops-daily ops-income-bars"
            role="group"
            aria-label={incomeMetrics[metric] + '逐日对比'}
          >
            {days.map((d, i) => {
              const label =
                d.day +
                ' ' +
                amount(d[metric]) +
                '，上期 ' +
                prior[i].day +
                ' ' +
                amount(prior[i][metric]);
              return (
                <button
                  type="button"
                  key={d.day}
                  title={label}
                  aria-label={label}
                  aria-pressed={i === active}
                  onClick={() => setSelected(d.day)}
                >
                  <span style={{ height: bar(d[metric]) }} />
                  <span style={{ height: bar(prior[i][metric]) }} />
                </button>
              );
            })}
          </div>
          <div className="between sub">
            <span>{days[0].day.slice(5)}</span>
            <span>{peak ? '最高 ' + amount(peak) : '两期暂无记录'}</span>
            <span>{days.at(-1)?.day.slice(5)}</span>
          </div>
        </div>
        <div className="between ops-day-summary" aria-live="polite">
          <select
            aria-label="收入日期"
            value={days[active].day}
            onChange={(e) => setSelected(e.target.value)}
          >
            {days.map((d) => (
              <option key={d.day}>{d.day}</option>
            ))}
          </select>
          <b>
            {incomeMetrics[metric]} {amount(days[active][metric])}
          </b>
          <p className="sub">
            上期对应日 {prior[active].day} · {amount(prior[active][metric])}
          </p>
        </div>
        <p className="sub">
          按 UTC 下单日归属，退款会更新原下单日。今天统计至当前快照时间，上期按完整自然日统计。
        </p>
      </section>
      <section className="card stack ops-revenue-detail">
        <h2>{unit} 收入构成</h2>
        <dl>
          {lines.map(([title, value]) => (
            <div key={title}>
              <dt>{title}</dt>
              <dd>{amount(value)}</dd>
            </div>
          ))}
        </dl>
        <div className="between">
          <span>模拟净收入</span>
          <strong data-testid="ops-revenue-net">{amount(totals.net)}</strong>
        </div>
        {usd ? (
          <p className="sub">
            返佣只计获邀商户首次开通永久 Pro，待结算和已结算都扣除。首单退款后冲回返佣。所选期间订单另有{' '}
            {amount(totals.clawback)} 已付返佣待追回。
          </p>
        ) : (
          <p className="sub">
            人民币收入来自支付宝与微信支付订单的服务费。切换到 USD 查看海外订单服务费、Pro
            套餐和邀请返佣。
          </p>
        )}
        <p className="sub">
          服务费按原订单费率逐笔取整，不重复计入模拟收款。开发者 API 试算费用不计入收入。
        </p>
      </section>
    </div>
  );
}

function Dashboard({
  report,
  busy,
  refresh,
  back,
}: {
  report: DashboardData;
  busy: boolean;
  refresh: () => void;
  back: () => void;
}) {
  const [range, setRange] = useState(7);
  const [unit, setUnit] = useState<Unit>('CNY');
  const [metric, setMetric] = useState<Metric>('gross');
  const [income, setIncome] = useState(false);
  const [day, setDay] = useState('');
  const [exportError, setExportError] = useState(false);
  const { overview } = report;
  const { days, totals, breakdown } = dashboardView(report, range, unit);
  const from = days[0].day;
  const to = days[days.length - 1].day;
  const active = days.find((d) => d.day === day) ?? days[days.length - 1];
  const peak = Math.max(...days.map((d) => d[metric]));
  const format = (value: number) =>
    metric === 'placed' || metric === 'paid' ? value + ' 笔' : money(unit, value);
  const conversion = totals.placed ? ((totals.paid / totals.placed) * 100).toFixed(1) + '%' : '—';
  return (
    <div className="ops-dashboard" aria-busy={busy}>
      <div className="between">
        <button className="link" disabled={busy} onClick={back}>
          返回运营概览
        </button>
        <span className="kicker">
          <span className="dot" />
          模拟环境 · 不会真实扣款
        </span>
      </div>
      <div className="between head">
        <h1>全站大盘</h1>
        <div className="actions">
          <button disabled={busy} onClick={refresh}>
            {busy ? '更新中…' : '刷新大盘'}
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              try {
                downloadCSV(
                  income ? revenueCSV(report, range, unit) : dashboardCSV(report, range, unit),
                  `onepay-${income ? 'revenue' : 'dashboard'}-${unit}-${from}-${to}.csv`,
                );
                setExportError(false);
              } catch {
                setExportError(true);
              }
            }}
          >
            {income ? '导出收入 CSV' : '导出大盘 CSV'}
          </button>
        </div>
      </div>
      {exportError && (
        <p className="alert" role="alert">
          导出失败，请刷新大盘后重试。
        </p>
      )}
      <div className="ops-scope between">
        <div className="actions" role="group" aria-label="大盘视图">
          <button aria-pressed={!income} onClick={() => setIncome(false)}>
            交易概览
          </button>
          <button aria-pressed={income} onClick={() => setIncome(true)}>
            平台收入
          </button>
        </div>
        <div className="actions" role="group" aria-label="大盘周期">
          {[7, 30].map((n) => (
            <button key={n} aria-pressed={range === n} onClick={() => setRange(n)}>
              近 {n} 天
            </button>
          ))}
        </div>
        <div className="actions" role="group" aria-label="大盘币种">
          {units.map((u) => (
            <button key={u} aria-pressed={unit === u} onClick={() => setUnit(u)}>
              {u}
            </button>
          ))}
        </div>
        <p className="sub">
          {from} 至 {to} · 截至 {report.asOf.slice(11, 16)} UTC
        </p>
      </div>
      {income ? (
        <Revenue key={unit} report={report} range={range} unit={unit} />
      ) : (
        <>
          <div className="ops-overview" aria-live="polite">
            <div className="card">
              <span>{unit} 付款金额</span>
              <b className="sum">{money(unit, totals.gross)}</b>
              <dl>
                <div>
                  <dt>下单</dt>
                  <dd>{totals.placed} 笔</dd>
                </div>
                <div>
                  <dt>已付款</dt>
                  <dd>{totals.paid} 笔</dd>
                </div>
                <div>
                  <dt>待付款</dt>
                  <dd>{totals.pending} 笔</dd>
                </div>
                <div>
                  <dt>已取消</dt>
                  <dd>{totals.cancelled} 笔</dd>
                </div>
              </dl>
            </div>
            <div className="card" data-currency={unit}>
              <span>退款金额</span>
              <b className="sum">{money(unit, totals.refunded)}</b>
              <dl>
                <div>
                  <dt>已退款</dt>
                  <dd>{totals.refunds} 笔</dd>
                </div>
                <div>
                  <dt>付款转化率</dt>
                  <dd>{conversion}</dd>
                </div>
              </dl>
            </div>
            <div className="card" data-currency={unit}>
              <span>模拟服务费</span>
              <b className="sum">{money(unit, totals.fee)}</b>
              <dl>
                <div>
                  <dt>商户净额</dt>
                  <dd>{money(unit, totals.gross - totals.refunded - totals.fee)}</dd>
                </div>
                <div>
                  <dt>付款未退</dt>
                  <dd>{totals.paid - totals.refunds} 笔</dd>
                </div>
              </dl>
            </div>
          </div>
          <p className="sub ops-help">
            按订单创建日（UTC）统计所有项目。付款含后续退款，服务费按下单时费率逐笔计算并扣除退款对应费用。
            CSV 按日、按渠道导出当前币种，金额单位为分。
          </p>
          <div className="ops-dashboard-grid">
            <section className="card stack">
              <div className="between">
                <h2>每日趋势</h2>
                <select
                  aria-label="趋势指标"
                  value={metric}
                  onChange={(e) => setMetric(e.target.value as Metric)}
                >
                  {Object.entries(chartMetrics).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="between sub">
                  <span>{peak ? '最高 ' + format(peak) : '所选时段暂无' + chartMetrics[metric]}</span>
                  <span>{unit}</span>
                </div>
                <div className="ops-daily" role="group" aria-label={'每日' + chartMetrics[metric]}>
                  {days.map((d) => (
                    <button
                      key={d.day}
                      aria-label={d.day + ' ' + format(d[metric])}
                      aria-pressed={d.day === active.day}
                      title={d.day + ' · ' + format(d[metric])}
                      onClick={() => setDay(d.day)}
                    >
                      <span
                        style={{ height: d[metric] ? Math.max(2, (d[metric] / peak) * 100) + '%' : 0 }}
                      />
                    </button>
                  ))}
                </div>
                <div className="between sub">
                  <span>{from.slice(5)}</span>
                  <span>{to.slice(5)}</span>
                </div>
              </div>
              <div className="between ops-day-summary" aria-live="polite">
                <select
                  aria-label="查看日期"
                  value={active.day}
                  onChange={(e) => setDay(e.target.value)}
                >
                  {days.map((d) => (
                    <option key={d.day}>{d.day}</option>
                  ))}
                </select>
                <b>
                  {chartMetrics[metric]} {format(active[metric])}
                </b>
                <p className="sub">
                  下单 {active.placed} 笔 · 付款 {money(unit, active.gross)} · 退款{' '}
                  {money(unit, active.refunded)} · 服务费 {money(unit, active.fee)}
                </p>
              </div>
            </section>
            <section className="card stack">
              <h2>渠道分布</h2>
              <p className="sub">按 {unit} 付款金额占比</p>
              {breakdown.map((channel) => {
                const share = totals.gross ? (channel.gross / totals.gross) * 100 : 0;
                return (
                  <div key={channel.channel} className="ops-channel">
                    <div className="between">
                      <h3>{channelNames[channel.channel]}</h3>
                      <b>
                        {money(unit, channel.gross)} · {totals.gross ? share.toFixed(1) + '%' : '—'}
                      </b>
                    </div>
                    <div className="ops-share">
                      <span style={{ width: share + '%' }} />
                    </div>
                    <p className="sub">
                      下单 {channel.placed} 笔 · 付款 {channel.paid} 笔 · 退款 {channel.refunds} 笔
                    </p>
                    <p className="sub">
                      退款 {money(unit, channel.refunded)} · 服务费 {money(unit, channel.fee)}
                    </p>
                  </div>
                );
              })}
            </section>
          </div>
        </>
      )}
      <section className="card stack ops-dashboard-tasks">
        <div className="between">
          <h2>商户与运营待办</h2>
          <span className="sub">全站当前状态 · 不受周期、币种和已加载项目数量影响</span>
        </div>
        <dl>
          <div>
            <dt>有项目的商户</dt>
            <dd>{overview.merchants} 位</dd>
          </div>
          <div>
            <dt>全部项目</dt>
            <dd>{overview.projects} 个</dd>
          </div>
          <div>
            <dt>暂停项目</dt>
            <dd>{overview.paused} 个</dd>
          </div>
          <div>
            <dt>店铺待审</dt>
            <dd>{overview.storeReviews} 个</dd>
          </div>
          <div>
            <dt>结算待审</dt>
            <dd>{overview.settlementReviews} 笔</dd>
          </div>
          <div>
            <dt>待对账项目</dt>
            <dd>{overview.unposted} 个</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

type MonitorItem = Pick<Project, 'id' | 'enabled' | 'blocked'> & {
  volume: number;
  peak: number;
  payments: number;
  refunded: number;
  flags: { burst: boolean; repeat: boolean; refunds: boolean };
};
type MonitorData = {
  asOf: string;
  rules: {
    recentMinutes: number;
    burstOrders: number;
    repeatPayments: number;
    refundHours: number;
    minPayments: number;
    refundPercent: number;
  };
  items: MonitorItem[];
};
type Signal = keyof MonitorItem['flags'];
type MonitorDelta = { added: string[]; cleared: string[] };

function ProjectSwitch({ p, busy, update }: { p: Project; busy: boolean; update: Update }) {
  return (
    <button
      disabled={busy}
      onClick={() =>
        update(
          'status',
          { enabled: p.blocked },
          p.blocked
            ? '确认恢复项目？商户自行设置的暂停状态将保留。'
            : '确认暂停项目？项目将无法创建新订单、确认付款或扣次。',
          p.blocked ? '已解除平台暂停。' : '平台已暂停此项目。',
        )
      }
    >
      {p.blocked ? '恢复项目' : '暂停项目'}
    </button>
  );
}

function Monitor({
  report,
  delta,
  busy,
  review,
  inspect,
  update,
  refresh,
  back,
}: {
  report: MonitorData;
  delta: MonitorDelta | null;
  busy: boolean;
  review: Project | null;
  inspect: (id: string | null) => void;
  update: Update;
  refresh: () => void;
  back: () => void;
}) {
  const [automatic, setAutomatic] = useState(false);
  useEffect(() => {
    // Never replace a project under review or poll from a hidden tab.
    if (!automatic || busy || review) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 60000);
    return () => window.clearInterval(timer);
  }, [automatic, busy, review, refresh]);
  const [rule, setRule] = useState<Signal | 'all'>('all');
  const [scope, setScope] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const { rules: r, items } = report;
  const signals: Record<
    Signal,
    { title: string; limit: string; detail: (item: MonitorItem) => string; guide: string }
  > = {
    burst: {
      title: '短时集中下单',
      limit: `近 ${r.recentMinutes} 分钟下单 ≥ ${r.burstOrders} 笔`,
      detail: (item) => `近 ${r.recentMinutes} 分钟下单 ${item.volume} 笔`,
      guide: '核对是否正进行批量测试或重复创建订单。',
    },
    repeat: {
      title: '同一买家多次付款',
      limit: `近 ${r.recentMinutes} 分钟同一买家付款 ≥ ${r.repeatPayments} 笔`,
      detail: (item) => `近 ${r.recentMinutes} 分钟单一买家最多付款 ${item.peak} 笔`,
      guide: '核对重试逻辑和每次购买使用的幂等键。',
    },
    refunds: {
      title: '退款率偏高',
      limit: `近 ${r.refundHours} 小时付款 ≥ ${r.minPayments} 笔且退款率 ≥ ${r.refundPercent}%`,
      detail: (item) =>
        `近 ${r.refundHours} 小时付款 ${item.payments} 笔，退款 ${item.refunded} 笔（${((100 * item.refunded) / item.payments).toFixed(1)}%）`,
      guide: '核对商品说明、额度发放和退款原因。',
    },
  };
  const keys = Object.keys(signals) as Signal[];
  const rows = items.filter(
    (item) =>
      (rule === 'all' || item.flags[rule]) &&
      (scope === 'all' || (scope === 'running' ? item.enabled : !item.enabled)) &&
      item.id.includes(query.toLowerCase().trim()),
  );
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / 10) - 1));
  function resetSelection() {
    setPage(0);
    inspect(null);
  }
  return (
    <div className="ops-monitor" aria-busy={busy}>
      <div className="between">
        <button className="link" disabled={busy} onClick={back}>
          返回运营概览
        </button>
        <span className="sub">统计截至 {time(report.asOf)} · 本地时间</span>
      </div>
      <div className="between head">
        <h1>异常监控</h1>
        <button className="primary" disabled={busy} onClick={refresh}>
          刷新监控
        </button>
      </div>
      <p className="description">
        覆盖全站模拟订单，按下单时间滚动统计。付款包含后续退款的订单。可疑信号仅供复核，不会自动暂停项目。
      </p>
      <div className="ops-monitor-watch">
        <div className="between">
          <button
            type="button"
            aria-pressed={automatic}
            disabled={busy}
            onClick={() => setAutomatic(!automatic)}
          >
            每分钟自动刷新
          </button>
          <span className="sub">
            {automatic
              ? review
                ? '复核期间暂停刷新，收起后继续。'
                : '已开启 · 页面可见时刷新，离开本页后关闭。'
              : '默认关闭 · 刷新时对比全站告警，不受筛选条件影响。'}
          </span>
        </div>
        <div role="status" aria-live="polite">
          {delta &&
            (delta.added.length || delta.cleared.length ? (
              <details>
                <summary>
                  本次刷新 · 新增 {delta.added.length} 条 · 解除 {delta.cleared.length} 条
                </summary>
                {(['added', 'cleared'] as const).map((kind) =>
                  delta[kind].map((key) => {
                    const [id, flag] = key.split(':');
                    return (
                      <p key={key}>
                        <b>
                          {kind === 'added' ? '新增' : '解除'} · {signals[flag as Signal].title}
                        </b>{' '}
                        <code>{id}</code>
                      </p>
                    );
                  }),
                )}
              </details>
            ) : (
              <p className="sub">本次刷新无告警变化。</p>
            ))}
        </div>
      </div>
      <div className="ops-monitor-signals" role="group" aria-label="按异常类型筛选">
        {keys.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={rule === key}
            disabled={busy}
            onClick={() => {
              resetSelection();
              setRule(rule === key ? 'all' : key);
            }}
          >
            <span>{signals[key].title}</span>
            <b>{items.filter((item) => item.flags[key]).length} 个项目</b>
            <span className="sub">{signals[key].limit}</span>
          </button>
        ))}
      </div>
      <section className="card stack">
        <div className="between">
          <h2 aria-live="polite">
            匹配 {rows.length} / {items.length} 个项目
          </h2>
          <button
            className="link"
            disabled={busy}
            onClick={() => {
              resetSelection();
              setRule('all');
              setScope('all');
              setQuery('');
            }}
          >
            清除筛选
          </button>
        </div>
        <div className="ops-monitor-controls">
          <input
            type="search"
            aria-label="搜索监控项目"
            placeholder="输入项目编号或尾号"
            value={query}
            disabled={busy}
            onChange={(e) => {
              resetSelection();
              setQuery(e.target.value);
            }}
          />
          <select
            aria-label="监控项目状态"
            value={scope}
            disabled={busy}
            onChange={(e) => {
              resetSelection();
              setScope(e.target.value);
            }}
          >
            <option value="all">全部状态</option>
            <option value="running">运行中</option>
            <option value="paused">已暂停</option>
          </select>
        </div>
        {rows.length === 0 && (
          <p className="sub">
            {items.length ? '没有匹配的项目，请调整筛选条件。' : '当前没有项目触发以上规则。'}
          </p>
        )}
        {rows.slice(current * 10, current * 10 + 10).map((item) => {
          const project = review?.id === item.id ? review : null;
          const last = project?.audit.find((log) => log.action === 'pause' || log.action === 'resume');
          const matches = keys.filter((key) => item.flags[key]);
          return (
            <article key={item.id} className="ops-monitor-item" data-project={item.id}>
              <div className="between">
                <div className="actions">
                  <code>{item.id}</code>
                  <span className="ops-state" data-state={item.enabled ? 'approved' : 'suspended'}>
                    {state(project ?? item)}
                  </span>
                </div>
                <button
                  disabled={busy}
                  onClick={() => inspect(project ? null : item.id)}
                  aria-expanded={!!project}
                >
                  {project ? '收起复核' : '复核项目'}
                </button>
              </div>
              <ul>
                {matches.map((key) => (
                  <li key={key}>
                    <b>{signals[key].title}</b>
                    {signals[key].detail(item)}
                  </li>
                ))}
              </ul>
              {project && (
                <div className="ops-monitor-detail stack">
                  <div className="between">
                    <div>
                      <h3>{project.name}</h3>
                      <p className="sub">商户编号 {project.merchantId}</p>
                    </div>
                    <ProjectSwitch p={project} busy={busy} update={update} />
                  </div>
                  <p>{matches.map((key) => signals[key].guide).join('')}</p>
                  {last && (
                    <p className="sub">
                      最近操作 · {auditNames[last.action]} · {time(last.at)}
                    </p>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {rows.length > 10 && (
          <div className="between">
            <button
              disabled={busy || !current}
              onClick={() => {
                inspect(null);
                setPage(current - 1);
              }}
            >
              上一页
            </button>
            <span>
              第 {current + 1} / {Math.ceil(rows.length / 10)} 页
            </span>
            <button
              disabled={busy || (current + 1) * 10 >= rows.length}
              onClick={() => {
                inspect(null);
                setPage(current + 1);
              }}
            >
              下一页
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function FeeLine({ p }: { p: Project }) {
  const { buckets } = p.fees;
  const requests = requestCount(p);
  const amount = (field: 'credit' | 'due') =>
    units
      .filter((u) => buckets[u][field] > 0)
      .map((u) => money(u, buckets[u][field]))
      .join(' · ');
  return (
    <span className="ops-fee-line">
      {requests > 0 && (
        <span className="ops-state" data-state="pending">
          结算待审 {requests} 笔
        </span>
      )}
      {feeFilters.unposted(p) && <span>待对账</span>}
      {feeFilters.ready(p) && <span>待收讫 {amount('due')}</span>}
      {feeFilters.credit(p) && <span>有抵扣 {amount('credit')}</span>}
      {feeFilters.settled(p) && <span className="sub">已结清</span>}
      {feeFilters.idle(p) && <span className="sub">暂无账单</span>}
    </span>
  );
}

function Overview({ projects }: { projects: Project[] }) {
  const { toBill, toCollect, toReview, totals } = portfolio(projects);
  return (
    <div className="ops-overview">
      <div className="card">
        <span>服务费待办项目</span>
        <b className="sum">{toBill + toCollect}</b>
        <dl>
          <div>
            <dt>待对账</dt>
            <dd>{toBill} 个</dd>
          </div>
          <div>
            <dt>待收讫</dt>
            <dd>{toCollect} 个</dd>
          </div>
          <div>
            <dt>店铺待审</dt>
            <dd>{toReview} 个</dd>
          </div>
          <div>
            <dt>结算待审</dt>
            <dd>{projects.reduce((sum, p) => sum + requestCount(p), 0)} 笔</dd>
          </div>
        </dl>
      </div>
      {units.map((u) => {
        const total = totals[u];
        return (
          <div className="card" key={u} data-currency={u}>
            <span>{u} 应收佣金</span>
            <b className="sum">{money(u, total.due)}</b>
            <dl>
              <div>
                <dt>其中待收讫</dt>
                <dd>{money(u, total.ready)}</dd>
              </div>
              <div>
                <dt>待对账净额</dt>
                <dd>{money(u, total.unposted)}</dd>
              </div>
              <div>
                <dt>模拟已收</dt>
                <dd>{money(u, total.collected)}</dd>
              </div>
              <div>
                <dt>可抵扣</dt>
                <dd>{money(u, total.credit)}</dd>
              </div>
            </dl>
          </div>
        );
      })}
    </div>
  );
}

function Review({ p, busy, update }: { p: Project; busy: boolean; update: Update }) {
  const s = p.store;
  function review(action: 'approve' | 'reject' | 'suspend') {
    if (!s) return;
    const verb = { approve: '通过申请', reject: '拒绝申请', suspend: '暂停绑定' }[action];
    update(
      'review',
      { id: s.id, action },
      '确认' +
        verb +
        '？\n' +
        s.storeLabel +
        ' · ' +
        s.productLabel +
        ' · ' +
        money('USD', s.amount) +
        '\n仅变更测试绑定状态。',
      '店铺状态已更新。',
    );
  }
  return (
    <section className="card stack">
      <div className="between">
        <h2>Creem 店铺</h2>
        {s && (
          <span className="ops-state" data-state={s.status}>
            {statuses[s.status]}
          </span>
        )}
      </div>
      {!s ? (
        <p className="sub">商户尚未提交测试店铺。</p>
      ) : (
        <>
          <div className="ops-store">
            <div className="between">
              <b>{s.source === 'demo' ? '内置模拟样例' : 'Creem 测试店铺'}</b>
              <span className="sub">更新于 {time(s.updated)}</span>
            </div>
            <p>
              {s.storeLabel} · {s.productLabel}
            </p>
            <p className="sub">
              商品 {money('USD', s.amount)}　项目报价 {money('USD', p.offer.usd)} / {p.offer.pack} 次
            </p>
          </div>
          {s.status === 'pending' && (
            <div className="actions">
              <button
                className="primary"
                disabled={busy || !p.enabled || s.amount !== p.offer.usd}
                onClick={() => review('approve')}
              >
                通过申请
              </button>
              <button className="ops-danger" disabled={busy} onClick={() => review('reject')}>
                拒绝申请
              </button>
              {s.amount !== p.offer.usd && <span className="sub">价格不一致，请商户重新提交。</span>}
            </div>
          )}
          {s.status === 'approved' && (
            <div>
              <button disabled={busy} className="ops-danger" onClick={() => review('suspend')}>
                暂停绑定
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

type DraftStep = { after: string; rate: string };
const describeSteps = (steps: Step[]) =>
  steps.length ? steps.map((x) => '满 ' + x.after + ' 笔后 ' + percent(x.bps)).join('，') : '固定费率';
function VolumeControl({ p, busy, update }: { p: Project; busy: boolean; update: Update }) {
  const [draft, setDraft] = useState<{ project: Project; items: DraftStep[] }>();
  const base = p.feePlan?.base ?? p.feeBps;
  const previous = p.feePlan?.steps ?? [];
  const editing = draft?.project === p;
  const items = editing ? draft.items : [];
  const describe = (s: Step) => ({ after: String(s.after), rate: (s.bps / 100).toFixed(2) });
  const steps = items.map((item) => ({
    after: /^[1-9]\d{0,3}$/.test(item.after) ? Number(item.after) : 0,
    bps: parseBps(item.rate) ?? -1,
  }));
  const valid = validSteps(base, steps);
  const changed = valid && JSON.stringify(steps) !== JSON.stringify(previous);
  function field(index: number, patch: Partial<DraftStep>) {
    setDraft({
      project: p,
      items: items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    });
  }
  const save = (next: Step[]) =>
    update(
      'steps',
      { confirm: true, revision: p.feeRevision, steps: next },
      '确认调整新订单费率？\n基础 ' +
        percent(base) +
        '，' +
        describeSteps(next) +
        '。仅对后续新订单生效，已有订单和退款沿用原费率。',
      next.length ? '已保存阶梯费率。' : '已恢复固定费率 ' + percent(base) + '。',
    );
  return (
    <div className="ops-rate ops-steps">
      <div className="between">
        <strong>阶梯费率 · {p.feePlan ? '已启用' : '未启用'}</strong>
        <button
          disabled={busy || !base}
          aria-expanded={editing}
          onClick={() =>
            setDraft(
              editing
                ? undefined
                : {
                    project: p,
                    items: previous.length
                      ? previous.map(describe)
                      : [describe({ after: 10, bps: Math.floor(base * 0.8) })],
                  },
            )
          }
        >
          {editing ? '取消编辑' : '设置阶梯费率'}
        </button>
      </div>
      <p className="sub">
        本月已付未退款 {p.qualified} 笔 · 基础 {percent(base)} · {describeSteps(previous)}
      </p>
      <p className="sub">
        按项目的 UTC 下单月份统计，跨币种累计笔数。达标后的新订单享受低费率，退款可能使下一单回到上档。
      </p>
      {!base && <p>请先设置高于 0% 的固定费率。</p>}
      {editing && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (changed && !busy) save(steps);
          }}
        >
          {items.map((item, index) => (
            <div className="between" key={index}>
              <label>
                第 {index + 1} 档门槛（笔）
                <input
                  inputMode="numeric"
                  disabled={busy}
                  value={item.after}
                  onChange={(e) => field(index, { after: e.target.value })}
                />
              </label>
              <label>
                第 {index + 1} 档费率（%）
                <input
                  inputMode="decimal"
                  disabled={busy}
                  value={item.rate}
                  onChange={(e) => field(index, { rate: e.target.value })}
                />
              </label>
            </div>
          ))}
          {valid ? (
            <p className="sub" aria-live="polite">
              按原价试算下单服务费，当前进度适用 {percent(currentRate(base, steps, p.qualified).feeBps)}
              。
              {steps.map(({ bps }, i) => (
                <span key={i}>
                  第 {i + 1} 档 {money('CNY', fee(p.offer.cny, bps))} /{' '}
                  {money('USD', fee(p.offer.usd, bps))}。{' '}
                </span>
              ))}
            </p>
          ) : (
            <p role="alert">
              门槛为 1 至 1000 的整数，逐档递增。费率低于上一档，最低 0%，最多两位小数。
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              disabled={
                busy || (items.length === 1 && (!valid || steps[0].bps === 0 || steps[0].after === 1000))
              }
              onClick={() =>
                setDraft({
                  project: p,
                  items:
                    items.length === 2
                      ? items.slice(0, 1)
                      : [
                          ...items,
                          describe({
                            after: Math.min(1000, steps[0].after * 2),
                            bps: Math.floor(steps[0].bps * 0.75),
                          }),
                        ],
                })
              }
            >
              {items.length === 1 ? '添加第二档' : '移除第二档'}
            </button>
            <button className="primary" disabled={!changed || busy}>
              保存阶梯费率
            </button>
          </div>
        </form>
      )}
      {!!previous.length && (
        <button disabled={busy} onClick={() => save([])}>
          关闭阶梯费率
        </button>
      )}
    </div>
  );
}

function RateControl({ p, busy, update }: { p: Project; busy: boolean; update: Update }) {
  // Tie edits to a specific fetched snapshot. Refreshing the same project or
  // saving a change replaces it, so an old draft cannot inherit a new revision.
  const [draft, setDraft] = useState<{ project: Project; value: string }>();
  const editing = draft?.project === p;
  const bps = editing ? parseBps(draft.value) : null;
  const changed = bps !== null && bps !== p.feeBps;
  return (
    <div className="ops-rate">
      <div className="between">
        <span>
          新订单模拟费率 <b>{percent(p.feeBps)}</b>
        </span>
        <button
          type="button"
          disabled={busy}
          aria-expanded={editing}
          onClick={() =>
            setDraft(editing ? undefined : { project: p, value: (p.feeBps / 100).toFixed(2) })
          }
        >
          {editing ? '取消调整' : '调整费率'}
        </button>
      </div>
      {editing && (
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (!changed || busy) return;
            update(
              'rate',
              { feeBps: bps, revision: p.feeRevision, confirm: true },
              '确认将新订单模拟费率从 ' +
                percent(p.feeBps) +
                ' 调整为 ' +
                percent(bps) +
                '？\n仅影响此项目后续创建的订单。已有订单（含待付款）及其退款沿用下单时的费率。',
              '新订单模拟费率已更新为 ' + percent(bps) + '。',
            );
          }}
        >
          <div>
            <div className="between">
              <label htmlFor="ops-rate-value">新订单费率（%）</label>
              <input
                id="ops-rate-value"
                name="feeRate"
                inputMode="decimal"
                autoComplete="off"
                aria-invalid={bps === null}
                aria-describedby="ops-rate-guide"
                value={draft.value}
                disabled={busy}
                onChange={(e) => setDraft({ project: p, value: e.target.value })}
              />
            </div>
            <p className="sub" id="ops-rate-guide" role={bps === null ? 'alert' : undefined}>
              {bps === null
                ? '请输入 0 至 10 之间的数字，最多两位小数。'
                : '可设 0% 至 10%，最小调整幅度为 0.01%。'}
            </p>
          </div>
          <table className="ops-rate-preview" aria-live="polite">
            <caption>按项目单价试算每笔佣金，四舍五入到分</caption>
            <thead>
              <tr>
                <th scope="col">订单金额</th>
                <th scope="col">当前 {percent(p.feeBps)}</th>
                <th scope="col">调整后 {bps !== null ? percent(bps) : '—'}</th>
              </tr>
            </thead>
            <tbody>
              {units.map((unit) => {
                const price = unit === 'CNY' ? p.offer.cny : p.offer.usd;
                return (
                  <tr key={unit}>
                    <th scope="row">{money(unit, price)}</th>
                    <td>{money(unit, fee(price, p.feeBps))}</td>
                    <td>{bps !== null ? money(unit, fee(price, bps)) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="sub">只对该项目的新订单生效。已有订单（含待付款）及其退款沿用下单时的费率。</p>
          <button className="primary" type="submit" disabled={busy || !changed}>
            保存费率
          </button>
        </form>
      )}
    </div>
  );
}

function RequestDetails({ item }: { item: SettlementRequest }) {
  return (
    <details className="receipt ops-request">
      <summary>
        <span className="ops-state" data-state={item.status}>
          {settlementStatuses[item.status]}
        </span>{' '}
        {item.currency} {money(item.currency, item.amount)} · {time(item.resolvedAt ?? item.createdAt)}
      </summary>
      <div className="sub">
        <p>申请时间 {time(item.createdAt)}</p>
        <p>
          申请编号 <code>{item.id}</code>
        </p>
        <p>
          账单批次 <code>{item.batchId}</code>
        </p>
        {item.receiptId && (
          <p>
            收据编号 <code>{item.receiptId}</code>
          </p>
        )}
      </div>
    </details>
  );
}

function RequestReview({
  item,
  busy,
  update,
}: {
  item: SettlementRequest;
  busy: boolean;
  update: Update;
}) {
  const { currency, id: requestId, amount, batchId } = item;
  function resolve(action: 'approve' | 'reject') {
    const verb = action === 'approve' ? '通过' : '拒绝';
    const total = currency + ' ' + money(currency, amount);
    update(
      'resolve',
      { currency, requestId, amount, batchId, action, confirm: true },
      '确认' +
        verb +
        ' ' +
        total +
        ' 结算申请？\n申请编号 ' +
        requestId +
        '\n账单批次 ' +
        batchId +
        (action === 'approve' ? '\n仅生成模拟收据，不会扣款。' : '\n保留应收余额，商户可以重新申请。'),
      action === 'approve'
        ? '已通过结算并记录模拟收款 ' + total + '。'
        : '已拒绝结算申请 ' + total + '。',
    );
  }
  return (
    <>
      <RequestDetails item={item} />
      <div className="actions ops-request-actions">
        <button disabled={busy} className="primary" onClick={() => resolve('approve')}>
          通过结算 {currency}
        </button>
        <button disabled={busy} className="ops-danger" onClick={() => resolve('reject')}>
          拒绝结算 {currency}
        </button>
      </div>
    </>
  );
}

function Billing({ p, busy, update }: { p: Project; busy: boolean; update: Update }) {
  const { revision, pending } = p.statement;
  const { automatic, requests, history } = p.settlement;
  return (
    <section className="card stack">
      <div className="between">
        <h2>佣金管理</h2>
        <span className="pill">{automatic ? '自动对账' : '手动对账'}</span>
      </div>
      {!p.feePlan && <RateControl p={p} busy={busy} update={update} />}
      <VolumeControl p={p} busy={busy} update={update} />
      {revision ? (
        <div className="ops-post between">
          <div>
            <b>待对账佣金</b>
            <p>{units.map((u) => u + ' ' + money(u, pending[u].fee)).join('　')}</p>
          </div>
          <button
            disabled={busy}
            onClick={() =>
              update(
                'close',
                { revision },
                '确认生成对账单？\n待入账佣金 ' + units.map((u) => money(u, pending[u].fee)).join('、'),
                '已生成对账单。',
              )
            }
          >
            生成对账单
          </button>
        </div>
      ) : (
        <p className="sub">暂无待对账交易。退款冲减佣金，多收部分可抵扣同币种应收。</p>
      )}
      <div className="fee-grid">
        {units.map((unit) => {
          const b = p.fees.buckets[unit];
          const item = requests[unit];
          return (
            <div key={unit} className="figures">
              <h3>{unit} 应收</h3>
              <b className="sum">{money(unit, b.due)}</b>
              <div className="between sub">
                <span>累计计费</span>
                <span>{money(unit, b.fee)}</span>
              </div>
              <div className="between sub">
                <span>模拟已收</span>
                <span>{money(unit, b.collected)}</span>
              </div>
              <div className="between sub">
                <span>可抵扣</span>
                <span>{money(unit, b.credit)}</span>
              </div>
              {item ? (
                <RequestReview key={item.id} item={item} busy={busy || !!revision} update={update} />
              ) : (
                <button
                  disabled={busy || !!revision || !b.due}
                  onClick={() =>
                    update(
                      'collect',
                      { currency: unit, amount: b.due, batchId: p.fees.batchId, confirm: true },
                      '确认记录 ' +
                        unit +
                        ' ' +
                        money(unit, b.due) +
                        ' 模拟收款？\n仅记录模拟收据，不会扣款。',
                      '已记录模拟收款 ' + money(unit, b.due) + '。',
                    )
                  }
                >
                  模拟收款 {unit}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {revision && <p className="sub">请先生成对账单，再确认模拟收款。</p>}
      {requestCount(p) > 0 && (
        <p className="sub">结算申请须由独立运营员审核。通过后生成模拟收据，不会实际扣款。</p>
      )}
      {history.length > 0 && (
        <details className="ops-history">
          <summary>最近结算申请 · {history.length} 笔</summary>
          {history.map((item) => (
            <RequestDetails item={item} key={item.id} />
          ))}
        </details>
      )}
      {p.fees.receipts.length > 0 && (
        <div>
          <h3>最近模拟收据</h3>
          {p.fees.receipts.map((r) => (
            <details className="receipt" key={r.id}>
              <summary>
                {r.currency} {money(r.currency, r.amount)} · {time(r.createdAt)}
              </summary>
              <p className="sub">
                收据编号 <code>{r.id}</code>
              </p>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

export default function Operations() {
  const [page, setPage] = useState<Page | null>();
  const [report, setReport] = useState<DashboardData | null>(null);
  const [signals, setSignals] = useState<MonitorData | null>(null);
  const [delta, setDelta] = useState<MonitorDelta | null>(null);
  const [reviewed, setReviewed] = useState<Project | null>(null);
  const [referrals, setReferrals] = useState(false);
  const [commercial, setCommercial] = useState(false);
  const [growth, setGrowth] = useState(false);
  const [selected, select] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('priority');
  const [scope, setScope] = useState('loaded');
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  const [note, setNote] = useState('');
  const running = useRef(false);
  const detail = useRef<HTMLDivElement>(null);
  const rows = page?.items || [];
  const search = query.trim().toLowerCase();
  const visible = rows
    .filter(
      (p) =>
        filters[filter][1](p) &&
        [
          p.name,
          p.id,
          p.merchantId,
          p.store?.storeLabel,
          p.store?.productLabel,
          ...units.map((u) => p.settlement.requests[u]?.id),
          ...p.settlement.history.map((item) => item.id),
        ].some((x) => x?.toLowerCase().includes(search)),
    )
    .sort((a, b) => compareProjects(a, b, sort));
  const active = visible.find((p) => p.id === selected) ?? visible[0];
  const reset = useCallback(() => {
    setReport(null);
    setSignals(null);
    setDelta(null);
    setReviewed(null);
    setReferrals(false);
    setCommercial(false);
    setGrowth(false);
    setPage(null);
    select('');
    setFilter('all');
    setQuery('');
    setSort('priority');
    setScope('loaded');
    setNote('');
  }, []);
  async function work(task: () => Promise<void>, initial = false) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setWarning('');
    setNote('');
    try {
      await task();
    } catch (e) {
      const error = e as { status?: number; message?: string };
      // A forbidden review can be a conflict of interest within a valid session.
      if (error.status === 401 || (error.status === 403 && (initial || !page))) {
        reset();
        if (initial) return;
      }
      setWarning(error.status ? error.message || '请求失败。' : '连接失败，请刷新核对操作结果。');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  async function loadMonitor() {
    const next = await request<MonitorData>('monitor');
    const current = monitorKeys(next);
    if (signals) {
      const previous = monitorKeys(signals);
      if (Date.parse(next.asOf) < Date.parse(signals.asOf)) throw Error('Stale report');
      setDelta({
        added: [...current].filter((key) => !previous.has(key)),
        cleared: [...previous].filter((key) => !current.has(key)),
      });
    } else setDelta(null);
    setReviewed(null);
    setSignals(next);
  }
  function inspect(id: string | null) {
    setReviewed(null);
    if (!id || !signals?.items.some((item) => item.id === id)) return;
    void work(async () => {
      const project = await request<Project>('projects/' + encodeURIComponent(id));
      if (project.id !== id) throw Error('Project mismatch');
      setReviewed(project);
    });
  }
  async function loadDashboard() {
    setReport(await request<DashboardData>('dashboard'));
  }
  async function load(cursor?: string) {
    const readPage = (start?: string) =>
      request<Page>('projects' + (start ? '?cursor=' + encodeURIComponent(start) : ''));
    const result = await readPage(cursor);
    // A refresh replaces the loaded pages together. Don't silently truncate
    // filtered totals to the first page, or leave stale rows after a refund.
    if (!cursor && rows.length) {
      const pages = Math.ceil(rows.length / 10);
      for (let i = 1; i < pages && result.nextCursor; i++) {
        const next = await readPage(result.nextCursor);
        result.items.push(...next.items);
        result.nextCursor = next.nextCursor;
      }
    }
    setPage((current) =>
      cursor && current
        ? {
            items: [...new Map([...current.items, ...result.items].map((p) => [p.id, p])).values()],
            nextCursor: result.nextCursor,
          }
        : result,
    );
  }
  useEffect(() => {
    void work(() => load(), true);
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  function update(action: Action, data: object, confirmation: string, message: string) {
    // A review may target an alert beyond the currently loaded project pages.
    // Never fall back to an unrelated selected project in monitor mode.
    const target = signals ? reviewed : active;
    if (
      !target ||
      busy ||
      !window.confirm(
        '商户 ' +
          target.merchantId +
          '\n项目「' +
          target.name +
          '」\n' +
          target.id +
          '\n' +
          confirmation,
      )
    )
      return;
    void work(async () => {
      const next = await request<Project>(
        'projects/' + encodeURIComponent(target.id) + '/' + action,
        data,
      );
      if (next.id !== target.id) throw Error('Project mismatch');
      setPage(
        (current) =>
          current && { ...current, items: current.items.map((p) => (p.id === target.id ? next : p)) },
      );
      if (signals) {
        setReviewed(next);
        setSignals({
          ...signals,
          items: signals.items.map((item) =>
            item.id === next.id ? { ...item, blocked: next.blocked, enabled: next.enabled } : item,
          ),
        });
      } else {
        select(next.id);
        if (!filters[filter][1](next)) setFilter('all');
      }
      setNote(message);
    });
  }
  return (
    <div className="ops">
      <header>
        <div className="bar">
          <div className="brand">
            <img src="/favicon.svg" width="32" height="32" alt="" />
            OnePay <span>平台运营</span>
          </div>
          <div className="actions">
            <a href="/">回首页</a>
            {page && (
              <button
                className="link"
                disabled={busy}
                onClick={() =>
                  work(async () => {
                    await request('logout', {});
                    reset();
                  })
                }
              >
                退出登录
              </button>
            )}
          </div>
        </div>
      </header>
      <main>
        {warning && (
          <div role="alert" className="alert between">
            {warning}
            <button
              disabled={busy}
              onClick={() => work(signals ? loadMonitor : report ? loadDashboard : () => load(), true)}
            >
              重新加载
            </button>
          </div>
        )}
        {note && (
          <p role="status" className="ops-note">
            {note}
          </p>
        )}
        {page === undefined ? (
          !warning && <p role="status">正在检查运营权限…</p>
        ) : page === null ? (
          <form
            className="ops-login card stack"
            method="post"
            action="/ops-api/login"
            onSubmit={(event) => {
              event.preventDefault();
              const field = event.currentTarget.elements.namedItem('token') as HTMLInputElement;
              const token = field.value.trim();
              field.value = '';
              void work(async () => {
                await request('login', { token });
                await load();
              });
            }}
          >
            <div className="kicker">
              <span className="dot" />
              模拟环境 · 不会真实扣款
            </div>
            <h1>平台运营后台</h1>
            <p className="sub">仅限平台运营员。登录后可审核测试店铺、生成对账单与登记模拟收款。</p>
            <label>
              运营口令
              <input
                type="password"
                name="token"
                required
                autoComplete="off"
                maxLength={512}
                disabled={busy}
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? '正在登录…' : '登录运营后台'}
            </button>
          </form>
        ) : signals ? (
          <Monitor
            report={signals}
            delta={delta}
            busy={busy}
            review={reviewed}
            inspect={inspect}
            update={update}
            refresh={() => work(loadMonitor)}
            back={() => {
              setSignals(null);
              setDelta(null);
              setReviewed(null);
              setWarning('');
              setNote('');
            }}
          />
        ) : report ? (
          <Dashboard
            report={report}
            busy={busy}
            refresh={() => work(loadDashboard)}
            back={() => {
              setReport(null);
              setWarning('');
            }}
          />
        ) : growth ? (
          <Growth
            request={request}
            onExpired={reset}
            navigate={(target) => {
              setGrowth(false);
              setCommercial(target === 'commercial');
              setReferrals(target === 'referrals');
            }}
            download={downloadCSV}
          />
        ) : commercial ? (
          <>
            <button type="button" className="link" onClick={() => setCommercial(false)}>
              返回运营概览
            </button>
            <Commercial request={request} onExpired={reset} />
          </>
        ) : referrals ? (
          <>
            <button type="button" className="link" onClick={() => setReferrals(false)}>
              返回运营概览
            </button>
            <ReferralPanel onExpired={reset} />
          </>
        ) : (
          <>
            <div className="kicker">
              <span className="dot" />
              模拟环境 · 不会真实扣款
            </div>
            <div className="between head">
              <h1>运营概览</h1>
              <div className="actions ops-main-actions">
                <button
                  disabled={busy}
                  onClick={() => {
                    setNote('');
                    setWarning('');
                    setGrowth(true);
                  }}
                >
                  增长与续费
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    setNote('');
                    setWarning('');
                    setCommercial(true);
                  }}
                >
                  商业化配置
                </button>
                <button className="primary" disabled={busy} onClick={() => work(loadDashboard)}>
                  全站大盘
                </button>
                <button disabled={busy} onClick={() => work(loadMonitor)}>
                  异常监控
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    setNote('');
                    setWarning('');
                    setReferrals(true);
                  }}
                >
                  邀请返佣
                </button>
                <button disabled={busy} onClick={() => work(() => load())}>
                  刷新列表
                </button>
                <button
                  disabled={busy || !visible.length}
                  onClick={() => {
                    try {
                      downloadCSV(
                        portfolioCSV(visible),
                        'onepay-fees-' + new Date().toISOString().slice(0, 10) + '.csv',
                      );
                    } catch {
                      setWarning('导出失败，请刷新列表后重试。');
                    }
                  }}
                >
                  导出 CSV
                </button>
              </div>
            </div>
            <div className="ops-scope between">
              <div className="actions" role="group" aria-label="概览范围">
                <button aria-pressed={scope === 'loaded'} onClick={() => setScope('loaded')}>
                  已加载 {rows.length}
                </button>
                <button aria-pressed={scope === 'filtered'} onClick={() => setScope('filtered')}>
                  筛选结果 {visible.length}
                </button>
              </div>
              <p className="sub">
                已加载 {new Set(rows.map((p) => p.merchantId)).size} 位商户 · {rows.length} 个项目
                {page.nextCursor && ' · 还有项目未加载'}
              </p>
            </div>
            <Overview projects={scope === 'loaded' ? rows : visible} />
            <p className="sub ops-help">
              有待对账交易时，须先对账再登记两种货币的模拟收款。待对账净额含退款，抵扣仅限同项目同币种。
              CSV 仅导出当前筛选的 {visible.length} 个项目，每个项目两行，金额单位为分。
            </p>
            <div className="ops-columns" aria-busy={busy}>
              <section className="card stack ops-index">
                <div className="between">
                  <h2>商户项目</h2>
                  <span className="sub" aria-live="polite">
                    {visible.length} 个结果
                  </span>
                </div>
                <div className="ops-controls">
                  <select
                    aria-label="筛选项目"
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      select('');
                    }}
                    disabled={busy}
                  >
                    {Object.entries(filters).map(([k, [name]]) => (
                      <option key={k} value={k}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="项目排序"
                    value={sort}
                    onChange={(e) => {
                      setSort(e.target.value);
                      select('');
                    }}
                    disabled={busy}
                  >
                    <option value="priority">待办优先</option>
                    <option value="CNY">人民币应收 ↓</option>
                    <option value="USD">美元应收 ↓</option>
                    <option value="original">原始顺序</option>
                  </select>
                </div>
                <input
                  type="search"
                  aria-label="搜索已加载项目"
                  placeholder="项目、商户、店铺或结算申请编号"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  disabled={busy}
                />
                <div className="ops-list">
                  {visible.map((p) => (
                    <button
                      className="ops-select"
                      aria-pressed={p.id === active?.id}
                      disabled={busy}
                      key={p.id}
                      onClick={() => {
                        select(p.id);
                        setNote('');
                        setWarning('');
                        if (window.matchMedia('(max-width: 800px)').matches) detail.current?.focus();
                      }}
                    >
                      <span className="between">
                        <b>{p.name}</b>
                        <span className="ops-state" data-state={p.store?.status}>
                          {p.store ? statuses[p.store.status] : '未绑定'}
                        </span>
                      </span>
                      <span className="sub">
                        {p.merchantId.slice(-10)} · {state(p)}
                      </span>
                      {p.enrollmentStatus === 'pending' && (
                        <span className="ops-state" data-state="pending">
                          入驻待审
                        </span>
                      )}
                      {p.enrollmentStatus === 'approved' && (
                        <span className="ops-state" data-state="approved">
                          入驻通过
                        </span>
                      )}
                      <FeeLine p={p} />
                    </button>
                  ))}
                  {!visible.length && (
                    <p className="sub">
                      {rows.length ? '已加载的项目中没有符合条件的结果。' : '暂时还没有商户项目。'}
                    </p>
                  )}
                </div>
                {page.nextCursor && (
                  <button disabled={busy} onClick={() => work(() => load(page.nextCursor!))}>
                    加载更多
                  </button>
                )}
              </section>
              {active && (
                <div className="stack ops-detail" tabIndex={-1} ref={detail}>
                  <section className="card stack">
                    <div className="between">
                      <h2>{active.name}</h2>
                      <div className="actions">
                        <span className="pill">开发者套餐 {active.tier === 'pro' ? 'Pro' : 'Free'}</span>
                        <span
                          className="ops-state"
                          data-state={active.enabled && !active.blocked ? 'approved' : 'suspended'}
                        >
                          {state(active)}
                        </span>
                      </div>
                    </div>
                    <div className="sub">
                      <p>
                        商户编号 <code>{active.merchantId}</code>
                      </p>
                      <p>
                        项目编号 <code>{active.id}</code>
                      </p>
                      <p>新订单模拟费率 {percent(active.feeBps)}</p>
                    </div>
                    <div className="between">
                      <span>
                        套餐 {active.offer.pack} 次 · {money('CNY', active.offer.cny)} /{' '}
                        {money('USD', active.offer.usd)}
                      </span>
                      <ProjectSwitch p={active} busy={busy} update={update} />
                    </div>
                  </section>
                  <Enrollment
                    key={'enroll-' + active.id}
                    id={active.id}
                    operator
                    onChange={(status: string) => {
                      setPage(
                        (old) =>
                          old && {
                            ...old,
                            items: old.items.map((p) =>
                              p.id === active.id ? { ...p, enrollmentStatus: status } : p,
                            ),
                          },
                      );
                      select(active.id);
                      if (filter === 'enrollment' || filter === 'enrolled') setFilter('all');
                    }}
                  />
                  <Review p={active} busy={busy} update={update} />
                  <Billing key={active.id} p={active} busy={busy} update={update} />
                  {!!active.audit?.length && (
                    <section className="card stack">
                      <h2>最近运营记录</h2>
                      {active.audit.map((log, i) => (
                        <div className="between" key={i}>
                          <span>
                            {log.requestId && log.currency && log.amount !== undefined
                              ? (log.action === 'approve' ? '通过结算' : '拒绝结算') +
                                ' · ' +
                                money(log.currency, log.amount) +
                                ' · ' +
                                log.requestId.slice(-8)
                              : auditNames[log.action] || '运营操作'}
                            {log.action === 'steps' &&
                              log.previous &&
                              log.steps &&
                              ' · ' + describeSteps(log.previous) + ' → ' + describeSteps(log.steps)}
                            {log.action === 'rate' &&
                              log.fromBps !== undefined &&
                              log.toBps !== undefined &&
                              ' · ' + percent(log.fromBps) + ' 改为 ' + percent(log.toBps)}
                          </span>
                          <span className="sub">{time(log.at)}</span>
                        </div>
                      ))}
                    </section>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
