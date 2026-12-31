'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Copy,
  Download,
  FlaskConical,
  FolderClosed,
  KeyRound,
  Eye,
  EyeOff,
  Link2,
  LoaderCircle,
  LogOut,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { parsePrompt } from '../lib/prompt';
import { money, provider } from '../lib/client';
import type { ConsoleSnapshot, Project, Sale } from '../lib/platform-types';
import type { Channel } from '../lib/types';
import styles from '../app/console/console.module.css';

const example = '每人终身免费 3 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const channels = ['alipay', 'creem'] as const;
const percent = (bps: number) => String(bps / 100) + '%';
const displayTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function Top({ children }: { children?: ReactNode }) {
  return (
    <header className={styles.top}>
      <div className={'shell ' + styles.topRow}>
        <a className="brand" href="/" aria-label="OnePay 工作台">
          <span>
            <Zap size={21} fill="white" />
          </span>
          OnePay
        </a>
        <div className={styles.local}>
          <FlaskConical size={15} />
          本地模拟 · 不扣款
        </div>
        <a className={styles.back} href="/">
          <ArrowLeft size={15} />
          <span>返回</span>工作台
        </a>
        {children}
      </div>
    </header>
  );
}
function Busy() {
  return <LoaderCircle size={16} className="spin" aria-hidden="true" />;
}
function Warning({ message }: { message: string }) {
  return message ? (
    <div className="alert" role="alert">
      <CircleAlert size={17} />
      <span>{message}</span>
    </div>
  ) : null;
}
function Modal({
  title,
  children,
  close,
  locked,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  locked: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className={styles.popup}
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!locked) close();
      }}
    >
      <div className="dialogInner">
        <div className="dhead">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="关闭" disabled={locked} onClick={close}>
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
function Intro() {
  return (
    <section className={styles.intro}>
      <div className={styles.eyebrow}>ONEPAY / 开发者控制台</div>
      <h1>
        从一句定价开始，
        <br />
        试跑项目的第一单。
      </h1>
      <p>给每个项目一个独立的测试付款页，在这里查看订单、模拟退款，分别核算人民币和美元服务费。</p>
      <div className={styles.flow} aria-hidden="true">
        <div>
          <FolderClosed size={19} />
          我的项目
        </div>
        <svg viewBox="0 0 82 100" preserveAspectRatio="none" fill="none">
          <path
            d="M0 50 H20 C52 50 32 16 64 16 H82 M20 50 C52 50 32 84 64 84 H82"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <circle cx="21" cy="50" r="4" fill="#846afa" />
        </svg>
        <div className={styles.flowChannels}>
          <span>
            <b className={styles.blue}>¥</b>支付宝
          </span>
          <span>
            <b className={styles.black}>$</b>Creem
          </span>
        </div>
      </div>
    </section>
  );
}

type AuthInput = { name: string; password: string; action: 'login' | 'register' };
function Auth({
  busy,
  error,
  submit,
  clear,
}: {
  busy: boolean;
  error: string;
  submit: (values: AuthInput) => void;
  clear: () => void;
}) {
  const [signup, toggle] = useState(true);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  return (
    <main className={'shell ' + styles.gate}>
      <Intro />
      <form
        className={'card ' + styles.auth}
        onSubmit={(e) => {
          e.preventDefault();
          submit({ name: name.trim(), password, action: signup ? 'register' : 'login' });
        }}
      >
        <h2>{signup ? '创建本地开发者账号' : '登录开发者控制台'}</h2>
        <p>{signup ? '账号仅用于此设备上的 OnePay 服务。' : '使用在本机创建的开发者账号。'}</p>
        <Warning message={error} />
        <label className={styles.field}>
          登录名
          <input
            autoComplete="username"
            minLength={3}
            maxLength={32}
            placeholder="3 至 32 个字符"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className={styles.field}>
          密码
          <input
            autoComplete={signup ? 'new-password' : 'current-password'}
            type="password"
            minLength={8}
            maxLength={128}
            placeholder="至少 8 个字符"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <small className={styles.safety}>
          <ShieldCheck size={15} />
          请使用独立的测试密码，无需支付宝登录。
        </small>
        <button className="btn primary block" type="submit" disabled={busy}>
          {busy ? <Busy /> : null}
          {signup ? '注册并进入控制台' : '登录'}
          <ArrowRight size={16} />
        </button>
        <div className={styles.swap}>
          {signup ? '已有账号？' : '没有账号？'}
          <button
            className="textBtn"
            type="button"
            disabled={busy}
            onClick={() => {
              clear();
              toggle(!signup);
              setPassword('');
            }}
          >
            {signup ? '直接登录' : '创建本地账号'}
          </button>
        </div>
      </form>
    </main>
  );
}

type FormProps = {
  project?: Project;
  buyers: number;
  busy: boolean;
  error: string;
  close?: () => void;
  submit: (data: Record<string, unknown>) => void;
};
function ProjectForm({ project, buyers, error, busy, close, submit }: FormProps) {
  const [name, setName] = useState(project?.name ?? '');
  const [text, setText] = useState(project?.text ?? example);
  const [enabled, setEnabled] = useState(project?.enabled ?? true);
  const [selected, select] = useState<Channel[]>(project?.channels ?? [...channels]);
  const [fee, rate] = useState(String((project?.feeBps ?? 100) / 100));
  const locked = !!project && buyers > 0;
  const bps = Math.round(Number(fee) * 100);
  const validRate = /^\d+(\.\d{1,2})?$/.test(fee) && bps >= 0 && bps <= 10000;
  let hint = '';
  let offer: ReturnType<typeof parsePrompt> | undefined;
  try {
    offer = parsePrompt(text);
  } catch (e) {
    hint = (e as Error).message;
  }
  const valid = !!offer && selected.length > 0 && validRate && !!name.trim();
  function save(e: FormEvent) {
    e.preventDefault();
    if (!valid || busy) return;
    submit({
      action: project ? 'update' : 'create',
      ...(project && { slug: project.slug }),
      name: name.trim(),
      enabled,
      feeBps: bps,
      channels: selected,
      ...(!locked && { text: text.trim() }),
    });
  }
  return (
    <form onSubmit={save} className={styles.projectForm}>
      <label className={styles.field}>
        项目名称
        <input
          placeholder="例如，AI 研究助手"
          maxLength={40}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>
          <Sparkles size={15} />
          收费指令
        </span>
        <textarea
          rows={3}
          maxLength={600}
          required
          readOnly={locked}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {locked ? <small>已有买家，当前报价已锁定。如需其他价格可新建项目。</small> : null}
      {offer ? (
        <div className={styles.preview}>
          <span>
            每人免费 <b>{offer.free}</b> 次
          </span>
          <span>
            每包 <b>{offer.pack}</b> 次
          </span>
        </div>
      ) : (
        <div className={styles.formError} role="alert">
          {hint}
        </div>
      )}
      <fieldset className={styles.channelField}>
        <legend>付款页可用渠道</legend>
        <div className={styles.channelBoxes}>
          {channels.map((c) => (
            <label key={c} className={selected.includes(c) ? styles.checked : ''}>
              <input
                type="checkbox"
                checked={selected.includes(c)}
                onChange={(e) =>
                  select(e.target.checked ? [...selected, c] : selected.filter((v) => v !== c))
                }
              />
              {provider(c)}
              <b>{offer ? money(c, c === 'alipay' ? offer.cny : offer.usd) : '—'}</b>
            </label>
          ))}
        </div>
        {!selected.length ? (
          <div className={styles.formError} role="alert">
            请至少选择一个渠道，或通过下方开关暂停项目。
          </div>
        ) : null}
      </fieldset>
      <div className={styles.switches}>
        <label className={styles.field}>
          试算服务费率（%）
          <input
            type="number"
            inputMode="decimal"
            step="0.01"
            min={0}
            max={100}
            required
            value={fee}
            onChange={(e) => rate(e.target.value)}
          />
        </label>
        <label className={styles.switch}>
          <input
            type="checkbox"
            role="switch"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span />
          启用项目
        </label>
      </div>
      <small>
        {validRate
          ? '按订单计费，仅供试算。调整费率不会改动历史订单。'
          : '费率范围为 0% 至 100%，最多两位小数。'}
      </small>
      {project && !enabled && <small>暂停后不能注册、下单或付款，已有买家仍可使用剩余次数。</small>}
      <Warning message={error} />
      <div className="actions">
        {close && (
          <button className="btn secondary" type="button" onClick={close} disabled={busy}>
            取消
          </button>
        )}
        <button className="btn primary" type="submit" disabled={busy || !valid}>
          {busy ? <Busy /> : project ? <Check size={15} /> : <Plus size={15} />}
          {project ? '保存设置' : '创建项目'}
        </button>
      </div>
    </form>
  );
}

const states = { pending: '待付款', paid: '已支付', refunded: '已退款', cancelled: '已取消' };
function Totals({ channel, orders }: { channel: Channel; orders: Sale[] }) {
  const paid = orders.filter((o) => o.channel === channel && o.status === 'paid');
  const total = (key: 'amount' | 'fee' | 'net') =>
    money(
      channel,
      paid.reduce((n, o) => n + o[key], 0),
    );
  const cny = channel === 'alipay';
  return (
    <div className={'card ' + styles.total}>
      <div className={styles.row}>
        <div className={styles.totalTitle}>
          <b className={cny ? styles.blue : styles.black}>{cny ? '¥' : '$'}</b>
          {provider(channel)} · {cny ? 'CNY' : 'USD'}
        </div>
        <small>已支付 {paid.length} 单</small>
      </div>
      <div className={styles.sum}>{total('amount')}</div>
      <div className={styles.breakdown}>
        <span>
          试算服务费 <b>{total('fee')}</b>
        </span>
        <span>
          项目净额 <b>{total('net')}</b>
        </span>
      </div>
    </div>
  );
}

function Orders({
  project,
  orders,
  refund,
  busy,
  refresh,
}: {
  project: Project;
  orders: Sale[];
  refund: (sale: Sale) => void;
  busy: boolean;
  refresh: () => void;
}) {
  const [channel, filter] = useState('');
  const [query, search] = useState('');
  const [status, setStatus] = useState('');
  const [limit, show] = useState(20);
  const term = query.trim().toLowerCase();
  const visible = orders.filter(
    (o) =>
      (!channel || channel === o.channel) &&
      (!status || o.status === status) &&
      (!term || o.id.toLowerCase().includes(term) || o.buyer.toLowerCase().includes(term)),
  );
  const reset = () => {
    filter('');
    setStatus('');
    search('');
    show(20);
  };
  return (
    <section className={'card ' + styles.orders}>
      <div className={styles.tools}>
        <h2>
          <ReceiptText size={18} />
          测试订单 <span>{visible.length}</span>
        </h2>
        <div className={styles.orderActions}>
          <button type="button" disabled={busy} onClick={refresh}>
            <RefreshCw size={15} className={busy ? 'spin' : ''} />
            刷新
          </button>
          {orders.length > 0 && (
            <a href={'/api/console?slug=' + encodeURIComponent(project.slug) + '&format=csv'} download>
              <Download size={15} />
              导出全部 CSV
            </a>
          )}
        </div>
      </div>
      {orders.length > 0 ? (
        <div className={styles.filters}>
          <label>
            <Search size={16} />
            <input
              aria-label="搜索买家或订单号"
              type="search"
              placeholder="搜索买家或订单号"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                show(20);
              }}
            />
          </label>
          <select
            aria-label="筛选渠道"
            value={channel}
            onChange={(e) => {
              filter(e.target.value);
              show(20);
            }}
          >
            <option value="">全部渠道</option>
            {channels.map((c) => (
              <option value={c} key={c}>
                {provider(c)}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选订单状态"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              show(20);
            }}
          >
            <option value="">全部状态</option>
            {Object.entries(states).map(([key, value]) => (
              <option value={key} key={key}>
                {value}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {visible.length ? (
        <div>
          <table className={styles.table}>
            <thead>
              <tr>
                {[
                  '买家 / 订单号',
                  '渠道',
                  '金额',
                  '服务费 / 费率',
                  '项目净额',
                  '状态',
                  '剩余次数',
                  '操作',
                ].map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, limit).map((o) => (
                <tr key={o.id}>
                  <td>
                    <b>{o.buyer}</b>
                    <small className={styles.orderId}>{o.id}</small>
                    <small>{displayTime.format(o.created)}</small>
                  </td>
                  <td data-label="渠道">{provider(o.channel)}</td>
                  <td data-label="订单金额">{money(o.channel, o.amount)}</td>
                  <td data-label="服务费 / 费率">
                    <span>
                      {money(o.channel, o.fee)} <small>{percent(o.feeBps)}</small>
                    </span>
                  </td>
                  <td data-label="项目净额">{money(o.channel, o.net)}</td>
                  <td data-label="状态">
                    <span className={styles.state} data-state={o.status}>
                      {states[o.status]}
                    </span>
                  </td>
                  <td data-label="剩余次数">
                    {o.remaining} / {o.pack}
                  </td>
                  <td data-label="操作">
                    {o.status === 'paid' ? (
                      <button
                        type="button"
                        onClick={() => refund(o)}
                        disabled={busy}
                        className={styles.refund}
                      >
                        模拟退款
                      </button>
                    ) : (
                      <span>—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length > limit ? (
            <button type="button" className={styles.more} onClick={() => show(limit + 20)}>
              加载更多
              <ChevronDown size={16} />
            </button>
          ) : null}
        </div>
      ) : (
        <div className={styles.empty}>
          <ReceiptText size={28} />
          <b>{orders.length ? '未找到匹配的订单' : '还没有测试订单'}</b>
          {orders.length ? (
            <button type="button" className="textBtn" onClick={reset}>
              清除筛选
            </button>
          ) : (
            <p>
              {project.enabled
                ? '在上方打开付款页，以买家身份完成一次模拟购买，回到这里查看结果。'
                : '项目目前已暂停，可在项目设置中启用。'}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
function PayLink({ project, notify }: { project: Project; notify: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const path = '/pay/' + encodeURIComponent(project.slug);
  const link = window.location.origin + path;
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      notify('已复制本机付款页链接');
    } catch {
      input.current?.focus();
      input.current?.select();
      notify('链接已选中，请手动复制');
    }
  }
  return (
    <div className={styles.link}>
      <label>
        <Link2 size={16} />
        <input
          aria-label="本机付款页链接"
          ref={input}
          readOnly
          value={link}
          onClick={(e) => e.currentTarget.select()}
        />
      </label>
      <button type="button" onClick={copy}>
        <Copy size={15} />
        复制链接
      </button>
      {project.enabled ? (
        <a className="btn primary" target="_blank" rel="noopener noreferrer" href={path}>
          打开付款页
          <ArrowUpRight size={15} />
        </a>
      ) : (
        <span className={styles.paused}>付款页已暂停</span>
      )}
    </div>
  );
}

function Connection({
  project,
  busy,
  request,
  notify,
}: {
  project: Project;
  busy: boolean;
  request: (body: Record<string, unknown>) => Promise<string | undefined>;
  notify: (message: string) => void;
}) {
  const [confirm, ask] = useState(false);
  const [reveal, show] = useState(false);
  const [line, store] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!project.linked) {
      store('');
      show(false);
      ask(false);
    }
  }, [project.linked]);
  // The raw value never enters the project snapshot, URL, or persistent storage.
  useEffect(() => {
    if (!line) return;
    const timer = window.setTimeout(() => {
      store('');
      show(false);
    }, 60000);
    const hide = () => show(false);
    const forget = () => {
      hide();
      store('');
    };
    window.addEventListener('blur', hide);
    window.addEventListener('pagehide', forget);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('blur', hide);
      window.removeEventListener('pagehide', forget);
    };
  }, [line]);
  useEffect(() => {
    if (!reveal) return;
    field.current?.select();
    const timer = window.setTimeout(() => show(false), 12000);
    return () => clearTimeout(timer);
  }, [reveal]);
  async function issue() {
    const key = await request({ action: 'issue_key', slug: project.slug });
    if (key && panel.current?.open) store('ONEPAY_LOCAL_KEY=' + key);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(line);
      show(false);
      notify('已复制整行配置，请粘贴到副本的 .env.local 中。');
    } catch {
      show(true);
      notify('请选中配置行并手动复制。');
    }
  }
  return (
    <details
      ref={panel}
      className={styles.connection}
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          ask(false);
          show(false);
          store('');
        }
      }}
    >
      <summary>
        <KeyRound size={15} />
        连接独立应用
        <small>{project.linked ? '密钥已生成' : '选填'}</small>
        <ChevronDown size={15} />
      </summary>
      <div className={styles.connectionBody}>
        <p>
          将配置行放入应用副本根目录的 <code>.env.local</code> 并重启副本。两处报价须一致，保持本机 3188
          服务运行。独立应用会同步本地模拟订单，买家以匿名标识显示。
        </p>
        {!project.linked ? (
          <button type="button" className="btn secondary" disabled={busy} onClick={issue}>
            <KeyRound size={15} />
            生成同步密钥
          </button>
        ) : (
          <>
            {line && !confirm ? (
              <div className={styles.secret}>
                <p>本次生成后可复制 60 秒。收起或刷新会清除页面中的密钥，请勿分享或提交到代码库。</p>
                <div>
                  <button type="button" className="btn primary" onClick={copy}>
                    <Copy size={15} />
                    复制配置行
                  </button>
                  <button
                    type="button"
                    className="textBtn"
                    aria-expanded={reveal}
                    onClick={() => show(!reveal)}
                  >
                    {reveal ? <EyeOff size={15} /> : <Eye size={15} />}
                    {reveal ? '隐藏配置' : '显示 12 秒'}
                  </button>
                </div>
                {reveal && (
                  <input
                    aria-label="临时配置行"
                    readOnly
                    ref={field}
                    autoComplete="off"
                    spellCheck={false}
                    value={line}
                    onClick={(e) => e.currentTarget.select()}
                  />
                )}
              </div>
            ) : !confirm ? (
              <small>密钥仅在生成时可复制。如需更换，请先撤销当前密钥。</small>
            ) : null}
            {confirm ? (
              <div className={styles.revoke}>
                <p>撤销后已有配置立即失效，独立应用需更新密钥才能继续同步。确认撤销吗？</p>
                <div>
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={busy}
                    onClick={() => ask(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn danger"
                    disabled={busy}
                    onClick={() => request({ action: 'revoke_key', slug: project.slug })}
                  >
                    确认撤销
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={styles.disconnect}
                disabled={busy}
                onClick={() => {
                  show(false);
                  ask(true);
                }}
              >
                撤销密钥
              </button>
            )}
          </>
        )}
      </div>
    </details>
  );
}

type Screen = 'create' | 'edit' | Sale | null;
const guest: ConsoleSnapshot = { owner: null, projects: [], selected: null, orders: [], buyers: 0 };

export default function Console() {
  const [snapshot, set] = useState<ConsoleSnapshot>();
  const [modal, open] = useState<Screen>(null);
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const [notice, notify] = useState('');
  const lock = useRef(false);
  const selected = snapshot?.selected;
  const owner = snapshot?.owner;
  const current = snapshot?.projects.find((p) => p.slug === selected);
  const close = () => {
    open(null);
    warn('');
  };
  const perform = useCallback(async (body?: Record<string, unknown>, slug?: string | null) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    warn('');
    const params = slug ? '?slug=' + encodeURIComponent(slug) : '';
    try {
      const response = await fetch('/api/console' + params, {
        method: body ? 'POST' : 'GET',
        cache: 'no-store',
        ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 401) {
          set(guest);
          open(null);
        }
        warn(result.error || '操作未完成，请重试。');
        return;
      }
      const { linkKey, ...view } = result as ConsoleSnapshot;
      set(view);
      open(null);
      const messages: Record<string, string> = {
        register: '本地开发者账号已创建',
        create: '项目已创建',
        update: '项目设置已保存',
        refund: '模拟退款已完成',
        logout: '已退出控制台',
        revoke_key: '同步密钥已撤销，原配置已失效。',
      };
      if (body?.action) notify(messages[String(body.action)] || '');
      if (body?.action === 'issue_key' && body.slug === view.selected) return linkKey;
    } catch {
      warn('暂时无法连接本地服务，请检查工作台是否运行。');
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }, []);
  useEffect(() => {
    void perform();
  }, [perform]);
  useEffect(() => {
    if (!owner || modal) return;
    const refresh = () => {
      if (!document.hidden) void perform(undefined, selected);
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [owner, modal, selected, perform]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => notify(''), 3000);
    return () => clearTimeout(t);
  }, [notice]);
  const show = (screen: Screen) => {
    warn('');
    open(screen);
  };
  const refresh = () => void perform(undefined, selected);
  return (
    <>
      <Top>
        {owner && (
          <div className={styles.user}>
            <span title={owner.name}>{owner.name}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => perform({ action: 'logout' })}
              aria-label="退出登录"
              title="退出登录"
            >
              <LogOut size={16} />
              退出
            </button>
          </div>
        )}
      </Top>
      {!snapshot ? (
        <main className={styles.loading}>
          {error ? (
            <>
              <Warning message={error} />
              <button className="btn secondary" onClick={refresh}>
                重新连接
              </button>
            </>
          ) : (
            <>
              <Busy />
              正在读取本地项目
            </>
          )}
        </main>
      ) : !owner ? (
        <Auth busy={busy} error={error} submit={perform} clear={() => warn('')} />
      ) : (
        <main className={'shell ' + styles.main}>
          <div className={styles.heading}>
            <div>
              <h1>开发者控制台</h1>
              <p>本机测试项目 · 模拟付款和退款均不会产生资金变动</p>
            </div>
            {snapshot.projects.length > 0 && (
              <div className={styles.picker}>
                <label>
                  <FolderClosed size={16} />
                  <select
                    value={selected || ''}
                    aria-label="切换项目"
                    disabled={busy}
                    onChange={(e) => perform(undefined, e.target.value)}
                  >
                    {snapshot.projects.map((p) => (
                      <option key={p.slug} value={p.slug}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={15} />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => show('create')}
                  className="btn secondary"
                >
                  <Plus size={16} />
                  新建项目
                </button>
              </div>
            )}
          </div>
          {current ? (
            <>
              {!modal && <Warning message={error} />}
              <section className={'card ' + styles.overview}>
                <div className={styles.row}>
                  <div className={styles.projectTitle}>
                    <h2>{current.name}</h2>
                    <span className={styles.state} data-state={current.enabled ? 'paid' : 'cancelled'}>
                      {current.enabled ? '已启用' : '已暂停'}
                    </span>
                  </div>
                  <button type="button" className="textBtn" disabled={busy} onClick={() => show('edit')}>
                    <Settings2 size={16} />
                    项目设置
                  </button>
                </div>
                <div className={styles.rules}>
                  <span>免费 {current.offer.free} 次</span>
                  <span>每包 {current.offer.pack} 次</span>
                  {current.channels.map((c) => (
                    <span key={c}>
                      {provider(c)} {money(c, c === 'alipay' ? current.offer.cny : current.offer.usd)}
                    </span>
                  ))}
                </div>
                <PayLink project={current} notify={notify} />
                <Connection
                  key={current.slug}
                  project={current}
                  notify={notify}
                  request={perform}
                  busy={busy}
                />
              </section>
              <div className={styles.metrics}>
                {channels.map((c) => (
                  <Totals channel={c} key={c} orders={snapshot.orders} />
                ))}
                <section className={'card ' + styles.stats}>
                  <div>
                    <span>买家数</span>
                    <b>{snapshot.buyers}</b>
                  </div>
                  <div>
                    <span>试算服务费率</span>
                    <b>{percent(current.feeBps)}</b>
                  </div>
                  <small>仅统计已支付订单。净额为交易额减去服务费，未计渠道费用。</small>
                </section>
              </div>
              <Orders
                key={current.slug}
                project={current}
                orders={snapshot.orders}
                refund={show}
                busy={busy}
                refresh={refresh}
              />
            </>
          ) : (
            <section className={'card ' + styles.first}>
              <div className={styles.steps}>
                <h2>创建第一个项目</h2>
                <p>创建后会生成独立的本机付款链接。</p>
                <ol>
                  <li>
                    <b>给定价写一句话</b>
                    即使只启用一个渠道，也请写明两地价格。可在首位买家注册前调整报价。
                  </li>
                  <li>
                    <b>以买家身份试购</b>在付款页创建独立测试买家，使用模拟渠道购买次数包。
                  </li>
                  <li>
                    <b>核对项目收入</b>返回控制台，查看订单、试算服务费或测试退款。
                  </li>
                </ol>
              </div>
              <ProjectForm buyers={0} busy={busy} error={error} submit={perform} />
            </section>
          )}
          {(modal === 'create' || modal === 'edit') && (
            <Modal title={modal === 'create' ? '新建项目' : '项目设置'} close={close} locked={busy}>
              <ProjectForm
                project={modal === 'edit' ? current : undefined}
                buyers={snapshot.buyers}
                error={error}
                busy={busy}
                submit={perform}
                close={close}
              />
            </Modal>
          )}
          {modal && typeof modal !== 'string' && current && (
            <Modal title="确认模拟退款？" close={close} locked={busy}>
              <div className={styles.refundInfo}>
                <b>
                  {modal.buyer} · {provider(modal.channel)} {money(modal.channel, modal.amount)}
                </b>
                <small>{modal.id}</small>
                <p>
                  将冲销本单未用的 {modal.remaining}{' '}
                  次额度，保留已有报告。订单金额与服务费从试算中移除，仅影响本地模拟账本。独立应用的未用额度会在下次连接时冲销。
                </p>
                <Warning message={error} />
              </div>
              <div className="actions">
                <button className="btn secondary" type="button" disabled={busy} onClick={close}>
                  取消
                </button>
                <button
                  className="btn danger"
                  type="button"
                  disabled={busy}
                  onClick={() => perform({ action: 'refund', slug: current.slug, id: modal.id })}
                >
                  {busy && <Busy />}确认模拟退款
                </button>
              </div>
            </Modal>
          )}
        </main>
      )}
      {notice && (
        <div className="toast" role="status">
          <CircleCheck size={17} />
          {notice}
        </div>
      )}
    </>
  );
}
