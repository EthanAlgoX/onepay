'use client';

import { useRef, useState } from 'react';
import { Header, github } from './Marketing';

const choices = [
  ['node', '本机运行', '只需 Node.js，适合首次演练', 'M4 4h16v12H4zM8 20h8M12 16v4'],
  [
    'docker',
    'Docker 部署',
    '本机后台运行，数据卷持久化',
    'M12 2 2 7l10 5 10-5-10-5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  ],
  [
    'invite',
    '独立域名',
    '自有服务器，HTTPS 邀请注册',
    'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c5 4 5 14 0 18-5-4-5-14 0-18Z',
  ],
] as const;
type Mode = (typeof choices)[number][0];

function Command({ value, title }: { value: string; title: string }) {
  const ref = useRef<HTMLElement>(null);
  const [message, setMessage] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage('已复制');
    } catch {
      if (!ref.current) return;
      const range = document.createRange();
      range.selectNodeContents(ref.current);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      setMessage('请手动复制');
    }
  }
  return (
    <div className="sd-command">
      <div>
        <b>{title}</b>
        <button type="button" aria-label={'复制' + title} onClick={() => void copy()}>
          <span role="status">{message || '复制命令'}</span>
        </button>
      </div>
      <code ref={ref}>{value}</code>
    </div>
  );
}

export default function SelfDeploy() {
  const [mode, select] = useState<Mode>('node');
  const [port, setPort] = useState('8787');
  const [domain, setDomain] = useState('');
  const [confirm, authorize] = useState(false);
  const invite = mode === 'invite';
  const local = mode === 'node';
  const valid = invite
    ? domain.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) &&
      !/\.(?:localhost|local|internal|invalid|test|home|lan|onion|arpa)$/.test(domain)
    : /^[1-9]\d{3,4}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535;
  const origin = invite ? 'https://' + domain : 'http://127.0.0.1:' + port;
  const run = (action: string) =>
    'npm run deploy:self -- ' +
    action +
    (invite
      ? ' --domain ' + domain
      : (local && action !== 'serve' ? ' --node' : '') + ' --port ' + port);
  const start = run(local ? 'serve' : 'up');
  return (
    <div className="mk sd">
      <Header current="docs" />
      <main>
        <div className="mk-wrap">
          <section className="sd-head">
            <div className="sd-label">
              <i />
              模拟支付 · 不会真实扣款
            </div>
            <h1>部署自己的 OnePay</h1>
            <p>在自己的设备上运行 API、开发者控制台和 SQLite 账本。无需支付账号，数据留在你的实例中。</p>
          </section>
          <section className="sd-box" aria-label="自助部署向导">
            <div className="sd-targets" role="group" aria-label="选择环境">
              {choices.map(([id, title, description, icon]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  onClick={() => {
                    select(id);
                    authorize(false);
                  }}
                >
                  <svg
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d={icon} />
                  </svg>
                  <b>{title}</b>
                  <span>{description}</span>
                </button>
              ))}
            </div>
            <div className="sd-config">
              <div>
                <h2>1. 确定运行位置</h2>
                {invite ? (
                  <label>
                    已解析的自有域名
                    <input
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={253}
                      value={domain}
                      onChange={(e) => {
                        setDomain(e.target.value);
                        authorize(false);
                      }}
                      placeholder="billing.example.org"
                    />
                  </label>
                ) : (
                  <label>
                    本机端口
                    <input
                      inputMode="numeric"
                      autoComplete="off"
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                    />
                  </label>
                )}
                {!valid && (
                  <p role="alert" className="sd-error">
                    {invite
                      ? '填写小写域名，不加协议、路径或端口。'
                      : '请输入 1024 到 65535 之间的整数。'}
                  </p>
                )}
                <p>
                  {invite
                    ? '需要 Node.js 22.13+ 和 Docker Compose v2。启动命令只启动内部 API，对外发布前请确认 DNS 和防火墙。'
                    : local
                      ? '需要 Node.js 22.13+。服务在当前终端运行，关闭终端后停止。'
                      : '需要 Node.js 22.13+ 和 Docker Compose v2。只监听 127.0.0.1，不开放公网端口。'}
                </p>
                <a href={github + '/tree/v2.0.0'}>获取 OnePay 源码</a>
              </div>
              <div key={mode + origin}>
                <h2>2. 在源码根目录执行</h2>
                {valid ? (
                  <>
                    <Command title={invite ? '启动内部 API' : '启动服务'} value={start} />
                    <p>首次运行自动创建私有配置。再次执行会沿用该实例，切换环境或地址会创建独立实例。</p>
                    {invite && (
                      <>
                        <label className="sd-confirm">
                          <input
                            type="checkbox"
                            checked={confirm}
                            onChange={(e) => authorize(e.target.checked)}
                          />
                          我管理此域名，了解发布将开放 80 和 443 端口并申请证书
                        </label>
                        {confirm && <Command title="发布网关" value={run('publish')} />}
                      </>
                    )}
                  </>
                ) : (
                  <p className="sd-empty">填写有效地址后，这里会生成对应的命令。</p>
                )}
              </div>
            </div>
            {valid && (
              <div className="sd-result">
                <div>
                  <b>{invite ? '发布后登录' : '本机控制台'}</b>
                  <code>{origin + '/portal'}</code>
                </div>
                <div>
                  <b>预期检查结果</b>
                  <code>test / mock</code>
                </div>
                <div>
                  <b>保存位置</b>
                  <code>.data/self/</code>
                </div>
              </div>
            )}
          </section>
          {valid && (
            <section className="sd-ops" key={mode + origin}>
              <h2>3. 验证和维护</h2>
              <p>
                {invite
                  ? 'status 只检查内部 API。发布后还需通过 HTTPS 访问 /healthz 并确认域名。'
                  : '打开另一个终端，在相同的源码目录运行检查。'}
                请勿复制私有密钥、数据库或运营账号到聊天中。
              </p>
              <div className="sd-maintain">
                <Command title="健康检查" value={run('status') + ' --json'} />
                <Command title="备份账本" value={run('backup')} />
                {local ? (
                  <div>
                    <b>停止服务</b>
                    <p>在启动终端按 Ctrl+C，保留数据。</p>
                  </div>
                ) : (
                  <Command title="停止服务" value={run('stop')} />
                )}
              </div>
            </section>
          )}
          <footer>
            <a href={github + '/blob/main/docs/self-deploy.md'}>安装、恢复与排错手册</a>
            <a href="/docs#api">服务端 API 文档</a>
            <a href="/signup">使用托管测试站</a>
          </footer>
        </div>
      </main>
    </div>
  );
}
