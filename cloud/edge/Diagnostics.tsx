'use client';
import { channelLabels } from './pricing.mjs';

import { useEffect, useRef, useState } from 'react';

const statuses = { passed: '通过', failed: '未通过', warning: '待处理', skipped: '跳过' };
type Report = {
  generatedAt: string;
  mode: 'test';
  scope: 'isolated';
  testReady: boolean;
  productionReady: false;
  blockers: string[];
  checks: { id: string; label: string; status: keyof typeof statuses; detail: string }[];
};

function download(report: Report) {
  const json = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(json);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'onepay-diagnostics-' + report.generatedAt.slice(0, 10) + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Diagnostics({ id, busy }: { id: string; busy: boolean }) {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    setReport(undefined);
    setError('');
    setRunning(false);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [id]);

  async function run() {
    if (active.current || busy) return;
    setError('');
    setReport(undefined);
    setRunning(true);
    const controller = new AbortController();
    active.current = controller;
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('/console/projects/' + id + '/diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
        signal: controller.signal,
      });
      if (active.current !== controller) return;
      if (!response.ok) {
        setError(
          response.status === 401 ? '登录已过期，请重新登录。' : '无法读取项目，请刷新页面后重试。',
        );
        return;
      }
      const { data } = (await response.json()) as { data: Report };
      if (
        data.mode !== 'test' ||
        data.scope !== 'isolated' ||
        data.productionReady !== false ||
        !data.checks?.length ||
        !data.blockers?.length ||
        typeof data.testReady !== 'boolean'
      )
        throw Error();
      if (active.current === controller) setReport(data);
    } catch {
      if (active.current === controller) setError('诊断未完成，请检查网络并重试。');
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setRunning(false);
      }
    }
  }

  const warnings = report?.checks.filter((c) => c.status === 'warning').length ?? 0;
  return (
    <section className="card op-diagnostics" id="diagnostics" aria-labelledby="diagnostics-title">
      <div className="between">
        <h2 id="diagnostics-title">接入诊断与上线前检查</h2>
        <button disabled={busy || running} onClick={run}>
          {running ? '正在诊断…' : report ? '重新诊断' : '运行接入诊断'}
        </button>
      </div>
      <p className="sub">
        读取项目快照，用临时账本检查各渠道的付款、重试和退款。不会改动项目、投递事件或开启扣款。
      </p>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      {report && (
        <>
          <div className="actions" role="status">
            <strong data-status={report.testReady ? 'passed' : 'failed'}>
              {report.testReady ? '模拟接入通过' : '模拟接入受阻'}
            </strong>
            <strong data-status="failed">生产环境未放行</strong>
            <span className="sub">{warnings} 项待处理</span>
          </div>
          <details open>
            <summary>检查明细 · {report.generatedAt.slice(0, 19).replace('T', ' ')} UTC</summary>
            <ul>
              {report.checks.map((item) => (
                <li key={item.id}>
                  <span data-status={item.status}>{statuses[item.status]}</span>
                  <h3>{item.label}</h3>
                  <p>
                    {item.detail}
                    {item.id === 'statement' && item.status === 'warning' && (
                      <a href="#statements">查看对账</a>
                    )}
                    {item.id === 'webhooks' && item.status !== 'passed' && (
                      <a href="#webhooks">查看通知</a>
                    )}
                    {Object.hasOwn(channelLabels, item.id) && item.status === 'failed' && (
                      <a href={'/developer?project=' + id}>接入向导</a>
                    )}
                  </p>
                </li>
              ))}
            </ul>
            <div className="op-blockers">
              <h3>生产环境限制</h3>
              <p>{report.blockers.join('')}</p>
              <p>在应用根目录运行上线前检查。模拟项目会返回非零退出码。</p>
              <code>npx https://onepay.runs-at.dev/cli.tgz readiness --production</code>
            </div>
          </details>
          <div className="between">
            <p className="sub">报告仅反映本次检查结果。配置变更后请重新诊断。</p>
            <button onClick={() => download(report)}>导出脱敏报告</button>
          </div>
        </>
      )}
    </section>
  );
}
