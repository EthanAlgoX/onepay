'use client';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  FileText,
  FlaskConical,
  LoaderCircle,
  LogOut,
  Package,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Shuffle,
  Sparkles,
  UserRound,
  X,
  Zap,
} from 'lucide-react';
import type { StoreView } from '../lib/platform-types';
import type { Order, Snapshot, Task, Channel } from '../lib/types';
import { money, provider, time } from '../lib/client';
import css from '../app/pay/[slug]/pay.module.css';

type Job = { id: string; topic: string };
type Popup =
  { kind: 'buy'; job?: Job } | { kind: 'order'; id: string } | { kind: 'report'; task: Task } | null;
type Operation =
  'register' | 'login' | 'logout' | 'generate' | 'checkout' | 'pay' | 'cancel' | 'refresh';
const samples = [
  '独立开发者如何给 AI 工具定价？',
  '如何为第一批用户设计入门体验？',
  '小团队如何做产品冷启动？',
];
const states = { pending: '待支付', paid: '已支付', cancelled: '已取消', refunded: '已退款' };

async function storeRequest(
  slug: string,
  action: Operation = 'refresh',
  fields: Record<string, unknown> = {},
): Promise<StoreView> {
  const response = await fetch('/api/store?slug=' + encodeURIComponent(slug), {
    cache: 'no-store',
    redirect: 'error',
    ...(action !== 'refresh' && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fields, action }),
    }),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || '请求未完成，请刷新重试。');
  return data;
}
const message = (reason: unknown) =>
  reason instanceof TypeError
    ? '暂时无法连接本机服务，请稍后重试。'
    : reason instanceof Error
      ? reason.message
      : '操作未完成，请重试。';
const total = (state: Snapshot) => state.free + state.alipay + state.creem;
const draftKey = (v: StoreView) => 'store-draft:' + v.project.slug + ':' + v.buyer?.name;
function inProgress(v: StoreView, id?: string): Job | undefined {
  if (!v.buyer || !v.state) return;
  const state = v.state;
  const matches = (j?: Job) =>
    j &&
    typeof j.id === 'string' &&
    typeof j.topic === 'string' &&
    (!id || id === j.id) &&
    !state.tasks.some((t) => t.id === j.id);
  if (matches(state.settling)) return state.settling;
  try {
    const saved = JSON.parse(sessionStorage.getItem(draftKey(v)) || 'null');
    if (matches(saved)) return saved;
  } catch {
    /* Server-side jobs can still be recovered when browser storage is disabled. */
  }
  return state.waiting?.find(matches);
}
function remember(v: StoreView, job?: Job) {
  try {
    if (job) sessionStorage.setItem(draftKey(v), JSON.stringify(job));
    else sessionStorage.removeItem(draftKey(v));
  } catch {
    /* Retain the active job in memory. */
  }
}

function Artwork() {
  return (
    <svg className={css.art} viewBox="0 0 240 160" fill="none" aria-hidden="true">
      <ellipse
        cx="124"
        cy="90"
        rx="114"
        ry="41"
        transform="rotate(-20 124 90)"
        stroke="#fff"
        strokeOpacity=".5"
        strokeDasharray="4 5"
      />
      <circle cx="38" cy="137" r="4" fill="#e5dcff" />
      <path
        d="M32 45h16m-8-8v16M186 132h12m-6-6v12"
        stroke="#ebe6ff"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <g transform="rotate(-16 108 83)">
        <rect
          x="57"
          y="29"
          width="85"
          height="106"
          rx="10"
          fill="#aea2ff"
          stroke="#e7e3ff"
          strokeWidth="2"
        />
        <rect x="70" y="44" width="48" height="5" rx="2.5" fill="#e8e4ff" />
        <rect x="70" y="57" width="56" height="4" rx="2" fill="#d4cfff" />
        <rect x="70" y="68" width="42" height="4" rx="2" fill="#d4cfff" />
      </g>
      <g transform="rotate(10 138 86)">
        <rect x="90" y="21" width="92" height="117" rx="11" fill="#36277d" opacity=".2" />
        <rect x="90" y="16" width="92" height="117" rx="11" fill="white" />
        <rect x="104" y="32" width="42" height="6" rx="3" fill="#6550db" />
        <rect x="104" y="45" width="61" height="4" rx="2" fill="#ded8ff" />
        <rect x="104" y="56" width="42" height="4" rx="2" fill="#ded8ff" />
        <path
          d="M105 114V99q0-4 4-4h4q4 0 4 4v15M122 114V83q0-4 4-4h4q4 0 4 4v31M139 114V91q0-4 4-4h4q4 0 4 4v23M156 114V74q0-4 4-4h4q4 0 4 4v40"
          fill="#8e7bf8"
        />
      </g>
      <path
        d="M195 10c3 17 6 20 19 23-13 3-16 6-19 22-3-16-6-19-19-22 13-3 16-6 19-23Z"
        fill="#ffe3a5"
      />
    </svg>
  );
}

function Mark({ channel }: { channel: Channel }) {
  return (
    <span className={channel === 'alipay' ? css.ali : css.creem} aria-hidden="true">
      {channel === 'alipay' ? '支' : 'C'}
    </span>
  );
}
function Busy() {
  return <LoaderCircle size={16} className={css.spin} aria-label="处理中" />;
}
function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={css.modal}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className={css.between}>
        <h2>{title}</h2>
        <button type="button" aria-label="关闭" className={css.icon} onClick={close}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export default function Storefront({ slug }: { slug: string }) {
  const [view, setView] = useState<StoreView>();
  const [busy, setBusy] = useState<Operation | null>('refresh');
  const [error, alarm] = useState('');
  const [notice, notify] = useState('');
  const [login, setLogin] = useState(false);
  const [name, setName] = useState('');
  const [secret, changeSecret] = useState('');
  const [topic, write] = useState(samples[0]);
  const [pending, hold] = useState<Job>();
  const [preference, prefer] = useState<Channel>('alipay');
  const [fail, setFail] = useState(false);
  const [section, select] = useState<'tasks' | 'orders'>('tasks');
  const [popup, show] = useState<Popup>(null);
  const lock = useRef(false);
  const project = view?.project;
  const state = view?.state;
  const order = popup?.kind === 'order' ? state?.orders.find((o) => o.id === popup.id) : undefined;
  const chosen = state && state[preference] > 0 ? preference : state?.alipay ? 'alipay' : 'creem';
  const channels = project?.channels ?? [];
  const enabled = !!project?.enabled;
  const disabled = !!busy || !enabled;
  const locked = !!busy || (!enabled && !!state && !total(state) && !state.settling);
  const active = state?.settling ?? pending;

  function restore(next: StoreView) {
    setView(next);
    const job = inProgress(next);
    hold(job);
    write(job?.topic || samples[0]);
    setFail(false);
    prefer('alipay');
    show(null);
    select('tasks');
  }
  useEffect(() => {
    let disposed = false;
    storeRequest(slug)
      .then((data) => {
        if (!disposed) restore(data);
      })
      .catch((e) => {
        if (!disposed) alarm(message(e));
      })
      .finally(() => {
        if (!disposed) setBusy(null);
      });
    return () => {
      disposed = true;
    };
  }, [slug]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(''), 4200);
    return () => clearTimeout(timer);
  }, [notice]);
  function close() {
    if (!lock.current) {
      show(null);
      alarm('');
    }
  }
  async function perform(op: Operation, work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(op);
    alarm('');
    notify('');
    try {
      await work();
    } catch (e) {
      alarm(message(e));
      if (view?.buyer) {
        try {
          const next = await storeRequest(slug);
          if (next.buyer?.name !== view.buyer.name) restore(next);
          else {
            setView(next);
            if (next.state?.settling) {
              hold(next.state.settling);
              write(next.state.settling.topic);
            }
          }
        } catch {
          /* Original error remains visible. */
        }
      }
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }
  function authenticate() {
    const op = login ? 'login' : 'register';
    return perform(op, async () => {
      const next = await storeRequest(slug, op, { name: name.trim(), password: secret });
      changeSecret('');
      restore(next);
    });
  }
  function refresh() {
    return perform('refresh', async () => {
      const data = await storeRequest(slug);
      if (!view || data.buyer?.name !== view.buyer?.name) restore(data);
      else {
        setView(data);
        if (active && data.state?.tasks.some((t) => t.id === active.id)) {
          hold(undefined);
          remember(data);
        }
      }
      notify('已刷新订单和可用次数。');
    });
  }
  async function generate(data: StoreView, job: Job, source?: Channel, simulate = false) {
    remember(data, job);
    hold(job);
    write(job.topic);
    setFail(false);
    const next = await storeRequest(slug, 'generate', { ...job, source, fail: simulate });
    setView(next);
    if (next.state?.blocked) {
      if (!next.project.enabled || !next.project.channels.length)
        throw Error('当前项目已暂停购买，暂时无法添加次数。');
      show({ kind: 'buy', job });
      return;
    }
    if (!next.state?.result) throw Error('暂未取得报告，请用原任务重试。');
    remember(next);
    hold(undefined);
    show({ kind: 'report', task: next.state.result });
  }
  function submit() {
    if (!view || !state || !topic.trim()) return;
    const job =
      state.settling ??
      (active?.topic === topic.trim() ? active : { id: crypto.randomUUID(), topic: topic.trim() });
    return perform('generate', () =>
      generate(view, job, state.alipay || state.creem ? chosen : undefined, fail),
    );
  }
  function checkout(channel: Channel, job?: Job) {
    const previous = state?.orders.find(
      (o) => o.status === 'pending' && o.taskId === job?.id && o.channel === channel,
    );
    if (previous) {
      show({ kind: 'order', id: previous.id });
      return;
    }
    return perform('checkout', async () => {
      const id = crypto.randomUUID();
      const next = await storeRequest(slug, 'checkout', { id, channel, taskId: job?.id });
      setView(next);
      // The server assigns a buyer-scoped ID separate from our request key.
      const created = next.state?.orders.find(
        (o) => o.channel === channel && o.taskId === job?.id && o.status === 'pending',
      );
      if (!created) throw Error('订单创建后未能读取，请刷新订单确认。');
      show({ kind: 'order', id: created.id });
    });
  }
  function settle(action: 'pay' | 'cancel', purchase: Order) {
    return perform(action, async () => {
      const next = await storeRequest(slug, action, { id: purchase.id });
      setView(next);
      const updated = next.state?.orders.find((o) => o.id === purchase.id);
      if (action === 'cancel') {
        show(null);
        notify('已取消模拟订单，剩余次数不变。');
        return;
      }
      if (updated?.status !== 'paid') throw Error('订单尚未确认，请刷新后再试。');
      show(null);
      prefer(updated.channel);
      if (updated.taskId && !next.state?.tasks.some((t) => t.id === updated.taskId)) {
        const job = active?.id === updated.taskId ? active : inProgress(next, updated.taskId);
        if (job) {
          await generate(next, job, updated.channel);
          return;
        }
      }
      select('orders');
      notify('已模拟支付，' + updated.pack + ' 次额度到账。');
    });
  }
  const problem = error && (
    <div role="alert" className={css.error}>
      <CircleAlert size={16} />
      <span>{error}</span>
    </div>
  );
  return (
    <div className={css.frame}>
      <div className={css.bar}>
        <div className={css.barInner}>
          <a className={css.brand} href="/">
            <span>
              <Zap size={19} fill="white" />
            </span>
            OnePay
          </a>
          <span className={css.badge}>
            <FlaskConical size={14} />
            本地模拟 · 不会扣款
          </span>
          {view?.buyer && (
            <div className={css.user}>
              <UserRound size={15} />
              <span>{view.buyer.name}</span>
              <button
                disabled={!!busy}
                onClick={() =>
                  perform('logout', async () => {
                    const next = await storeRequest(slug, 'logout');
                    remember(view);
                    restore(next);
                    setLogin(true);
                    setName('');
                    changeSecret('');
                  })
                }
              >
                <LogOut size={15} />
                退出
              </button>
            </div>
          )}
        </div>
      </div>
      <main className={css.shell}>
        {!view || !project ? (
          <div className={css.loading}>
            {busy ? (
              <>
                <Busy />
                加载项目…
              </>
            ) : (
              <>
                {problem}
                <button className={css.secondary} onClick={refresh}>
                  重新加载
                </button>
              </>
            )}
          </div>
        ) : !view.buyer || !state ? (
          <div className={css.welcome}>
            <section className={css.cover}>
              <div className={css.eyebrow}>
                <Sparkles size={16} />
                研究报告 · 买家体验
              </div>
              <h1>{project.name}</h1>
              <p>
                {project.offer.free
                  ? '每个账号首次获赠 ' + project.offer.free + ' 次，'
                  : '购买次数包后，'}
                成功生成一份报告消耗 1 次。
              </p>
              <Artwork />
              <div className={css.tickets}>
                <div className={css.between}>
                  <b>{project.offer.pack} 次包</b>
                  <span>一次购买 · 不自动续费</span>
                </div>
                {channels.map((c) => (
                  <div key={c} className={css.price}>
                    <Mark channel={c} />
                    {provider(c)}
                    <strong>{money(c, c === 'alipay' ? project.offer.cny : project.offer.usd)}</strong>
                  </div>
                ))}
              </div>
            </section>
            <form
              className={css.auth}
              onSubmit={(e) => {
                e.preventDefault();
                void authenticate();
              }}
            >
              <h2>{login ? '买家登录' : '创建买家账号'}</h2>
              <p>本机体验专用，请勿复用真实账号的密码。</p>
              {!enabled && <div className={css.warn}>该项目暂未开放购买。</div>}
              <label htmlFor="buyer-name">买家账号</label>
              <input
                id="buyer-name"
                name="username"
                required
                autoComplete="username"
                minLength={3}
                maxLength={32}
                placeholder="3–32 位中文、字母或数字"
                value={name}
                disabled={!!busy}
                onChange={(e) => setName(e.target.value)}
              />
              <label htmlFor="buyer-pass">密码</label>
              <input
                id="buyer-pass"
                name="password"
                required
                type="password"
                minLength={8}
                maxLength={128}
                autoComplete={login ? 'current-password' : 'new-password'}
                placeholder="至少 8 个字符"
                value={secret}
                disabled={!!busy}
                onChange={(e) => changeSecret(e.target.value)}
              />
              {problem}
              <button type="submit" className={css.primary} disabled={!!busy || (!login && !enabled)}>
                {busy ? <Busy /> : null}
                {login ? '登录' : '注册并进入'}
                <ArrowRight size={17} />
              </button>
              <button
                type="button"
                className={css.link}
                disabled={!!busy}
                onClick={() => {
                  alarm('');
                  setLogin(!login);
                  changeSecret('');
                }}
              >
                {login ? '没有账号，去注册' : '已有账号，去登录'}
              </button>
            </form>
          </div>
        ) : (
          <>
            <div className={css.heading}>
              <div>
                <h1>{project.name}</h1>
                <p>输入主题生成示例报告，重新查看已有报告不扣次数。</p>
              </div>
              <button className={css.secondary} disabled={!!busy} onClick={refresh}>
                <RefreshCw size={15} />
                刷新记录
              </button>
            </div>
            {!enabled && (
              <div className={css.warn}>项目已暂停新购买。已有次数仍可使用，报告和订单可继续查看。</div>
            )}
            {!popup && problem}
            {!popup && notice && (
              <div className={css.success} role="status">
                <CheckCircle2 size={16} />
                {notice}
              </div>
            )}
            <div className={css.grid}>
              <section className={css.editor}>
                <div className={css.between}>
                  <h2>
                    <Sparkles size={18} />
                    生成研究报告
                  </h2>
                  <button
                    className={css.link}
                    disabled={locked || !!state.settling}
                    onClick={() => {
                      write(samples[(samples.indexOf(topic) + 1) % samples.length]);
                      alarm('');
                    }}
                  >
                    <Shuffle size={14} />
                    换个主题
                  </button>
                </div>
                <label htmlFor="topic">报告主题</label>
                <textarea
                  id="topic"
                  rows={3}
                  maxLength={160}
                  value={topic}
                  disabled={locked || !!state.settling}
                  onChange={(e) => {
                    write(e.target.value);
                    alarm('');
                  }}
                />
                {active && active.topic !== topic.trim() && (
                  <button className={css.link} disabled={locked} onClick={() => write(active.topic)}>
                    找回上次未完成的主题
                  </button>
                )}
                <div className={css.options}>
                  <span>
                    {state.free ? (
                      '优先使用免费次数'
                    ) : state.alipay && state.creem ? (
                      <label>
                        扣次来源{' '}
                        <select
                          aria-label="扣次来源"
                          value={chosen}
                          onChange={(e) => prefer(e.target.value as Channel)}
                          disabled={locked}
                        >
                          <option value="alipay">支付宝</option>
                          <option value="creem">Creem</option>
                        </select>
                      </label>
                    ) : total(state) ? (
                      '使用' + provider(chosen) + '次数'
                    ) : enabled ? (
                      '次数用完后可模拟购买'
                    ) : (
                      '项目已暂停购买'
                    )}
                  </span>
                  <label>
                    <input
                      type="checkbox"
                      checked={fail}
                      disabled={locked || !!state.settling}
                      onChange={(e) => setFail(e.target.checked)}
                    />
                    模拟下次失败
                  </label>
                </div>
                <button className={css.primary} onClick={submit} disabled={locked || !topic.trim()}>
                  {busy === 'generate' ? <Busy /> : <FileText size={16} />}
                  {active?.topic === topic.trim() ? '继续生成' : '生成报告'}
                </button>
                <p className={css.tip}>本地模板示例 · 生成失败不扣次数</p>
              </section>
              <section className={css.credit}>
                <div className={css.between}>
                  <h2>
                    <Zap size={18} />
                    可用次数
                  </h2>
                  <Package size={21} />
                </div>
                <div className={css.big}>
                  <strong>{total(state)}</strong> 次
                </div>
                <div className={css.fees}>
                  <span>免费额度</span>
                  <b>{state.free} 次</b>
                </div>
                {(['alipay', 'creem'] as const)
                  .filter((c) => channels.includes(c) || state[c] > 0)
                  .map((c) => (
                    <div className={css.fees} key={c}>
                      <span>{provider(c)}</span>
                      <b>{state[c]} 次</b>
                    </div>
                  ))}
                <button
                  className={css.buy}
                  disabled={disabled || !channels.length}
                  onClick={() => {
                    alarm('');
                    show({ kind: 'buy' });
                  }}
                >
                  购买次数包
                  <ArrowRight size={16} />
                </button>
                <p className={css.tip}>每包 {project.offer.pack} 次 · 不自动续费</p>
              </section>
            </div>
            <section className={css.history}>
              <div className={css.tabs}>
                <button aria-pressed={section === 'tasks'} onClick={() => select('tasks')}>
                  历史报告 <span>{state.tasks.length}</span>
                </button>
                <button aria-pressed={section === 'orders'} onClick={() => select('orders')}>
                  我的订单 <span>{state.orders.length}</span>
                </button>
              </div>
              {section === 'tasks' ? (
                state.tasks.length ? (
                  state.tasks.map((t) => (
                    <button
                      key={t.id}
                      className={css.item}
                      onClick={() => show({ kind: 'report', task: t })}
                    >
                      <span className={css.file}>
                        <FileText size={17} />
                      </span>
                      <span className={css.details}>
                        <b>{t.topic}</b>
                        <small>
                          {time(t.created)} · {provider(t.source)}额度
                        </small>
                      </span>
                      <ChevronRight size={16} />
                    </button>
                  ))
                ) : (
                  <div className={css.empty}>
                    <FileText size={19} />
                    生成后可在这里查看历史报告
                  </div>
                )
              ) : state.orders.length ? (
                state.orders.map((o) => (
                  <button
                    key={o.id}
                    className={css.item}
                    onClick={() => {
                      alarm('');
                      show({ kind: 'order', id: o.id });
                    }}
                  >
                    <Mark channel={o.channel} />
                    <span className={css.details}>
                      <b>
                        {provider(o.channel)} · {o.pack} 次包
                      </b>
                      <small>
                        {time(o.created)} · {o.id.slice(0, 8)}
                      </small>
                    </span>
                    <span className={css.cost}>
                      {money(o.channel, o.amount)}
                      <small>{states[o.status]}</small>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))
              ) : (
                <div className={css.empty}>
                  <ReceiptText size={19} />
                  还没有模拟订单
                </div>
              )}
            </section>
            {popup && (
              <Dialog
                key={popup.kind}
                title={
                  popup.kind === 'order'
                    ? order?.status === 'pending'
                      ? '模拟收银台'
                      : '订单详情'
                    : popup.kind === 'buy'
                      ? '购买次数包'
                      : '研究报告'
                }
                close={close}
              >
                {problem}
                {popup.kind === 'buy' && (
                  <>
                    <p className={css.description}>
                      {popup.job
                        ? '可用次数已用完。模拟付款后会继续刚才的任务。'
                        : '选择一种方式模拟付款。'}
                      每包 {project.offer.pack} 次，不自动续费。
                    </p>
                    {channels.map((c) => (
                      <button
                        key={c}
                        className={css.option}
                        disabled={disabled}
                        onClick={() => checkout(c, popup.job)}
                      >
                        <Mark channel={c} />
                        <b>{provider(c)}</b>
                        <strong>
                          {money(c, c === 'alipay' ? project.offer.cny : project.offer.usd)}
                        </strong>
                        {busy === 'checkout' ? <Busy /> : <ChevronRight size={16} />}
                      </button>
                    ))}
                    <div className={css.safe}>
                      <ShieldCheck size={16} />
                      全程本地模拟，不跳转支付平台，不会扣款。
                    </div>
                  </>
                )}
                {popup.kind === 'order' && order && (
                  <>
                    <div className={css.receipt}>
                      <Mark channel={order.channel} />
                      <b>
                        {provider(order.channel)} · {states[order.status]}
                      </b>
                      <strong>{money(order.channel, order.amount)}</strong>
                    </div>
                    <div className={css.fees}>
                      <span>商品</span>
                      <b>报告生成 {order.pack} 次包</b>
                    </div>
                    <div className={css.fees}>
                      <span>下单时间</span>
                      <b>{time(order.created)}</b>
                    </div>
                    <div className={css.fees}>
                      <span>订单号</span>
                      <b className={css.mono}>{order.id}</b>
                    </div>
                    {order.status === 'paid' && (
                      <div className={css.fees}>
                        <span>本单可用</span>
                        <b>{order.remaining} 次</b>
                      </div>
                    )}
                    {order.status === 'pending' && (
                      <>
                        <div className={css.safe}>
                          <ShieldCheck size={16} />
                          {!enabled || !channels.includes(order.channel)
                            ? '当前渠道已暂停，可取消此订单。'
                            : '仅模拟支付，无需登录支付平台，不会扣款。'}
                        </div>
                        <button
                          className={css.primary}
                          disabled={disabled || !channels.includes(order.channel)}
                          onClick={() => settle('pay', order)}
                        >
                          {busy === 'pay' && <Busy />}确认模拟支付
                        </button>
                        <button
                          className={css.cancel}
                          disabled={!!busy}
                          onClick={() => settle('cancel', order)}
                        >
                          取消订单
                        </button>
                      </>
                    )}
                    {order.status === 'refunded' && (
                      <div className={css.safe}>订单已模拟退款，未使用的次数已失效。</div>
                    )}
                  </>
                )}
                {popup.kind === 'report' && (
                  <>
                    <div className={css.success}>
                      <CheckCircle2 size={16} />
                      {provider(popup.task.source)}额度 · 已使用 1 次，当前剩余 {total(state)} 次
                    </div>
                    <div className={css.content}>
                      <b>{popup.task.topic}</b>
                      <p>{popup.task.result}</p>
                    </div>
                    <button className={css.primary} onClick={close}>
                      返回项目
                    </button>
                  </>
                )}
              </Dialog>
            )}
          </>
        )}
        <div className={css.foot}>
          <span>
            <ShieldCheck size={15} />
            仅供本机测试，无真实资金交易
          </span>
          <a href="/console">
            开发者控制台 <ArrowUpRight size={14} />
          </a>
        </div>
      </main>
    </div>
  );
}
