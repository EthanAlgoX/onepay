'use client';
import { useEffect, useState, type FormEvent } from 'react';
const labels = {
  pending: '待运营审核',
  approved: '已通过',
  rejected: '已拒绝',
  suspended: '绑定已暂停',
};
type Store = {
  id: string;
  source: 'demo' | 'creem';
  status: keyof typeof labels;
  storeLabel: string;
  productLabel: string;
  amount: number;
  updated: number;
};
export default function StoreCard({ id, usd, enabled }: { id: string; usd: number; enabled: boolean }) {
  const [store, setStore] = useState<Store | null>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(false);
  const path = '/console/projects/' + id + '/store';
  async function submit(value?: Record<string, unknown>, suffix = '', signal?: AbortSignal) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(path + suffix, {
        method: value ? 'POST' : 'GET',
        headers: value ? { 'Content-Type': 'application/json' } : {},
        redirect: 'error',
        cache: 'no-store',
        body: value ? JSON.stringify(value) : undefined,
        signal,
      });
      const result = (await response.json()) as {
        data: { store: Store | null };
        error?: { message: string };
      };
      if (!response.ok) {
        setError(result.error?.message || '请求未完成。');
        return;
      }
      setStore(result.data.store);
      if (value) setTest(false);
    } catch {
      if (!signal?.aborted) setError('连接失败，请刷新绑定状态。');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const ctrl = new AbortController();
    void submit(undefined, '', ctrl.signal);
    return () => ctrl.abort();
  }, [id]);
  function bind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    event.currentTarget.reset();
    void submit({
      source: 'creem',
      productId: String(fields.get('productId')).trim(),
      apiKey: String(fields.get('apiKey')).trim(),
    });
  }
  const price = '$' + (usd / 100).toFixed(2);
  return (
    <details className="card op-store" id="creem-store">
      <summary>
        绑定 Creem 测试店铺{' '}
        <span>{store ? labels[store.status] : store === null ? '未绑定' : '查看状态'}</span>
      </summary>
      <div className="stack">
        <p>核验一次性商品 {price} USD。审核通过后仍然使用模拟收银台，不创建真实支付。</p>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        {store && (
          <section className="op-bound">
            <strong>
              {store.source === 'demo' ? '示例申请 · 未连接 Creem' : 'Creem 测试环境'} ·{' '}
              {labels[store.status]}
            </strong>
            <p>
              {store.storeLabel}　{store.productLabel}　{price}
            </p>
            <p className="sub">更新于 {new Date(store.updated).toLocaleString('zh-CN')}</p>
            <button
              disabled={busy}
              onClick={() => {
                if (confirm('确认解除此项目的店铺绑定？仅移除绑定记录，模拟账单将保留。'))
                  void submit({ id: store.id }, '/remove');
              }}
            >
              解除绑定
            </button>
          </section>
        )}
        {(store === null || store?.status === 'rejected') && (
          <>
            <div className="actions">
              <button className="primary" disabled={!enabled || busy} onClick={() => setTest(!test)}>
                {test ? '收起表单' : '绑定我的测试店铺'}
              </button>
              <button
                disabled={!enabled || busy}
                onClick={() => {
                  if (confirm('提交虚构店铺和商品供运营审核？不会访问 Creem。'))
                    void submit({ source: 'demo' });
                }}
              >
                提交示例申请
              </button>
            </div>
            {test && (
              <form method="post" action={path} className="stack" autoComplete="off" onSubmit={bind}>
                <label>
                  测试商品编号
                  <input
                    name="productId"
                    autoComplete="off"
                    required
                    maxLength={125}
                    placeholder="prod_…"
                    pattern="prod_[A-Za-z0-9_\-]+"
                  />
                </label>
                <label>
                  Creem 测试 API 密钥
                  <input
                    name="apiKey"
                    type="password"
                    autoComplete="off"
                    required
                    maxLength={511}
                    placeholder="creem_test_…"
                    pattern="creem_test_[A-Za-z0-9_\-]+"
                  />
                </label>
                <p className="sub">
                  仅使用测试密钥读取商品与统计摘要中的店铺标识。平台不保存密钥或统计数据，只保留绑定所需的摘要和脱敏信息。请勿填写正式密钥。
                </p>
                <button disabled={busy || !enabled} className="primary">
                  {busy ? '正在核验…' : '核验并提交审核'}
                </button>
              </form>
            )}
          </>
        )}
        <button className="link" disabled={busy} onClick={() => void submit()}>
          刷新绑定状态
        </button>
      </div>
    </details>
  );
}
