'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const labels = {
  pending: '待确认',
  paid: '已开通',
  cancelled: '已取消',
  refunded: '已退款',
};
type Order = {
  id: string;
  status: keyof typeof labels;
  amount: number;
  createdAt: string;
  updatedAt: string;
};
type Plan = {
  tier: 'free' | 'pro';
  projects: number;
  limit: number;
  price: number;
  orders: Order[];
};
type Action = 'checkout' | 'pay' | 'cancel' | 'refund';
const dollars = (amount: number) => 'US$' + (amount / 100).toFixed(2);
const time = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });

function valid(plan: Plan) {
  return (
    (plan?.tier === 'free' || plan?.tier === 'pro') &&
    plan.limit === (plan.tier === 'pro' ? 30 : 10) &&
    plan.price === 990 &&
    Number.isSafeInteger(plan.projects) &&
    plan.projects >= 0 &&
    Array.isArray(plan.orders) &&
    plan.orders.every(
      (order) =>
        /^pln_[a-f0-9]{32}$/.test(order.id) &&
        order.amount === plan.price &&
        Object.hasOwn(labels, order.status) &&
        Number.isFinite(Date.parse(order.createdAt)) &&
        Number.isFinite(Date.parse(order.updatedAt)),
    )
  );
}

function Capacity({ plan }: { plan: Plan }) {
  const left = plan.limit - plan.projects;
  return (
    <section className="card plan-capacity" aria-label="项目额度" data-tier={plan.tier}>
      <div className="between">
        <h2>当前套餐 · {plan.tier === 'pro' ? 'Pro' : 'Free'}</h2>
        <span>{plan.tier === 'pro' ? '一次性开通' : '免费使用'}</span>
      </div>
      <p>已创建的测试项目</p>
      <div className="plan-count">
        <strong>{plan.projects}</strong> / {plan.limit} 个
      </div>
      <div className="plan-track" aria-hidden="true">
        <div style={{ width: Math.min(100, (plan.projects / plan.limit) * 100) + '%' }} />
      </div>
      <p>
        {left > 0
          ? '还可创建 ' + left + ' 个项目。'
          : left === 0
            ? '已达项目上限，暂时无法新建。'
            : '已超出 ' + -left + ' 个项目。已有项目全部保留，暂时无法新建。'}
      </p>
    </section>
  );
}

function History({ orders }: { orders: Order[] }) {
  return (
    <section className="card plan-history" aria-label="套餐订单">
      <div className="between">
        <h2>套餐订单</h2>
        <span className="sub">最近 20 笔 · 本地时间</span>
      </div>
      {orders.length === 0 ? (
        <p className="sub">暂无套餐订单。创建升级订单后，可在这里查看状态。</p>
      ) : (
        <ul>
          {orders.map((order) => (
            <li key={order.id} data-status={order.status}>
              <div className="between">
                <div className="actions">
                  <b>OnePay Pro</b>
                  <span className="plan-tag">{labels[order.status]}</span>
                </div>
                <strong>{dollars(order.amount)}</strong>
              </div>
              <div className="between sub">
                <code>{order.id}</code>
                <span>
                  更新于 <time dateTime={order.updatedAt}>{time(order.updatedAt)}</time>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Plans() {
  const [plan, setPlan] = useState<Plan>();
  const [refund, setRefund] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);
  const checkoutId = useRef('');

  const request = useCallback(async (action?: Action, orderId?: string) => {
    if (active.current) return;
    const ctrl = new AbortController();
    active.current = ctrl;
    setBusy(true);
    setError('');
    setNotice('');
    setExpired(false);
    const timer = window.setTimeout(() => ctrl.abort(), 20000);
    try {
      // If a response is lost, reconcile first. Keep the same id until a checkout is known.
      if (action === 'checkout' && !checkoutId.current) checkoutId.current = crypto.randomUUID();
      const res = await fetch('/console/plan' + (action ? '/' + action : ''), {
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: ctrl.signal,
        ...(action && {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            action === 'checkout' ? { requestId: checkoutId.current } : { orderId, confirm: true },
          ),
        }),
      });
      if (res.status === 401) {
        if (active.current === ctrl) {
          setPlan(undefined);
          setExpired(true);
          setRefund(false);
        }
        return;
      }
      if (!res.ok) throw new Error();
      const { data } = (await res.json()) as { data: Plan };
      if (!valid(data)) throw new Error();
      if (active.current !== ctrl) return;
      if (
        action === 'checkout' ||
        data.orders.some((o) => o.status === 'pending' || o.status === 'paid')
      ) {
        checkoutId.current = '';
      }
      setPlan(data);
      setRefund(false);
      const updated = data.orders.find((o) => o.id === orderId);
      if (action === 'pay' && data.tier === 'pro') setNotice('Pro 已模拟开通，项目上限已提升至 30 个。');
      if (action === 'cancel' && updated?.status === 'cancelled') setNotice('已取消套餐订单。');
      if (action === 'refund' && updated?.status === 'refunded')
        setNotice('已模拟退款，套餐已恢复为 Free。');
    } catch {
      if (active.current === ctrl) {
        setError(
          action
            ? '操作结果尚未确认，请刷新套餐核对订单状态。'
            : '暂时无法获取套餐信息，请刷新套餐后重试。',
        );
      }
    } finally {
      window.clearTimeout(timer);
      if (active.current === ctrl) {
        active.current = null;
        setBusy(false);
      }
    }
  }, []);
  useEffect(() => {
    void request();
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', restore);
    return () => {
      active.current?.abort();
      active.current = null;
      window.removeEventListener('pageshow', restore);
    };
  }, [request]);
  const pending = plan?.orders.find((o) => o.status === 'pending');
  const paid = plan?.orders.find((o) => o.status === 'paid');
  const locked = busy || !!error;
  return (
    <div className="op-plans">
      <header>
        <div className="bar">
          <a className="brand" href="/">
            <img width="32" height="32" src="/favicon.svg" alt="" />
            OnePay<span>开发者中心</span>
          </a>
          <a href="/merchant">返回工作台</a>
        </div>
      </header>
      <main className="stack">
        <div className="between">
          <div className="actions">
            <h1>开发者套餐</h1>
            <span className="pill">模拟模式</span>
          </div>
          <button disabled={busy} onClick={() => void request()}>
            刷新套餐
          </button>
        </div>
        <p className="sub">套餐只影响你的项目上限。客户订阅、可用次数和项目佣金费率保持不变。</p>
        {expired && (
          <p role="alert" className="alert">
            登录已过期，请<a href="/login?next=plans">重新登录</a>。
          </p>
        )}
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        {busy && !plan && <p role="status">正在读取套餐…</p>}
        {notice && (
          <p role="status" className="note">
            {notice}
          </p>
        )}
        {plan && (
          <>
            <div className="plan-grid" aria-busy={busy}>
              <Capacity plan={plan} />
              <section className="card stack plan-offer">
                {plan.tier === 'pro' ? (
                  refund && paid ? (
                    <>
                      <h2>确认退回 Free 套餐？</h2>
                      <p>
                        模拟退回 {dollars(paid.amount)} 后，项目上限将恢复为 10
                        个。不会删除或暂停已有项目。
                        {plan.projects >= 10 &&
                          '当前项目数量已达到或超过免费上限，退款后将无法继续新建。'}
                      </p>
                      <code>{paid.id}</code>
                      <div className="actions">
                        <button disabled={locked} onClick={() => setRefund(false)}>
                          保留 Pro
                        </button>
                        <button
                          className="plan-refund"
                          disabled={locked}
                          onClick={() => void request('refund', paid.id)}
                        >
                          确认模拟退款
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <h2>Pro 已开通</h2>
                      <p>
                        本账号可创建 30 个测试项目。已模拟支付 {dollars(plan.price)}
                        ，不会自动续费或真实扣款。
                      </p>
                      <p className="sub">模拟退款后，项目上限恢复为 10 个。已有项目继续保留。</p>
                      {paid && (
                        <div className="actions">
                          <button disabled={locked} onClick={() => setRefund(true)}>
                            申请模拟退款
                          </button>
                        </div>
                      )}
                    </>
                  )
                ) : pending ? (
                  <>
                    <div className="between">
                      <h2>确认开通 Pro</h2>
                      <strong>{dollars(pending.amount)}</strong>
                    </div>
                    <p>
                      一次性模拟支付后，测试项目上限将从 10 个提升至 30 个。不会产生真实扣款或自动续费。
                    </p>
                    <code>{pending.id}</code>
                    <div className="actions">
                      <button disabled={locked} onClick={() => void request('cancel', pending.id)}>
                        取消订单
                      </button>
                      <button
                        className="primary"
                        disabled={locked}
                        onClick={() => void request('pay', pending.id)}
                      >
                        确认模拟开通
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <h2>Pro 套餐</h2>
                    <p className="plan-price">
                      <strong>{dollars(plan.price)}</strong> 一次性模拟支付
                    </p>
                    <p>项目上限从 10 个提升至 30 个。不会真实扣款，不自动续费，支持模拟退款。</p>
                    <div className="actions">
                      <button
                        className="primary"
                        disabled={locked}
                        onClick={() => void request('checkout')}
                      >
                        升级到 Pro
                      </button>
                      <span className="sub">下一步确认订单</span>
                    </div>
                  </>
                )}
              </section>
            </div>
            <History orders={plan.orders} />
          </>
        )}
      </main>
    </div>
  );
}
