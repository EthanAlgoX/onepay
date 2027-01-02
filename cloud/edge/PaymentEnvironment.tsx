'use client';
import { useEffect, useState } from 'react';
import PaymentLab from './PaymentLab';
import type { channelLabels } from './pricing.mjs';

const reviews = {
  none: '未提交',
  pending: '待审核',
  approved: '已通过',
  withdrawn: '已撤回',
  rejected: '已退回',
};
type Report = {
  environment: 'test';
  livePayments: false;
  checkout: 'mock';
  keyPrefix: 'op_test_';
  enabled: boolean;
  enrollment: keyof typeof reviews;
  webhooks: boolean;
  automatic: boolean;
  unposted: boolean;
  prepaid: boolean;
};
function valid(r: Report) {
  return (
    r?.environment === 'test' &&
    r.livePayments === false &&
    r.checkout === 'mock' &&
    r.keyPrefix === 'op_test_' &&
    Object.hasOwn(reviews, r.enrollment) &&
    [r.enabled, r.webhooks, r.automatic, r.unposted, r.prepaid].every((v) => typeof v === 'boolean')
  );
}

function openPanel(id: string) {
  const panel = document.getElementById(id);
  if (!panel) return;
  if (panel instanceof HTMLDetailsElement) panel.open = true;
  if (window.location.hash !== '#' + id) window.location.hash = id;
  else panel.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
  panel.scrollIntoView({ block: 'start' });
  panel.querySelector('summary')?.focus({ preventScroll: true });
}

export default function PaymentEnvironment({
  id,
  refreshKey,
  channels,
}: {
  id: string;
  refreshKey: string;
  channels: (keyof typeof channelLabels)[];
}) {
  const [report, setReport] = useState<Report>();
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (location.hash === '#environment') {
      setOpen(true);
      document.getElementById('environment')?.scrollIntoView();
    }
  }, [id]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let current = true;
    setError(false);
    setReport(undefined);
    const timer = setTimeout(() => controller.abort(), 15000);
    async function load() {
      const res = await fetch('/console/projects/' + id + '/environment', {
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
        headers: { 'X-OnePay-Environment': 'test' },
        signal: controller.signal,
      });
      if (!res.ok || res.headers.get('X-OnePay-Environment') !== 'test') throw Error();
      const { data } = (await res.json()) as { data: Report };
      if (!valid(data)) throw Error();
      if (current) setReport(data);
    }
    void load()
      .catch(() => {
        if (current) setError(true);
      })
      .finally(() => clearTimeout(timer));
    return () => {
      current = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, open, retry, refreshKey]);
  return (
    <section className="card op-environment" id="environment" aria-label="项目支付环境">
      <div className="between">
        <button
          type="button"
          className="env-toggle"
          aria-expanded={open}
          aria-controls="env-report"
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden="true" className="env-dot" />
          支付环境 <strong>仅限模拟</strong>
          <span aria-hidden="true">{open ? '−' : '+'}</span>
        </button>
        <div className="actions">
          <button onClick={() => openPanel('enrollment')}>查看入驻</button>
          <button onClick={() => openPanel('refunds')}>查退款</button>
          <button onClick={() => openPanel('reconciliation')}>核对账单</button>
        </div>
      </div>
      <div id="env-report" hidden={!open}>
        <div className="between env-head">
          <p>所有渠道都使用模拟收银台。入驻审核、店铺验证和套餐升级不会开启真实扣款。</p>
          <button disabled={!error && !report} onClick={() => setRetry((v) => v + 1)}>
            重新核对
          </button>
        </div>
        {error ? (
          <p role="alert">环境核对失败，请检查登录状态后重试。暂勿提交订单。</p>
        ) : report ? (
          <>
            <dl>
              {[
                ['支付环境', 'test · 模拟'],
                ['项目状态', report.enabled ? '可测试' : '已暂停'],
                ['项目密钥前缀', report.keyPrefix],
                ['商户入驻', reviews[report.enrollment]],
                ['自动出账', report.automatic ? '已开启' : '未开启'],
                ['待出账明细', report.unposted ? '有待出账' : '无待出账'],
                ['Webhook', report.webhooks ? '已开启' : '未开启'],
                ['模拟预付', report.prepaid ? '已开启' : '未开启'],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p>
              服务端可在请求中加入 <code>X-OnePay-Environment: test</code>{' '}
              核对环境。不要上传正式密钥，也不要用模拟结果交付真实商品。
            </p>
            {report.enabled && <PaymentLab key={id} id={id} channels={channels} />}
          </>
        ) : (
          <p role="status">正在核对支付环境…</p>
        )}
      </div>
    </section>
  );
}
