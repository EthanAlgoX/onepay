'use client';
import ApiWallet from './ApiWallet';
import { useEffect, useRef, useState } from 'react';

type Entry = {
  month: string;
  reservations: number;
  checkouts: number;
  units: number;
  overage: number;
  estimate: number;
};
type Report = {
  current: Entry;
  history: Entry[];
  limit: number | null;
  remaining: number | null;
  included: number;
  unitPrice: number;
  revision: number;
  month: string;
  resetsAt: string;
};
const price = (n: number) => '¥' + (n / 100).toFixed(2);
function download(rows: Entry[]) {
  const csv = rows
    .map((r) => [r.month, r.checkouts, r.reservations, r.units, r.overage, r.estimate].join(','))
    .join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob(['\uFEFF月份,新建订单,新建预留,计量单位,超出量,模拟费用（分）\r\n', csv], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  link.download = 'api-meter-' + rows[0].month + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export default function ApiMeter({ id }: { id: string }) {
  const [report, setReport] = useState<Report>();
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef<AbortController | null>(null);
  const endpoint = '/console/projects/' + id + '/meter';
  async function load(save = false) {
    if (pending.current) return;
    const next = limit === '' ? null : Number(limit);
    if (
      save &&
      (!report ||
        !window.confirm(
          (next === null
            ? '取消每月上限'
            : next === 0
              ? '停止新的 API 下单和预留'
              : '将每月上限设为 ' + next + ' 单位') + '？立即生效，既有订单和已预留任务可以继续处理。',
        ))
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    const timer = setTimeout(() => controller.abort(), 15000);
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: controller.signal,
        ...(save
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                confirm: true,
                limit: next,
                revision: report?.revision,
                month: report?.month,
              }),
            }
          : {}),
      });
      const { data, error } = (await response.json()) as { data?: Report; error?: { message: string } };
      if (controller !== pending.current) return;
      if (!response.ok || !data) {
        if (response.status === 401 || response.status === 404) setReport(undefined);
        setMessage(error?.message ?? '读取失败，请刷新。');
        return;
      }
      setReport(data);
      setLimit(String(data.limit ?? ''));
      if (save) setMessage('已更新每月上限。');
    } catch {
      if (controller === pending.current) setMessage('暂时无法确认，请刷新 API 账单。');
    } finally {
      clearTimeout(timer);
      if (controller === pending.current) {
        setBusy(false);
        pending.current = null;
      }
    }
  }
  useEffect(() => {
    void load();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [id]);
  const r = report?.current;
  const all = r && report ? [r, ...report.history] : [];
  const full = report?.remaining === 0;
  return (
    <>
      <section className="card op-meter" id="api-meter">
        <div className="between">
          <h2>开发者 API 账单</h2>
          <div className="actions">
            <button onClick={() => void load()} disabled={busy}>
              刷新 API 账单
            </button>
            {report && <button onClick={() => download(all)}>导出月账单</button>}
          </div>
        </div>
        {report && r && (
          <>
            <div className="meter-grid">
              <div>
                <span>{r.month} · UTC</span>
                <strong>{r.units} 单位</strong>
                <p>
                  新建订单 {r.checkouts} · 新建预留 {r.reservations}
                </p>
              </div>
              <div>
                <span>本月模拟费用</span>
                <strong>{price(r.estimate)}</strong>
                <p>
                  含 {report.included} 单位，超出后每单位 {price(report.unitPrice)}
                </p>
              </div>
              <div>
                <span>每月上限</span>
                <strong>{report.limit ?? '未设置'}</strong>
                <p>
                  {report.remaining === null
                    ? '当前未设限'
                    : full
                      ? '已停止新下单与预留'
                      : '剩余 ' + report.remaining + ' 单位'}
                </p>
              </div>
            </div>
            <div className="meter-info">
              <span>
                免费额度已用 {Math.min(r.units, report.included)} / {report.included}
              </span>
              <span>{report.resetsAt.slice(0, 10)} 00:00 UTC 重置</span>
            </div>
            <progress
              aria-label="API 免费额度使用量"
              max={report.included}
              value={Math.min(r.units, report.included)}
            />
            <p>
              通过项目密钥成功新建一笔订单或预留计 1
              单位。重放、失败、查询、退款、确认和释放均不另计。费用按全部超额用量估算。要核对测试余额抵扣，请在下方点「刷新余额」。不会真实扣款。
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void load(true);
              }}
            >
              <label>
                每月 API 上限（单位）
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max="1000000"
                  step="1"
                  placeholder="留空表示不设限"
                  value={limit}
                  disabled={busy}
                  onChange={(e) => {
                    setLimit(e.target.value);
                    setMessage('');
                  }}
                />
              </label>
              <button disabled={busy || String(report.limit ?? '') === limit} className="primary">
                保存上限
              </button>
            </form>
            <p>
              输入 0 暂停新下单和预留。达到上限时返回 429，已有订单和任务仍可处理。
              <a href="/docs#api">查看接口说明</a>
            </p>
            {report.history.length > 0 && (
              <details>
                <summary>往期模拟费用</summary>
                {report.history.map((row) => (
                  <div key={row.month} className="between">
                    <span>
                      {row.month} · {row.units} 单位
                    </span>
                    <b>{price(row.estimate)}</b>
                  </div>
                ))}
              </details>
            )}
          </>
        )}
        {(busy || message) && <p role="status">{busy ? '正在核对账单…' : message}</p>}
      </section>
      <ApiWallet key={id} id={id} />
    </>
  );
}
