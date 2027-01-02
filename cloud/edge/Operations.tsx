'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ReferralPanel } from './Referrals';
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
type Project = {
  id: string;
  name: string;
  merchantId: string;
  tier: 'free' | 'pro';
  enabled: boolean;
  blocked: boolean;
  feeBps: number;
  feeRevision: number;
  audit: {
    action: string;
    at: number;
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
type Action = 'status' | 'review' | 'close' | 'collect' | 'rate' | 'resolve';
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
};
const state = (p: Project) => (p.blocked ? '平台暂停' : p.enabled ? '运行中' : '商户暂停');
function exportFees(projects: Project[]) {
  const url = URL.createObjectURL(
    new Blob([portfolioCSV(projects)], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'onepay-fees-' + new Date().toISOString().slice(0, 10) + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
      <RateControl p={p} busy={busy} update={update} />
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
  const [referrals, setReferrals] = useState(false);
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
    setReferrals(false);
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
    if (
      !active ||
      busy ||
      !window.confirm('商户 ' + active.merchantId + '\n项目「' + active.name + '」\n' + confirmation)
    )
      return;
    void work(async () => {
      const next = await request<Project>(
        'projects/' + encodeURIComponent(active.id) + '/' + action,
        data,
      );
      setPage(
        (current) =>
          current && { ...current, items: current.items.map((p) => (p.id === active.id ? next : p)) },
      );
      select(next.id);
      if (!filters[filter][1](next)) setFilter('all');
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
            <button disabled={busy} onClick={() => work(() => load(), true)}>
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
              <div className="actions">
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
                      exportFees(visible);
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
                      <button
                        disabled={busy}
                        onClick={() =>
                          update(
                            'status',
                            { enabled: active.blocked },
                            active.blocked
                              ? '确认恢复项目？商户自行设置的暂停状态将保留。'
                              : '确认暂停项目？',
                            active.blocked ? '已解除平台暂停。' : '平台已暂停此项目。',
                          )
                        }
                      >
                        {active.blocked ? '恢复项目' : '暂停项目'}
                      </button>
                    </div>
                  </section>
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
