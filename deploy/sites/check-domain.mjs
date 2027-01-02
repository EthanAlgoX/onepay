import { pathToFileURL } from 'node:url';

const pages = {
  '/': 'OnePay · 一句话给 AI 应用接入收费',
  '/pricing': '公开定价 · OnePay',
  '/en': 'OnePay · Billing for AI apps',
  '/en/pricing': 'Pricing · OnePay',
  '/marketplace': '开发者应用市场 · OnePay',
  '/en/marketplace': 'Developer marketplace · OnePay',
  '/start': '一句话接入 · OnePay',
  '/en/start': 'Quick start · OnePay',
  '/integrations': 'AI 开发工具接入 · OnePay',
  '/docs': '开发者文档 · OnePay',
  '/deploy': '自助部署 · OnePay',
  '/demo': '交互演示 · OnePay',
};

export function originOf(input) {
  // Reject paths, credentials and noncanonical URLs before probing either host.
  const url = URL.parse(input);
  if (
    url?.protocol !== 'https:' ||
    (input !== url.origin && input !== url.origin + '/') ||
    url.port ||
    url.hostname.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname)
  ) {
    throw Error('Expected a lowercase HTTPS domain without credentials, port, path, query or fragment.');
  }
  return url.origin;
}

async function check(origin, request) {
  async function get(path, status, type) {
    let response;
    try {
      response = await request(origin + path, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw Error(path + ' HTTPS request failed');
    }
    if (response.status !== status)
      throw Error(path + ' expected HTTP ' + status + ', received ' + response.status);
    if (type && response.headers.get('content-type')?.split(';')[0].trim() !== type)
      throw Error(path + ' expected ' + type);
    return response;
  }

  const healthResponse = await get('/healthz', 200, 'application/json');
  const health = await healthResponse.json().catch(() => null);
  if (
    healthResponse.headers.get('X-OnePay-Environment') !== 'test' ||
    health?.ok !== true ||
    health.mode !== 'test' ||
    health.planMode !== 'mock' ||
    health.storage !== 'd1'
  )
    throw Error('/healthz expected a healthy OnePay test deployment with mock plans and D1');

  for (const [path, title] of Object.entries(pages)) {
    const html = await (await get(path, 200, 'text/html')).text();
    if (!html.includes('<title>' + title + '</title>')) throw Error(path + ' unexpected page title');
  }
  for (const slug of ['plans', 'referrals']) {
    const path = '/' + slug;
    const location = (await get(path, 307)).headers.get('location');
    const expected = '/login?next=' + slug;
    if (location !== expected && location !== origin + expected)
      throw Error(path + ' expected a same-origin login redirect preserving the destination');
  }
  // Check the two framing policies without sending a real link or credentials.
  for (const [path, ancestors] of [
    ['/embed/invalid', 'https:'],
    ['/pay/invalid', "'none'"],
  ]) {
    const response = await get(path, 404, 'text/html');
    await response.body?.cancel();
    const directives =
      response.headers
        .get('content-security-policy')
        ?.split(';')
        .map((s) => s.trim()) ?? [];
    if (!directives.includes('frame-ancestors ' + ancestors))
      throw Error(path + ' unexpected framing policy');
  }
  for (const path of [
    '/console/referrals',
    '/ops-api/projects',
    '/ops-api/monitor',
    '/ops-api/dashboard',
    '/ops-api/commercial',
    '/ops-api/growth',
    '/console/projects/prj_' + '0'.repeat(32) + '/brand',
    '/console/projects/prj_' + '0'.repeat(32) + '/notifications',
    '/console/projects/prj_' + '0'.repeat(32) + '/domain',
    '/console/projects/prj_' + '0'.repeat(32) + '/meter',
    ...['environment', 'enrollment', 'refunds', 'reconciliation'].map(
      (slug) => '/console/projects/prj_' + '0'.repeat(32) + '/' + slug,
    ),
    '/ops-api/projects/prj_' + '0'.repeat(32) + '/enrollment',
    '/v1/meter',
  ]) {
    const response = await get(path, 401, 'application/json');
    await response.body?.cancel();
    if (!/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get('cache-control') ?? ''))
      throw Error(path + ' missing no-store');
  }
}

export async function checkDomains(inputs, request = fetch) {
  if (inputs.length < 1 || inputs.length > 2)
    throw Error('Usage: node deploy/sites/check-domain.mjs https://domain [https://second-domain]');
  const origins = inputs.map(originOf);
  if (new Set(origins).size !== origins.length) throw Error('Provide distinct domains.');
  const results = await Promise.allSettled(origins.map((origin) => check(origin, request)));
  const failures = results.flatMap((result, i) =>
    result.status === 'rejected' ? [origins[i] + ' ' + result.reason.message] : [],
  );
  if (failures.length) throw Error(failures.join('\n'));
  return origins;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    for (const origin of await checkDomains(process.argv.slice(2)))
      console.log('PASS', origin, 'HTTPS · OnePay pages · login · private APIs · test/mock/D1');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
