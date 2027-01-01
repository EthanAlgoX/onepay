'use client';

import { useEffect, useRef, useState } from 'react';

const units = ['CNY', 'USD'] as const;
type Unit = (typeof units)[number];
const statuses = { pending: '待审核', approved: '已通过', rejected: '已拒绝', suspended: '绑定暂停' };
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
  enabled: boolean;
  blocked: boolean;
  audit: { action: string; at: number }[];
  offer: { usd: number; cny: number; pack: number; free: number };
  store: Store | null;
  fees: {
    buckets: Record<Unit, { fee: number; collected: number; due: number; credit: number }>;
    batchId: string | null;
    receipts: { id: string; amount: number; currency: Unit; createdAt: string }[];
  };
  statement: { revision: string | null; pending: Record<Unit, { fee: number }> };
};
type Page = { items: Project[]; nextCursor: string | null };
type Action = 'status' | 'review' | 'close' | 'collect';
type Update = (action: Action, data: object, confirmation: string, message: string) => void;
const money = (currency: Unit, cents: number) =>
  (currency === 'USD' ? '$' : '¥') + (cents / 100).toFixed(2);
const time = (value: string | number) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const filters: Record<string, [string, (project: Project) => boolean]> = {
  all: ['全部项目', () => true],
  pending: ['待审核', (p) => p.store?.status === 'pending'],
  approved: ['已通过', (p) => p.store?.status === 'approved'],
  rejected: ['已拒绝', (p) => p.store?.status === 'rejected'],
  suspended: ['绑定暂停', (p) => p.store?.status === 'suspended'],
  unposted: ['待对账', (p) => !!p.statement.revision],
  due: ['有应收', (p) => units.some((u) => p.fees.buckets[u].due > 0)],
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
};
const state = (p: Project) => (p.blocked ? '平台暂停' : p.enabled ? '运行中' : '商户暂停');
function exportFees(projects: Project[]) {
  // Emit generated IDs, enums and numbers only. No free text, keys, or buyer data.
  const id = (value: string) => (/^[a-z0-9][a-z0-9_-]*$/i.test(value) ? value : '');
  const rows = [
    'projectId,merchantId,enabled,blocked,storeStatus,currency,unpostedFeeCents,billedFeeCents,receivedCents,dueCents,creditCents',
  ];
  for (const p of projects)
    for (const unit of units) {
      const { fee, collected, due, credit } = p.fees.buckets[unit];
      rows.push(
        [
          id(p.id),
          id(p.merchantId),
          p.enabled,
          p.blocked,
          id(p.store?.status || 'unbound'),
          unit,
          p.statement.pending[unit].fee,
          fee,
          collected,
          due,
          credit,
        ].join(','),
      );
    }
  const url = URL.createObjectURL(
    new Blob(['\uFEFF', rows.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'onepay-fees-' + new Date().toISOString().slice(0, 10) + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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

function Billing({ p, busy, update }: { p: Project; busy: boolean; update: Update }) {
  const { revision, pending } = p.statement;
  return (
    <section className="card stack">
      <div className="between">
        <h2>佣金管理</h2>
        <span className="pill">1% 试算</span>
      </div>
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
            </div>
          );
        })}
      </div>
      {revision && <p className="sub">请先生成对账单，再确认模拟收款。</p>}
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
  const [selected, select] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState('');
  const [note, setNote] = useState('');
  const running = useRef(false);
  const detail = useRef<HTMLDivElement>(null);
  const rows = page?.items || [];
  const search = query.trim().toLowerCase();
  const visible = rows.filter(
    (p) =>
      filters[filter][1](p) &&
      [p.name, p.id, p.merchantId, p.store?.storeLabel, p.store?.productLabel].some((x) =>
        x?.toLowerCase().includes(search),
      ),
  );
  const active = visible.find((p) => p.id === selected) ?? visible[0];
  function reset() {
    setPage(null);
    select('');
    setFilter('all');
    setQuery('');
    setNote('');
  }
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
    const result = await request<Page>(
      'projects' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
    );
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
        ) : (
          <>
            <div className="kicker">
              <span className="dot" />
              模拟环境 · 不会真实扣款
            </div>
            <div className="between head">
              <h1>运营概览</h1>
              <div className="actions">
                <button disabled={busy} onClick={() => work(() => load())}>
                  刷新列表
                </button>
                <button disabled={busy || !visible.length} onClick={() => exportFees(visible)}>
                  导出 CSV
                </button>
              </div>
            </div>
            <div className="ops-overview">
              <div className="card">
                <span>待审核申请</span>
                <b className="sum">{rows.filter(filters.pending[1]).length}</b>
                <p>
                  已加载 {new Set(rows.map((p) => p.merchantId)).size} 位商户 · {rows.length} 个项目
                </p>
              </div>
              {units.map((u) => {
                const total = rows.reduce(
                  (result, p) => {
                    const b = p.fees.buckets[u];
                    result.due += b.due;
                    result.paid += b.collected;
                    return result;
                  },
                  { due: 0, paid: 0 },
                );
                return (
                  <div className="card" key={u}>
                    <span>{u} 应收佣金</span>
                    <b className="sum">{money(u, total.due)}</b>
                    <p>模拟已收 {money(u, total.paid)}</p>
                  </div>
                );
              })}
            </div>
            <p className="sub ops-scope">
              概览统计已加载的全部项目。导出仅含当前筛选的 {visible.length} 个项目，金额单位为分。
            </p>
            <div className="ops-columns" aria-busy={busy}>
              <section className="card stack ops-index">
                <div className="between">
                  <h2>商户项目</h2>
                  <select
                    aria-label="筛选项目"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    disabled={busy}
                  >
                    {Object.entries(filters).map(([k, [name]]) => (
                      <option key={k} value={k}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="search"
                  aria-label="搜索已加载项目"
                  placeholder="搜索项目、商户编号或店铺"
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
                        {p.statement.revision ? ' · 待对账' : ''}
                      </span>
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
                      <span
                        className="ops-state"
                        data-state={active.enabled && !active.blocked ? 'approved' : 'suspended'}
                      >
                        {state(active)}
                      </span>
                    </div>
                    <div className="sub">
                      <p>
                        商户编号 <code>{active.merchantId}</code>
                      </p>
                      <p>
                        项目编号 <code>{active.id}</code>
                      </p>
                    </div>
                    <div className="between">
                      <span>
                        每包 {active.offer.pack} 次 · {money('CNY', active.offer.cny)} /{' '}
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
                          <span>{auditNames[log.action] || '运营操作'}</span>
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
