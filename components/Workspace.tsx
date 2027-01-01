'use client';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Code2,
  CreditCard,
  Download,
  FileText,
  History,
  LoaderCircle,
  LockKeyhole,
  Maximize2,
  Minimize2,
  Monitor,
  Package,
  PanelTop,
  ReceiptText,
  RotateCcw,
  Shuffle,
  Sparkles,
  Terminal,
  UserRound,
  WandSparkles,
  X,
  Zap,
  Info,
  RefreshCw,
  ChevronDown,
  ShieldCheck,
  FlaskConical,
  Settings2,
} from 'lucide-react';
import Briefly, { themes } from './Briefly';
import { parsePrompt, type Offer } from '../lib/prompt';
import { money, provider, request, time } from '../lib/client';
import type { Snapshot, Order, Task, Channel } from '../lib/types';

const examples = [
  '给报告生成加上收费。每人终身免费 3 次，之后每 20 次国内用支付宝收 19.9 元，海外用 Creem 收 4.99 美元。',
  '前 1 次免费，每包 10 次，支付宝 9.9 元，Creem 2.99 美元。',
  '每人免费 0 次，每 50 次国内收 39 元，海外收 9.99 美元。',
];
const empty: Snapshot = { offer: null, free: 0, alipay: 0, creem: 0, tasks: [], orders: [], events: [] };
const channels = ['alipay', 'creem'] as const;
const storageKey = (state: Snapshot, name: string) =>
  'onepay-' + name + (state.sandbox ? '-sandbox' : '');
type Modal =
  | 'help'
  | 'setup'
  | 'code'
  | 'buy'
  | 'pay'
  | 'history'
  | 'result'
  | 'reset'
  | 'refund'
  | 'project'
  | 'order'
  | null;
type Change = { path: string; before: string; after: string };
type Job = { topic: string; id: string };
const statusName = { paid: '已支付', cancelled: '已取消', pending: '待支付', refunded: '已退款' };
const asText = (o: Offer) =>
  '每人终身免费 ' +
  o.free +
  ' 次，每包 ' +
  o.pack +
  ' 次，国内支付宝 ' +
  (o.cny / 100).toFixed(2) +
  ' 元，海外 Creem ' +
  (o.usd / 100).toFixed(2) +
  ' 美元。';
function Logo() {
  return (
    <div className="brand">
      <span>
        <Zap size={22} strokeWidth={2.3} fill="white" />
      </span>
      OnePay
    </div>
  );
}
function Mark({ channel: c }: { channel: Channel }) {
  return c === 'alipay' ? (
    <span className="paylogo ali" aria-hidden="true">
      支
    </span>
  ) : (
    <span className="paylogo cre" aria-hidden="true">
      <svg width="23" height="23" viewBox="0 0 24 24" fill="none">
        <path d="M19.5 9a8 8 0 1 0 0 6" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
        <circle cx="13" cy="12" r="2.35" fill="currentColor" />
      </svg>
    </span>
  );
}
function Spinner() {
  return <LoaderCircle size={17} className="spin" />;
}

function SandboxCashier({
  purchase,
  busy,
  error,
  sync,
}: {
  purchase: Order;
  busy: boolean;
  error: boolean;
  sync: () => Promise<void>;
}) {
  const [opened, markOpened] = useState(false);
  const [expired, expire] = useState(false);
  const [queried, markQueried] = useState(false);
  const lastCheck = useRef(0);
  async function check() {
    if (busy) return;
    lastCheck.current = Date.now();
    await sync();
    markQueried(true);
  }
  const tick = useEffectEvent(async () => {
    if (Date.now() - lastCheck.current >= 5000 && !document.hidden) await check();
  });
  // Only the server's verified order state can grant credits. Closing this
  // dialog pauses the checks, while the same order stays in the ledger.
  useEffect(() => {
    if (error || expired) return;
    const stopAt = Date.now() + 180_000;
    let cancelled = false;
    const onReturn = () => {
      if (!document.hidden && Date.now() < stopAt) void tick();
    };
    document.addEventListener('visibilitychange', onReturn);
    let timer = window.setTimeout(poll, 5000);
    async function poll() {
      if (cancelled) return;
      if (Date.now() >= stopAt) return expire(true);
      await tick();
      if (!cancelled) timer = window.setTimeout(poll, 5000);
    }
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onReturn);
      window.clearTimeout(timer);
    };
  }, [error, expired]);
  return (
    <>
      <div className="notice">
        <FlaskConical size={17} />
        {purchase.channel === 'alipay' ? (
          '在新窗口用支付宝沙箱买家账号付款，请勿使用正式账号。'
        ) : (
          <span>
            仅限测试卡 <b className="testCard">4111 1111 1111 1111</b>
            ，有效期填未来日期，安全码填任意三位数字。请勿使用真实银行卡。
          </span>
        )}
      </div>
      {purchase.checkoutUrl && (
        <a
          className="btn primary block"
          href={purchase.checkoutUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => {
            markOpened(true);
            expire(false);
          }}
        >
          {opened ? '重新打开' : '打开'}
          {provider(purchase.channel)}沙箱收银台
          <ArrowUpRight size={17} />
        </a>
      )}
      <button className="btn secondary block syncOrder" disabled={busy} onClick={check}>
        {busy ? <Spinner /> : <RefreshCw size={16} />}
        {busy ? '正在查询付款状态' : '我已付款，查询订单'}
      </button>
      <div className="pollNote" role="status">
        {error || expired
          ? '已暂停自动查单。可手动查询，或稍后在交易记录中继续。'
          : (queried ? '尚未确认付款。' : '') +
            '付款后请回到本页，3 分钟内自动查单。也可在交易记录中继续。'}
      </div>
      <div className="orderRef">商户订单号 {purchase.reference}</div>
    </>
  );
}
function Chip({ active }: { active: boolean }) {
  return (
    <span className={'chip ' + (active ? 'good' : '')}>
      <i />
      {active ? '已接入收费' : '尚未接入'}
    </span>
  );
}
function Dialog({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={wide ? 'wide' : ''}
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="dialogInner">
        <div className="dhead">
          <h2>{title}</h2>
          <button aria-label="关闭" className="icon" onClick={close}>
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export default function Workspace({ standalone = false }: { standalone?: boolean }) {
  const [s, set] = useState<Snapshot>(empty),
    [text, write] = useState(examples[0]),
    [sample, setSample] = useState(0);
  const [busy, work] = useState('初始化'),
    [note, notify] = useState(''),
    [error, setError] = useState('');
  const [tab, switchTab] = useState<'demo' | 'logs'>('demo'),
    [modal, show] = useState<Modal>(null);
  const [topic, type] = useState(themes[0]),
    [result, read] = useState<Task>(),
    [orderId, order] = useState('');
  const [pending, hold] = useState<Job>(),
    [source, prefer] = useState<Channel>('alipay'),
    [fail, setFail] = useState(false);
  const [resumeId, resume] = useState<string>();
  const [backToBuy, returnToBuy] = useState(false);
  const [big, expand] = useState(false),
    [changes, patch] = useState<Change[]>([]),
    [file, choose] = useState(0);
  const lock = useRef(false);
  const [ready, connected] = useState(false);
  const refresh = useCallback(async () => {
    const fresh = await request('state');
    set(fresh);
    connected(true);
    return fresh;
  }, []);
  const [checkResults, reportCheck] = useState<Partial<Record<Channel, string>>>({});
  const restore = useCallback((data: Snapshot) => {
    write(examples[0]);
    setSample(0);
    setFail(false);
    prefer('alipay');
    resume(undefined);
    hold(undefined);
    read(undefined);
    order('');
    type(themes[0]);
    reportCheck({});
    set(data);
    connected(true);
    if (data.offer) {
      prefer(localStorage.getItem(storageKey(data, 'pref')) === 'creem' ? 'creem' : 'alipay');
      const draft = localStorage.getItem(storageKey(data, 'sentence'));
      try {
        write(
          draft && JSON.stringify(parsePrompt(draft)) === JSON.stringify(data.offer)
            ? draft
            : asText(data.offer),
        );
      } catch {
        write(asText(data.offer));
      }
      if (data.settling) {
        hold(data.settling);
        type(data.settling.topic);
        return;
      }
      const last = sessionStorage.getItem(storageKey(data, 'job'));
      if (last) {
        try {
          const j = JSON.parse(last);
          if (j?.id && typeof j.topic === 'string' && !data.tasks.some((t) => t.id === j.id)) {
            hold(j);
            type(j.topic);
          }
        } catch {}
      }
    }
  }, []);
  useEffect(() => {
    let ignore = false;
    request('state')
      .then((data) => {
        if (ignore) return;
        restore(data);
      })
      .catch((e) => {
        if (!ignore) setError(e.message);
      })
      .finally(() => {
        if (!ignore) work('');
      });
    return () => {
      ignore = true;
    };
  }, [restore]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => notify(''), 3500);
    return () => clearTimeout(t);
  }, [note]);
  useEffect(() => {
    if (!big) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !modal) expand(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [big, modal]);
  useEffect(() => {
    if (s.settling) {
      type(s.settling.topic);
      hold(s.settling);
    }
  }, [s.settling]);
  const selectSource = (v: Channel) => {
    prefer(v);
    localStorage.setItem(storageKey(s, 'pref'), v);
  };
  const parsed = useMemo(() => {
    try {
      return { offer: parsePrompt(text) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [text]);
  const active = !!s.offer,
    quote = s.offer || parsed.offer;
  const selected = s.orders.find((o) => o.id === orderId);
  const balance = s.free + s.alipay + s.creem;
  const chosen = s[source] > 0 ? source : s.alipay ? 'alipay' : 'creem';
  function close() {
    if (!busy) {
      show(null);
      setError('');
    }
  }
  async function perform(name: string, fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    work(name);
    setError('');
    notify('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message || '操作未完成，请重试');
      await refresh().catch(() => {});
    } finally {
      lock.current = false;
      work('');
    }
  }
  function save(j?: Job) {
    hold(j);
    if (j) sessionStorage.setItem(storageKey(s, 'job'), JSON.stringify(j));
    else sessionStorage.removeItem(storageKey(s, 'job'));
  }
  const changeMode = (mode: 'sandbox' | 'mock') =>
    perform('mode', async () => {
      restore(await request('mode', { mode }));
      show(null);
      notify(mode === 'sandbox' ? '已切换到官方沙箱' : '已切换到本地模拟');
    });
  const openSetup = () => {
    reportCheck({});
    returnToBuy(modal === 'buy');
    setError('');
    show('setup');
  };
  const recheck = () =>
    perform('config', async () => {
      reportCheck({});
      await refresh();
    });
  const checkConfig = (channel: Channel) =>
    perform(channel, async () => {
      reportCheck((old) => ({ ...old, [channel]: undefined }));
      set(await request('check', { channel, amount: quote?.usd, pack: quote?.pack }));
      reportCheck((old) => ({
        ...old,
        [channel]:
          channel === 'alipay' ? '已验证沙箱查单签名，未发起付款。' : '已匹配 Creem 测试商品和价格。',
      }));
    });
  const apply = () =>
    perform('apply', async () => {
      const res = await request('apply', { text });
      set(res);
      localStorage.setItem(storageKey(s, 'sentence'), text);
      save();
      show(null);
      notify('收费已接入，试着生成一份报告');
      if (window.innerWidth < 900)
        document.querySelector('.preview')?.scrollIntoView({ behavior: 'smooth' });
    });
  const code = () =>
    perform('code', async () => {
      const res = await fetch('/api/project', {
        method: 'POST',
        headers: { 'x-onepay-mode': sandbox ? 'sandbox' : 'mock', 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error);
      patch(data.changes);
      choose(0);
      show('code');
    });
  const reset = () =>
    perform('reset', async () => {
      const updated = await request('reset');
      sessionStorage.removeItem(storageKey(s, 'job'));
      restore(updated);
      expand(false);
      switchTab('demo');
      show(null);
      notify('演示已重置');
    });
  async function generate(job: Job, src?: Channel, simulate = false, freeOnly = false) {
    if (active) save(job);
    const data = await request('generate', { ...job, source: src, fail: simulate, freeOnly });
    set(data);
    if (data.blocked) {
      if (freeOnly && data.alipay + data.creem > 0) {
        notify('免费次数已用完，已购次数未扣减');
        return;
      }
      resume(job.id);
      show('buy');
      return;
    }
    save();
    read(data.result);
    show('result');
  }
  const submit = () =>
    perform('generate', async () => {
      const title = topic.trim();
      if (!title) throw Error('请先输入报告主题。');
      const job =
        s.settling || (pending?.topic === title ? pending : { id: crypto.randomUUID(), topic: title });
      setFail(false);
      await generate(job, s.alipay || s.creem ? chosen : undefined, fail);
    });
  const shortcut = () =>
    perform('shortcut', async () => {
      let data = s;
      if (data.free > 20) throw Error('快捷测试限 20 次以内，可重置后使用较小的免费次数。');
      for (let i = 0; i < s.free; i++) {
        data = await request('generate', {
          id: crypto.randomUUID(),
          topic: themes[(i + 1) % themes.length],
          freeOnly: true,
        });
        if (data.blocked) break;
      }
      set(data);
      if (data.alipay + data.creem > 0) {
        notify('免费次数已用完，下次将使用已购额度');
        return;
      }
      await generate(
        { id: crypto.randomUUID(), topic: topic.trim() || themes[0] },
        undefined,
        false,
        true,
      );
    });
  const checkout = (channel: Channel) =>
    perform('checkout', async () => {
      const id = crypto.randomUUID();
      const updated = await request('checkout', { id, channel, taskId: resumeId });
      set(updated);
      order(id);
      show('pay');
    });
  const transact = (action: 'pay' | 'sync' | 'cancel' | 'replay' | 'refund', o: Order) =>
    perform(action, async () => {
      const data = await request(action, { id: o.id });
      set(data);
      if (action === 'pay' || action === 'sync') {
        const paid = data.orders.find((item) => item.id === o.id);
        if (action === 'sync' && paid?.status === 'pending') return;
        if (paid?.status !== 'paid') throw Error('此订单已失效，请重新选择。');
        selectSource(o.channel);
        show(null);
        if (
          pending &&
          paid.taskId === pending.id &&
          !data.tasks.some((item) => item.id === pending.id)
        ) {
          setFail(false);
          await generate(pending, o.channel);
          return;
        }
        notify(
          provider(o.channel) +
            (data.sandbox ? ' 沙箱付款已确认，订单剩余 ' : ' 模拟支付成功，已增加 ') +
            paid.remaining +
            ' 次',
        );
        return;
      }
      if (action === 'replay') {
        show(null);
        notify('重复通知已忽略，剩余次数不变');
        return;
      }
      show(null);
      notify(action === 'cancel' ? '订单已取消，未扣款' : '已模拟退款，冲销未使用次数');
    });
  function view(o: Order, m: Modal) {
    order(o.id);
    show(m);
  }
  function inspect(o: Order) {
    view(o, o.status === 'pending' ? 'pay' : 'order');
    if (s.sandbox && o.status === 'pending') void transact('sync', o);
  }
  const go = (t: 'demo' | 'logs') => {
    expand(false);
    switchTab(t);
    setError('');
    if (t === 'logs')
      void perform('refresh', async () => {
        await refresh();
      });
  };
  const controls = (
    <div className="balances">
      {active ? (
        <button
          disabled={!!busy}
          onClick={() => {
            resume(undefined);
            show('buy');
          }}
          className="credit"
        >
          <Zap size={14} fill="currentColor" />
          剩余 {balance} 次 <ChevronDown size={13} />
        </button>
      ) : (
        <span className="unlimited">免费使用</span>
      )}
      <span className="avatar">Y</span>
    </div>
  );
  const errors = error && (
    <div role="alert" className="alert">
      <CircleAlert size={16} />
      <span>{error}</span>
      <button onClick={() => setError('')} aria-label="关闭提示">
        <X size={15} />
      </button>
    </div>
  );
  const noReady = !ready || !!busy;
  const sandbox = s.sandbox;
  const unfinished = sandbox && s.orders.find((o) => o.status === 'pending' && o.taskId === resumeId);
  const projectUrl = '/api/project?version=after&mode=' + (sandbox ? 'sandbox' : 'mock');
  const download = (
    <a className="btn secondary" href={projectUrl} download>
      <Download size={16} />
      下载接入后项目
    </a>
  );
  function rows(os: Order[]) {
    return os.map((o) => (
      <div className="order" key={o.id}>
        <div className="channel">
          <Mark channel={o.channel} />
          <div>
            <b>{provider(o.channel)}</b>
            <small>
              {time(o.created)} · {(o.reference || o.id).slice(0, 8)}
            </small>
          </div>
        </div>
        <div>
          <b>{money(o.channel, o.amount)}</b>
          <small>{o.pack} 次包</small>
        </div>
        <span className={'label ' + o.status}>{statusName[o.status]}</span>
        <button className="textBtn" disabled={noReady} onClick={() => inspect(o)}>
          {o.status === 'pending' ? '继续付款' : '详情'}
          <ChevronRight size={15} />
        </button>
      </div>
    ));
  }
  return (
    <div className={standalone ? 'app solo' : 'app'}>
      <header>
        <div className="shell headerIn">
          {standalone ? <div className="brand">Briefly</div> : <Logo />}
          <nav>
            <button className={tab === 'demo' ? 'current' : ''} onClick={() => go('demo')}>
              <PanelTop size={16} />
              {standalone ? '报告生成' : '接入工作台'}
            </button>
            <button className={tab === 'logs' ? 'current' : ''} onClick={() => go('logs')}>
              <ReceiptText size={16} />
              交易记录{Boolean(s.orders.length) && <em>{s.orders.length}</em>}
            </button>
            {!standalone && (
              <>
                <a href="/connect">接入项目</a>
                <a href="/console">开发者控制台</a>
              </>
            )}
          </nav>
          <div className="spacer" />
          <button className="help" aria-label="使用指南" onClick={() => show('help')}>
            <BookOpen size={17} />
            <span>使用指南</span>
          </button>
          {!s.sandboxAllowed ? (
            <span className="offlineMode">
              <ShieldCheck size={15} />
              本地模拟 · 零扣款
            </span>
          ) : (
            <div className="mode" role="group" aria-label="支付环境">
              <button
                aria-pressed={ready && !!sandbox}
                disabled={noReady}
                onClick={() => !sandbox && changeMode('sandbox')}
              >
                <FlaskConical size={14} />
                官方沙箱
              </button>
              <button
                aria-pressed={ready && !sandbox}
                disabled={noReady}
                onClick={() => sandbox && changeMode('mock')}
              >
                <Monitor size={14} />
                本地模拟
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="shell">
        <div className="intro">
          <div>
            <h1>{tab === 'logs' ? '交易记录' : standalone ? '我的工作台' : '一句话接入收费'}</h1>
            <p>
              {tab === 'logs'
                ? '订单与额度仅属于当前浏览器的演示账号。'
                : standalone
                  ? '用支付宝或 Creem 试购报告次数包。'
                  : '描述收费规则，在现有项目里试用支付宝和 Creem。'}
            </p>
          </div>
          <div className="introActions">
            {!standalone && tab === 'demo' && (
              <button className="btn secondary" onClick={() => show('project')}>
                <span className="nextIcon">N</span>Briefly <span className="slash">/</span>{' '}
                <span className="muted">Next.js</span>
                <ChevronDown size={14} />
              </button>
            )}
            {!standalone && (
              <button className="btn subtle" onClick={() => show('reset')}>
                <RotateCcw size={15} />
                重置演示
              </button>
            )}
            {tab === 'logs' && (
              <button className="btn secondary" disabled={!!busy} onClick={() => go('logs')}>
                <RefreshCw size={15} />
                刷新记录
              </button>
            )}
          </div>
        </div>
        {sandbox && (
          <section className="sandboxStrip" aria-label="沙箱配置状态">
            <div className="sandboxFlags">
              {channels.map((c) => (
                <span key={c} className={sandbox[c].ready ? 'configured' : ''}>
                  <i />
                  <b>{provider(c)}</b>
                  {sandbox[c].ready ? '已配置' : '待配置'}
                </span>
              ))}
            </div>
            <span className="sandboxHint">
              {sandbox.alipay.ready || sandbox.creem.ready
                ? '仅使用沙箱买家或测试卡，付款后回到本页。'
                : '配置任一渠道即可试付，也可先切换到本地模拟。'}
            </span>
            <button className="textBtn" disabled={noReady} onClick={openSetup}>
              <Settings2 size={16} /> 沙箱设置 <ChevronRight size={14} />
            </button>
          </section>
        )}
        {!ready && !busy && (
          <button className="btn secondary" onClick={() => location.reload()}>
            重新连接
          </button>
        )}
        {!modal && !big && errors}
        {tab === 'demo' ? (
          <div className="work">
            {!standalone && (
              <section className="card editor">
                <div className="row">
                  <h2>
                    <Sparkles className="violet" size={20} />
                    {active ? '已接入的规则' : '收费指令'}
                  </h2>
                  {active ? (
                    <Chip active />
                  ) : (
                    <button
                      className="textBtn gray"
                      onClick={() => {
                        const i = (sample + 1) % examples.length;
                        setSample(i);
                        write(examples[i]);
                        setError('');
                      }}
                    >
                      <Shuffle size={15} />
                      换个示例
                    </button>
                  )}
                </div>
                <div className={'prompt ' + (active ? 'locked' : '')}>
                  <textarea
                    placeholder="例如，每人免费 3 次，之后 20 次收 19.9 元或 4.99 美元"
                    maxLength={600}
                    aria-label="收费指令"
                    readOnly={active}
                    value={text}
                    onChange={(e) => {
                      write(e.target.value);
                      setError('');
                    }}
                    onKeyDown={(e) => {
                      if (!active && (e.ctrlKey || e.metaKey) && e.key === 'Enter' && quote)
                        void apply();
                    }}
                  />
                  <div className="row promptFoot">
                    <span>
                      {active ? (
                        <>
                          <LockKeyhole size={13} />
                          本次演示已应用
                        </>
                      ) : (
                        <>
                          <WandSparkles size={14} />
                          本地规则解析
                        </>
                      )}
                    </span>
                    {!active && <span>{text.length} / 600</span>}
                  </div>
                </div>
                <div className="divider">
                  <span>{active ? '当前套餐' : '规则预览'}</span>
                  <div />
                </div>
                {quote ? (
                  <>
                    <div className="stats">
                      <div>
                        <span>
                          <UserRound size={15} />
                          每人免费
                        </span>
                        <b>
                          {quote.free} <small>次</small>
                        </b>
                      </div>
                      <div>
                        <span>
                          <Package size={15} />
                          每包用量
                        </span>
                        <b>
                          {quote.pack} <small>次</small>
                        </b>
                      </div>
                    </div>
                    <div className="channels">
                      {channels.map((c) => (
                        <div className="payment row" key={c}>
                          <div className="channel">
                            <Mark channel={c} />
                            <div>
                              <b>{provider(c)}</b>
                              <small>{c === 'alipay' ? '国内 · 人民币' : '海外 · 美元'}</small>
                            </div>
                          </div>
                          <strong>
                            {money(c, c === 'alipay' ? quote.cny : quote.usd)} <small>/ 包</small>
                          </strong>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="invalid">
                    <Info size={18} />
                    <div>
                      {parsed.error}
                      <p>例：前 3 次免费，20 次包收 19.9 元或 4.99 美元。</p>
                    </div>
                  </div>
                )}
                <div className="bottom">
                  {active ? (
                    <button
                      className="btn primary block"
                      disabled={noReady}
                      onClick={() => {
                        resume(undefined);
                        show('buy');
                      }}
                    >
                      <CreditCard size={18} />
                      测试购买次数包
                      <ArrowRight size={17} />
                    </button>
                  ) : (
                    <button className="btn primary block" disabled={noReady || !quote} onClick={apply}>
                      {busy === 'apply' ? <Spinner /> : <Zap size={18} />}接入收费
                      <ArrowRight size={17} />
                    </button>
                  )}
                  <div className="under">
                    <button className="textBtn gray" disabled={noReady || !quote} onClick={code}>
                      <Code2 size={16} />
                      {active ? '查看接入代码' : '预览代码改动'}
                    </button>
                    {active && (
                      <a className="textBtn gray" href={projectUrl} download>
                        <Download size={15} />
                        下载项目
                      </a>
                    )}
                  </div>
                </div>
              </section>
            )}
            <section className={'card preview' + (big ? ' big' : '')}>
              <div className="chrome row">
                <span className="lights">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="previewName">
                  <Monitor size={15} />
                  项目预览
                </span>
                <div className="group">
                  <Chip active={active} />
                  <button
                    className="icon"
                    aria-label={big ? '退出全屏' : '放大预览'}
                    onClick={() => expand(!big)}
                  >
                    {big ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  </button>
                </div>
              </div>
              <Briefly
                topic={topic}
                change={(v) => {
                  type(v);
                  save();
                }}
                controls={controls}
                busy={busy === 'generate'}
                disabled={noReady}
                locked={!!s.settling || !!busy}
                retry={!!pending}
                submit={submit}
                history={() => show('history')}
                count={s.tasks.length}
                notice={
                  s.settling && (
                    <div className="notice">报告已保存，点击继续生成可用原任务号重新确认扣次。</div>
                  )
                }
              />
              {big && errors}
              <div className="toolbar">
                {active ? (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={fail}
                        onChange={(e) => setFail(e.target.checked)}
                      />
                      <span className="switch" />
                      模拟下次失败
                    </label>
                    {s.free > 0 && s.free <= 20 && !s.settling ? (
                      <button className="textBtn" disabled={noReady} onClick={shortcut}>
                        {busy === 'shortcut' ? <Spinner /> : <Zap size={15} />}用完免费次数并试购
                      </button>
                    ) : s.alipay > 0 && s.creem > 0 && !s.free ? (
                      <label>
                        使用
                        <select
                          aria-label="扣次来源"
                          value={chosen}
                          onChange={(e) => selectSource(e.target.value as Channel)}
                        >
                          <option value="alipay">支付宝 · {s.alipay}</option>
                          <option value="creem">Creem · {s.creem}</option>
                        </select>
                      </label>
                    ) : (
                      <button
                        className="textBtn"
                        onClick={() => {
                          resume(undefined);
                          show('buy');
                        }}
                      >
                        购买次数包
                        <ArrowRight size={15} />
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <span>
                      <Info size={15} />
                      接入前可免费体验报告生成
                    </span>
                    <button className="textBtn gray" onClick={() => show('project')}>
                      查看原项目
                      <ArrowUpRight size={15} />
                    </button>
                  </>
                )}
              </div>
            </section>
          </div>
        ) : (
          <>
            <section className="card transaction">
              <div className="row">
                <h2>
                  {sandbox ? '沙箱订单' : '模拟订单'} <small>{s.orders.length}</small>
                </h2>
                <button className="textBtn" onClick={() => go('demo')}>
                  返回工作台
                  <ArrowRight size={15} />
                </button>
              </div>
              {s.orders.length ? (
                rows(s.orders)
              ) : (
                <div className="empty">
                  <ReceiptText />
                  {sandbox ? '还没有沙箱订单' : '还没有模拟订单'}
                  <button className="btn secondary" onClick={() => go('demo')}>
                    去体验收费流程
                  </button>
                </div>
              )}
            </section>
            <section className="card transaction">
              <h2>
                <Terminal size={19} />
                运行日志
              </h2>
              {s.events.length ? (
                s.events.map((ev) => (
                  <div key={ev.id} className="event">
                    <time>{time(ev.at)}</time>
                    <span>{ev.text}</span>
                  </div>
                ))
              ) : (
                <p className="empty">接入后可查看订单和扣次记录</p>
              )}
            </section>
          </>
        )}
        <footer>
          <span>
            <ShieldCheck size={15} />
            {sandbox ? '官方测试环境 · 请勿使用正式账号或真实银行卡' : '仅限本地体验，不会产生真实扣款'}
          </span>
          <span>
            OnePay <small>v0.7.0</small>
          </span>
        </footer>
      </main>
      {modal && (
        <Dialog
          key={modal}
          close={close}
          wide={modal === 'code' || modal === 'result'}
          title={
            {
              help: '使用指南',
              setup: '沙箱设置',
              reset: '重置演示？',
              history: '历史报告',
              code: '接入代码',
              result: '报告已生成',
              pay: sandbox ? '沙箱付款' : '模拟收银台',
              buy: '购买次数包',
              project: '当前项目',
              refund: '确认模拟退款？',
              order: '订单详情',
            }[modal]
          }
        >
          {errors}
          {modal === 'setup' && sandbox && (
            <div className="sandboxConfig">
              <p className="copy">
                在项目目录的终端运行下方命令，按提示配置一个或两个渠道。保存后点击「刷新配置」。
              </p>
              <div className="terminalLine">
                <Terminal size={17} />
                <code>npm run setup</code>
              </div>
              <p className="configNote">
                仅填写沙箱凭证。向导将配置保存在本机 <code>.data/sandbox.json</code>，请勿分享此文件。
              </p>
              {!sandbox.creem.ready && (
                <p className="configNote">
                  没有 Creem 商店？运行 <code>npm run sandbox:creem</code> 可创建临时测试店铺和 $4.99
                  商品。请在 7 天内认领。
                </p>
              )}
              {channels.map((c) => (
                <div key={c} className="configCard">
                  <div className="row">
                    <div className="channel">
                      <Mark channel={c} />
                      <div>
                        <b>{provider(c)}</b>
                        <small>
                          {c === 'alipay'
                            ? '电脑网站支付'
                            : 'Test Mode · ' + (quote ? money(c, quote.usd) : '待定价')}
                        </small>
                      </div>
                    </div>
                    <button
                      className="btn secondary"
                      disabled={noReady || !sandbox[c].ready || (c === 'creem' && !quote)}
                      onClick={() => checkConfig(c)}
                    >
                      {busy === c && <Spinner />}
                      {c === 'alipay' ? '检查连接' : '检查商品'}
                    </button>
                  </div>
                  <p className={sandbox[c].ready ? 'configured' : ''}>
                    {sandbox[c].ready && checkResults[c] ? (
                      <>
                        <CheckCircle2 size={15} /> {checkResults[c]}
                      </>
                    ) : c === 'creem' && !quote && sandbox[c].ready ? (
                      '请先补全收费指令，再检查商品价格。'
                    ) : (
                      sandbox[c].message
                    )}
                  </p>
                </div>
              ))}
              <p className="configNote">
                {sandbox.webhooks
                  ? '已设置通知参数，仍以服务端查单结果为准。'
                  : '通过服务端主动查单，无需公网通知地址。'}
              </p>
              <div className="actions">
                <button className="btn secondary" onClick={recheck} disabled={noReady}>
                  {busy === 'config' ? <Spinner /> : <RefreshCw size={15} />}
                  刷新配置
                </button>
                <button
                  className="btn primary"
                  disabled={noReady}
                  onClick={() => {
                    setError('');
                    backToBuy ? show('buy') : close();
                  }}
                >
                  {backToBuy ? '返回购买' : '完成'}
                </button>
              </div>
            </div>
          )}
          {modal === 'help' && (
            <div className="instructions">
              {[
                s.sandboxAllowed
                  ? '在顶部切换官方沙箱和本地模拟。两种环境的订单、报告和额度分别保存。'
                  : '当前服务只运行本地模拟，购买、退款和重放均不会向支付平台发起交易。',
                ...(standalone
                  ? ['本项目已接入收费。生成报告用完免费次数后，选择次数包。']
                  : [
                      '用一句话写出免费次数、每包次数和两地价格。查看改动后接入，再点「用完免费次数并试购」。',
                    ]),
                ...(sandbox
                  ? [
                      '打开「沙箱设置」检查渠道。支付宝用沙箱买家账号，Creem 用测试卡。次数与美元价格需匹配测试商品。',
                      '打开官方收银台完成测试，回到原窗口等待查单。收到付款确认后将继续生成。关掉窗口后可在「交易记录」中继续付款或查单。',
                    ]
                  : [
                      '选择支付宝或 Creem 并确认模拟支付，接着生成原报告。可在交易记录中重放通知、模拟退款。',
                    ]),
              ].map((v, i) => (
                <p key={v}>
                  <b>{i + 1}</b>
                  {v}
                </p>
              ))}
              <div className="notice">
                中文指令在本地按规则解析，报告内容为模板示例。
                {sandbox ? '仅用于测试，请勿使用正式账号或真实银行卡。' : '网关调用和回调使用本地模拟。'}
              </div>
            </div>
          )}
          {modal === 'project' && (
            <>
              <p className="copy">
                Briefly 是随附的 Next.js + TypeScript
                报告网站。原版免费生成，收费版增加账号额度、下单和扣次。两个版本都可以独立运行。
              </p>
              <div className="notice">
                每个浏览器独立体验，使用 SQLite 存储。下载的代码不包含你的数据或密钥。
              </div>
              <div className="actions">
                <a className="btn secondary" href="/api/project?version=before" download>
                  <Download size={15} />
                  下载原项目
                </a>
                {active && download}
              </div>
            </>
          )}
          {modal === 'reset' && (
            <>
              <p className="copy">
                {sandbox
                  ? '将切换到新的沙箱演示身份，无法再从这里访问旧订单、报告和余额。支付平台的测试订单及本机沙箱配置会保留。'
                  : '将清除当前演示账号的收费配置、报告、订单和测试日志，回到未接入的项目。其他浏览器的数据保持不变。'}
              </p>
              <div className="actions">
                <button className="btn secondary" onClick={close}>
                  取消
                </button>
                <button className="btn danger" disabled={noReady} onClick={reset}>
                  确认重置
                </button>
              </div>
            </>
          )}
          {modal === 'code' && changes[file] && (
            <>
              <p className="copy">
                基于 Briefly 原项目生成 {changes.length} 个文件改动。选择文件查看实际内容。
              </p>
              <div className="codeview">
                <div className="tree">
                  {changes.map((change, i) => (
                    <button
                      className={file === i ? 'selected' : ''}
                      key={change.path}
                      onClick={() => choose(i)}
                    >
                      <span>{change.before ? 'M' : '+'}</span>
                      {change.path}
                    </button>
                  ))}
                </div>
                <div className="source">
                  {changes[file].before && (
                    <>
                      <b>原文件</b>
                      <pre>{changes[file].before}</pre>
                    </>
                  )}
                  <b>接入后</b>
                  <pre>{changes[file].after}</pre>
                </div>
              </div>
              <div className="actions">
                {active ? (
                  download
                ) : (
                  <button className="btn primary" disabled={noReady} onClick={apply}>
                    接入收费
                    <ArrowRight size={16} />
                  </button>
                )}
              </div>
            </>
          )}
          {modal === 'history' && (
            <div className="historyList">
              {s.tasks.length ? (
                s.tasks.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      read(t);
                      show('result');
                    }}
                  >
                    <FileText size={17} />
                    <span>
                      {t.topic}
                      <small>
                        {time(t.created)} · {provider(t.source)}
                      </small>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))
              ) : (
                <div className="empty">
                  <History />
                  {active ? '还没有报告，先生成一份吧。' : '接入收费后，生成的报告会保存在这里。'}
                </div>
              )}
            </div>
          )}
          {modal === 'result' && result && (
            <>
              <div className="notice green">
                <CheckCircle2 size={17} />
                {result.id === 'preview'
                  ? '接入前预览 · 未扣次，不保存'
                  : provider(result.source) +
                    '额度 · 本报告已扣 1 次，重新打开不扣次 · 当前共剩 ' +
                    balance +
                    ' 次'}
              </div>
              <article>
                <h2>{result.topic}</h2>
                {result.result.split('\n\n').map((v, i) => (
                  <div key={i}>
                    {i > 0 && <b>{['', '01　观察', '02　分析', '03　行动建议'][i]}</b>}
                    <p>{v}</p>
                  </div>
                ))}
                <small>本地模板示例 · 未调用大模型</small>
              </article>
              <div className="actions">
                <button className="btn secondary" onClick={close}>
                  返回项目
                </button>
                <button
                  className="btn primary"
                  onClick={() => {
                    type(themes[(themes.indexOf(result.topic) + 1) % themes.length]);
                    save();
                    close();
                  }}
                >
                  换个主题
                  <ArrowRight size={15} />
                </button>
              </div>
            </>
          )}
          {modal === 'buy' && s.offer && (
            <>
              <p className="copy">
                {resumeId
                  ? '免费或所选额度已用完。支付后将继续生成刚才的报告。'
                  : '选择付款渠道，' +
                    (sandbox ? '用官方沙箱试购 ' : '模拟购买 ') +
                    s.offer.pack +
                    ' 次报告生成额度。'}
              </p>
              <div className="quota">
                免费 {s.free} 次　·　支付宝 {s.alipay} 次　·　Creem {s.creem} 次
              </div>
              {unfinished && (
                <div className="notice previousOrder">
                  <span>已有待确认的 {provider(unfinished.channel)} 订单。若已付款，请先查单。</span>
                  <button className="textBtn" disabled={noReady} onClick={() => inspect(unfinished)}>
                    查看原订单 <ChevronRight size={14} />
                  </button>
                </div>
              )}
              {channels.map((c) => (
                <button
                  key={c}
                  disabled={noReady || (!!sandbox && !sandbox[c].ready)}
                  className="buyOption"
                  onClick={() => checkout(c)}
                >
                  <Mark channel={c} />
                  <div>
                    <b>{provider(c)}</b>
                    <small>
                      {sandbox
                        ? !sandbox[c].ready
                          ? '请先配置沙箱'
                          : c === 'alipay'
                            ? '电脑网站支付 · 沙箱买家'
                            : 'Test Mode · 测试卡'
                        : c === 'alipay'
                          ? '即刻收 · 模拟远端额度'
                          : '国际银行卡 · 模拟签名回调'}
                    </small>
                  </div>
                  <strong>{money(c, c === 'alipay' ? s.offer!.cny : s.offer!.usd)}</strong>
                  <ChevronRight size={17} />
                </button>
              ))}
              <div className="hint">
                {busy === 'checkout' ? (
                  <>
                    <Spinner />
                    {sandbox ? '正在创建沙箱订单' : '正在创建模拟订单'}
                  </>
                ) : (
                  <>每包 {s.offer.pack} 次 · 一次购买，不自动续费</>
                )}
              </div>
              {sandbox && (
                <button className="textBtn centered" onClick={openSetup} disabled={noReady}>
                  <Settings2 size={15} />
                  沙箱设置
                </button>
              )}
            </>
          )}
          {modal === 'pay' && selected && (
            <>
              <div className="cashier">
                <Mark channel={selected.channel} />
                <b>{provider(selected.channel)}</b>
                <strong>{money(selected.channel, selected.amount)}</strong>
                <p>Briefly · 报告生成 {selected.pack} 次包</p>
              </div>
              {sandbox ? (
                selected.status === 'pending' ? (
                  <SandboxCashier
                    key={selected.id}
                    purchase={selected}
                    busy={noReady}
                    error={!!error}
                    sync={() => transact('sync', selected)}
                  />
                ) : (
                  <div className="notice">{statusName[selected.status]}，请在交易记录中查看详情。</div>
                )
              ) : (
                <>
                  <div className="notice">
                    <FlaskConical size={17} />
                    本地模拟订单 {selected.id.slice(0, 8)}，不会打开真实支付页面或扣款。
                  </div>
                  <button
                    className="btn primary block"
                    disabled={noReady}
                    onClick={() => transact('pay', selected)}
                  >
                    {busy === 'pay' && <Spinner />}确认模拟支付
                  </button>
                  <button
                    className="textBtn gray centered"
                    disabled={noReady}
                    onClick={() => transact('cancel', selected)}
                  >
                    取消订单
                  </button>
                </>
              )}
            </>
          )}
          {modal === 'order' && selected && (
            <>
              <div className="orderInfo">
                <p>
                  {provider(selected.channel)} · {statusName[selected.status]} ·{' '}
                  {money(selected.channel, selected.amount)}
                </p>
                {sandbox ? (
                  <>
                    <small>商户订单号 {selected.reference}</small>
                    {selected.transactionId && <small>平台交易号 {selected.transactionId}</small>}
                  </>
                ) : (
                  <small>{selected.id}</small>
                )}
                <p>
                  本订单剩余 {selected.remaining} / {selected.pack} 次
                </p>
              </div>
              {!sandbox && selected.status !== 'cancelled' && (
                <div className="actions">
                  {selected.status === 'paid' && (
                    <button className="btn secondary" onClick={() => show('refund')}>
                      模拟退款
                    </button>
                  )}
                  <button
                    className="btn primary"
                    disabled={noReady}
                    onClick={() => transact('replay', selected)}
                  >
                    <RefreshCw size={15} />
                    {selected.channel === 'creem' ? '重放付款通知' : '重复确认付款'}
                  </button>
                </div>
              )}
            </>
          )}
          {modal === 'refund' && selected && (
            <>
              <p className="copy">
                本次会冲销该订单未使用的 {selected.remaining}{' '}
                次额度。已生成的报告会保留，已使用部分标记待复核。没有真实资金变动。
              </p>
              <div className="actions">
                <button className="btn secondary" onClick={close}>
                  取消
                </button>
                <button
                  className="btn danger"
                  disabled={noReady}
                  onClick={() => transact('refund', selected)}
                >
                  确认模拟退款
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
      {note && !modal && (
        <div role="status" className="toast">
          <CheckCircle2 size={18} />
          {note}
        </div>
      )}
    </div>
  );
}
