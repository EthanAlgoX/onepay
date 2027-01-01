// Build both the account switch and the sign-in callback from the same allowlist.
// Never forward an arbitrary URL, an invite, or other query parameters to login.
const pages = {
  merchant: '工作台',
  developer: '接入向导',
  usage: '用量统计',
  plans: '开发者套餐',
  analytics: '经营分析',
  referrals: '邀请返佣',
} as const;

export type PageQuery = Record<string, string | string[] | undefined>;

export function accessPaths(next: unknown, project?: unknown) {
  const valid = typeof next === 'string' && Object.hasOwn(pages, next);
  const slug = valid ? (next as keyof typeof pages) : 'merchant';
  const id =
    valid &&
    (slug === 'merchant' || slug === 'developer' || slug === 'usage') &&
    typeof project === 'string' &&
    /^prj_[0-9a-f]{32}$/.test(project)
      ? project
      : '';
  const query = slug === 'merchant' && !id ? '' : '?next=' + slug + (id ? '&project=' + id : '');
  return {
    returnTo: '/' + slug + (id ? '?project=' + id : ''),
    login: '/login' + query,
    signup: '/signup' + query,
    label: pages[slug],
  };
}
