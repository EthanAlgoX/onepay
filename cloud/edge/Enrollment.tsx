'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

const statuses = {
  none: '未提交',
  pending: '待审核',
  approved: '已通过',
  rejected: '已退回',
  withdrawn: '已撤回',
};
const categories = {
  ai: 'AI 应用',
  tools: '开发工具',
  content: '数字内容',
  games: '游戏',
  other: '其他服务',
};
const reasons = {
  category: '请重新选择与商品相符的业务类目',
  product: '请写明商品名称与服务内容',
  delivery: '请在商品名称中注明模拟交付的内容',
  refund: '请核对退款流程并重新确认承诺',
};

export type EnrollmentStatus = keyof typeof statuses;
type Application = {
  id: string;
  category: keyof typeof categories;
  product: string;
  delivery: true;
  refund: true;
  status: Exclude<EnrollmentStatus, 'none'>;
  submittedAt: number;
  updatedAt: number;
  reason?: keyof typeof reasons;
};
type Snapshot = {
  status: EnrollmentStatus;
  revision: number;
  enabled: boolean;
  current: Application | null;
  history: Application[];
};
type Decision = 'withdraw' | 'approve' | 'reject';
const labels = { withdraw: '撤回申请', approve: '通过申请', reject: '退回修改' };
const time = (at: number) => new Date(at).toLocaleString('zh-CN', { hour12: false });

function validApplication(entry: Application) {
  return (
    entry &&
    /^enr_[0-9a-f]{32}$/.test(entry.id) &&
    Object.hasOwn(categories, entry.category) &&
    Object.hasOwn(statuses, entry.status) &&
    typeof entry.product === 'string' &&
    entry.delivery === true &&
    entry.refund === true &&
    Number.isSafeInteger(entry.submittedAt) &&
    Number.isSafeInteger(entry.updatedAt) &&
    (entry.status !== 'rejected' || (entry.reason && Object.hasOwn(reasons, entry.reason)))
  );
}

function ApplicationCard({ entry }: { entry: Application }) {
  return (
    <article className="enrollment-entry">
      <div className="between">
        <strong>{entry.product}</strong>
        <span data-state={entry.status}>{statuses[entry.status]}</span>
      </div>
      <p>{categories[entry.category]} · 已确认测试交付与模拟退款</p>
      <p className="sub">
        提交于 {time(entry.submittedAt)}
        {entry.status !== 'pending' && (
          <>
            {' '}
            · {entry.status === 'withdrawn' ? '撤回' : '审核'}于 {time(entry.updatedAt)}
          </>
        )}
      </p>
      {entry.reason && <p className="enrollment-reason">退回原因 · {reasons[entry.reason]}</p>}
    </article>
  );
}

export default function Enrollment({
  id,
  operator = false,
  onChange,
}: {
  id: string;
  operator?: boolean;
  onChange?: (status: EnrollmentStatus) => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [decision, setDecision] = useState<Decision>();
  const panel = useRef<HTMLDetailsElement | null>(null);
  const active = useRef<AbortController | null>(null);
  const prior = useRef<number | null>(null);
  const onUpdate = useRef(onChange);
  useEffect(() => {
    onUpdate.current = onChange;
  }, [onChange]);
  const endpoint = (operator ? '/ops-api' : '/console') + '/projects/' + id + '/enrollment';
  const request = useCallback(
    async (change?: Record<string, unknown>) => {
      if (active.current) return;
      const ctrl = new AbortController();
      active.current = ctrl;
      const timer = window.setTimeout(() => ctrl.abort(), 20000);
      setBusy(true);
      setError('');
      try {
        const response = await fetch(endpoint, {
          signal: ctrl.signal,
          redirect: 'error',
          credentials: 'same-origin',
          cache: 'no-store',
          ...(change && {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(change),
          }),
        });
        if (ctrl !== active.current) return;
        if ([401, 404].includes(response.status)) setSnapshot(undefined);
        const result = (await response.json()) as { data?: Snapshot; error?: { message: string } };
        if (ctrl !== active.current) return;
        if (!response.ok) {
          setError(result.error?.message || '无法读取入驻申请。');
          setLocked(response.status !== 400);
          setDecision(undefined);
          return;
        }
        const data = result.data;
        if (
          !data ||
          !Number.isSafeInteger(data.revision) ||
          data.revision < 0 ||
          typeof data.enabled !== 'boolean' ||
          !Array.isArray(data.history) ||
          !data.history.every(validApplication) ||
          (data.current === null
            ? data.status !== 'none'
            : !validApplication(data.current) || data.current.status !== data.status)
        )
          throw new Error();
        setSnapshot(data);
        setDecision(undefined);
        setLocked(false);
        if (change || (prior.current !== null && prior.current !== data.revision))
          onUpdate.current?.(data.status);
        prior.current = data.revision;
      } catch {
        if (ctrl !== active.current) return;
        setError(
          change ? '操作结果未确认，请刷新入驻状态后核对。' : '暂时无法读取申请，请刷新入驻状态。',
        );
        setLocked(true);
        setDecision(undefined);
      } finally {
        window.clearTimeout(timer);
        if (ctrl === active.current) {
          active.current = null;
          setBusy(false);
        }
      }
    },
    [endpoint],
  );
  useEffect(() => {
    prior.current = null;
    setSnapshot(undefined);
    setDecision(undefined);
    void request();
    const reveal = () => {
      if (location.hash === '#enrollment' && panel.current) {
        panel.current.open = true;
        panel.current.scrollIntoView({ block: 'start' });
      }
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => {
      window.removeEventListener('hashchange', reveal);
      active.current?.abort();
      active.current = null;
    };
  }, [request]);
  const current = snapshot?.current;
  const disabled = busy || locked;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!snapshot || disabled) return;
    const form = new FormData(event.currentTarget);
    if (decision && current) {
      void request({
        action: decision,
        revision: snapshot.revision,
        id: current.id,
        confirm: true,
        ...(decision === 'reject' && { reason: form.get('reason') }),
      });
    } else if (!operator) {
      void request({
        action: 'submit',
        revision: snapshot.revision,
        category: form.get('category'),
        product: form.get('product'),
        delivery: form.has('delivery'),
        refund: form.has('refund'),
      });
    }
  }
  return (
    <details className="card op-enrollment" id="enrollment" ref={panel}>
      <summary>
        {operator ? '商户入驻审核' : '商户入驻申请'}{' '}
        <span data-state={snapshot?.status}>{snapshot ? statuses[snapshot.status] : '查看状态'}</span>
      </summary>
      <div className="stack" aria-busy={busy}>
        <div className="between">
          <p className="sub">仅供公测演练。审核不会开启真实支付，也不影响已有模拟交易。</p>
          <button type="button" className="link" disabled={busy} onClick={() => void request()}>
            刷新入驻状态
          </button>
        </div>
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
        {snapshot && (
          <>
            {current && <ApplicationCard entry={current} />}
            {operator && !current && <p>此项目尚未提交入驻申请。</p>}
            {!snapshot.enabled && <p className="sub">项目已暂停。暂停期间可查看、退回或撤回申请。</p>}
            {!operator && ['none', 'rejected', 'withdrawn'].includes(snapshot.status) && (
              <form key={snapshot.revision} className="stack" autoComplete="off" onSubmit={submit}>
                <div className="enrollment-fields">
                  <label>
                    业务类目
                    <select
                      name="category"
                      required
                      defaultValue={current?.category ?? ''}
                      disabled={disabled}
                    >
                      <option value="" disabled>
                        选择类目
                      </option>
                      {Object.entries(categories).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    示例商品或服务
                    <input
                      name="product"
                      required
                      minLength={2}
                      maxLength={40}
                      disabled={disabled}
                      defaultValue={current?.product ?? ''}
                      placeholder="例如 文案精简 20 次包"
                    />
                  </label>
                </div>
                <p className="sub">请使用虚构名称，勿填个人资料、联系方式、支付信息或密钥。</p>
                <label className="enrollment-check">
                  <input type="checkbox" required name="delivery" disabled={disabled} />
                  我只交付测试权益，不发放真实商品或服务。
                </label>
                <label className="enrollment-check">
                  <input type="checkbox" required name="refund" disabled={disabled} />
                  我会处理模拟退款，核对收回的剩余权益。
                </label>
                <div className="actions">
                  <button className="primary" disabled={disabled || !snapshot.enabled}>
                    {current ? '重新提交申请' : '提交入驻申请'}
                  </button>
                </div>
              </form>
            )}
            {current &&
              snapshot.status === 'pending' &&
              (decision ? (
                <form className="stack enrollment-confirm" onSubmit={submit}>
                  <strong>
                    确认{labels[decision]}「{current.product}」？
                  </strong>
                  {decision === 'reject' ? (
                    <label>
                      退回原因
                      <select name="reason" defaultValue="" required disabled={disabled}>
                        <option value="" disabled>
                          请选择修改建议
                        </option>
                        {Object.entries(reasons).map(([key, reason]) => (
                          <option key={key} value={key}>
                            {reason}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <p className="sub">
                      {decision === 'approve'
                        ? '本次申请会标记为已通过。审批只用于模拟入驻。'
                        : '撤回后可修改内容，再次提交审核。'}
                    </p>
                  )}
                  <div className="actions">
                    <button type="button" disabled={busy} onClick={() => setDecision(undefined)}>
                      取消
                    </button>
                    <button className="primary" disabled={disabled}>
                      确认{labels[decision]}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="actions">
                  {operator ? (
                    <>
                      <button type="button" disabled={disabled} onClick={() => setDecision('reject')}>
                        退回修改
                      </button>
                      <button
                        className="primary"
                        type="button"
                        disabled={disabled || !snapshot.enabled}
                        onClick={() => setDecision('approve')}
                      >
                        通过申请
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="sub">等待独立运营员审核。</span>
                      <button type="button" disabled={disabled} onClick={() => setDecision('withdraw')}>
                        撤回申请
                      </button>
                    </>
                  )}
                </div>
              ))}
            {snapshot.history.length > 0 && (
              <details className="enrollment-history">
                <summary>历史申请 · 最近 {snapshot.history.length} 次</summary>
                {snapshot.history.map((entry) => (
                  <ApplicationCard key={entry.id} entry={entry} />
                ))}
              </details>
            )}
          </>
        )}
      </div>
    </details>
  );
}
