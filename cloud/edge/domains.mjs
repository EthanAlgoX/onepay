import { check, fields, random, stateOp, projectOp } from './api.mjs';
import { EdgeError } from './book.mjs';
import { shopWorker } from './shop-worker.mjs';

const scope = 'id=? AND owner=?';
const month = 30 * 86400000;
const stale = () => {
  throw new EdgeError(409, 'domain_changed', '域名设置有变化，请刷新后重试。');
};
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
function host(value, origin) {
  check(typeof value === 'string' && value.length <= 235);
  const domain = value.trim().toLowerCase();
  const parts = domain.split('.');
  check(
    parts.length >= 3 &&
      parts.every((p) => label.test(p)) &&
      /^[a-z]{2,63}$/.test(parts.at(-1)) &&
      !['invalid', 'internal', 'example', 'localhost', 'local', 'test', 'arpa', 'onion'].includes(
        parts.at(-1),
      ) &&
      !['onepay.runs-at.dev', 'onepay-beta.firmsaffron7.chatgpt.site', new URL(origin).hostname].some(
        (h) => domain === h || domain.endsWith('.' + h),
      ),
    '请只填专用公网子域名，例如 pay.example.com，勿包含协议、端口或路径。',
  );
  return domain;
}
const record = (entry) => '_onepay.' + entry.domain;
const proof = (entry) => 'onepay-verify=' + entry.nonce;

async function resolve(entry, lookup) {
  const name = record(entry);
  try {
    const response = await lookup('https://dns.google/resolve?name=' + name + '&type=TXT', {
      headers: { Accept: 'application/dns-json' },
      method: 'GET',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok || response.redirected) throw Error();
    const result = await response.json();
    if (result.Status !== 0 && result.Status !== 3) throw Error();
    return (
      result.Status === 0 &&
      !result.TC &&
      !!result.Answer?.some(
        (answer) =>
          answer.type === 16 &&
          answer.name?.toLowerCase().replace(/\.$/, '') === name &&
          [proof(entry), '"' + proof(entry) + '"'].includes(answer.data),
      )
    );
  } catch {
    throw new EdgeError(503, 'dns_unavailable', '域名查询暂时不可用，请稍后重试。');
  }
}
export function activeDomain(state, now = Date.now()) {
  const entry = state.shopDomain;
  return entry?.until > now ? entry : null;
}

export async function merchantDomain(db, origin, owner, id, input, config = {}) {
  const op = (fn) => stateOp(db, scope, [id, owner], (state, row) => fn(state, row));
  const report = (state) => {
    const entry = state.shopDomain;
    const active = activeDomain(state);
    const upstream = config.shopOrigin ?? origin;
    return {
      revision: state.shopRevision ?? 0,
      entry: entry
        ? {
            domain: entry.domain,
            record: record(entry),
            value: proof(entry),
            verified: !!active,
            expiresAt: entry.until ?? null,
            retryAt: (state.domainCheckedAt ?? 0) + 30000,
            worker:
              active && upstream.startsWith('https://')
                ? shopWorker(upstream, id, entry.domain, entry.binding)
                : null,
          }
        : null,
    };
  };
  if (input === undefined) return op(report);
  fields(input, ['action', 'revision', 'domain', 'confirm']);
  const { action, revision } = input;
  check(['configure', 'remove', 'verify'].includes(action) && Number.isSafeInteger(revision));
  const match = (state) => {
    if ((state.shopRevision ?? 0) !== revision) stale();
  };
  if (action !== 'verify') {
    fields(
      input,
      action === 'configure'
        ? ['action', 'revision', 'domain', 'confirm']
        : ['action', 'revision', 'confirm'],
    );
    check(input.confirm === true);
    return projectOp(db, origin, scope, [id, owner], (_book, _project, _row, state) => {
      match(state);
      if (action === 'remove') delete state.shopDomain;
      else {
        check(!state.shopDomain, '请先移除已有域名。');
        state.shopDomain = {
          domain: host(input.domain, origin),
          nonce: random(24),
          binding: random(24),
        };
      }
      state.shopRevision = revision + 1;
      return report(state);
    });
  }
  fields(input, ['action', 'revision']);
  // Reserve a check before doing I/O. Never query arbitrary merchant URLs or
  // perform a network request inside a CAS retry.
  const entry = await op((state) => {
    match(state);
    check(state.shopDomain, '请先添加域名。');
    if ((state.domainCheckedAt ?? 0) + 30000 > Date.now())
      throw new EdgeError(429, 'dns_cooldown', '请间隔 30 秒再验证。');
    state.domainCheckedAt = Date.now();
    state.shopDomain.checked = state.domainCheckedAt;
    return state.shopDomain;
  });
  const found = await resolve(entry, config.dnsFetch ?? fetch);
  if (!found)
    throw new EdgeError(
      409,
      'dns_pending',
      '尚未查到匹配的 TXT 记录。请检查主机名和值，等待解析生效后重试。',
    );
  return op((state) => {
    match(state);
    if (state.shopDomain?.nonce !== entry.nonce || state.shopDomain.checked !== entry.checked) stale();
    state.shopDomain.until = Date.now() + month;
    state.shopRevision = revision + 1;
    return report(state);
  });
}
