'use client';
import { useEffect, useState, type FormEvent } from 'react';
import type { accessPaths } from './access-paths';

export default function Access({
  signup,
  chat,
  destination,
}: {
  signup: boolean;
  chat: string;
  destination: ReturnType<typeof accessPaths>;
}) {
  const [referralCode, setReferralCode] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [passwordLength, setPasswordLength] = useState(0);
  const [visible, setVisible] = useState(false);
  const [notice, setNotice] = useState('');
  const [mailEnabled, setMailEnabled] = useState<boolean>();
  useEffect(() => {
    setReady(true);
    if (!signup) {
      const params = new URLSearchParams(location.search);
      const status = params.get('status');
      if (status === 'reset' || status === 'password')
        setNotice('密码已更新。请重新登录，在「账号安全」生成新恢复码。');
      if (status === 'logout') setNotice('此邮箱账号已在所有设备退出。ChatGPT 登录不受影响。');
      return;
    }
    const codes = new URLSearchParams(location.search).getAll('ref');
    if (codes.length === 1 && /^[0-9a-f]{16}$/i.test(codes[0])) setReferralCode(codes[0].toUpperCase());
    else if (codes.length) setNotice('链接里的邀请码无效。请填写正确的邀请码，或留空注册。');
    const ctrl = new AbortController();
    void fetch('/account/options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: ctrl.signal,
    })
      .then(async (r) => {
        if (r.ok)
          setMailEnabled(
            ((await r.json()) as { data?: { mailEnabled?: boolean } }).data?.mailEnabled === true,
          );
      })
      .catch(() => {
        /* Registration still works without mail delivery. */
      });
    return () => ctrl.abort();
  }, [signup]);
  const title = signup ? '创建商户账号' : '登录商户工作台';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const response = await fetch(signup ? '/account/signup' : '/account/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({
          email: data.get('email'),
          password: data.get('password'),
          ...(signup && referralCode.trim() ? { referralCode: referralCode.trim().toUpperCase() } : {}),
        }),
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
          location.replace(destination.returnTo);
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
          {notice && (
            <p className="note" role="status">
              {notice}
            </p>
          )}
          <p className="sub">
            {signup
              ? destination.returnTo === '/merchant'
                ? '注册后创建测试项目，无需支付账号即可完成模拟首单。全程不会扣款。'
                : '注册后进入「' + destination.label + '」。账号仅用于测试，无需支付信息。'
              : destination.returnTo === '/merchant'
                ? '使用创建项目时的登录方式，查看自己的项目和账单。'
                : '登录后返回「' + destination.label + '」。'}
          </p>
          {signup && destination.returnTo === '/merchant' && (
            <ol className="op-signup-path" aria-label="首次使用流程">
              <li aria-current="step">
                <span>1</span>注册账号
              </li>
              <li>
                <span>2</span>设置报价
              </li>
              <li>
                <span>3</span>模拟首单
              </li>
            </ol>
          )}
          <noscript>请启用 JavaScript 以登录或注册邮箱账号。</noscript>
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
                  aria-describedby={signup ? 'op-password-hint' : undefined}
                  onInput={
                    signup
                      ? (event) => setPasswordLength([...event.currentTarget.value].length)
                      : undefined
                  }
                />
                <button type="button" onClick={() => setVisible(!visible)}>
                  {visible ? '隐藏' : '显示'}
                </button>
              </span>
            </label>
            {signup ? (
              <p className="sub" id="op-password-hint">
                <span aria-live="polite" className="op-password-feedback">
                  {passwordLength === 0
                    ? '请使用 15 至 128 个字符的独立密码。'
                    : passwordLength < 15
                      ? '密码还需 ' + (15 - passwordLength) + ' 个字符。'
                      : passwordLength > 128
                        ? '密码最多 128 个字符。'
                        : '密码长度符合要求。'}
                </span>
                注册后到「账号安全」生成并保存恢复码。
                {mailEnabled === true && '验证邮箱后，也可用邮件找回密码。'}
                {mailEnabled === false && '本站暂未启用邮件找回。'}
              </p>
            ) : (
              <a className="op-forgot" href="/recover">
                忘记密码？
              </a>
            )}
            {signup && (
              <label>
                邀请码（选填）
                <input
                  name="referralCode"
                  placeholder="16 位邀请码"
                  value={referralCode}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setReferralCode(e.target.value.trim().toUpperCase())}
                  maxLength={32}
                  pattern="[A-Fa-f0-9]{16}"
                  title="请输入 16 位邀请码，或留空注册"
                />
                {referralCode && (
                  <span className="sub">
                    仅限本次邮箱注册。首次模拟开通永久 Pro
                    后，邀请人可获模拟返佣，比例以注册时为准。可清空邀请码。用 ChatGPT
                    登录不参与本次邀请。
                  </span>
                )}
              </label>
            )}
            {error && (
              <p className="alert" role="alert">
                {error}
              </p>
            )}
            <button disabled={!ready || busy} className="primary">
              {busy ? '处理中…' : signup ? '注册并进入' + destination.label : '邮箱登录'}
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
          <a href={signup ? destination.login : destination.signup}>
            {signup ? '邮箱登录' : '免费注册'}
          </a>
        </p>
      </main>
    </div>
  );
}
