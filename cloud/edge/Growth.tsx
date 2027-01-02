'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FREE_LIMIT, PLAN_PRICE, TERM_PRICE } from './tiers.mjs';

const labels = {
  pending: '套餐待确认',
  due: '7 天内到期',
  lapsed: '近 30 天到期未续',
  capacity: 'Free 项目接近上限',
  active: '已完成模拟首单',
  first: '等待模拟首单',
};
const guides = {
  pending: '核对套餐订单，避免重复建单。',
  due: '核对本期到期日和手动续期入口。',
  lapsed: '检查恢复到 Free 后的项目数和使用限制。',
  capacity: '核对 Free 配额和 Pro 扩容需求。',
  active: '核对试用结果，再评估升级需求。',
  first: '核对渠道验收，完成首单后再评估升级。',
};
type Reason = keyof typeof labels;
type Filter = { reason: 'all' | Reason; state: 'all' | 'open' | 'reviewed'; page: number };
type Task = {
  task: string;
  merchantId: string;
  reason: Reason;
  projects: number;
  deadline: string | null;
  gross: number;
  reward: number;
  reviewed: boolean;
  revision: number;
  updatedAt: string | null;
};
type Report = {
  mode: 'test';
  asOf: string;
  funnel: {
    merchants: number;
    activated: number;
    converted: number;
    termPro: number;
    permanentPro: number;
    matured: number;
    renewed: number;
  };
  counts: {
    total: number;
    done: number;
    due: number;
    lapsed: number;
    pending: number;
    capacity: number;
  };
  view: Filter & { pageSize: number; matches: number; revenue: number; rewards: number };
  items: Task[];
};
type Props = {
  request: <T>(path: string, body?: object) => Promise<T>;
  onExpired: () => void;
  navigate: (to: 'home' | 'referrals' | 'commercial') => void;
  download: (text: string, filename: string) => void;
};
const initial: Filter = { reason: 'all', state: 'all', page: 1 };
const usd = (cents: number) => 'US$' + (cents / 100).toFixed(2);
const percent = (n: number, total: number) => (total ? ((n * 100) / total).toFixed(1) + '%' : '—');
const when = (iso: string) => iso.slice(0, 16).replace('T', ' ');
const validInt = (n: number) => Number.isSafeInteger(n) && n >= 0;
function csv(r: Report) {
  const rows = r.items.map((t) => {
    if (
      !/^m_[0-9a-f]{16}$/.test(t.merchantId) ||
      !Object.hasOwn(labels, t.reason) ||
      typeof t.reviewed !== 'boolean' ||
      ![t.gross, t.reward, t.projects].every(validInt) ||
      t.gross < t.reward
    )
      throw Error('Invalid record');
    return [
      t.merchantId,
      t.reason,
      t.projects,
      t.deadline ? new Date(t.deadline).toISOString() : '',
      t.gross,
      t.reward,
      t.gross - t.reward,
      t.reviewed ? 'reviewed' : 'open',
      t.updatedAt ? new Date(t.updatedAt).toISOString() : '',
    ].join(',');
  });
  return (
    '\uFEFF' +
    [
      'merchant,reason,projectCount,expiresUTC,scenarioUSDCents,referralUSDCents,netUSDCents,state,reviewUTC',
      ...rows,
    ].join('\r\n')
  );
}

function Summary({ report }: { report: Report }) {
  const { funnel: f } = report;
  const stages = [
    ['创建项目', f.merchants],
    ['完成模拟首单', f.activated],
    ['其中开通过 Pro', f.converted],
  ] as const;
  return (
    <div className="og-summaries">
      <article className="card og-funnel">
        <div className="between">
          <h2>项目商户转化</h2>
          <strong>{percent(f.converted, f.merchants)}</strong>
        </div>
        {stages.map(([name, n]) => (
          <div className="og-stage" key={name}>
            <span>{name}</span>
            <i>
              <i style={{ width: (f.merchants ? (n / f.merchants) * 100 : 0) + '%' }} />
            </i>
            <b>{n}</b>
          </div>
        ))}
        <p>按商户去重。含已退款记录，不限定首单和开通的先后顺序。</p>
      </article>
      <article className="card og-retention">
        <div className="between">
          <h2>7 日续费率</h2>
          <strong>{percent(f.renewed, f.matured)}</strong>
        </div>
        <p>
          {f.matured
            ? '观察完整的 30 天到期订单中，' +
              f.renewed +
              ' / ' +
              f.matured +
              ' 笔在到期后 7 天内续费或转永久。'
            : '近 30 天观察期内暂无已满 7 天的到期订单。'}
        </p>
        <div>
          <span>
            当前 30 天 Pro <b>{f.termPro}</b>
          </span>
          <span>
            当前永久 Pro <b>{f.permanentPro}</b>
          </span>
        </div>
        <p>统计距今 7 至 37 天前到期的套餐。续费后全额退款不算留存。</p>
      </article>
    </div>
  );
}
function Projection({ report }: { report: Report }) {
  const [rate, setRate] = useState(50);
  const v = report.view;
  const gross = Math.round((v.revenue * rate) / 100),
    reward = Math.round((v.rewards * rate) / 100);
  return (
    <article className="og-projection">
      <div>
        <label>
          假设转化率 <b>{rate}%</b>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            aria-label="假设转化率"
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
          />
        </label>
        <span>按筛选结果共 {v.matches} 项试算，含跨页记录</span>
      </div>
      <div>
        <span>模拟套餐收入</span>
        <b>{usd(gross)}</b>
      </div>
      <div>
        <span>预计邀请返佣</span>
        <b>{usd(reward)}</b>
      </div>
      <div>
        <span>扣返佣后净额</span>
        <b data-growth-net>{usd(gross - reward)}</b>
      </div>
    </article>
  );
}

export default function Growth({ request, onExpired, navigate, download }: Props) {
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const [error, setError] = useState(''),
    [note, setNote] = useState('');
  const load = useCallback(
    async (filter: Filter, update?: Task) => {
      if (active.current) return;
      active.current = true;
      setBusy(true);
      setError('');
      setNote('');
      try {
        if (update)
          await request('growth', {
            task: update.task,
            revision: update.revision,
            reviewed: !update.reviewed,
            confirm: true,
          });
        const { reason, state, page } = filter;
        const result = await request<Report>(
          'growth?' + new URLSearchParams({ reason, state, page: String(page) }),
        );
        if (result.mode !== 'test' || !result.view || !Array.isArray(result.items)) throw Error();
        setReport(result);
        if (update)
          setNote(update.reviewed ? '已重新打开待办。' : '已标记核对。没有发出通知或改变任何套餐。');
      } catch (e) {
        const { status, message } = e as { status?: number; message?: string };
        if (status === 401) {
          onExpired();
          return;
        }
        setError(status && message ? message : '暂时无法确认结果，请刷新后核对。');
      } finally {
        active.current = false;
        setBusy(false);
      }
    },
    [request, onExpired],
  );
  useEffect(() => {
    void load(initial);
  }, [load]);
  const v = report?.view ?? initial;
  function show(change: Partial<Filter>) {
    void load({ ...v, page: 1, ...change });
  }
  function review(task: Task) {
    const action = task.reviewed ? '重新打开' : '标记已核对';
    if (
      window.confirm(
        task.merchantId +
          ' · ' +
          labels[task.reason] +
          '\n' +
          action +
          '？仅更新内部记录，不发通知，不改变套餐或资金。',
      )
    )
      void load({ ...v, page: 1 }, task);
  }
  return (
    <div className="ops-growth">
      <div className="between">
        <button className="link" disabled={busy} onClick={() => navigate('home')}>
          返回运营概览
        </button>
        <div className="actions">
          <button disabled={busy} onClick={() => navigate('referrals')}>
            邀请返佣
          </button>
          <button disabled={busy} onClick={() => navigate('commercial')}>
            商业化配置
          </button>
          <button disabled={busy} onClick={() => void load(v)}>
            刷新数据
          </button>
        </div>
      </div>
      <div className="between">
        <h1>增长与续费</h1>
        <span className="kicker">
          <span className="dot" />
          模拟运营 · 不会扣款或联系商户
        </span>
      </div>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {busy && !report && <p role="status">正在读取运营数据…</p>}
      {report && (
        <>
          <section className="og-overview">
            <Summary report={report} />
            <div className="og-signals">
              {(['pending', 'due', 'lapsed', 'capacity'] as const).map((reason) => (
                <button
                  type="button"
                  key={reason}
                  disabled={busy}
                  aria-pressed={v.reason === reason}
                  onClick={() => show({ reason: v.reason === reason ? 'all' : reason, state: 'all' })}
                >
                  <span>{labels[reason]}</span>
                  <b>{report.counts[reason]}</b>
                </button>
              ))}
            </div>
          </section>
          <section className="card og-queue">
            <div className="between">
              <h2>商户跟进清单</h2>
              <span className="sub">
                全站已核对 {report.counts.done} / {report.counts.total} 项 · {when(report.asOf)} UTC
              </span>
            </div>
            <div className="between">
              <div className="actions">
                <select
                  value={v.reason}
                  aria-label="跟进类型"
                  disabled={busy}
                  onChange={(e) => show({ reason: e.target.value as Filter['reason'] })}
                >
                  <option value="all">全部类型</option>
                  {Object.entries(labels).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
                <select
                  value={v.state}
                  aria-label="核对状态"
                  disabled={busy}
                  onChange={(e) => show({ state: e.target.value as Filter['state'] })}
                >
                  <option value="all">全部状态</option>
                  <option value="open">待核对</option>
                  <option value="reviewed">已核对</option>
                </select>
              </div>
              <button
                disabled={busy || !report.items.length}
                onClick={() => {
                  try {
                    download(
                      csv(report),
                      'onepay-growth-' + report.asOf.slice(0, 10) + '-p' + v.page + '.csv',
                    );
                  } catch {
                    setError('无法导出当前页，请刷新后核对。');
                  }
                }}
              >
                导出本页 CSV
              </button>
            </div>
            <Projection report={report} />
            <details>
              <summary>查看筛选与试算口径</summary>
              <p>
                每个商户最多展示一项。优先待确认套餐，其次是即将到期、到期未续、Free 项目数达到{' '}
                {Math.ceil(FREE_LIMIT * 0.8)} 个、已有模拟首单和等待首单。已有有效 Pro 的商户只跟进未来 7
                天内到期的套餐。
              </p>
              <p>
                待确认按订单金额；续费按 30 天 {usd(TERM_PRICE)}；Free 扩容及已完成模拟首单按永久 Pro{' '}
                {usd(PLAN_PRICE)}；等待首单按零。只有首次模拟开通永久 Pro
                才按注册时比例计返佣。试算按每笔返佣取整后汇总，再乘假设比例。这里的金额不计入平台收入，导出为逐项
                100% 转化的情景值。
              </p>
            </details>
            {note && (
              <p className="note" role="status">
                {note}
              </p>
            )}
            {error && report && (
              <button disabled={busy} onClick={() => void load(v)}>
                重新核对数据
              </button>
            )}
            {report.items.length === 0 && <p className="sub">当前筛选下没有跟进项。</p>}
            {report.items.map((task) => (
              <article className="og-task" key={task.task}>
                <div>
                  <h3>{labels[task.reason]}</h3>
                  <code>{task.merchantId}</code>
                </div>
                <div>
                  <p>{guides[task.reason]}</p>
                  <span>
                    {task.projects} 个项目
                    {task.deadline ? ' · ' + when(task.deadline) + ' UTC 到期' : ''}
                  </span>
                </div>
                <div>
                  <p>{task.gross ? '套餐 ' + usd(task.gross) : '暂不试算'}</p>
                  <span>{task.reward ? '含返佣 ' + usd(task.reward) : '无邀请返佣'}</span>
                </div>
                <div>
                  <button type="button" disabled={busy || !!error} onClick={() => review(task)}>
                    {task.reviewed ? '重新打开' : '标记已核对'}
                  </button>
                  {task.reviewed && task.updatedAt && <span>已核对 · {when(task.updatedAt)} UTC</span>}
                </div>
              </article>
            ))}
            <div className="between">
              <span>
                共 {report.view.matches} 项 · 第 {v.page} 页
              </span>
              <div className="actions">
                <button disabled={busy || v.page <= 1} onClick={() => show({ page: v.page - 1 })}>
                  上一页
                </button>
                <button
                  disabled={busy || v.page * report.view.pageSize >= report.view.matches}
                  onClick={() => show({ page: v.page + 1 })}
                >
                  下一页
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
