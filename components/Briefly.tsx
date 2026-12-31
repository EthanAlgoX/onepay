'use client';
import { FileText, History, LoaderCircle, Shuffle, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
export const themes = [
  '独立开发者如何给 AI 工具定价？',
  'AI 编程工具的市场机会',
  '个人开发者如何找到第一批客户？',
  '如何评估 AI 工作流的效率？',
];
type Props = {
  topic: string;
  change: (v: string) => void;
  submit: () => void;
  controls?: ReactNode;
  notice?: ReactNode;
  busy?: boolean;
  disabled?: boolean;
  locked?: boolean;
  retry?: boolean;
  history?: () => void;
  count?: number;
};
export default function Briefly({
  topic,
  change,
  submit,
  controls,
  notice,
  busy,
  disabled,
  locked,
  retry,
  history,
  count,
}: Props) {
  return (
    <div className="site">
      <div className="siteHead row">
        <div className="brief">
          <span>
            <i />
            <i />
            <i />
          </span>
          Briefly
        </div>
        {controls || <span className="unlimited">免费使用</span>}
      </div>
      {notice}
      <div className="canvas">
        <img src="/report.svg" alt="" width="244" height="148" />
        <h2>AI 研究报告</h2>
        <p>输入一个主题，生成结构化研究报告</p>
        <form
          className="generator"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="topic">
            <FileText size={18} />
            <input
              disabled={locked || busy}
              aria-label="报告主题"
              placeholder="想研究什么？"
              value={topic}
              maxLength={160}
              onChange={(e) => change(e.target.value)}
            />
            <button
              type="button"
              disabled={locked || busy}
              aria-label="换个主题"
              onClick={() => change(themes[(themes.indexOf(topic) + 1) % themes.length])}
            >
              <Shuffle size={16} />
            </button>
          </div>
          <button disabled={disabled || busy || !topic.trim()} className="btn generate" type="submit">
            {busy ? <LoaderCircle size={17} className="spin" /> : <Sparkles size={17} />}
            {retry ? '继续生成' : '生成报告'}
          </button>
        </form>
        {history && (
          <button className="history" onClick={history}>
            <History size={15} />
            历史报告{count ? ' · ' + count : ''}
          </button>
        )}
      </div>
    </div>
  );
}
