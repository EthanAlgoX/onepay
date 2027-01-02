import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDomains } from '../deploy/sites/check-domain.mjs';
import { isPublicPreview } from './read-only-preview.mjs';

test('browser previews allow only exact OnePay origins, never other tenants or URL prefixes', () => {
  for (const base of ['https://onepay-beta.firmsaffron7.chatgpt.site', 'https://onepay.runs-at.dev']) {
    assert.equal(isPublicPreview(base), true);
    for (const value of [
      base + '.example',
      base + '@example.org',
      base + '/path',
      base.replace('https:', 'http:'),
    ])
      assert.equal(isPublicPreview(value), false);
  }
  assert.equal(isPublicPreview('https://another.runs-at.dev'), false);
});

const hosts = ['https://new.example', 'https://original.example'];
const titles = {
  '/': 'OnePay · 一句话给 AI 应用接入收费',
  '/demo': '交互演示 · OnePay',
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
};
const healthy = { ok: true, mode: 'test', planMode: 'mock', storage: 'd1' };
function fixture(url) {
  const { origin, pathname } = new URL(url);
  if (pathname === '/healthz')
    return Response.json(healthy, { headers: { 'X-OnePay-Environment': 'test' } });
  if (pathname in titles)
    return new Response('<title>' + titles[pathname] + '</title>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  if (['/plans', '/referrals'].includes(pathname))
    return new Response(null, {
      status: 307,
      headers: { location: (pathname === '/plans' ? origin : '') + '/login?next=' + pathname.slice(1) },
    });
  if (['/embed/invalid', '/pay/invalid'].includes(pathname))
    return new Response('', {
      status: 404,
      headers: {
        'content-type': 'text/html',
        'content-security-policy':
          "default-src 'none'; frame-ancestors " +
          (pathname.startsWith('/embed/') ? 'https:' : "'none'"),
      },
    });
  if (
    [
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
    ].includes(pathname)
  )
    return Response.json({}, { status: 401, headers: { 'cache-control': 'private, no-store' } });
  throw Error('Unexpected request');
}

test('probes both HTTPS origins independently using only anonymous GETs without following redirects', async () => {
  const calls = [];
  const verified = await checkDomains([hosts[0] + '/', hosts[1]], (url, options) => {
    calls.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers, undefined);
    assert.equal(options.body, undefined);
    return fixture(url);
  });
  assert.deepEqual(verified, hosts);
  assert.equal(new Set(calls).size, 66);
});

test('validates both domains before issuing any requests', async () => {
  let calls = 0;
  for (const inputs of [
    [],
    [...hosts, hosts[0]],
    [hosts[0], hosts[0] + '/'],
    ...[
      'http://a.example',
      'https://a.example:8080',
      'https://user:pass@a.example',
      'https://a.example/?token=1',
      'https://a.example/#fragment',
      'https://a.example/a/..',
      'https://a.example/path',
      'https://127.0.0.1',
      'https://localhost',
      'https://-invalid.example',
      'https://a.example\\',
      'invalid',
    ].map((host) => [hosts[0], host]),
  ])
    await assert.rejects(
      checkDomains(inputs, () => calls++),
      /Usage|Expected|distinct/,
    );
  assert.equal(calls, 0);
});

test('stops before page checks if the service is unhealthy, live, or missing D1', async () => {
  for (const patch of [{ ok: false }, { mode: 'live' }, { planMode: 'live' }, { storage: 'local' }]) {
    let calls = 0;
    await assert.rejects(
      checkDomains([hosts[0]], () => {
        calls++;
        return Response.json({ ...healthy, ...patch }, { headers: { 'X-OnePay-Environment': 'test' } });
      }),
      /test deployment/,
    );
    assert.equal(calls, 1);
  }
});

test('rejects a wrong site, unsafe login destination, and public or cacheable APIs on either origin', async () => {
  const redirect = (location) => new Response(null, { status: 307, headers: { location } });
  for (const [path, replacement, expected] of [
    ['/healthz', Response.json(healthy), /test deployment/],
    [
      '/healthz',
      Response.json(healthy, { headers: { 'X-OnePay-Environment': 'live' } }),
      /test deployment/,
    ],
    ['/', redirect(hosts[1]), /expected HTTP 200/],
    ['/pricing', fixture(hosts[0] + '/demo'), /page title/],
    ['/demo', Response.json({}), /expected text\/html/],
    ['/plans', redirect(hosts[1] + '/login?next=plans'), /same-origin/],
    ['/referrals', redirect('/login?next=plans'), /same-origin/],
    ['/console/referrals', Response.json({}), /expected HTTP 401/],
    ['/ops-api/monitor', Response.json({}), /expected HTTP 401/],
    ['/ops-api/commercial', Response.json({}), /expected HTTP 401/],
    ['/pay/invalid', fixture(hosts[0] + '/embed/invalid'), /unexpected framing policy/],
    [
      '/ops-api/projects',
      Response.json({}, { status: 401, headers: { 'cache-control': 'x-no-store' } }),
      /missing no-store/,
    ],
  ]) {
    await assert.rejects(
      checkDomains(hosts, (url) => (url === hosts[0] + path ? replacement : fixture(url))),
      expected,
    );
  }
  await assert.rejects(
    checkDomains(hosts, (url) => {
      if (url.startsWith(hosts[1])) throw Error('non-public details');
      return fixture(url);
    }),
    /^Error: https:\/\/original\.example \/healthz HTTPS request failed$/,
  );
});
