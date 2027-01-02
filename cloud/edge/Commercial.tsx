'use client';
import { useCallback, useEffect, useState } from 'react';
import { PLAN_PRICE } from './tiers.mjs';

type Rates = { revision: number; feeBps: number; referralBps: number; createdAt: string | null };
type View = { mode: 'test'; current: Rates; history: Rates[] };
type Props = { request: <T>(path: string, body?: object) => Promise<T>; onExpired: () => void };
const percent = (value: number) => String(value / 100);
const fee = (cents: number, bps: number) => Math.round((cents * bps) / 10000);
const money = (cents: number, symbol = 'US$') => symbol + (cents / 100).toFixed(2);
function parseRate(raw: string, min: number, max: number) {
  if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(raw)) return null;
  const value = Math.round(Number(raw) * 100);
  return value >= min && value <= max ? value : null;
}

export default function Commercial({ request, onExpired }: Props) {
  const [view, setView] = useState<View | null>(null);
  const [project, setProject] = useState(''),
    [referral, setReferral] = useState('');
  const [busy, setBusy] = useState(true),
    [preview, setPreview] = useState(false);
  const [note, setNote] = useState(''),
    [error, setError] = useState('');
  const draftFee = parseRate(project, 0, 1000),
    draftReferral = parseRate(referral, 100, 5000);
  const current = view?.current;
  const valid =
    current &&
    draftFee !== null &&
    draftReferral !== null &&
    (current.feeBps !== draftFee || current.referralBps !== draftReferral);
  const fill = useCallback((rates: Rates) => {
    setProject(percent(rates.feeBps));
    setReferral(percent(rates.referralBps));
    setPreview(false);
    setNote('');
  }, []);
  const load = useCallback(
    async (body?: object) => {
      setBusy(true);
      setError('');
      setNote('');
      try {
        const result = await request<View>('commercial', body);
        setView(result);
        fill(result.current);
        if (body) setNote('已保存模拟费率 · 版本 ' + result.current.revision);
      } catch (e) {
        const status = (e as { status?: number }).status;
        if (status === 401) {
          onExpired();
          return;
        }
        setPreview(false);
        if (status === 409) setView(null);
        setError(status ? (e as Error).message : '未能确认操作结果，请重新读取后核对。');
      } finally {
        setBusy(false);
      }
    },
    [request, onExpired, fill],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section className="commercial">
      <div className="between">
        <div>
          <div className="kicker">
            <span className="dot" />
            仅模拟 · 无资金转移
          </div>
          <h1>商业化配置</h1>
        </div>
        <button disabled={busy} onClick={() => void load()}>
          重新读取
        </button>
      </div>
      <p className="sub">
        新费率只影响保存后在工作台创建的项目和通过邀请注册的新商户。已有项目、订单与邀请关系保持原费率。
      </p>
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      {(note || busy) && (
        <p role="status" className="note">
          {busy ? '正在同步费率…' : note}
        </p>
      )}
      {view && current && (
        <>
          <div className="commercial-form">
            <div className="card">
              <h2>默认模拟费率</h2>
              <label>
                新项目服务费率（%）
                <input
                  disabled={busy || preview}
                  inputMode="decimal"
                  value={project}
                  onChange={(e) => {
                    setNote('');
                    setProject(e.target.value);
                  }}
                />
              </label>
              <p className="sub">当前 {percent(current.feeBps)}% · 允许 0–10%，最多两位小数</p>
              <label>
                新邀请返佣比例（%）
                <input
                  disabled={busy || preview}
                  inputMode="decimal"
                  value={referral}
                  onChange={(e) => {
                    setNote('');
                    setReferral(e.target.value);
                  }}
                />
              </label>
              <p className="sub">
                当前 {percent(current.referralBps)}% · 允许 1–50%，按首次永久 Pro 计算
              </p>
              {(draftFee === null || draftReferral === null) && (
                <p role="alert">请按范围填写数字，最多保留两位小数。</p>
              )}
            </div>
            <div className="card commercial-examples">
              <h2>每笔订单试算</h2>
              {(
                [
                  [1990, '¥'],
                  [499, 'US$'],
                ] as const
              ).map(([amount, symbol]) => (
                <div key={symbol}>
                  <span>{money(amount, symbol)} · 服务费</span>
                  <strong>
                    {money(fee(amount, current.feeBps), symbol)} →{' '}
                    {draftFee !== null ? money(fee(amount, draftFee), symbol) : '—'}
                  </strong>
                  <small>
                    商户净额 {draftFee !== null ? money(amount - fee(amount, draftFee), symbol) : '—'}
                  </small>
                </div>
              ))}
              <div>
                <span>{money(PLAN_PRICE)} · 邀请奖励</span>
                <strong>
                  {money(fee(PLAN_PRICE, current.referralBps))} →{' '}
                  {draftReferral !== null ? money(fee(PLAN_PRICE, draftReferral)) : '—'}
                </strong>
                <small>30 天方案不计佣</small>
              </div>
            </div>
          </div>
          <div className="commercial-confirm between">
            {preview ? (
              <>
                <p>
                  确认同步官网与工作台？服务费率 <b>{project}%</b>，邀请返佣 <b>{referral}%</b>。
                </p>
                <div className="actions">
                  <button disabled={busy} onClick={() => setPreview(false)}>
                    继续编辑
                  </button>
                  <button
                    className="primary"
                    disabled={busy || !valid}
                    onClick={() =>
                      void load({
                        revision: current.revision,
                        feeBps: draftFee,
                        referralBps: draftReferral,
                        confirm: true,
                      })
                    }
                  >
                    确认保存
                  </button>
                </div>
              </>
            ) : (
              <>
                <span>当前版本 {current.revision} · 保存前请先核对试算结果</span>
                <button className="primary" disabled={busy || !valid} onClick={() => setPreview(true)}>
                  预览变更
                </button>
              </>
            )}
          </div>
          <details className="card">
            <summary>费率历史与恢复</summary>
            <p className="sub">显示最近 10 次调整与初始值。选用历史费率后仍需确认保存。</p>
            {view.history.map((row) => (
              <div key={row.revision} className="commercial-row">
                <b>
                  {row.revision ? '版本 ' + row.revision : '初始费率'}
                  {current.revision === row.revision ? ' · 当前' : ''}
                </b>
                <span>
                  {row.createdAt
                    ? new Date(row.createdAt).toLocaleString('zh-CN', { hour12: false })
                    : '系统默认'}
                </span>
                <span>服务费 {percent(row.feeBps)}%</span>
                <span>返佣 {percent(row.referralBps)}%</span>
                <button
                  disabled={busy || preview}
                  onClick={() => {
                    fill(row);
                    setNote('已填入版本 ' + row.revision + ' 的费率，尚未保存。');
                  }}
                >
                  填入草稿
                </button>
              </div>
            ))}
          </details>
        </>
      )}
    </section>
  );
}
