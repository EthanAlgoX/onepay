'use client';
import { channelLabels as channels, enabledChannels } from './pricing.mjs';
import { useEffect, useRef, useState } from 'react';
import Enrollment from './Enrollment';
import Refunds from './Refunds';
import Reconciliation from './Reconciliation';
import PaymentEnvironment from './PaymentEnvironment';
import StoreCard from './StoreCard';
import Notifications from './Notifications';
import { Templates } from './FirstSteps';
import MerchantSetup from './MerchantSetup';
import AgentHandoff from './AgentHandoff';
import Diagnostics from './Diagnostics';
import Webhooks from './Webhooks';
import Subscriptions from './Subscriptions';
import PaymentLinks from './PaymentLinks';
import CheckoutBrand from './CheckoutBrand';
import { agentPrompt, hasCredential, offerText, type Project as TestProject } from './onboarding';
import { readOffer } from './quote';

type Project = TestProject & {
  blocked?: boolean;
  feeBps: number;
  feePlan?: { base: number; count: number; steps: { after: number; bps: number }[] };
};
type Plan = { tier: 'free' | 'pro'; limit: number };
const percent = (bps: number) => (bps / 100).toFixed(2) + '%';
type Order = {
  channel: keyof typeof channels;
  id: string;
  status: 'paid' | 'pending' | 'refunded' | 'cancelled';
  customerId: string;
  linkId?: string;
  discount?: number;
  createdAt: string;
  amount: number;
  currency: 'CNY' | 'USD';
  remaining: number;
  fee: number;
  feeBps: number;
};
type Total = { count: number; amount: number; fee: number; net: number };
type Bucket = {
  sales: number;
  refunds: number;
  gross: number;
  reversed: number;
  fee: number;
  net: number;
};
type Totals = Record<'CNY' | 'USD', Bucket>;
type Statement = {
  pending: Totals;
  revision: string | null;
  batches: { id: string; createdAt: string; totals: Totals }[];
};
type Unit = 'CNY' | 'USD';
type Fees = {
  batchId: string | null;
  batchCount: number;
  buckets: Record<Unit, { fee: number; collected: number; due: number; credit: number }>;
  receipts: { id: string; currency: Unit; amount: number; batchId: string; createdAt: string }[];
};
const requestStatus = {
  pending: '待运营审核',
  approved: '已模拟结算',
  rejected: '已拒绝',
  withdrawn: '已撤回',
  stale: '账单变动，申请已失效',
};
type FeeRequest = {
  id: string;
  currency: Unit;
  amount: number;
  batchId: string;
  createdAt: string;
  status: keyof typeof requestStatus;
  resolvedAt?: string;
  receiptId?: string;
};
type Settlement = {
  automatic: boolean;
  revision: number;
  requests: Partial<Record<Unit, FeeRequest>>;
  history: FeeRequest[];
};
type Detail = {
  fees: Fees;
  settlement?: Settlement;
  statement: Statement;
  project: Project;
  orders: Order[];
  balance: {
    available: number;
    free: number;
    alipay: number;
    creem: number;
    wechat?: number;
    stripe?: number;
    subscription?: {
      status: 'none' | 'active' | 'cancelled' | 'expired';
      orderId: string | null;
      periodEnd: string | null;
      remaining: number;
    };
  };
  totals: Record<'CNY' | 'USD', Total>;
};
type Task = { taskId: string; text: string };
const offer = '每人终身免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
const samples = [
  '在目前这个阶段，我们将会对这个问题的解决方案进行一个详细的说明。',
  '在接下来的时间里，我们将会对有关于产品体验的反馈进行整理。',
  '与此同时，请大家务必记得对这个事情进行一下讨论。',
];
const money = (unit: 'USD' | 'CNY', n: number) => (unit === 'USD' ? '$' : '¥') + (n / 100).toFixed(2);
const labels = { paid: '已支付', pending: '待确认', cancelled: '已取消', refunded: '已退款' };
const uuid = () => crypto.randomUUID();

async function call<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/console/projects' + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    redirect: 'error',
  });
  const result = (await response.json()) as { data: T; error?: { message?: string } };
  if (!response.ok)
    throw Object.assign(new Error(result.error?.message || '请求失败'), { status: response.status });
  return result.data;
}

function Figures({ totals }: { totals: Totals }) {
  return (
    <div className="lines">
      {(['CNY', 'USD'] as const).map((unit) => {
        const b = totals[unit];
        if (!b.sales && !b.refunds) return null;
        return (
          <div key={unit} className="figures">
            <div className="between">
              <strong>
                {unit} · 收款 {b.sales} 笔，退款 {b.refunds} 笔
              </strong>
              <b>净额 {money(unit, b.net)}</b>
            </div>
            <p className="sub">
              收款 {money(unit, b.gross)}　退款 {money(unit, b.reversed)}　服务费 {money(unit, b.fee)}
            </p>
          </div>
        );
      })}
    </div>
  );
}

function takeOffer() {
  try {
    const raw = sessionStorage.getItem('onepay.offer');
    sessionStorage.removeItem('onepay.offer');
    if (!raw || raw.length > 160) return '';
    const entries = Object.entries(JSON.parse(raw));
    if (entries.length !== 1) return '';
    const [[stamp, value]] = entries;
    const age = Date.now() - Number(stamp);
    if (!/^\d{13}$/.test(stamp) || age < 0 || age >= 600_000) return '';
    if (
      !value ||
      typeof value !== 'object' ||
      Object.keys(value).some(
        (k) => !['free', 'pack', 'usd', 'cny', 'monthly', 'wechat', 'stripe'].includes(k),
      )
    )
      return '';
    const flags = value as { monthly?: boolean; wechat?: boolean; stripe?: boolean };
    if (
      [flags.monthly, flags.wechat, flags.stripe].some((x) => x !== undefined && typeof x !== 'boolean')
    )
      return '';
    return offerText(value as Project['offer'], {
      billing: flags.monthly ? 'monthly' : undefined,
      channels: enabledChannels(flags.wechat, flags.stripe),
    });
  } catch {
    return '';
  }
}

function AgentCard({ plan, busy, project }: { plan: Project; busy: boolean; project?: string }) {
  const message = agentPrompt(plan.offer, plan);
  const text = useRef<HTMLParagraphElement>(null);
  const [status, setStatus] = useState('');
  const [writing, setWriting] = useState(false);
  async function copy() {
    if (!message || writing || busy) return;
    setWriting(true);
    try {
      await navigator.clipboard.writeText(message);
      setStatus('已复制，可粘贴到编程助手。');
    } catch {
      setStatus('浏览器未允许复制，请手动复制上方指令。');
      const selection = window.getSelection();
      if (selection && text.current) {
        text.current.focus();
        selection.selectAllChildren(text.current);
      }
    } finally {
      setWriting(false);
    }
  }
  return (
    <section className="card agent" aria-labelledby="agent-heading">
      <div className="between">
        <h2 id="agent-heading">让 AI 接入已有项目</h2>
        {project ? (
          <div className="actions">
            <a className="op-dev-open" href={'/developer?project=' + project}>
              接入向导与 API 调试
            </a>
            <a className="op-dev-open" href={'/usage?project=' + project}>
              用量统计
            </a>
          </div>
        ) : (
          <a
            href="https://github.com/EthanAlgoX/onepay/blob/main/packages/mcp/README.md"
            target="_blank"
            rel="noreferrer"
          >
            配置 MCP
          </a>
        )}
      </div>
      <p ref={text} className="instruction" tabIndex={0}>
        {message || '当前报价不完整，请刷新订单后再试。'}
      </p>
      <div className="between">
        <p aria-live="polite" className={status ? 'note' : 'sub'}>
          {status || '只复制接入要求和报价，不含项目名、地址或密钥。'}
        </p>
        <button type="button" className="primary" disabled={busy || writing || !message} onClick={copy}>
          复制接入指令
        </button>
      </div>
      {project && <AgentHandoff key={project} plan={plan} busy={busy} />}
    </section>
  );
}

function Guide({ detail, shared }: { detail: Detail; shared: boolean }) {
  const { statement, fees } = detail;
  const step = statement.revision
    ? '有交易待对账'
    : Object.keys(detail.settlement?.requests ?? {}).length
      ? '结算申请待审核'
      : fees.buckets.CNY.due || fees.buckets.USD.due
        ? '有服务费待模拟收款'
        : fees.batchCount
          ? '已完成本轮核对'
          : '先模拟下单';
  return (
    <details className="card onboarding">
      <summary>
        {shared ? '对账向导' : '接入向导'} · {step}
      </summary>
      <ol>
        <li>核对上方报价，确认免费次数、每包用量和两种价格。</li>
        <li>
          到 <a href="#demo">CopyLab</a> 选用当前项目的支付渠道，确认模拟支付。
        </li>
        <li>
          到 <a href="#statements">模拟对账</a>{' '}
          {detail.settlement?.automatic ? '查看自动生成的对账单' : '生成对账单'}，下载 CSV 核对交易。
        </li>
        <li>
          到 <a href="#fees">服务费账单</a>{' '}
          {shared ? '按币种申请模拟结算，运营审核后查看收据。' : '分币种确认模拟收款。'}
          退款后再出账，查看抵扣。
        </li>
      </ol>
      {shared ? (
        <p className="sub">
          其他开发者可以在<a href="/">首页</a>体验模拟支付。要记录新商户的邀请关系，请分享
          <a href="/referrals">专属邀请链接</a>，请勿分享项目密钥。
        </p>
      ) : (
        <p className="sub">
          本站仅供单人预演。邀请开发者入驻请使用
          <a
            href="https://github.com/EthanAlgoX/onepay/blob/main/docs/invites.md"
            target="_blank"
            rel="noreferrer"
          >
            自托管版
          </a>
          。
        </p>
      )}
    </details>
  );
}

function FeeBill({
  fees,
  pending,
  busy,
  onCollect,
  settlement,
  onRequest,
  onRefresh,
}: {
  fees: Fees;
  settlement?: Settlement;
  onRequest: (currency: Unit) => void;
  onRefresh: () => void;
  pending: boolean;
  busy: boolean;
  onCollect?: (currency: Unit) => void;
}) {
  return (
    <section className="card stack orders statement" id="fees" aria-label="服务费账单">
      <div className="between">
        <h2>服务费账单</h2>
        <span className="pill">累计 {fees.batchCount} 批 · 仅模拟</span>
      </div>
      <p className="sub">
        按已生成的对账单累计。退款冲减服务费，多收部分抵扣同币种后续账单。
        {onCollect ? '确认只记录模拟收讫' : '提交申请后由运营员审核，新增收款或退款会使所有待审申请失效'}
        ，不会扣款或转账。
      </p>
      {pending && (
        <p className="sub">
          有交易待对账，请先<a href="#statements">生成对账单</a>再继续。
        </p>
      )}
      <div className="fee-grid">
        {(['CNY', 'USD'] as const).map((unit) => {
          const b = fees.buckets[unit];
          const request = settlement?.requests[unit];
          return (
            <article className="figures" key={unit}>
              <div className="between">
                <h3>
                  {unit} 应收 {money(unit, b.due)}
                </h3>
                {b.credit > 0 && <small>可抵扣 {money(unit, b.credit)}</small>}
              </div>
              <p className="sub">
                累计计费 {money(unit, b.fee)}　模拟已收 {money(unit, b.collected)}
              </p>
              {settlement &&
                (request ? (
                  <>
                    <p role="status">
                      <b>待运营审核</b> · {request.createdAt.slice(0, 16).replace('T', ' ')} UTC
                    </p>
                    <details>
                      <summary>申请编号</summary>
                      <code>{request.id}</code>
                    </details>
                    <button disabled={busy} onClick={() => onRequest(unit)}>
                      撤回申请 {unit}
                    </button>
                  </>
                ) : (
                  b.due > 0 && (
                    <button
                      className="primary"
                      disabled={busy || pending}
                      onClick={() => onRequest(unit)}
                    >
                      申请模拟结算 {unit}
                    </button>
                  )
                ))}
              {onCollect && (
                <button disabled={busy || pending || !b.due} onClick={() => onCollect(unit)}>
                  模拟收款 {unit}
                </button>
              )}
            </article>
          );
        })}
      </div>
      {settlement && (Object.keys(settlement.requests).length > 0 || settlement.history.length > 0) && (
        <div className="history">
          <div className="between">
            <h3>结算申请记录</h3>
            <button className="link" disabled={busy} onClick={onRefresh}>
              刷新结算状态
            </button>
          </div>
          {settlement.history.map((r) => (
            <details className="receipt" key={r.id}>
              <summary>
                {requestStatus[r.status]} · {money(r.currency, r.amount)} ·{' '}
                {r.resolvedAt?.slice(0, 19).replace('T', ' ')} UTC
              </summary>
              <p className="sub">
                申请编号 <code>{r.id}</code>
              </p>
              <p className="sub">
                截至批次 <code>{r.batchId}</code>
              </p>
              {r.receiptId && (
                <p className="sub">
                  收据编号 <code>{r.receiptId}</code>
                </p>
              )}
            </details>
          ))}
        </div>
      )}
      {fees.receipts.length > 0 && (
        <div className="history">
          <h3>最近模拟收据</h3>
          {fees.receipts.map((r) => (
            <details className="receipt" key={r.id}>
              <summary>
                模拟收讫 {money(r.currency, r.amount)} · {r.createdAt.slice(0, 19).replace('T', ' ')} UTC
              </summary>
              <p className="sub">
                收据编号 <code>{r.id}</code>
              </p>
              <p className="sub">
                截至批次 <code>{r.batchId}</code>
              </p>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function PublicSdkGuide() {
  return (
    <details className="card onboarding sdk-guide">
      <summary>用 Node.js SDK 查询本项目的测试余额</summary>
      <p className="sub">
        按
        <a
          href="https://github.com/EthanAlgoX/onepay/tree/main/packages/sdk"
          target="_blank"
          rel="noreferrer"
        >
          安装说明
        </a>
        配好 SDK。在服务端加载上方保存的两个环境变量，运行以下代码即可核对 CopyLab
        余额。本站无需站点令牌。
      </p>
      <code>{`import { OnePay } from '@onepay-dev/sdk';

const client = new OnePay({
  baseUrl: process.env.ONEPAY_CLOUD_URL,
  apiKey: process.env.ONEPAY_CLOUD_KEY,
});
const { available } = await client.balance('demo-buyer');
console.log(available);`}</code>
      <p className="sub">
        使用 onepay_connect 时，给 MCP 进程传入相同的两个变量和
        ONEPAY_CONNECT_CLOUD=1。请勿把密钥粘贴到对话中。
      </p>
    </details>
  );
}

export default function Workspace({ signOut, email }: { signOut?: string; email?: string } = {}) {
  const shared = Boolean(signOut);
  const [projects, setProjects] = useState<Project[]>([]);
  const [plan, setPlan] = useState<Plan>({ tier: 'free', limit: 10 });
  const [detail, setDetail] = useState<Detail>();
  const [applicationChange, setApplicationChange] = useState(0);
  const [newProject, setNew] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [needsRecovery, setNeedsRecovery] = useState(false);
  useEffect(() => {
    if (!email) return;
    const ctrl = new AbortController();
    void fetch('/account/security', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: ctrl.signal,
    })
      .then(async (response) => {
        if (!response.ok) return;
        const { data } = (await response.json()) as { data?: { email: string; hasRecovery: boolean } };
        setNeedsRecovery(data?.email === email && !data.hasRecovery);
      })
      .catch(() => {
        /* The workspace remains usable if the reminder cannot load. */
      });
    return () => ctrl.abort();
  }, [email]);
  const [busy, setBusy] = useState(false);
  const [alert, setAlert] = useState('');
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (alert) alertRef.current?.focus();
  }, [alert]);
  const [key, setKey] = useState('');
  const [name, setName] = useState('CopyLab');
  const [prompt, setPrompt] = useState(offer);
  const quote = !newProject || hasCredential.test(prompt) ? '请勿填写支付密钥。' : readOffer(prompt);
  function configure(monthly: boolean, wechat: boolean, stripe?: boolean) {
    if (typeof quote === 'string') return;
    setPrompt(
      offerText(quote, {
        billing: monthly ? 'monthly' : undefined,
        channels: enabledChannels(wechat, stripe ?? quote.stripe),
      }),
    );
  }
  const [text, setText] = useState(samples[0]);
  const [result, setResult] = useState('');
  const [note, setNote] = useState('');
  const [choosing, choose] = useState(false);
  const [selected, select] = useState('');
  const task = useRef<Task | null>(null);
  const idem = useRef<Record<string, string>>({});
  const locked = useRef(false);
  const p = detail?.project;
  const id = p?.id;
  const monthly = p?.billing === 'monthly';
  const wechat = p?.channels?.includes('wechat');
  const stripe = p?.channels?.includes('stripe');
  const sub = detail?.balance.subscription;
  const inPeriod = sub?.status === 'active' || sub?.status === 'cancelled';
  const url = '/' + id;
  const pending = detail?.orders.find(
    (o) => o.id === selected && o.status === 'pending' && o.customerId === 'demo-buyer',
  );
  const config =
    key && typeof window !== 'undefined'
      ? 'ONEPAY_CLOUD_URL=' + window.location.origin + '\nONEPAY_CLOUD_KEY=' + key
      : '';
  async function work(fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setAlert('');
    try {
      await fn();
    } catch (error) {
      setAlert(
        error instanceof Error && 'status' in error
          ? error.message
          : '暂时无法连接云端。请检查登录状态或刷新订单后再试。',
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  function clear() {
    setKey('');
    setText(samples[0]);
    setResult('');
    setNote('');
    select('');
    choose(false);
    task.current = null;
    idem.current = {};
  }
  async function load(target?: string) {
    const { projects: list, plan: currentPlan } = await call<{ projects: Project[]; plan?: Plan }>('');
    const requested = shared && !loaded ? new URLSearchParams(location.search).get('project') : '';
    // Do not substitute a different project after signing into another merchant account.
    const current =
      target ?? (requested ? list.find((entry) => entry.id === requested)?.id : list[0]?.id);
    const view = current ? await call<Detail>('/' + current) : undefined;
    if (currentPlan) setPlan(currentPlan);
    setProjects(list);
    setDetail(view);
    const draft = shared && !loaded && !requested && takeOffer();
    if (draft) {
      setPrompt(draft);
      if (view) setName('');
    }
    if (shared && target && new URLSearchParams(location.search).has('project')) {
      history.replaceState(null, '', '/merchant?project=' + target);
    }
    setNew(!list.length || !!draft);
    setLoaded(true);
  }
  useEffect(() => {
    void work(() => load());
  }, []);
  useEffect(() => {
    if (!shared) return;
    // Recheck the session before showing a console restored from the back-forward cache.
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, [shared]);
  useEffect(() => {
    if (alert) document.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [alert]);
  useEffect(() => {
    if (!key) return;
    const hide = window.setTimeout(() => setKey(''), 60_000);
    return () => window.clearTimeout(hide);
  }, [key]);
  async function create() {
    const issued = await call<{ project: Project; apiKey: string }>('', { name, prompt });
    clear();
    setKey(issued.apiKey);
    await load(issued.project.id);
  }
  async function run(job: Task) {
    task.current = job;
    try {
      const done = await call<Detail & { result: string }>(url + '/run', job);
      setDetail(done);
      setResult(done.result);
      setText(samples[(samples.indexOf(job.text) + 1) % samples.length]);
      setNote('任务已完成，剩余 ' + done.balance.available + ' 次。');
      task.current = null;
      choose(false);
      select('');
    } catch (e) {
      if ((e as { status?: number }).status !== 402) throw e;
      if (monthly) {
        const latest = await call<Detail>(url);
        setDetail(latest);
        const status = latest.balance.subscription?.status;
        if (status === 'active' || status === 'cancelled') {
          setNote('本期次数已用完，请在到期后手动续订。');
          return;
        }
      }
      setNote('次数用完了。模拟购买后将继续这段文案。');
      choose(true);
    }
  }
  async function checkout(channel: string) {
    idem.current[channel] ??= uuid();
    const d = await call<Detail & { selectedId: string }>(url + '/checkout', {
      channel,
      requestId: idem.current[channel],
    });
    idem.current = {};
    setDetail(d);
    select(d.selectedId);
    choose(false);
  }
  async function toggleAutomatic() {
    const flow = detail?.settlement;
    if (!flow) return;
    const message = flow.automatic
      ? '关闭后，新交易需要手动生成对账单。已出账的批次保留。'
      : '之后每笔模拟收款或退款都会立即生成独立对账单，不会自动收取服务费。';
    if (!confirm(p?.name + ' · ' + message + '确认切换吗？')) return;
    setDetail(
      await call<Detail>(url + '/reconcile', {
        automatic: !flow.automatic,
        revision: flow.revision,
        confirm: true,
      }),
    );
  }
  async function requestFees(currency: Unit) {
    if (!detail?.settlement || !detail.fees.batchId) return;
    const { fees, settlement } = detail;
    const request = settlement.requests[currency];
    const amount = fees.buckets[currency].due;
    const label = request ? '撤回模拟结算申请' : '向平台提交模拟结算申请';
    if (
      !confirm(
        p?.name +
          ' · ' +
          currency +
          ' 服务费 ' +
          money(currency, amount) +
          '。确认' +
          label +
          '？不会扣款或转账。',
      )
    )
      return;
    setDetail(
      request
        ? await call<Detail>(url + '/withdraw', { currency, requestId: request.id, confirm: true })
        : await call<Detail>(url + '/request', {
            currency,
            amount,
            batchId: fees.batchId,
            revision: settlement.revision,
            confirm: true,
          }),
    );
  }
  async function collect(currency: Unit) {
    const fees = detail?.fees;
    if (!fees?.batchId) return;
    const amount = money(currency, fees.buckets[currency].due);
    if (
      !confirm(
        '将 ' +
          p?.name +
          ' 的 ' +
          currency +
          ' 服务费 ' +
          amount +
          ' 标记为模拟收讫？仅记录演示收据，不会扣款或转账。',
      )
    )
      return;
    setDetail(await call<Detail>(url + '/collect', { currency, batchId: fees.batchId, confirm: true }));
  }
  async function closeStatement(revision: string) {
    if (!confirm('将当前待对账的模拟交易存为固定批次。后续退款会在下一批冲销。确认生成吗？')) return;
    const d = await call<Detail>(url + '/close', { revision });
    setDetail(d);
  }
  async function decide(order: string, action: 'pay' | 'cancel' | 'refund') {
    const d = await call<Detail>(url + '/' + action, { id: order });
    setDetail(d);
    select('');
    choose(false);
    idem.current = {};
    const current = d.orders.find((o) => o.id === order);
    if (action === 'pay' && current?.status === 'paid') {
      if (task.current) await run(task.current);
      else setNote('模拟付款成功，剩余 ' + d.balance.available + ' 次。');
    } else {
      task.current = null;
      setNote(
        action === 'refund'
          ? '已收回本单未使用的次数。'
          : action === 'cancel'
            ? '已取消订单，未扣次。'
            : '订单状态已更新，请核对明细。',
      );
    }
  }
  return (
    <div className="screen">
      <header className={shared ? 'merchant-header' : undefined}>
        <div className="bar">
          <div className="brand">
            <img src="/favicon.svg" width="32" height="32" alt="" />
            OnePay <span>{shared ? '商户工作台' : '云端工作台'}</span>
          </div>
          {signOut ? (
            <nav aria-label="商户导航" className="actions">
              <a href="/">回首页</a>
              {email && <a href="/security">账号安全</a>}
              {email ? (
                <button
                  className="link"
                  disabled={busy}
                  onClick={() =>
                    work(async () => {
                      setKey('');
                      const r = await fetch('/account/logout', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: '{}',
                        redirect: 'error',
                      });
                      if (!r.ok) throw Error();
                      location.replace('/login');
                    })
                  }
                >
                  退出登录
                </button>
              ) : (
                <a href={signOut} target="_top" onClick={() => setKey('')}>
                  退出登录
                </a>
              )}
            </nav>
          ) : (
            <a href="https://github.com/EthanAlgoX/onepay" target="_blank" rel="noreferrer">
              GitHub
            </a>
          )}
        </div>
      </header>
      <main>
        <div className="kicker">
          <span className="dot" /> {shared ? '已登录 · 模拟交易 · 不会扣款' : '单人预演 · 不会扣款'}
        </div>
        {shared && (
          <div className="between op-account-row">
            <p className="op-identity">{email ? '邮箱账号 · ' + email : 'ChatGPT 账号'}</p>
            <div className="actions op-shortcuts">
              {loaded && (
                <span className="op-quota">
                  {plan.tier === 'pro' ? 'Pro' : 'Free'} · 项目 {projects.length} / {plan.limit}
                </span>
              )}
              <a href="/plans">开发者套餐</a>
              <a href="/analytics">经营分析</a>
              <a href="/referrals">邀请返佣</a>
            </div>
          </div>
        )}
        {shared && loaded && projects.length >= plan.limit && (
          <p className="op-recovery-reminder">
            已达到当前套餐的项目上限，已有项目可继续使用。
            <a href="/plans">{plan.tier === 'free' ? '查看升级方案' : '查看套餐'}</a>
          </p>
        )}
        {email && needsRecovery && !key && (
          <p className="op-recovery-reminder">
            还没有恢复码。<a href="/security">生成并保存恢复码</a>，忘记密码时可用它找回账号。
          </p>
        )}
        <div className="between head">
          <h1>{newProject ? '创建测试项目' : p?.name || '开发者控制台'}</h1>
          {loaded && projects.length > 0 && (
            <div className="actions">
              <select
                disabled={busy}
                aria-label="切换项目"
                value={id || ''}
                onChange={(e) => {
                  const target = e.target.value;
                  void work(async () => {
                    clear();
                    await load(target);
                  });
                }}
              >
                {!id && (
                  <option disabled value="">
                    请选择
                  </option>
                )}
                {projects.map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              <button
                disabled={busy}
                onClick={() => {
                  setNew(!newProject);
                  setName('');
                  setAlert('');
                  clear();
                }}
              >
                {newProject ? '返回项目' : '新建项目'}
              </button>
            </div>
          )}
        </div>
        {alert && (
          <div role="alert" tabIndex={-1} className="alert" ref={alertRef}>
            {alert}{' '}
            <button disabled={busy} onClick={() => work(() => load(id))}>
              刷新
            </button>
          </div>
        )}
        {!loaded && !alert && <p>正在读取云端项目…</p>}
        {loaded && !newProject && !p && projects.length > 0 && (
          <p role="alert" className="alert">
            该项目不可用，请从列表选择自己的项目。
          </p>
        )}
        {key && (
          <aside className="card secure">
            <h2>保存项目密钥</h2>
            <p>密钥只在本次生成时显示，60 秒后自动隐藏。仅放在服务端，请勿发送给他人。</p>
            <details>
              <summary>显示项目配置</summary>
              <pre>{config}</pre>
            </details>
            <div className="actions">
              <button
                onClick={() =>
                  work(async () => {
                    await navigator.clipboard.writeText(config);
                    setNote('配置已复制。');
                  })
                }
              >
                复制配置
              </button>
              <button onClick={() => setKey('')}>已保存，隐藏密钥</button>
            </div>
            <p className="sub">
              {shared
                ? '公网 API 使用项目密钥验证请求。浏览器内体验无需配置，请勿将密钥写入前端代码。'
                : '私有站点的外部 API 请求还需独立的站点访问凭据。仅在本页面体验无需配置。'}
            </p>
          </aside>
        )}
        {newProject ? (
          <div className="grid create">
            <form
              className="card stack"
              onSubmit={(e) => {
                e.preventDefault();
                void work(create);
              }}
            >
              <h2>一句话配置收费</h2>
              <label>
                项目名
                <input
                  placeholder="例如 CopyLab"
                  required
                  value={name}
                  maxLength={60}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                收费指令
                <textarea
                  required
                  value={prompt}
                  maxLength={1000}
                  rows={4}
                  onChange={(e) => setPrompt(e.target.value)}
                />
              </label>
              {typeof quote === 'string' ? (
                <div className="between">
                  <p role="status" className="sub">
                    {quote}
                  </p>
                  <button
                    className="link"
                    type="button"
                    disabled={busy}
                    onClick={() => setPrompt(offer)}
                  >
                    使用示例报价
                  </button>
                </div>
              ) : (
                <div className="op-quote">
                  <div className="op-examples actions" role="group" aria-label="计费周期与渠道">
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={!quote.monthly}
                      onClick={() => configure(false, quote.wechat)}
                    >
                      次数包
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={quote.monthly}
                      onClick={() => configure(true, quote.wechat)}
                    >
                      月订阅
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={quote.wechat}
                      onClick={() => configure(quote.monthly, !quote.wechat)}
                    >
                      {quote.wechat ? '移除微信支付' : '加微信支付'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={quote.stripe}
                      onClick={() => configure(quote.monthly, quote.wechat, !quote.stripe)}
                    >
                      {quote.stripe ? '移除 Stripe' : '加 Stripe'}
                    </button>
                  </div>
                  <div role="status" aria-label="项目报价">
                    <strong>
                      终身免费 {quote.free} 次 · {quote.monthly ? '每月' : '每包'} {quote.pack} 次
                    </strong>
                    <div className="between">
                      <span>支付宝{quote.wechat && ' / 微信支付'}</span>
                      <b>{money('CNY', quote.cny)}</b>
                    </div>
                    <div className="between">
                      <span>Creem{quote.stripe && ' / Stripe'}</span>
                      <b>{money('USD', quote.usd)}</b>
                    </div>
                  </div>
                  <p className="sub">切换选项会按当前价格和次数重写上方指令。所有渠道仅供模拟。</p>
                </div>
              )}
              <button
                className="primary"
                disabled={busy || typeof quote === 'string' || projects.length >= plan.limit}
              >
                创建项目
              </button>
            </form>
            {shared ? (
              <Templates busy={busy} apply={setPrompt} />
            ) : (
              <section className="card stack guide">
                <h2>从试用到付费</h2>

                <p>写明每人终身免费次数、每包或每月用量，以及人民币和美元价格。</p>
                <p>
                  支付宝和微信支付共用人民币价格，Creem 和 Stripe
                  使用美元。所有渠道均为模拟支付。月订阅自付款起有效一个月，用量不结转，到期后手动续订。
                </p>
                <p>
                  当前账号最多创建 {plan.limit} 个测试项目。项目和订单会保存在云端，刷新页面会清空文案。
                </p>
              </section>
            )}
          </div>
        ) : (
          detail &&
          p && (
            <>
              <div className="between description">
                <p>
                  免费 {p.offer.free} 次 · {monthly ? '每月' : '每包'} {p.offer.pack} 次 · 支付宝
                  {wechat ? ' / 微信支付' : ''} {money('CNY', p.offer.cny)} · Creem
                  {stripe ? ' / Stripe' : ''} {money('USD', p.offer.usd)}
                </p>
                <button className="link" disabled={busy} onClick={() => work(() => load(id))}>
                  刷新订单
                </button>
              </div>
              {shared && (
                <MerchantSetup
                  key={p.id}
                  project={p}
                  busy={busy}
                  hasSale={!!(detail.statement.revision || detail.fees.batchCount)}
                  orders={detail.orders}
                  available={detail.balance.available}
                  checkoutBusy={choosing || !!pending}
                  onFirstOrder={(channel, requestId) =>
                    void work(async () => {
                      setDetail(await call<Detail>(url + '/checkout', { channel, requestId }));
                    })
                  }
                  onFirstDecision={(orderId, action) => void work(() => decide(orderId, action))}
                />
              )}
              {shared && (
                <PaymentEnvironment
                  key={'env-' + p.id}
                  id={p.id}
                  channels={(Object.keys(channels) as (keyof typeof channels)[]).filter((c) =>
                    (p.channels ?? ['alipay', 'creem']).includes(c),
                  )}
                  refreshKey={[
                    applicationChange,
                    p.enabled,
                    detail.statement.revision,
                    detail.fees.batchCount,
                    detail.settlement?.automatic,
                  ].join(':')}
                />
              )}
              {shared && (
                <Enrollment
                  key={'enrollment-' + p.id}
                  id={p.id}
                  onChange={() => setApplicationChange((x) => x + 1)}
                />
              )}
              <AgentCard key={'agent-' + p.id} plan={p} busy={busy} project={shared ? id : undefined} />
              {p.blocked && <p className="alert">平台已暂停此项目。新订单和扣次已停用。</p>}
              {shared && !monthly && (
                <StoreCard key={'store-' + p.id} id={p.id} usd={p.offer.usd} enabled={p.enabled} />
              )}
              {shared && (
                <PaymentLinks key={'links-' + p.id} id={p.id} busy={busy} enabled={p.enabled} />
              )}
              {shared && <CheckoutBrand key={'brand-' + p.id} project={p} busy={busy} />}
              {shared && monthly && (
                <Subscriptions
                  key={'subs-' + p.id}
                  id={p.id}
                  busy={busy}
                  onRefresh={() => void work(() => load(id))}
                />
              )}
              {shared && <Diagnostics key={'diag-' + p.id} id={p.id} busy={busy} />}
              {shared && <Notifications key={'notices-' + p.id} id={p.id} busy={busy} />}
              {shared && <Webhooks key={'hooks-' + p.id} id={p.id} busy={busy} />}
              {shared && <PublicSdkGuide />}
              <Guide detail={detail} shared={shared} />
              <div className="grid">
                <section className="card stack editor" id="demo">
                  <div className="between">
                    <h2>CopyLab 文案精简</h2>
                    <strong className="pill">剩余 {detail.balance.available} 次</strong>
                  </div>
                  <p className="sub">
                    测试用户 demo-buyer · 试用 {detail.balance.free} 次 · 已购{' '}
                    {detail.balance.alipay +
                      detail.balance.creem +
                      (detail.balance.wechat ?? 0) +
                      (detail.balance.stripe ?? 0)}{' '}
                    次
                  </p>
                  {monthly && (
                    <div className="op-period">
                      <div className="between">
                        <strong>月订阅 · 每月 {p.offer.pack} 次</strong>
                        <span>
                          {sub?.status === 'cancelled'
                            ? '已取消 · 到期失效'
                            : sub?.status === 'active'
                              ? '本期有效'
                              : sub?.status === 'expired'
                                ? '已到期'
                                : '尚未开通'}
                        </span>
                      </div>
                      <p>
                        {inPeriod && sub.periodEnd
                          ? '有效至 ' +
                            new Date(sub.periodEnd).toLocaleString('zh-CN') +
                            '（本地时间）。'
                          : '自付款起有效一个月。'}
                        到期不自动扣款，未使用次数不结转。
                      </p>
                      {sub?.status === 'active' && (
                        <button
                          disabled={busy}
                          type="button"
                          onClick={() => {
                            if (confirm('确认期末取消？本期剩余次数仍可使用到期末。'))
                              void work(async () => {
                                setDetail(
                                  await call<Detail>(url + '/end-subscription', {
                                    orderId: sub.orderId,
                                  }),
                                );
                                setNote('已取消订阅，本期权益保留至到期。');
                              });
                          }}
                        >
                          期末取消订阅
                        </button>
                      )}
                    </div>
                  )}
                  {!p.enabled && <p className="alert">项目已暂停，请先恢复项目。</p>}
                  {!choosing && !pending ? (
                    <>
                      <label>
                        原文
                        <textarea
                          rows={3}
                          maxLength={1000}
                          disabled={busy}
                          value={text}
                          onChange={(e) => setText(e.target.value)}
                        />
                      </label>
                      <div className="actions">
                        <button
                          className="primary"
                          disabled={!text.trim() || busy || !p.enabled}
                          onClick={() =>
                            work(() =>
                              run(task.current?.text === text ? task.current : { taskId: uuid(), text }),
                            )
                          }
                        >
                          精简文案
                        </button>
                        <button
                          disabled={!p.enabled || busy || inPeriod}
                          onClick={() => {
                            setNote('');
                            task.current = null;
                            choose(true);
                          }}
                        >
                          {monthly
                            ? inPeriod
                              ? '本期已订阅'
                              : sub?.status === 'expired'
                                ? '手动续订'
                                : '开通月订阅'
                            : '购买次数包'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="stack payment">
                      {pending ? (
                        <>
                          <h3>确认模拟订单</h3>
                          <p>
                            {channels[pending.channel]} · {money(pending.currency, pending.amount)} ·{' '}
                            {p.offer.pack} 次
                          </p>
                          <div className="actions">
                            <button
                              disabled={busy || !p.enabled}
                              className="primary"
                              onClick={() => work(() => decide(pending.id, 'pay'))}
                            >
                              确认模拟支付
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => work(() => decide(pending.id, 'cancel'))}
                            >
                              取消订单
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <h3>
                            选择模拟渠道 · {monthly ? '每月' : ''}
                            {p.offer.pack} 次
                          </h3>
                          <button
                            disabled={busy || !p.enabled}
                            onClick={() => work(() => checkout('alipay'))}
                          >
                            支付宝　{money('CNY', p.offer.cny)}
                          </button>
                          {wechat && (
                            <button
                              disabled={busy || !p.enabled}
                              onClick={() => work(() => checkout('wechat'))}
                            >
                              微信支付　{money('CNY', p.offer.cny)}
                            </button>
                          )}
                          <button
                            disabled={busy || !p.enabled}
                            onClick={() => work(() => checkout('creem'))}
                          >
                            Creem　{money('USD', p.offer.usd)}
                          </button>
                          {stripe && (
                            <button
                              disabled={busy || !p.enabled}
                              onClick={() => work(() => checkout('stripe'))}
                            >
                              Stripe　{money('USD', p.offer.usd)}
                            </button>
                          )}
                          <button
                            className="link"
                            disabled={busy}
                            onClick={() => {
                              task.current = null;
                              choose(false);
                              setNote('');
                              idem.current = {};
                            }}
                          >
                            返回
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {note && (
                    <p role="status" className="note">
                      {note}
                    </p>
                  )}
                  {result && (
                    <div className="output">
                      <h3>精简结果</h3>
                      <p>{result}</p>
                    </div>
                  )}
                </section>
                <section className="stats" aria-label="经营概览">
                  <div className="between overview">
                    <h2>经营概览</h2>
                    <a href="#fees">服务费账单 ↓</a>
                  </div>
                  {(['CNY', 'USD'] as const).map((unit) => {
                    const total = detail.totals[unit];
                    const bill = detail.fees.buckets[unit];
                    return (
                      <article key={unit} className="card">
                        <div className="between">
                          <h3>
                            {unit === 'CNY'
                              ? wechat
                                ? '支付宝 / 微信支付'
                                : '支付宝'
                              : stripe
                                ? 'Creem / Stripe'
                                : 'Creem'}{' '}
                            · {unit}
                          </h3>
                          <span className="sub">已支付 {total.count} 笔</span>
                        </div>
                        <b className="sum">{money(unit, total.amount)}</b>
                        <p className="sub">
                          服务费试算 {money(unit, total.fee)}　预计净额 {money(unit, total.net)}
                        </p>
                        <p className="sub billed">
                          {bill.credit
                            ? '可抵扣 ' + money(unit, bill.credit)
                            : '已出账应收 ' + money(unit, bill.due)}
                        </p>
                      </article>
                    );
                  })}
                </section>
              </div>
              {shared && (
                <Refunds
                  key={'refunds-' + p.id}
                  id={p.id}
                  busy={busy}
                  onRefresh={() => void work(() => load(id))}
                />
              )}
              <section className="card orders">
                <div className="between">
                  <h2>订单明细</h2>
                  <span className="sub">最近 50 笔</span>
                </div>
                <p className="sub">
                  新订单按 {percent(p.feeBps)} 试算服务费。已创建的订单保留下单时的费率。
                  {p.feePlan && (
                    <>
                      <br />
                      阶梯费率 · 本月已付未退款 {p.feePlan.count} 笔 · 基础 {percent(p.feePlan.base)}
                      {p.feePlan.steps.map((step) => (
                        <span key={step.after}>
                          {' '}
                          · 满 {step.after} 笔后 {percent(step.bps)}
                        </span>
                      ))}
                      。按 UTC 下单月份统计，刷新订单可更新。
                    </>
                  )}
                </p>
                {detail.orders.length === 0 && (
                  <p>尚无订单。先体验一次文案精简，或直接购买模拟次数包。</p>
                )}
                {detail.orders.map((o) => (
                  <article className="row" key={o.id}>
                    <div>
                      <b>
                        {channels[o.channel]} · {money(o.currency, o.amount)}
                      </b>{' '}
                      <small>{labels[o.status]}</small>
                      <p className="sub">
                        {o.linkId ? '支付链接 · ' + o.linkId.slice(-6) : o.customerId} ·{' '}
                        {!!o.discount && <>已优惠 {money(o.currency, o.discount)} · </>}
                        {new Date(o.createdAt).toISOString().slice(0, 16).replace('T', ' ')} UTC
                      </p>
                      <details>
                        <summary>订单编号</summary>
                        <p>
                          下单费率 {percent(o.feeBps)} · 服务费 {money(o.currency, o.fee)}
                        </p>
                        <code>{o.id}</code>
                      </details>
                    </div>
                    <div className="actions">
                      <span>余 {o.remaining} 次</span>
                      {o.status === 'paid' && (
                        <button
                          disabled={busy}
                          onClick={() => {
                            if (confirm('模拟退款将收回本单剩余的 ' + o.remaining + ' 次，确定继续吗？'))
                              void work(() => decide(o.id, 'refund'));
                          }}
                        >
                          模拟退款
                        </button>
                      )}
                      {o.status === 'pending' && o.customerId === 'demo-buyer' && (
                        <button
                          disabled={busy}
                          onClick={() => {
                            select(o.id);
                            choose(false);
                            setNote('');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        >
                          查看待付订单
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </section>
              <section className="card stack orders statement" id="statements" aria-label="模拟对账">
                <div className="between">
                  <h2>模拟对账</h2>
                  {!detail.settlement?.automatic && (
                    <button
                      className="primary"
                      disabled={!detail.statement.revision || busy}
                      onClick={() => {
                        const rev = detail.statement.revision;
                        if (rev) void work(() => closeStatement(rev));
                      }}
                    >
                      生成对账单
                    </button>
                  )}
                </div>
                {detail.settlement ? (
                  <div className="between reconcile-setting">
                    <div>
                      <strong role="status">
                        {detail.settlement.automatic ? '自动对账已开启' : '手动对账'}
                      </strong>
                      <p className="sub">
                        {detail.statement.revision
                          ? '请先为待对账的交易生成对账单，之后可开启自动对账。'
                          : detail.settlement.automatic
                            ? '每笔模拟付款、退款均单独出账。服务费需另行确认。'
                            : '开启后，每笔模拟付款或退款自动生成一批，不会自动收款。'}
                      </p>
                    </div>
                    <button
                      disabled={busy || !!detail.statement.revision}
                      onClick={() => work(toggleAutomatic)}
                    >
                      {detail.settlement.automatic ? '关闭自动对账' : '开启自动对账'}
                    </button>
                  </div>
                ) : (
                  <p className="sub">收入和退款分币种核算。已出账的退款计入下一批，不会实际转账。</p>
                )}
                {detail.statement.revision ? (
                  <Figures totals={detail.statement.pending} />
                ) : (
                  <p role="status">当前没有待对账的交易。</p>
                )}
                {detail.statement.batches.length > 0 && (
                  <div className="history">
                    <h3>最近对账单</h3>
                    {detail.statement.batches.map((b) => (
                      <div key={b.id} className="receipt">
                        <div className="between">
                          <span>{b.createdAt.slice(0, 19).replace('T', ' ')} UTC</span>
                          <a href={'/console/projects' + url + '/settlements/' + b.id + '.csv'} download>
                            下载明细 CSV
                          </a>
                        </div>
                        <Figures totals={b.totals} />
                        <details>
                          <summary>批次编号</summary>
                          <code>{b.id}</code>
                        </details>
                      </div>
                    ))}
                  </div>
                )}
              </section>
              {shared && (
                <Reconciliation
                  key={'recon-' + p.id}
                  id={p.id}
                  refreshKey={detail.statement.revision + '-' + detail.fees.batchCount}
                />
              )}
              <FeeBill
                fees={detail.fees}
                pending={!!detail.statement.revision}
                busy={busy}
                settlement={shared ? detail.settlement : undefined}
                onRequest={(unit) => void work(() => requestFees(unit))}
                onRefresh={() => void work(() => load(id))}
                onCollect={shared ? undefined : (unit) => void work(() => collect(unit))}
              />
              <details className="card manage">
                <summary>项目设置与 API 密钥</summary>
                <p>
                  项目编号 <code>{p.id}</code>
                </p>
                <div className="actions">
                  <button
                    disabled={busy || p.blocked}
                    onClick={() =>
                      work(async () => {
                        setDetail(await call<Detail>(url + '/status', { enabled: !p.enabled }));
                        setNote('项目状态已更新。');
                      })
                    }
                  >
                    {p.enabled ? '暂停项目' : '恢复项目'}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (confirm('旧密钥将立即失效。确定轮换项目密钥？'))
                        void work(async () => {
                          const info = await call<{ apiKey: string }>(url + '/rotate', {});
                          setKey(info.apiKey);
                          window.scrollTo({ top: 0 });
                        });
                    }}
                  >
                    轮换项目密钥
                  </button>
                </div>
              </details>
            </>
          )
        )}
        <footer>
          <p>云端测试账本 · 服务费按下单时的费率试算 · 不产生真实交易</p>
          <a
            href="https://github.com/EthanAlgoX/onepay/blob/main/docs/cloud.md"
            target="_blank"
            rel="noreferrer"
          >
            开发者文档
          </a>
        </footer>
      </main>
    </div>
  );
}
