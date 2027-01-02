'use client';

import { useState } from 'react';
import { ProductPage, ProductLink, github } from './Marketing';
import { buildCommand, matchReceipt, sentence } from './quick-start.mjs';

const offers = [
  { free: 3, pack: 20, cny: 1990, usd: 499 },
  { free: 1, pack: 50, cny: 4900, usd: 990 },
  { free: 0, pack: 10, cny: 990, usd: 199 },
];
const hints = {
  quote: [
    '请写明免费次数、次数包和两地价格。只支持一次性次数包。',
    'Include free uses, pack size and both prices. Only one-time packs are supported.',
  ],
  secret: [
    '请移除密钥等敏感内容。这里无需任何凭据。',
    'Remove sensitive text. No credentials are needed.',
  ],
  name: [
    '请用 1–32 位小写字母、数字或连字符，开头不能是连字符。',
    'Use 1–32 lowercase letters, digits or hyphens. Start with a letter or digit.',
  ],
  route: [
    '请填写静态 POST 路径，例如 /api/rewrite。不要输入网址或查询参数。',
    'Use a static POST path like /api/rewrite without a host or query.',
  ],
  plan: ['请先修正上方的接入配置。', 'Correct the setup above first.'],
  invalid: [
    '请粘贴完整的本地 integrate JSON 结果，不要包含终端提示符或日志。',
    'Paste just the local integrate JSON object, without prompts or logs.',
  ],
  price: [
    '定价与上方不一致。请核对免费次数、次数包和两地价格。',
    'Pricing differs. Compare the trial, pack size and both prices.',
  ],
  endpoint: [
    '接口或示例配置不一致。请核对原项目和 POST 路径。',
    'Target mismatch. Check the source project and POST route.',
  ],
  action: [
    '结果与当前操作不一致。请核对预检、生成或复验选项。',
    'Result does not match the selected action. Check your command.',
  ],
  source: [
    '请在项目根目录运行 npx https://onepay.runs-at.dev/cli.tgz inspect --json，再指定一个支持的 POST 路径。',
    'Run npx https://onepay.runs-at.dev/cli.tgz inspect --json at the project root and select a supported POST route.',
  ],
  copy: [
    '旧副本与当前配置或源码不匹配。保留它，换一个副本后缀重新生成。',
    'Keep the old copy. Choose a new suffix and generate a separate copy.',
  ],
  retained: [
    '已保留新副本，但验收未通过。请勿启动，先查看终端错误并检查副本。',
    'A new copy was kept after verification failed. Do not run it. Review the terminal error and files.',
  ],
  failed: [
    '命令未完成。请检查本地终端的错误提示。',
    'Command failed. Review the error in your local terminal.',
  ],
  missing: [
    '找不到副本。请先从原目录生成，或检查副本后缀。',
    'No copy found. Generate one from the original directory or check the suffix.',
  ],
  preflight: [
    '这只是预检结果。请选择「生成并验收」并运行新命令。',
    'This is a preflight. Select Create & verify and run the new command.',
  ],
  incomplete: [
    '缺少源码比对、文件校验或双渠道模拟通过记录。',
    'Missing a successful source comparison, file check or payment simulation.',
  ],
  checked: [
    '预检结果匹配。未写文件，请切换到「生成并验收」。',
    'Preflight matches. No files written. Select Create & verify next.',
  ],
  passed: [
    '源码比对与双渠道模拟均通过。请审阅副本，再启动应用检查业务流程。',
    'Source comparison and both simulations passed. Review the copy before running your app.',
  ],
  manual: [
    '源码比对与双渠道模拟均通过。还需手动接入前端购买入口。',
    'Source comparison and both simulations passed. Connect the purchase button manually.',
  ],
};
type Hint = keyof typeof hints;
export default function QuickStart({ english: en = false }: { english?: boolean }) {
  const t = (zh: string, eng: string) => (en ? eng : zh);
  const [text, setText] = useState(sentence(offers[0], en));
  const [demo, setDemo] = useState(true);
  const [route, setRoute] = useState('');
  const [name, setName] = useState('');
  const [action, setAction] = useState('integrate');
  const [input, setInput] = useState('');
  const [clipboard, setClipboard] = useState({ command: '', success: false });
  const plan = buildCommand({ text, demo, route, name, action, english: en });
  const { command, offer } = plan;
  const status = input.trim() ? matchReceipt(input, plan) : null;
  const hint = (key: Hint) => hints[key][en ? 1 : 0];
  const error =
    plan.error === 'quote' && plan.hint && /^[\x00-\x7F]/.test(plan.hint) === en
      ? plan.hint
      : plan.error
        ? hint(plan.error as Hint)
        : '';
  const copied = !!command && clipboard.command === command;
  const target =
    (demo ? 'copylab-onepay' : '../<' + t('项目名', 'project') + '>-onepay') +
    (plan.command && name ? '-' + name : '') +
    '/paid';
  async function copy() {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setClipboard({ command, success: true });
    } catch {
      setClipboard({ command, success: false });
    }
  }
  return (
    <ProductPage current="start" english={en}>
      <div className="qs">
        <div className="mk-wrap">
          <div className="qs-intro">
            <span className="qs-kicker">ONEPAY CLI &nbsp; / &nbsp; V2.1</span>
            <h1>
              {t('一句话接入', 'Set up billing ')}
              <em>{t('模拟收费', 'in one prompt')}</em>
            </h1>
            <p>
              {t(
                '写下价格，复制命令，在本机生成并验收项目副本。无需账号或支付密钥。',
                'Describe your pricing, then run one command to build and verify a local copy. No account or keys required.',
              )}
            </p>
          </div>
          <div className="qs-grid">
            <section className="qs-card">
              <h2>
                <span>1</span>
                {t('设定收费规则', 'Set your pricing')}
              </h2>
              <div className="qs-switch" role="group" aria-label={t('项目来源', 'Project source')}>
                {[true, false].map((value) => (
                  <button
                    type="button"
                    key={String(value)}
                    aria-pressed={demo === value}
                    onClick={() => {
                      setDemo(value);
                      setInput('');
                    }}
                  >
                    {value ? t('试用 CopyLab', 'Try CopyLab') : t('我的项目', 'My project')}
                  </button>
                ))}
              </div>
              <label htmlFor="qs-text">{t('用一句话描述定价', 'Your pricing prompt')}</label>
              <textarea
                autoComplete="off"
                spellCheck={false}
                id="qs-text"
                rows={3}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="qs-presets">
                {offers.map((item, i) => (
                  <button
                    type="button"
                    aria-pressed={text === sentence(item, en)}
                    key={i}
                    onClick={() => setText(sentence(item, en))}
                  >
                    {[t('文案改写', 'Writing'), t('图片生成', 'Images'), t('无免费额度', 'No trial')][i]}
                  </button>
                ))}
              </div>
              {!demo && (
                <>
                  <label htmlFor="qs-route">
                    {t('目标接口 · 多个入口时必填', 'POST route · required for multiple routes')}
                  </label>
                  <input
                    autoComplete="off"
                    spellCheck={false}
                    id="qs-route"
                    value={route}
                    placeholder="/api/rewrite"
                    onChange={(e) => setRoute(e.target.value)}
                  />
                  <small>Next.js App Router · Express · Hono</small>
                </>
              )}
              <div className="qs-fields">
                <div>
                  <label htmlFor="qs-action">{t('操作', 'Action')}</label>
                  <select
                    id="qs-action"
                    value={action}
                    onChange={(e) => {
                      setAction(e.target.value);
                      setInput('');
                    }}
                  >
                    <option value="integrate">{t('生成并验收', 'Create & verify')}</option>
                    <option value="check">{t('只预检', 'Preflight only')}</option>
                    <option value="verify">{t('只复验', 'Verify only')}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="qs-name">{t('副本后缀 · 可选', 'Suffix · optional')}</label>
                  <input
                    id="qs-name"
                    autoComplete="off"
                    spellCheck={false}
                    value={name}
                    placeholder={t('例如 demo2', 'e.g. demo2')}
                    onChange={(e) => {
                      setName(e.target.value);
                      setInput('');
                    }}
                  />
                </div>
              </div>
              <small>
                {t(
                  '只支持终身免费额度和一次性次数包。输入仅在本页处理，请勿粘贴密钥。',
                  'Lifetime trial and one-time packs only. Inputs stay on this page. Never paste secrets.',
                )}
              </small>
            </section>
            <section className="qs-card qs-out">
              <h2>
                <span>2</span>
                {t('在终端运行', 'Run in a terminal')}
                <b>{t('仅模拟', 'Mock only')}</b>
              </h2>
              {offer && command ? (
                <>
                  <dl className="qs-prices">
                    <div>
                      <dt>{t('免费次数', 'Free uses')}</dt>
                      <dd>{offer.free}</dd>
                    </div>
                    <div>
                      <dt>{t('每包次数', 'Pack size')}</dt>
                      <dd>{offer.pack}</dd>
                    </div>
                    <div>
                      <dt>{t('支付宝', 'Alipay')}</dt>
                      <dd>¥{(offer.cny / 100).toFixed(2)}</dd>
                    </div>
                    <div>
                      <dt>Creem</dt>
                      <dd>${(offer.usd / 100).toFixed(2)}</dd>
                    </div>
                  </dl>
                  <p>
                    {demo
                      ? t('打开一个空目录', 'Open an empty folder')
                      : t('打开可信项目的根目录', 'Open your trusted project root')}{' '}
                    · Node.js 22.13+ & npm
                  </p>
                  <div className="qs-terminal">
                    <div>
                      <strong>❯_ &nbsp; {t('终端', 'Terminal')}</strong>
                      <button type="button" onClick={copy}>
                        {copied
                          ? clipboard.success
                            ? t('已复制', 'Copied')
                            : t('请手动复制', 'Copy manually')
                          : t('复制命令', 'Copy command')}
                      </button>
                    </div>
                    <code tabIndex={0}>{command}</code>
                  </div>
                  <small>
                    {t('副本位置', 'Copy location')} &nbsp; <code>{target}</code>
                  </small>
                  <small>
                    {action === 'integrate'
                      ? t(
                          '重复运行只复验已有副本，发现差异会停止。',
                          'Reruns verify the existing copy and stop on differences.',
                        )
                      : action === 'check'
                        ? t(
                            '只检查接入条件，不生成副本。',
                            'Checks prerequisites without creating a copy.',
                          )
                        : t(
                            '复验时请回到生成副本时的原目录。',
                            'Return to the original directory for verification.',
                          )}
                  </small>
                </>
              ) : (
                <p className="qs-issue" role="alert">
                  {error}
                </p>
              )}
            </section>
          </div>
          <section className="qs-card qs-review">
            <div>
              <h2>
                <span>3</span>
                {t('核对验收结果', 'Check your result')}
              </h2>
              <p>
                {t(
                  '可选。粘贴终端输出的 JSON，核对报价、接口和模拟记录。',
                  'Optional. Paste the JSON output to compare prices, route and simulations.',
                )}
              </p>
              <small>
                {t(
                  '只核对所填内容，无法证明来源。CLI 不会运行你的应用或真实扣款。',
                  'This checks the pasted data only. The CLI never runs your app or charges anyone.',
                )}
              </small>
            </div>
            <div>
              <textarea
                aria-label={t('验收 JSON', 'Result JSON')}
                id="qs-result"
                autoComplete="off"
                spellCheck={false}
                rows={3}
                value={input}
                placeholder={'{ "mode": "local", ... }'}
                onChange={(e) => setInput(e.target.value)}
              />
              {status && (
                <div className="qs-feedback">
                  <p role="status" data-ok={['checked', 'passed', 'manual'].includes(status)}>
                    {hint(status)}
                  </p>
                  <button type="button" onClick={() => setInput('')}>
                    {t('清空', 'Clear')}
                  </button>
                </div>
              )}
            </div>
          </section>
          <div className="qs-more">
            <a href={github + '/releases/tag/v2.1.0'}>
              {t('下载 CLI 和 VS Code 插件', 'CLI & VS Code downloads')} ↗
            </a>
            <ProductLink href="/integrations">
              {t('连接 AI 助手', 'Connect an AI assistant')}
            </ProductLink>
            <ProductLink href={en ? '/en/marketplace' : '/marketplace'}>
              {t('选择示例项目', 'Explore example projects')}
            </ProductLink>
            <a href={github + '/blob/main/' + (en ? 'README.en.md' : 'docs/cli.md')}>
              {t('CLI 使用指南', 'CLI guide')} ↗
            </a>
          </div>
        </div>
      </div>
    </ProductPage>
  );
}
