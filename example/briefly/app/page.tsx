'use client';
import { useState } from 'react';
import Briefly, { themes } from '../components/Briefly';

export default function ReportPage() {
  const [topic, change] = useState(themes[0]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function generate() {
    setBusy(true);
    try {
      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic }),
      });
      const data = await response.json();
      setText(data.result || data.error);
    } catch {
      setText('没有连接到本地项目，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main style={{ margin: '5vh auto', width: '93%', maxWidth: 850 }}>
      <div className="card" style={{ overflow: 'hidden' }}>
        <Briefly topic={topic} change={change} busy={busy} submit={generate} />
      </div>
      {text && (
        <article className="card" style={{ padding: 25, whiteSpace: 'pre-line', marginTop: 20 }}>
          {text}
        </article>
      )}
      <footer>Briefly · 本地报告模板示例</footer>
    </main>
  );
}
