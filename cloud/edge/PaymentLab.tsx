'use client';
import { useState, useEffect, useRef } from 'react';
import { channelLabels } from './pricing.mjs';
type Channel = keyof typeof channelLabels;
const names = {
  create: '重复建单仅生成一笔订单',
  signature: '拒绝被改动的通知',
  mismatch: '拒绝金额、币种、渠道、环境或订单不符',
  timeout: '查询超时后保留原单，等待重试',
  paid: '确认付款后发放额度',
  duplicate: '重复付款通知不再发放',
  reversal: '退款后忽略迟到的付款通知',
};
type Report = {
  mode: 'test';
  scope: 'isolated';
  channel: Channel;
  amount: number;
  currency: 'CNY' | 'USD';
  checks: { key: keyof typeof names; passed: boolean; available: number }[];
};
export default function PaymentLab({ id, channels }: { id: string; channels: Channel[] }) {
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState<Channel>();
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  async function run(channel: Channel) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(channel);
    setReport(undefined);
    setError(false);
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const result = await fetch('/console/projects/' + id + '/payment-lab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OnePay-Environment': 'test' },
        cache: 'no-store',
        redirect: 'error',
        credentials: 'same-origin',
        body: JSON.stringify({ channel }),
        signal: controller.signal,
      });
      if (!result.ok || result.headers.get('X-OnePay-Environment') !== 'test') throw Error();
      const { data } = (await result.json()) as { data: Report };
      if (
        data.mode !== 'test' ||
        data.scope !== 'isolated' ||
        data.channel !== channel ||
        !Number.isSafeInteger(data.amount) ||
        data.amount < 1 ||
        !['USD', 'CNY'].includes(data.currency) ||
        data.checks.length !== Object.keys(names).length ||
        data.checks.some(
          (r, i) =>
            r.key !== Object.keys(names)[i] ||
            typeof r.passed !== 'boolean' ||
            !Number.isSafeInteger(r.available),
        )
      )
        throw Error();
      if (active.current === controller) setReport(data);
    } catch {
      if (active.current === controller) setError(true);
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setBusy(undefined);
      }
    }
  }
  return (
    <div className="payment-lab">
      <h3>支付故障演练</h3>
      <p>
        按项目报价模拟验签、查询超时、重复通知和退款。使用临时签名与零余额测试买家，不连接支付渠道，不写入项目账本。
      </p>
      <div className="actions">
        {channels.map((c) => (
          <button type="button" key={c} disabled={!!busy} onClick={() => void run(c)}>
            {busy === c ? '演练中…' : '演练' + channelLabels[c]}
          </button>
        ))}
      </div>
      {error && <p role="alert">演练未完成，请核对登录状态与项目状态后重试。</p>}
      {report && (
        <div role="status" className="lab-result">
          <div className="between">
            <strong>
              {channelLabels[report.channel]} · {report.currency} {(report.amount / 100).toFixed(2)}
            </strong>
            <b>
              通过 {report.checks.filter((r) => r.passed).length} / {report.checks.length}
            </b>
          </div>
          <ol>
            {report.checks.map((row) => (
              <li key={row.key} data-pass={row.passed}>
                <b>{row.passed ? '通过' : '失败'}</b>
                <span>{names[row.key]}</span>
                <span>余额 {row.available} 次</span>
              </li>
            ))}
          </ol>
          <p>结果只覆盖模拟订单处理逻辑。仍需独立验证渠道凭据、回调地址和真实商户资质。</p>
        </div>
      )}
    </div>
  );
}
