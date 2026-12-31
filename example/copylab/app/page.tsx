'use client';
import { useRef, useState } from 'react';
import styles from './page.module.css';

const examples = [
  '在目前这个阶段，我们将会对客户的反馈进行整理。与此同时，我们将会对下一版的设计进行一下讨论。',
  '我个人认为，这个问题的解决方案能够帮助大家节省时间。基于这个原因，我建议这周就开始试用。',
  '请大家务必记得，周五之前把项目草稿发给我。在接下来的时间里，我会对草稿进行修改。',
];

export default function Page() {
  const [index, setIndex] = useState(0);
  const [text, write] = useState(examples[0]);
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copyLabel, setCopyLabel] = useState('复制结果');
  const input = useRef<HTMLTextAreaElement>(null);
  function reset(value: string) {
    write(value);
    setResult('');
    setError('');
    setCopyLabel('复制结果');
  }
  async function submit() {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError('');
    setResult('');
    setCopyLabel('复制结果');
    try {
      const response = await fetch('/api/rewrite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await response.json();
      if (!response.ok || !data.result)
        throw Error(typeof data.error === 'string' ? data.error : '暂时无法精简这段文字。');
      setResult(data.result);
    } catch (e) {
      setError(e instanceof Error ? e.message : '请检查网络并重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className={styles.paper}>
      <div className={styles.sheet}>
        <div className={styles.brand}>
          <b>
            <span>笺</span>CopyLab
          </b>
          <small>中文写作工具</small>
        </div>
        <div className={styles.headline}>
          <h1>
            删去赘词，<em>留下重点。</em>
          </h1>
          <p>粘贴一段中文，精简重复表达，整理标点和空行。</p>
        </div>
        <form
          className={styles.card}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className={styles.row}>
            <label htmlFor="draft">
              原文 <small>{text.length} / 1000</small>
            </label>
            <button
              disabled={busy}
              type="button"
              onClick={() => {
                const next = (index + 1) % examples.length;
                setIndex(next);
                reset(examples[next]);
              }}
            >
              换个示例
            </button>
          </div>
          <textarea
            id="draft"
            ref={input}
            rows={5}
            maxLength={1000}
            disabled={busy}
            placeholder="在这里写下或粘贴一段中文…"
            value={text}
            onChange={(e) => reset(e.target.value)}
          />
          <div className={styles.actions}>
            <button
              disabled={busy || !text}
              type="button"
              onClick={() => {
                reset('');
                input.current?.focus();
              }}
            >
              清空
            </button>
            <button className={styles.cta} disabled={busy || !text.trim()}>
              {busy ? '正在精简…' : '精简文案'}
            </button>
          </div>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </form>
        {result && (
          <section className={styles.card} aria-label="精简结果" aria-live="polite">
            <div className={styles.row}>
              <b>
                精简结果{' '}
                <small>
                  {result.length} 字
                  {text.length > result.length ? ' · 减少 ' + (text.length - result.length) + ' 字' : ''}
                </small>
              </b>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(result);
                    setCopyLabel('已复制');
                  } catch {
                    setCopyLabel('请手动复制');
                  }
                }}
              >
                {copyLabel}
              </button>
            </div>
            <p className={styles.result}>{result}</p>
          </section>
        )}
        <p className={styles.status}>按本地词表和标点规则处理，使用前请核对原意。</p>
      </div>
    </main>
  );
}
