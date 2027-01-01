'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

type SecurityInfo = {
  email: string;
  verified: boolean;
  hasRecovery: boolean;
  sessions: number;
  mailEnabled: boolean;
};
type Action =
  | 'reset-request'
  | 'reset'
  | 'password'
  | 'logout-all'
  | 'verify-request'
  | 'verify-confirm'
  | 'recovery-code';
type Feedback = { action: Action; text: string; error?: boolean };
const destinations = { reset: 'reset', 'logout-all': 'logout', password: 'password' } as const;

async function post<T>(
  verb: string,
  body: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/account/' + verb, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal,
  });
  const result = (await response.json()) as { data?: T; error?: { message?: string } };
  if (!response.ok || !result.data)
    throw Object.assign(new Error(result.error?.message || '请求未完成。请刷新后再试。'), {
      status: response.status,
    });
  return result.data;
}

function Password({ fresh = false }: { fresh?: boolean }) {
  return (
    <label>
      {fresh ? '新密码' : '当前密码'}
      <input
        required
        name={fresh ? 'newPassword' : 'password'}
        type="password"
        minLength={15}
        maxLength={256}
        autoComplete={fresh ? 'new-password' : 'current-password'}
        placeholder={fresh ? '15 至 128 个字符' : '输入当前邮箱账号密码'}
      />
    </label>
  );
}

function SavedCode({ code, hide }: { code: string; hide: () => void }) {
  const [hint, setHint] = useState('');
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.focus();
    const timer = window.setTimeout(hide, 120000);
    window.addEventListener('pagehide', hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', hide);
    };
  }, [hide]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setHint('已复制，请保存到密码管理器。');
    } catch {
      if (box.current) {
        box.current.focus();
        window.getSelection()?.selectAllChildren(box.current);
      }
      setHint('请手动复制上方恢复码。');
    }
  }
  return (
    <div className="stack">
      <p role="status" className="note">
        请立即保存。恢复码只显示一次，2 分钟后自动隐藏。
      </p>
      <code ref={box} tabIndex={0} id="op-recovery-code">
        {code}
      </code>
      <p className="sub">任何拿到此码和邮箱地址的人都能重设密码。请勿发给他人或粘贴到聊天中。</p>
      <div className="actions">
        <button className="primary" onClick={copy}>
          复制恢复码
        </button>
        <button onClick={hide}>已保存，隐藏恢复码</button>
      </div>
      {hint && (
        <p className="sub" role="status">
          {hint}
        </p>
      )}
    </div>
  );
}

export default function Security({ recover }: { recover: boolean }) {
  const [info, setInfo] = useState<SecurityInfo>();
  const [mail, setMail] = useState<boolean>();
  const [readyError, setReadyError] = useState(false);
  const [verify, setVerify] = useState(false);
  const [code, setCode] = useState('');
  const hideCode = useCallback(() => setCode(''), []);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const loading = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const ctl = new AbortController();
    const init = recover
      ? post<{ mailEnabled: boolean }>('options', {}, ctl.signal).then((data) =>
          setMail(data.mailEnabled),
        )
      : post<SecurityInfo>('security', {}, ctl.signal).then((data) => {
          setInfo(data);
          setMail(data.mailEnabled);
        });
    void init.catch(() => {
      if (!ctl.signal.aborted) setReadyError(true);
    });
    function restore(event: PageTransitionEvent) {
      if (event.persisted) location.reload();
    }
    window.addEventListener('pageshow', restore);
    return () => {
      ctl.abort();
      window.removeEventListener('pageshow', restore);
    };
  }, [recover]);

  function message(...verbs: Action[]) {
    if (!feedback || !verbs.includes(feedback.action)) return null;
    return (
      <p className={feedback.error ? 'alert' : 'note'} role={feedback.error ? 'alert' : 'status'}>
        {feedback.text}
      </p>
    );
  }
  async function send(action: Action, values: Record<string, string>) {
    if (loading.current) return;
    if (
      action === 'recovery-code' &&
      info?.hasRecovery &&
      !window.confirm('新恢复码会立即替换旧码。确认重新生成？')
    )
      return;
    loading.current = true;
    setBusy(true);
    setFeedback(undefined);
    try {
      if (info) {
        // A different tab could have changed the account bound to this browser.
        const current = await post<SecurityInfo>('security');
        if (current.email !== info.email) {
          location.replace('/security');
          return;
        }
      }
      const result = await post<{ code?: string }>(action, values);
      switch (action) {
        case 'recovery-code':
          if (!result.code) throw Error();
          setCode(result.code);
          setInfo((prev) => prev && { ...prev, hasRecovery: true });
          break;
        case 'verify-request':
          setVerify(true);
          setFeedback({ action, text: '请查看邮箱，验证码 15 分钟内有效。' });
          break;
        case 'verify-confirm':
          setInfo((prev) => prev && { ...prev, verified: true });
          setVerify(false);
          setFeedback({ action, text: '邮箱验证成功。' });
          break;
        case 'reset-request':
          setFeedback({ action, text: '如果该邮箱已验证，请查收验证码。验证码 15 分钟内有效。' });
          break;
        default:
          setCode('');
          location.replace('/login?status=' + destinations[action]);
      }
    } catch (e) {
      setFeedback({
        action,
        error: true,
        text: e instanceof Error && 'status' in e ? e.message : '请求未完成，请检查连接后重试。',
      });
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }
  const submit = (action: Action) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values: Record<string, string> = {};
    new FormData(form).forEach((entry, key) => {
      if (typeof entry === 'string')
        values[key] = key === 'email' || key === 'code' ? entry.trim() : entry;
    });
    for (const field of form.querySelectorAll<HTMLInputElement>('input:not([name=email])'))
      field.value = '';
    void send(action, values);
  };
  const props = (action: Action) => ({
    method: 'post',
    action: '/account/' + action,
    onSubmit: submit(action),
    className: 'stack',
  });
  return (
    <div className={'op-access op-security' + (recover ? '' : ' op-secure-home')}>
      <header>
        <div className="bar">
          <a className="brand" href="/">
            <img src="/favicon.svg" width="32" height="32" alt="" />
            OnePay
          </a>
          {recover ? <a href="/login">返回登录</a> : <a href="/merchant">返回工作台</a>}
        </div>
      </header>
      <main>
        {recover ? (
          <section className="card stack">
            <span className="kicker">
              <span className="dot" />
              商户账号
            </span>
            <h1>找回密码</h1>
            <p className="sub">
              请使用你提前保存的一次性恢复码。
              {mail && '也可以使用已验证邮箱收到的 8 位验证码。'}
              {mail === false && '本站暂未启用邮件找回。'}
              {readyError && <span role="alert">暂时无法读取邮件设置。请刷新重试，或使用恢复码。</span>}
            </p>
            <form id="op-reset" {...props('reset')}>
              <label>
                邮箱地址
                <input
                  ref={emailRef}
                  required
                  name="email"
                  type="email"
                  maxLength={254}
                  autoComplete="username"
                  placeholder="name@example.com"
                />
              </label>
              {mail && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const input = emailRef.current;
                    if (input?.reportValidity())
                      void send('reset-request', { email: input.value.trim() });
                  }}
                >
                  发送验证码
                </button>
              )}
              {message('reset-request')}
              <label>
                {mail ? '恢复码或邮箱验证码' : '恢复码'}
                <input
                  required
                  name="code"
                  type="password"
                  maxLength={160}
                  autoComplete="one-time-code"
                  placeholder={mail ? '恢复码或 8 位验证码' : '输入保存的恢复码'}
                />
              </label>
              <Password fresh />
              <p className="sub">
                重设后，旧恢复码和所有设备的登录状态都会失效。请用新密码登录并生成新恢复码。
              </p>
              {message('reset')}
              <noscript>请启用 JavaScript 以重设密码。</noscript>
              <button className="primary" disabled={busy || (mail === undefined && !readyError)}>
                重设密码
              </button>
            </form>
            <p className="sub">
              用 ChatGPT 创建的项目？请返回<a href="/login">登录页</a>，选择「用 ChatGPT 继续」。
            </p>
          </section>
        ) : !info ? (
          <section className="card stack">
            <h1>账号安全</h1>
            {readyError ? (
              <p role="alert">
                未能读取当前账号。请<a href="/login">重新登录</a>后重试。
              </p>
            ) : (
              <p role="status">正在读取账号状态…</p>
            )}
          </section>
        ) : (
          <>
            <section className="op-profile">
              <h1>账号安全</h1>
              <p>{info.email}</p>
              <span>{info.sessions} 个活跃会话</span>
            </section>
            <div className="op-security-grid">
              <section className="card stack op-keybox">
                <div className="between">
                  <h2>一次性恢复码</h2>
                  <span className={'op-badge' + (info.hasRecovery ? ' valid' : '')}>
                    {info.hasRecovery ? '已生成' : '未生成'}
                  </span>
                </div>
                {code ? (
                  <SavedCode code={code} hide={hideCode} />
                ) : (
                  <>
                    <p className="sub">
                      {info.hasRecovery
                        ? '旧码无法再次查看。如已遗失或泄露，请生成新码并妥善保存。'
                        : '忘记密码时，可凭邮箱和恢复码重设密码。请提前生成，并保存到密码管理器。'}
                    </p>
                    <form id="op-generate" {...props('recovery-code')}>
                      <Password />
                      {message('recovery-code')}
                      <button className="primary" disabled={busy}>
                        {info.hasRecovery ? '重新生成恢复码' : '生成恢复码'}
                      </button>
                    </form>
                    <a href="/recover">使用恢复码找回密码</a>
                  </>
                )}
              </section>
              <div className="stack">
                <section className="card stack">
                  <div className="between">
                    <h2>邮箱验证</h2>
                    <span className={'op-badge' + (info.verified ? ' valid' : '')}>
                      {info.verified ? '已验证' : '未验证'}
                    </span>
                  </div>
                  {!mail ? (
                    <p className="sub">本站暂未开启邮件服务。请提前保存恢复码，以便找回密码。</p>
                  ) : info.verified ? (
                    <p className="sub">找回密码时，可向这个邮箱发送验证码。</p>
                  ) : verify ? (
                    <form id="op-verify" {...props('verify-confirm')}>
                      <label>
                        邮箱验证码
                        <input
                          required
                          name="code"
                          type="text"
                          pattern="[0-9]{8}"
                          maxLength={8}
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          placeholder="8 位数字"
                        />
                      </label>
                      <button className="primary" disabled={busy}>
                        确认验证
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setVerify(false);
                          setFeedback(undefined);
                        }}
                      >
                        返回重新发送
                      </button>
                    </form>
                  ) : (
                    <form id="op-verify-request" {...props('verify-request')}>
                      <p className="sub">验证后可通过邮箱找回密码。请先确认上方邮箱地址属于你本人。</p>
                      <Password />
                      <button disabled={busy}>发送验证邮件</button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setFeedback(undefined);
                          setVerify(true);
                        }}
                      >
                        已有本次登录的验证码
                      </button>
                    </form>
                  )}
                  {message('verify-request', 'verify-confirm')}
                </section>
                <section className="card op-security-actions">
                  <details>
                    <summary>修改密码</summary>
                    <form id="op-change" {...props('password')}>
                      <p className="sub">
                        修改后会退出所有设备并撤销旧恢复码。请重新登录，生成新恢复码。
                      </p>
                      <Password />
                      <Password fresh />
                      {message('password')}
                      <button className="primary" disabled={busy}>
                        保存新密码
                      </button>
                    </form>
                  </details>
                  <details>
                    <summary>退出所有设备</summary>
                    <form id="op-signout" {...props('logout-all')}>
                      <p className="sub">
                        此邮箱账号将在所有设备退出，包括本机。ChatGPT 登录、恢复码和项目密钥不受影响。
                      </p>
                      <Password />
                      {message('logout-all')}
                      <button disabled={busy}>确认全部退出</button>
                    </form>
                  </details>
                </section>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
