'use client';
import { useEffect, useState } from 'react';
import type { Order as LocalOrder, Snapshot } from './lib/types';
import type { Channel, Subscription } from './sdk/index.js';
type Order = Omit<LocalOrder, 'channel'> & { channel: Channel; periodEnd?: string | null };
import styles from './PayPage.module.css';

type View = Pick<Snapshot, 'offer' | 'free' | 'alipay' | 'creem' | 'sandbox'> & {
  orders: Order[];
  wechat?: number;
  stripe?: number;
  billing?: 'monthly';
  subscription?: Subscription;
  channels?: Channel[];
  syncPending?: boolean;
  cloud?: boolean;
  selectedId?: string;
};
const names: Record<Channel, string> = {
  alipay: '支付宝',
  wechat: '微信支付',
  creem: 'Creem',
  stripe: 'Stripe',
};
const name = (c: Channel) => names[c];
const usesCny = (c: Channel) => c === 'alipay' || c === 'wechat';
const price = (c: Channel, n: number) => (usesCny(c) ? '¥' : '$') + (n / 100).toFixed(2);
const label = { pending: '待付款', paid: '已支付', refunded: '已退款', cancelled: '已取消' };
async function api(data?: Record<string, unknown>): Promise<View> {
  const r = await fetch(
    '/api/onepay',
    data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : { cache: 'no-store' },
  );
  const s = await r.json();
  if (!r.ok) throw new Error(s.error || '请求失败，请重试。');
  return s;
}
export default function PayPage() {
  return (
    <main className={styles.page}>
      <Purchase />
      <a className={styles.back} href="/">
        ← 返回应用
      </a>
    </main>
  );
}
export function Purchase({
  taskId,
  onPaid,
  cancel,
}: {
  taskId?: string;
  onPaid?: () => void;
  cancel?: () => void;
}) {
  const [state, set] = useState<View>();
  const [busy, lock] = useState(false);
  const [error, fail] = useState('');
  const [selected, pick] = useState('');
  const [note, notify] = useState('');
  const order = state?.orders.find((o) => o.id === selected);
  useEffect(() => {
    let active = true;
    api()
      .then((s) => {
        if (active) set(s);
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  async function transact(action: string, channel?: Channel) {
    if (busy) return;
    lock(true);
    fail('');
    notify('');
    try {
      const id =
        action === 'checkout'
          ? crypto.randomUUID()
          : action === 'end-subscription'
            ? state?.subscription?.orderId
            : selected;
      if (!id) throw new Error('请刷新页面并确认订单编号。');
      const next = await api({ action, id, channel, taskId });
      set(next);
      if (action === 'end-subscription') {
        pick('');
        notify('已取消订阅，本期权益保留至到期。');
        return;
      }
      const orderId = next.selectedId ?? id;
      const match = next.orders.find((o) => o.id === orderId);
      if (action === 'checkout') pick(orderId);
      if (match?.status === 'cancelled' || match?.status === 'refunded') {
        pick('');
        notify(label[match.status]);
      }
      if (action === 'cancel') pick('');
      if (action === 'sync' && match?.status === 'pending') notify('暂未确认付款，请稍后再次查询。');
      if (match?.status === 'paid') {
        pick('');
        notify('已到账 ' + match.pack + ' 次。');
        onPaid?.();
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : '操作未完成。');
    } finally {
      lock(false);
    }
  }
  const balance = state
    ? state.free + state.alipay + state.creem + (state.wechat ?? 0) + (state.stripe ?? 0)
    : 0;
  const monthly = state?.billing === 'monthly',
    sub = state?.subscription;
  const inPeriod = sub?.status === 'active' || sub?.status === 'cancelled';
  const displayOrders =
    state?.orders.filter(
      (o) => !taskId || (o.status === 'pending' && (state.cloud || o.taskId === taskId)),
    ) ?? [];
  return (
    <section className={styles.card}>
      <div className={styles.top}>
        <b>OnePay</b>
        {cancel && (
          <button disabled={busy} onClick={cancel} aria-label="关闭">
            ×
          </button>
        )}
      </div>
      <h1>{order ? '确认订单' : monthly ? '月订阅' : '购买次数包'}</h1>
      {state && (
        <p>
          {state.cloud
            ? '云端模拟 · 不会扣款'
            : state.sandbox
              ? '官方沙箱 · 仅限测试账号'
              : '本地模拟 · 不会跳转或扣款'}{' '}
          · 剩余 {balance} 次
        </p>
      )}
      {monthly && (
        <>
          <p>
            {inPeriod && sub?.periodEnd
              ? (sub.status === 'active' ? '本期有效至 ' : '已取消，权益保留至 ') +
                new Date(sub.periodEnd).toLocaleString('zh-CN')
              : '自付款起有效一个月。'}{' '}
            到期后手动续订，未使用次数不结转。
          </p>
          {sub?.status === 'active' && !taskId && (
            <button
              disabled={busy}
              className={styles.secondary}
              onClick={() => {
                if (confirm('确认期末取消？当期额度将保留至到期。')) void transact('end-subscription');
              }}
            >
              期末取消订阅
            </button>
          )}
        </>
      )}
      {state?.syncPending && <p role="status">订单已在本机保存，控制台将在下次连接时同步。</p>}
      {state?.channels?.length === 0 && (
        <p role="status">{state.cloud ? '云端项目已暂停。' : '新购买已暂停，已有次数仍可使用。'}</p>
      )}
      {error && (
        <p role="alert" className={styles.problem}>
          {error}
        </p>
      )}
      {note && (
        <p role="status" className={styles.note}>
          {note}
        </p>
      )}
      {!state && !error && <p>读取额度中…</p>}
      {order && state ? (
        <div>
          <strong className={styles.total}>{price(order.channel, order.amount)}</strong>
          <p>
            {name(order.channel)} · {order.pack} 次 · {monthly ? '月订阅 · 到期手动续订' : '一次性购买'}
          </p>
          {state.sandbox || state.cloud ? (
            <>
              {order.checkoutUrl && (
                <a className={styles.action} href={order.checkoutUrl} target="_blank" rel="noreferrer">
                  {state.cloud ? '打开云端模拟收银台 ↗' : '打开官方测试收银台 ↗'}
                </a>
              )}
              <button disabled={busy} className={styles.action} onClick={() => transact('sync')}>
                查询付款结果
              </button>
            </>
          ) : (
            <button
              disabled={busy || (state.channels && !state.channels.includes(order.channel))}
              className={styles.action}
              onClick={() => transact('pay')}
            >
              确认模拟支付
            </button>
          )}
          <button
            disabled={busy}
            className={styles.secondary}
            onClick={() => (state.sandbox || state.cloud ? pick('') : transact('cancel'))}
          >
            {state.sandbox || state.cloud ? '返回' : '取消订单'}
          </button>
        </div>
      ) : state && state.offer ? (
        <div>
          <p className={styles.context}>
            {taskId
              ? inPeriod
                ? '当前订阅用量已耗尽，请在到期后续订。'
                : '次数不足。购买后会继续刚才的请求。'
              : '按次使用，不自动续费。'}{' '}
            {monthly ? '每月' : '每包'} {state.offer.pack} 次
          </p>
          {taskId && balance > 0 && (
            <button className={styles.action} disabled={busy} onClick={onPaid}>
              用已有次数继续
            </button>
          )}
          {!inPeriod &&
            (state.channels ?? (['alipay', 'creem'] as const)).map((c) => (
              <button
                disabled={
                  busy ||
                  !!(state.sandbox && (c === 'wechat' || c === 'stripe' || !state.sandbox[c].ready))
                }
                key={c}
                className={styles.method}
                onClick={() => transact('checkout', c)}
              >
                <span>
                  {name(c)}
                  <small>
                    {state.sandbox && (c === 'wechat' || c === 'stripe' || !state.sandbox[c].ready)
                      ? '未配置'
                      : usesCny(c)
                        ? '人民币'
                        : '美元'}
                  </small>
                </span>
                <strong>{price(c, usesCny(c) ? state.offer!.cny : state.offer!.usd)}　→</strong>
              </button>
            ))}
          {displayOrders.length > 0 && <h2>最近订单</h2>}
          {displayOrders.map((o: Order) => (
            <div key={o.id} className={styles.item}>
              <span>
                {name(o.channel)} · {price(o.channel, o.amount)}
                <small>{new Date(o.created).toLocaleString('zh-CN')}</small>
              </span>
              {o.status === 'pending' ? (
                <button disabled={busy} onClick={() => pick(o.id)}>
                  继续付款
                </button>
              ) : (
                <span>
                  {label[o.status]}
                  {o.status === 'paid' ? ' · 余 ' + o.remaining + ' 次' : ''}
                </span>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
