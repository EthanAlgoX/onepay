'use client';
import ApiMeter from './ApiMeter';
import { accessPaths } from './access-paths';
import { useEffect, useRef, useState } from 'react';
import { usageCSV, type usageReport } from './usage.mjs';

type Report = ReturnType<typeof usageReport>;
type Day = Report['days'][number];
const sources = [
  ['free', '免费额度'],
  ['alipay', '支付宝'],
  ['wechat', '微信支付'],
  ['creem', 'Creem'],
  ['stripe', 'Stripe'],
] as const;
const metrics = [
  ['committed', '已完成任务'],
  ['customers', '活跃客户'],
  ['free', '免费用量'],
  ['paid', '付费用量'],
] as const;
const isoDay = (day: Day) => day.date.slice(5).replace('-', '/');

function download(days: Day[]) {
  const url = URL.createObjectURL(new Blob([usageCSV(days)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'onepay-usage-' + days[0].date + '-' + days[days.length - 1].date + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function Trend({ days }: { days: Day[] }) {
  const [selected, setSelected] = useState(days.length - 1);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);
  const current = days[selected];
  const peak = Math.max(...days.map((day) => day.committed));
  const step = Math.max(1, Math.ceil(peak / 4));
  const top = 4 * step;
  return (
    <section className="card usage-trend">
      <div className="between">
        <h2>每日任务量</h2>
        <div className="actions sub">
          <span className="usage-key">免费</span>
          <span className="usage-key usage-paid">付费</span>
        </div>
      </div>
      <div className="usage-plot">
        <div aria-hidden="true" className="usage-axis">
          {[4, 3, 2, 1, 0].map((n) => (
            <span key={n}>{step * n}</span>
          ))}
        </div>
        <div ref={scroller} className="usage-scroll">
          <div className="usage-bars" data-days={days.length} role="group" aria-label="选择日期查看用量">
            {days.map((day, i) => {
              const label =
                day.date +
                '，完成 ' +
                day.committed +
                ' 次，免费 ' +
                day.free +
                ' 次，付费 ' +
                day.paid +
                ' 次';
              return (
                <button
                  type="button"
                  key={day.date}
                  aria-label={label}
                  aria-pressed={i === selected}
                  title={label}
                  onClick={() => setSelected(i)}
                >
                  <span className="usage-column" aria-hidden="true">
                    {day.paid > 0 && (
                      <i
                        className="usage-paid"
                        style={{ height: 'max(2px, ' + (100 * day.paid) / top + '%)' }}
                      />
                    )}
                    {day.free > 0 && (
                      <i style={{ height: 'max(2px, ' + (100 * day.free) / top + '%)' }} />
                    )}
                  </span>
                  <span className="usage-date">
                    {days.length === 7 || i % 5 === 4 ? isoDay(day) : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="usage-pick" aria-live="polite">
        <b>{isoDay(current)}</b>
        <span>完成 {current.committed} 次</span>
        <span>客户 {current.customers} 人</span>
        <span>免费 {current.free} 次</span>
        <span>付费 {current.paid} 次</span>
      </div>
      <p className="sub">
        {peak ? (
          <>
            {days.length === 30 && <span className="usage-scroll-note">左右滑动查看更多日期。</span>}
            选择图中日期，查看当天明细。
          </>
        ) : (
          '这段时间还没有已完成的任务。可以在商户工作台试用 CopyLab。'
        )}
      </p>
    </section>
  );
}

function UsagePanel({ projectId }: { projectId: string }) {
  const [range, setRange] = useState<7 | 30>(7);
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [revision, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 18000);
    let active = true;
    const fetchUsage = async () => {
      if (!/^prj_[a-f0-9]{32}$/.test(projectId)) throw Error();
      const response = await fetch('/console/projects/' + projectId + '/usage', {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
      });
      if (!active) return;
      if (response.status === 401) {
        setError('登录已过期，请重新登录。');
        return;
      }
      if (!response.ok) throw Error();
      const { data } = (await response.json()) as { data: Report };
      if (data?.days?.length !== 30 || !data.totals?.[7] || !data.totals?.[30]) throw Error();
      if (active) setReport(data);
    };
    void fetchUsage()
      .catch(() => {
        if (active) setError('暂时无法读取该项目的用量，请检查网络和项目权限。');
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [projectId, revision]);
  function refresh() {
    setReport(undefined);
    setError('');
    reload((n) => n + 1);
  }
  if (error)
    return (
      <section className="op-usage alert between" role="alert">
        <p>
          {error}{' '}
          {error.includes('登录') && <a href={accessPaths('usage', projectId).login}>重新登录</a>}
        </p>
        <button onClick={refresh}>重试</button>
      </section>
    );
  if (!report)
    return (
      <p className="sub" role="status">
        正在读取项目用量…
      </p>
    );
  const days = report.days.slice(-range);
  const totals = report.totals[range];
  return (
    <div className="op-usage">
      <div className="between">
        <div className="usage-tabs" role="group" aria-label="统计范围">
          {([7, 30] as const).map((n) => (
            <button key={n} aria-pressed={range === n} onClick={() => setRange(n)}>
              近 {n} 天
            </button>
          ))}
        </div>
        <div className="actions">
          <button onClick={refresh}>刷新用量</button>
          <button className="primary" onClick={() => download(days)}>
            导出 CSV
          </button>
        </div>
      </div>
      <div className="usage-metrics">
        {metrics.map(([key, name]) => (
          <div data-metric={key} className="card" key={key}>
            <h3>{name}</h3>
            <strong>{totals[key]}</strong>
            <span>{key === 'customers' ? '人' : '次'}</span>
          </div>
        ))}
      </div>
      <div className="usage-grid">
        <Trend days={days} key={range} />
        <section className="card usage-sources">
          <h2>额度来源</h2>
          {sources.map(([source, name]) => {
            if (source === 'stripe' && !('stripe' in totals)) return null;
            const value = Number((totals as Record<string, number>)[source] ?? 0);
            const percent = totals.committed ? (100 * value) / totals.committed : 0;
            return (
              <div key={source} data-source={source}>
                <div className="between">
                  <span>{name}</span>
                  <b>{value} 次</b>
                </div>
                <div className="usage-track">
                  <div style={{ width: percent + '%' }} />
                </div>
              </div>
            );
          })}
          <p className="sub">
            付费用量中，月订阅 {totals.monthly} 次，次数包 {totals.paid - totals.monthly} 次。
          </p>
        </section>
      </div>
      <section className="card usage-outstanding">
        <h2>未扣次任务</h2>
        <span>
          预留中 <b>{totals.reserved}</b>
        </span>
        <span>
          已释放 <b>{totals.released}</b>
        </span>
        <span>
          已过期 <b>{totals.expired}</b>
        </span>
      </section>
      <ApiMeter key={projectId} id={projectId} />
      <div className="sub usage-note">
        <p>
          {days[0].date} 至 {days[days.length - 1].date}，数据截至 {report.asOf.slice(11, 16)}{' '}
          UTC。按任务发起日归组，含今天。
        </p>
        <p>用量只统计已确认扣次的任务。活跃客户按所选期间去重。退款保留历史用量，临时演练不计入统计。</p>
      </div>
    </div>
  );
}

export default function Usage({ projectId }: { projectId: string }) {
  return <UsagePanel key={projectId} projectId={projectId} />;
}
