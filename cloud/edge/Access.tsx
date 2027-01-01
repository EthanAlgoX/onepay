'use client';
import { useState, type FormEvent } from 'react';

export default function Access({ signup, chat }: { signup: boolean; chat: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(false);
  const title = signup ? '创建商户账号' : '登录商户工作台';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const response = await fetch(signup ? '/account/signup' : '/account/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({ email: data.get('email'), password: data.get('password') }),
      });
      const result = (await response.json()) as {
        data?: { userId: string };
        error?: { message: string };
      };
      if (!response.ok || !result.data?.userId) {
        setError(result.error?.message || '登录未完成，请稍后再试。');
      } else {
        const check = await fetch('/console/projects', { redirect: 'error', cache: 'no-store' });
        if (check.ok) {
          location.replace('/merchant');
          return;
        }
        setError('浏览器未保存登录状态，请允许本站使用 Cookie 后重新登录。');
      }
    } catch {
      setError('连接失败，请检查网络后重试。');
    }
    setBusy(false);
  }
  return (
    <div className="op-access">
      <header>
        <div className="bar">
          <a className="brand" href="/">
            <img src="/favicon.svg" width="32" height="32" alt="" />
            OnePay
          </a>
          <a href="/">回到首页</a>
        </div>
      </header>
      <main>
        <section className="card stack">
          <span className="kicker">
            <span className="dot" />
            商户工作台 · 测试模式
          </span>
          <h1>{title}</h1>
          <p className="sub">
            {signup
              ? '每个账号都有独立的测试项目、订单和佣金账本。'
              : '使用创建项目时的登录方式，查看自己的项目和账单。'}
          </p>
          <form
            method="post"
            action={signup ? '/account/signup' : '/account/login'}
            className="stack"
            onSubmit={submit}
          >
            <label>
              邮箱地址
              <input
                name="email"
                type="email"
                autoComplete="username"
                placeholder="name@example.com"
                required
                maxLength={254}
              />
            </label>
            <label>
              密码
              <span className="op-password">
                <input
                  name="password"
                  type={visible ? 'text' : 'password'}
                  required
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  placeholder="至少 15 个字符"
                  minLength={15}
                  maxLength={256}
                />
                <button type="button" onClick={() => setVisible(!visible)}>
                  {visible ? '隐藏' : '显示'}
                </button>
              </span>
            </label>
            {signup && (
              <p className="sub">
                请用密码管理器生成 15 至 128
                位独立密码。邮箱仅作登录名，目前不验证邮箱归属，也不提供邮件找回。
              </p>
            )}
            {error && (
              <p className="alert" role="alert">
                {error}
              </p>
            )}
            <button disabled={busy} className="primary">
              {busy ? '处理中…' : signup ? '注册并进入工作台' : '邮箱登录'}
            </button>
          </form>
          <div className="op-or">或</div>
          <a className="op-chat" href={chat} target="_top">
            用 ChatGPT 继续
          </a>
          <p className="sub">两种登录方式分别记账，即使邮箱相同也不会合并。</p>
        </section>
        <p>
          {signup ? '已有邮箱账号？' : '还没有账号？'}{' '}
          <a href={signup ? '/login' : '/signup'}>{signup ? '邮箱登录' : '免费注册'}</a>
        </p>
      </main>
    </div>
  );
}
