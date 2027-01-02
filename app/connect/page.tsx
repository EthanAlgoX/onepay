'use client';

import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Code2,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  Monitor,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from 'lucide-react';
import { parsePrompt, type Offer } from '../../lib/prompt';
import { money } from '../../lib/client';
import s from './connect.module.css';

const samplePrompt = '每人免费 1 次，每包 20 次，国内支付宝 19.90 元，海外 Creem 4.99 美元。';
type Inspection = {
  framework: 'next' | 'express' | 'hono';
  app: string;
  routes: string[];
  skippedRoutes: { file: string; reason: string }[];
  issues: string[];
  warnings: string[];
  auth: string[];
  storage: string[];
  includedFiles: number;
  skippedEntries: number;
  payments?: { packages: string[]; routes: string[] };
};
type Plan = {
  route: string;
  offer: Offer;
  bridge: boolean;
  warnings: string[];
  changes: { path: string; kind: 'M' | '+' }[];
  skippedEntries: number;
};
type Asset = { path: string; file: File };
type Folder = { name: string; files: Asset[]; excluded: number; size: number };
type Action = 'inspect' | 'plan' | 'download';
const allowed =
  /\.(?:[cm]?[jt]sx?|jsonc?|css|scss|sass|less|styl|mdx?|yml|yaml|graphql|gql|prisma|html|txt|toml|lock|wasm|webmanifest|xml|ico|avif|svg|png|jpe?g|webp|gif|woff2?|ttf|otf|mp4|webm|mp3|wav)$/i;
const excludedDir =
  /^(?:node_modules|build|dist|coverage|out|target|tmp|temp|cache|logs?|backups?|private|secrets?|credentials?|keys?|certs?|uploads?|storage|dumps?|sessions?|__pycache__|venv|__MACOSX|vendor|artifacts|archives?)$/i;
const privateName =
  /(?:^|[._-])(?:private|secrets?|credentials?|cookies?|tokens?|keystore|service[-_]?account|id_rsa|id_ed25519|passwords?|backup|dump|local|sandbox|auth[-_]?state|env|wallet|database[-_]?dump|session[-_]?state)(?:[._-]|$)|\.(?:pem|key|pfx|p12|crt|der|cer|sqlite\d*|db|lnk|symlink|jks|kdbx|bak|sql|mobileprovision)(?:[.-]|$)|^(?:session|sessions)\.(?:json|txt|log)$/i;
const suspicious =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:oplocal|op_test|op_admin)_[0-9a-f]{64}|creem_(?:test|live|claim)_[\w-]{10,}|(?:sk_(?:test|live)_|ghp_|github_pat_|sk-)[\w-]{12,}|(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s/]+:[^\s/]+@|(?:password|api[_-]?key|private[_-]?key|secret|access[_-]?token|authorization|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["'\x60](?!local-test-only["'\x60])[^"'\x60\r\n]{4,}/i;

function chooseFiles(list: FileList): Folder {
  const files: Asset[] = [];
  const names = new Set<string>();
  let size = 0,
    name = '';
  for (const file of Array.from(list)) {
    const [root, ...parts] = file.webkitRelativePath.split('/');
    if (!root || !parts.length || (name && name !== root)) throw Error('请选择单个应用的根目录。');
    name = root;
    const valid = [root, ...parts].every((part) => {
      const n = part.normalize('NFKC');
      return (
        !!n &&
        !n.startsWith('.') &&
        !/[\\/:\x00-\x1f\x7f]/.test(n) &&
        !privateName.test(n) &&
        !excludedDir.test(n)
      );
    });
    if (
      !valid ||
      parts.length > 30 ||
      parts.join('/').length > 512 ||
      parts.at(-1) !== file.name ||
      (!allowed.test(file.name) && !/^(?:LICENSE|NOTICE|COPYING)$/i.test(file.name))
    )
      continue;
    const path = parts.join('/');
    const normalized = path.normalize('NFKC').toLowerCase();
    if (names.has(normalized)) throw Error('发现重复或仅大小写不同的路径，请先整理项目目录。');
    names.add(normalized);
    size += file.size;
    files.push({ path, file });
    if (files.length > 600 || size > 12 * 1024 * 1024)
      throw Error('筛选后超过 600 个文件或 12 MiB，请改用命令行接入。');
  }
  if (!names.has('package.json')) throw Error('没有找到 package.json，请选择应用所在的目录。');
  return { name, files, excluded: list.length - files.length, size };
}

// Reuse the reviewed bytes for planning and downloading. A changed file on disk
// must never be substituted after the inspect step.
async function review(files: Asset[]) {
  const output: Asset[] = [];
  for (const item of files) {
    const data = await item.file.arrayBuffer();
    const text = new TextDecoder().decode(data);
    if (text.startsWith('SQLite format 3\0') || suspicious.test(text)) {
      throw Error('发现疑似数据库或硬编码凭证，未发送文件。请从项目中移除敏感内容后重新选择目录。');
    }
    output.push({
      path: item.path,
      file: new File([data], item.file.name, { type: 'application/octet-stream' }),
    });
  }
  return output;
}

function Notices({ items, urgent = false }: { items: string[]; urgent?: boolean }) {
  return items.length ? (
    <div className={urgent ? s.problem : s.note} role={urgent ? 'alert' : 'status'}>
      <CircleAlert size={16} />
      <div>
        {items.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>
    </div>
  ) : null;
}
function Step({ n, title, done }: { n: number; title: string; done: boolean }) {
  return (
    <h2 className={s.step}>
      <span className={done ? s.done : ''}>{done ? <Check size={15} /> : n}</span>
      {title}
    </h2>
  );
}
function Commands({ sample }: { sample: boolean }) {
  const [copied, setCopied] = useState(false);
  const block = useRef<HTMLElement>(null);
  const command = sample
    ? 'npm install\nnpx --no-install next dev --webpack -H 127.0.0.1 -p 3193'
    : 'npm install\nnpm run dev -- -H 127.0.0.1';
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      if (block.current) window.getSelection()?.selectAllChildren(block.current);
    }
  }
  return (
    <div className={s.commands}>
      <div>
        <Terminal size={15} />
        启动副本
        <button type="button" onClick={copy}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? '已复制' : '复制命令'}
        </button>
      </div>
      <code ref={block}>{command}</code>
    </div>
  );
}
export default function Connect() {
  const [folder, setFolder] = useState<Folder>();
  const [own, useOwn] = useState(false);
  const [inspection, setInspection] = useState<Inspection>();
  const [route, setRoute] = useState('');
  const [prompt, write] = useState(samplePrompt);
  const [userModule, setModule] = useState('');
  const [plan, setPlan] = useState<Plan>();
  const [downloaded, complete] = useState(false);
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState('');
  const approved = useRef<Asset[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const step2 = useRef<HTMLElement>(null);
  const output = useRef<HTMLElement>(null);
  const blocked = !inspection || inspection.issues.length > 0 || !inspection.routes.length;
  function resetPlan() {
    setPlan(undefined);
    complete(false);
    setError('');
  }
  function reset() {
    resetPlan();
    setInspection(undefined);
    setRoute('');
    setModule('');
    approved.current = [];
  }
  function choose(ownProject: boolean) {
    if (ownProject === own) return;
    reset();
    useOwn(ownProject);
    setFolder(undefined);
  }
  function select(list: FileList | null) {
    if (!list?.length) return;
    reset();
    try {
      setFolder(chooseFiles(list));
    } catch (e) {
      setFolder(undefined);
      setError((e as Error).message);
    }
  }
  async function request(action: Action) {
    if (busy) return;
    if (action === 'inspect') {
      setInspection(undefined);
      resetPlan();
      approved.current = [];
    } else if (action === 'plan') resetPlan();
    else setError('');
    setBusy(action);
    try {
      if (window.location.hostname !== '127.0.0.1')
        throw Error('请从 127.0.0.1 打开本机 OnePay 工作台，再检查项目。');
      if (own && !folder) throw Error('请先选择项目文件夹。');
      if (own && folder && action === 'inspect') approved.current = await review(folder.files);
      const data = new FormData();
      data.set('action', action);
      data.set('sample', own ? '0' : '1');
      data.set('route', action === 'inspect' ? '' : route);
      data.set('prompt', action === 'inspect' ? '' : prompt.trim());
      data.set(
        'userModule',
        action === 'inspect' || inspection?.framework !== 'next' ? '' : userModule.trim(),
      );
      for (const item of approved.current) {
        data.append('file', item.file, item.file.name);
        data.append('path', item.path);
      }
      const response = await fetch('/api/connect', {
        method: 'POST',
        body: data,
        cache: 'no-store',
        redirect: 'error',
        mode: 'same-origin',
      });
      if (!response.ok) {
        const fault = await response.json().catch(() => null);
        throw Error(fault?.error || '本机服务暂时无法处理这个项目。');
      }
      if (action === 'inspect') {
        const info: Inspection = await response.json();
        setInspection(info);
        setRoute(info.routes.length === 1 ? info.routes[0] : '');
        if (window.innerWidth < 800)
          requestAnimationFrame(() => step2.current?.scrollIntoView({ block: 'start' }));
      } else if (action === 'plan') {
        const info: Plan = await response.json();
        setPlan(info);
        requestAnimationFrame(() => output.current?.scrollIntoView({ block: 'nearest' }));
      } else {
        const file = await response.blob();
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url;
        a.download = (folder?.name || 'copylab') + '-onepay.zip';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        complete(true);
      }
    } catch (e) {
      setError(
        e instanceof TypeError
          ? '请求未完成，请检查本机工作台是否已启动。'
          : (e as Error).message || '操作失败，请重试。',
      );
    } finally {
      setBusy(undefined);
    }
  }
  let offer: Offer | undefined;
  let promptError = '';
  try {
    offer = parsePrompt(prompt);
  } catch (e) {
    promptError = (e as Error).message;
  }
  const valid = offer && route && !blocked;
  const skipped = (folder?.excluded || 0) + (inspection?.skippedEntries || 0);
  return (
    <>
      <header className={s.top}>
        <div className={'shell ' + s.topRow}>
          <a className="brand" href="/">
            <span>
              <Zap size={21} fill="white" />
            </span>
            OnePay
          </a>
          <div className={s.badge}>
            <ShieldCheck size={15} />
            仅限本机 · 不扣款
          </div>
          <a className={s.back} href="/">
            <ArrowLeft size={15} />
            工作台
          </a>
          <a href="/console" className={s.back}>
            开发者控制台
            <ArrowUpRight size={15} />
          </a>
        </div>
      </header>
      <main className={'shell ' + s.main}>
        <div className={s.heading}>
          <div>
            <h1>给已有项目接入收费</h1>
            <p>选择一个 Next.js、Express 或 Hono 接口，用一句话配置次数包。生成独立副本，保留原项目。</p>
          </div>
          <a
            className="btn secondary"
            href="http://127.0.0.1:3192/"
            target="_blank"
            rel="noopener noreferrer"
          >
            <Monitor size={15} />
            体验 CopyLab · 固定免费 1 次<ArrowUpRight size={15} />
          </a>
        </div>
        <div className={s.workspace}>
          <section className={'card ' + s.card}>
            <Step n={1} title="选择项目" done={!!inspection} />
            <div className={s.source}>
              <button aria-pressed={!own} disabled={!!busy} onClick={() => choose(false)}>
                <Layers3 size={17} />
                CopyLab 示例
              </button>
              <button aria-pressed={own} disabled={!!busy} onClick={() => choose(true)}>
                <FolderOpen size={17} />
                我的项目
              </button>
            </div>
            {own ? (
              <div className={s.pick}>
                <input
                  type="file"
                  hidden
                  ref={picker}
                  multiple
                  {...{ webkitdirectory: '' }}
                  onChange={(e) => {
                    select(e.target.files);
                    e.target.value = '';
                  }}
                />
                {folder ? (
                  <>
                    <b>{folder.name}</b>
                    <small>
                      已选 {folder.files.length} 个文件 · {(folder.size / 1048576).toFixed(2)} MiB ·
                      已过滤 {folder.excluded} 个
                    </small>
                  </>
                ) : (
                  <small>选择含 package.json 的 Next.js、Express 或 Hono 项目。</small>
                )}
                <button
                  className="btn secondary"
                  disabled={!!busy}
                  onClick={() => picker.current?.click()}
                >
                  <FolderOpen size={15} />
                  {folder ? '重新选择文件夹' : '选择项目文件夹'}
                </button>
              </div>
            ) : (
              <div className={s.sample}>
                <span>
                  <FileCode2 size={25} />
                </span>
                <div>
                  <b>CopyLab</b>
                  <small>文案改写工具 · Next.js + TypeScript</small>
                </div>
              </div>
            )}
            <div className={s.privacy}>
              <LockKeyhole size={15} />
              <p>
                {own
                  ? '点击检查后才会将筛选过的文件传给本机 127.0.0.1 服务。最多 600 个文件，共 12 MiB。'
                  : '示例已随工作台安装，无需提供文件。'}{' '}
                不执行项目代码。
              </p>
            </div>
            {own && (
              <details className={s.more}>
                <summary>查看过滤范围{folder ? '及文件清单' : ''}</summary>
                <p>
                  忽略隐藏文件、依赖、构建产物、缓存、数据库及常见密钥。检查前还会扫描疑似凭证。浏览器无法完整识别文件系统链接，请选择无链接的源码目录，或使用命令行严格检查。分享副本前请自行复核。
                </p>
                {folder && (
                  <div className={s.files}>
                    {folder.files.map((item) => (
                      <code key={item.path}>{item.path}</code>
                    ))}
                  </div>
                )}
              </details>
            )}
            {error && !inspection && <Notices items={[error]} urgent />}
            <button
              className={'btn block ' + (inspection ? 'secondary' : 'primary')}
              disabled={!!busy || (own && !folder)}
              onClick={() => request('inspect')}
            >
              {busy === 'inspect' ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <ScanSearch size={17} />
              )}
              检查项目
            </button>
            {inspection && (
              <div className={s.facts}>
                <h3>检查结果</h3>
                <dl>
                  <div>
                    <dt>应用目录</dt>
                    <dd>
                      {inspection.framework === 'next'
                        ? inspection.app
                        : inspection.framework === 'hono'
                          ? 'Hono'
                          : 'Express'}
                    </dd>
                  </div>
                  <div>
                    <dt>文件</dt>
                    <dd>
                      已纳入 {inspection.includedFiles} · 已跳过 {skipped}
                    </dd>
                  </div>
                  <div>
                    <dt>可用 POST</dt>
                    <dd>{inspection.routes.length} 个</dd>
                  </div>
                  <div>
                    <dt>身份依赖</dt>
                    <dd>{inspection.auth.join('、') || '未识别'}</dd>
                  </div>
                  <div>
                    <dt>存储依赖</dt>
                    <dd>{inspection.storage.join('、') || '未识别'}</dd>
                  </div>
                  {!!inspection.payments &&
                    (inspection.payments.packages.length > 0 ||
                      inspection.payments.routes.length > 0) && (
                      <div>
                        <dt>已有支付</dt>
                        <dd>
                          {[...inspection.payments.packages, ...inspection.payments.routes].join('、')}
                        </dd>
                      </div>
                    )}
                </dl>
                {!!inspection.skippedRoutes.length && (
                  <details className={s.more}>
                    <summary>跳过的路由 · {inspection.skippedRoutes.length}</summary>
                    {inspection.skippedRoutes.map((r) => (
                      <p key={r.file}>
                        <code>{r.file}</code> {r.reason}
                      </p>
                    ))}
                  </details>
                )}
                <Notices items={inspection.issues} urgent />
                <Notices items={inspection.warnings} />
              </div>
            )}
          </section>
          <section className={'card ' + s.card} ref={step2}>
            <Step n={2} title="配置收费规则" done={!!plan} />
            <label className={s.field}>
              收费入口
              <div className={s.select}>
                <select
                  disabled={!!busy || blocked}
                  value={route}
                  onChange={(e) => {
                    resetPlan();
                    setRoute(e.target.value);
                  }}
                >
                  <option value="">
                    {!inspection
                      ? '先检查项目，识别 POST 入口'
                      : !inspection.routes.length
                        ? '未找到可用的 POST 路由'
                        : '选择要收费的 POST 路由'}
                  </option>
                  {inspection?.routes.map((r) => (
                    <option key={r} value={r}>
                      POST {r}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} />
              </div>
            </label>
            {inspection && !inspection.routes.length && (
              <Notices
                items={[
                  '请使用静态 /api/... POST 接口。Next.js 请导出 POST，Express 或 Hono 请用 app.post 注册内联处理函数。',
                ]}
                urgent
              />
            )}
            <label className={s.field}>
              <span>
                <Sparkles size={15} />
                收费指令
              </span>
              <textarea
                rows={3}
                disabled={!!busy}
                value={prompt}
                maxLength={600}
                onChange={(e) => {
                  resetPlan();
                  write(e.target.value);
                }}
              />
            </label>
            {offer ? (
              <div className={s.preview}>
                <span>
                  免费次数<b>{offer.free} 次</b>
                </span>
                <span>
                  每包用量<b>{offer.pack} 次</b>
                </span>
                <span>
                  支付宝<b>{money('alipay', offer.cny)}</b>
                </span>
                <span>
                  Creem<b>{money('creem', offer.usd)}</b>
                </span>
              </div>
            ) : (
              <Notices items={[promptError]} urgent />
            )}
            {inspection && inspection.framework !== 'next' ? (
              <small className={s.helper}>
                Express 和 Hono 使用本机浏览器演示身份，仅支持模拟次数包。
              </small>
            ) : (
              <>
                {' '}
                <label className={s.field}>
                  服务端身份模块（选填）
                  <input
                    placeholder="例如 src/lib/server-user.ts"
                    value={userModule}
                    disabled={!!busy}
                    onChange={(e) => {
                      resetPlan();
                      setModule(e.target.value);
                    }}
                  />
                </label>
                <small className={s.helper}>
                  填写相对项目根目录的路径。导出 userFor(req) 返回已认证用户 ID 或
                  null。留空将使用浏览器演示身份。
                </small>
              </>
            )}
            {error && inspection && !plan && <Notices items={[error]} urgent />}
            <button
              className="btn primary block"
              disabled={!!busy || !valid}
              onClick={() => request('plan')}
            >
              {busy === 'plan' ? <LoaderCircle size={16} className="spin" /> : <Code2 size={17} />}
              预览改动
              <ArrowRight size={16} />
            </button>
            <small className={s.helper}>仅用于本地模拟。一个静态入口，一次性购买，不自动续费。</small>
          </section>
        </div>
        {plan && (
          <section className={'card ' + s.card + ' ' + s.output} ref={output}>
            <div className={s.full}>
              <Step n={3} title="检查改动并下载" done={downloaded} />
            </div>
            <div>
              <p className={s.summary}>
                <code>POST {plan.route}</code> · 共 {plan.changes.length} 个文件改动
              </p>
              <div className={s.files}>
                {plan.changes.map((change) => (
                  <code key={change.path}>
                    <i data-mod={change.kind === 'M'}>{change.kind === 'M' ? '修改' : '新增'}</i>
                    {change.path}
                  </code>
                ))}
              </div>
            </div>
            <div>
              <div className={s.bridge}>
                <CircleCheck size={17} />
                {plan.bridge
                  ? '已接入购买弹窗，支持同源 fetch 请求。'
                  : '已生成 /onepay 页面，需手动接入弹窗。'}
              </div>
              <Notices items={plan.warnings} />
              <p className={s.guide}>
                解压 ZIP，检查副本中的 onepay/README.md、原项目安装脚本和依赖。使用 Node.js 22.13
                或以上版本。以下为 npm 示例，在副本目录运行。
              </p>
              <Commands sample={!own} />
              <p className={s.guide}>
                打开本机应用，试用收费功能。免费次数用尽后完成模拟购买，访问 /onepay 核对额度。
                {own
                  ? '其他包管理器请沿用原项目命令。'
                  : '副本运行在 http://127.0.0.1:3193/ ，与已启动的示例分开。'}
              </p>
              {error && <Notices items={[error]} urgent />}
              <button
                className="btn primary block"
                disabled={!!busy}
                onClick={() => request('download')}
              >
                {busy === 'download' ? (
                  <LoaderCircle className="spin" size={16} />
                ) : (
                  <Download size={16} />
                )}
                下载收费副本
              </button>
              {downloaded && (
                <small className={s.helper} role="status">
                  已发起 ZIP 下载，原项目未修改。
                </small>
              )}
            </div>
          </section>
        )}
      </main>
    </>
  );
}
