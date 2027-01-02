'use client';
import { useEffect, useRef, useState } from 'react';
import type { Project } from './onboarding';
import { clients, frameworks, endpoints, handoff, checkReceipt } from './agent-handoff.mjs';

type Choice = {
  client: string;
  framework: string;
  endpoint: string;
  mode: string;
};
type Props = { plan: Project; busy: boolean };
const environments = { local: '本机模拟', cloud: '云端测试项目' };
const clientNames = Object.fromEntries(Object.entries(clients).map(([key, value]) => [key, value.name]));
const fields = [
  ['client', '编程助手', clientNames],
  ['framework', '应用框架', frameworks],
  ['endpoint', 'POST 入口', endpoints],
  ['mode', '接入环境', environments],
] as const;

export default function AgentHandoff({ plan, busy }: Props) {
  const [choice, select] = useState<Choice>({
    client: 'cursor',
    framework: 'next',
    endpoint: 'auto',
    mode: plan.billing || (plan.channels?.length ?? 0) > 2 ? 'cloud' : 'local',
  });
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function reveal() {
      if (location.hash === '#agent-handoff' && panel.current) {
        panel.current.open = true;
        panel.current.scrollIntoView({ block: 'start' });
      }
    }
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, []);
  const task = handoff(plan, choice);
  const fallback = { ...choice, framework: 'next', mode: 'cloud' };
  return (
    <details className="op-handoff" ref={panel} id="agent-handoff">
      <summary>按框架生成 AI 任务</summary>
      <div className="op-handoff-body">
        <div className="op-handoff-fields">
          {fields.map(([key, label, options]) => (
            <label key={key}>
              {label}
              <select
                disabled={busy}
                value={choice[key]}
                onChange={(event) => select({ ...choice, [key]: event.target.value })}
              >
                {Object.entries(options).map(([value, text]) => (
                  <option key={value} value={value}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {task.guide ? (
          <Instructions plan={plan} choice={choice} task={task} key={task.guide} busy={busy} />
        ) : (
          <div className="between" role="status">
            <p>{task.issue}</p>
            {handoff(plan, fallback).guide && (
              <button type="button" disabled={busy} onClick={() => select(fallback)}>
                切换到云端 Next.js
              </button>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

type Task = Extract<ReturnType<typeof handoff>, { guide: string }>;
function Instructions({ task, choice, plan, busy }: Props & { choice: Choice; task: Task }) {
  const [status, setStatus] = useState('');
  const [writing, setWriting] = useState(false);
  const [result, show] = useState<ReturnType<typeof checkReceipt>>();
  const text = useRef<HTMLParagraphElement>(null);
  const command = useRef<HTMLElement>(null);
  const receipt = useRef<HTMLTextAreaElement>(null);
  async function copy(install = false) {
    if (writing || busy) return;
    setWriting(true);
    try {
      await navigator.clipboard.writeText(install && task.installer ? task.installer : task.instruction);
      setStatus(
        install ? '已复制安装命令，请先替换路径再执行。' : '已复制 AI 任务，请发给配置好的助手。',
      );
    } catch {
      setStatus('浏览器未允许复制，请手动复制选中的任务。');
      const target = install ? command.current : text.current;
      if (target) {
        target.focus();
        window.getSelection()?.selectAllChildren(target);
      }
    } finally {
      setWriting(false);
    }
  }
  function download() {
    const href = URL.createObjectURL(new Blob([task.guide], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = href;
    link.download = 'onepay-task.md';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  function check() {
    if (!receipt.current) return;
    show(checkReceipt(plan, choice, receipt.current.value));
    receipt.current.value = '';
  }
  return (
    <>
      <div className="op-handoff-step">
        <h3>1　配置本机助手</h3>
        {task.config && task.installer ? (
          <>
            <p>
              在 OnePay 源码根目录执行。替换应用路径{choice.endpoint === 'custom' ? '和接口占位符' : ''}
              ，只在本机创建独立工作区。
            </p>
            <code className="op-handoff-command" ref={command} tabIndex={0}>
              {task.installer}
            </code>
            <div className="actions">
              <button type="button" disabled={writing || busy} onClick={() => copy(true)}>
                复制安装命令
              </button>
              <a
                href="https://github.com/EthanAlgoX/onepay/blob/main/docs/ai-install.md"
                target="_blank"
                rel="noreferrer"
              >
                诊断、修复与回退
              </a>
            </div>
            <p className="sub">
              审阅生成的配置，用助手打开 build/onepay-workflow-{choice.client}。连接异常时执行{' '}
              <code>{task.doctor}</code>。
            </p>
            <details>
              <summary>查看 {task.file} 配置示例</summary>
              <p>
                {task.setup} {task.routeSetup}
              </p>
              <p>
                使用 Node.js 22.13+，按
                <a
                  href="https://github.com/EthanAlgoX/onepay/blob/main/docs/agent-repair.md"
                  target="_blank"
                  rel="noreferrer"
                >
                  本机配置指南
                </a>
                安装 OnePay 源码依赖。合并以下设置后重启助手。
              </p>
              <pre>{task.config}</pre>
            </details>
          </>
        ) : (
          <>
            <p>
              {task.setup} {task.routeSetup}
            </p>
            <a href={'/developer?project=' + plan.id}>配置云端助手</a>
          </>
        )}
      </div>
      <div className="op-handoff-step">
        <h3>2　发送接入任务</h3>
        <p className="op-handoff-prompt" ref={text} tabIndex={0}>
          {task.instruction}
        </p>
        <div className="actions">
          <button type="button" className="primary" disabled={writing || busy} onClick={() => copy()}>
            复制 AI 任务
          </button>
          <button type="button" disabled={busy} onClick={download}>
            下载任务单
          </button>
        </div>
        <p className="sub" role="status">
          {status || 'Markdown 任务单只含所选配置、报价和操作步骤。'}
        </p>
      </div>
      <div className="op-handoff-step">
        <h3>3　验收独立副本</h3>
        <p>{task.acceptance}</p>
        <details>
          <summary>核对 MCP 回执</summary>
          <p>
            只粘贴 {task.tools[1]} 的
            structuredContent。请勿粘贴密钥。浏览器仅在本地比对字段，无法验证来源
            {choice.mode === 'cloud' ? '或项目归属' : ''}。
          </p>
          <textarea
            ref={receipt}
            aria-label="MCP 回执 JSON"
            maxLength={16384}
            spellCheck={false}
            autoComplete="off"
            rows={4}
            onChange={() => show(undefined)}
          />
          <div className="actions">
            <button type="button" disabled={busy} onClick={check}>
              在本机核对
            </button>
            <p role="status" className={result?.ok ? 'note' : ''}>
              {result?.message}
            </p>
          </div>
          <p className="sub">{task.failure}</p>
        </details>
      </div>
    </>
  );
}
