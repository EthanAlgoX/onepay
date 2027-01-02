import test from 'node:test';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../deploy/sites/sync.mjs', import.meta.url));
function fixture(t, origin = '') {
  const path = mkdtempSync(join(tmpdir(), 'onepay-sites-test-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  for (const folder of ['app', '.openai', 'db', 'public']) mkdirSync(join(path, folder));
  const identity = JSON.stringify({ project_id: 'example', d1: 'DB', r2: null });
  writeFileSync(join(path, '.openai/hosting.json'), identity);
  writeFileSync(join(path, 'package.json'), JSON.stringify({ devDependencies: { vinext: 'example' } }));
  const read = (file) => readFileSync(join(path, file), 'utf8');
  return {
    read,
    sync(...args) {
      execFileSync(process.execPath, [script, path, ...args], {
        stdio: 'pipe',
        env: { ...process.env, ONEPAY_PUBLIC_ORIGIN: origin },
      });
      assert.equal(read('.openai/hosting.json'), identity);
      return read('app/[...onepay]/route.ts');
    },
  };
}

test('a private OnePay Site keeps sign-in at the root and cannot enable service grants', (t) => {
  const { read, sync } = fixture(t);
  const route = sync();
  assert.doesNotMatch(route, /ONEPAY_SERVICE_GRANTS|ONEPAY_RESEND_KEY|ONEPAY_MAIL_FROM/);
  assert.throws(() => read('app/developer/page.tsx'), { code: 'ENOENT' });
  assert.throws(() => read('onepay/cloud/edge/explorer.mjs'), { code: 'ENOENT' });
  assert.match(read('onepay/cloud/edge/onboarding.ts'), /onepay_check_connect/);
  assert.match(read('onepay/cloud/edge/reconciliation.mjs'), /export function compareStatement/);
  assert.match(route, /environmentGuard\(req,env\)/);
  assert.match(read('onepay/cloud/edge/quote.ts'), /function readOffer/);
  assert.match(read('onepay/lib/agent-route.mjs'), /validRoute/);
  assert.throws(() => read('app/recover/page.tsx'), { code: 'ENOENT' });
  assert.throws(() => read('app/security/page.tsx'), { code: 'ENOENT' });
  for (const slug of [
    'demo',
    'pricing',
    'en',
    'en/pricing',
    'marketplace',
    'en/marketplace',
    'start',
    'en/start',
    'integrations',
    'deploy',
    'docs',
    'referrals',
  ])
    assert.throws(() => read('app/' + slug + '/page.tsx'), { code: 'ENOENT' });
  assert.doesNotMatch(read('db/schema.ts'), /merchant_referrals/);
  assert.match(read('app/page.tsx'), /requireChatGPTUser\('\/'\)/);
  assert.throws(() => sync('--service-grants'));
  assert.throws(() => sync('--public-beta', '--unknown'));
});
test('a public Site requires login at the merchant route and provisions only on explicit opt-in', (t) => {
  const { read, sync } = fixture(t);
  const route = sync('--public-beta');
  assert.doesNotMatch(route, /ONEPAY_SERVICE_GRANTS/);
  for (const intent of ['signup', 'login']) {
    const account = read('app/' + intent + '/page.tsx');
    assert.ok(account.includes('accessPaths(next,project)'));
    assert.ok(account.includes('chatGPTSignInPath(destination.returnTo)'));
    assert.ok(account.includes('destination={destination}'));
  }
  for (const page of [
    'app/page.tsx',
    'app/pricing/page.tsx',
    'app/integrations/page.tsx',
    'app/docs/page.tsx',
  ]) {
    assert.doesNotMatch(read(page), /merchantEmail|requireChatGPTUser|redirect\(/);
  }
  assert.match(read('app/page.tsx'), /<Marketing rates=\{await publicRates\(env.DB\)\}/);
  assert.match(read('app/pricing/page.tsx'), /<Marketing pricing rates=\{await publicRates\(env.DB\)\}/);
  assert.match(read('app/integrations/page.tsx'), /<Integrations\/>/);
  assert.match(read('app/docs/page.tsx'), /<Docs\/>/);
  assert.match(read('app/demo/page.tsx'), /merchantEmail/);
  assert.match(read('app/referrals/page.tsx'), /login\?next=referrals/);
  assert.match(read('db/schema.ts'), /referral_settlements/);
  assert.match(route, /ONEPAY_OPS_HASH/);
  assert.match(route, /environmentGuard\(req,env\)/);
  for (const file of ['environment', 'enrollment', 'refunds', 'reconciliation'])
    assert.ok(read('onepay/cloud/edge/' + file + '.mjs'));
  assert.match(route, /mailKey:runtime.ONEPAY_RESEND_KEY/);
  assert.match(route, /mailFrom:runtime.ONEPAY_MAIL_FROM/);
  assert.match(route, /defer:waitUntil/);
  assert.match(read('app/security/page.tsx'), /if\(!\(await merchantEmail\(\)\)\)redirect\('\/login'\)/);
  assert.match(read('app/recover/page.tsx'), /Security recover=\{true\}/);
  for (const slug of ['developer', 'usage']) {
    const page = read('app/' + slug + '/page.tsx');
    assert.ok(
      page.includes(
        "if(!(await merchantEmail()) && !(await getChatGPTUser()))redirect(accessPaths('" +
          slug +
          "',(await searchParams).project).login)",
      ),
    );
  }
  assert.match(read('onepay/cloud/edge/explorer.mjs'), /export async function explore/);
  assert.match(read('onepay/cloud/edge/MerchantSetup.tsx'), /一键验收全部渠道/);
  assert.match(read('app/globals.css'), /\.op-setup-grid/);
  for (const page of ['Security', 'Access', 'Workspace', 'Developer'])
    assert.doesNotMatch(
      read('onepay/cloud/edge/' + page + '.tsx'),
      /ONEPAY_RESEND_KEY|ONEPAY_MAIL_FROM/,
    );
  assert.match(read('db/schema.ts'), /merchant_challenges/);
  assert.match(read('db/schema.ts'), /merchant_accounts/);
  const merchant = read('app/merchant/page.tsx');
  assert.ok(
    merchant.includes(
      "if(!account && !(await getChatGPTUser()))redirect(accessPaths('merchant',(await searchParams).project).login)",
    ),
  );
  assert.match(merchant, /chatGPTSignOutPath/);
  assert.match(route, /getChatGPTUser/);
  assert.match(sync('--public-beta', '--service-grants'), /ONEPAY_SERVICE_GRANTS/);
  assert.doesNotMatch(sync('--public-beta'), /ONEPAY_SERVICE_GRANTS/);
});

test('canonical links and sitemap use only the configured public origin and marketing routes', (t) => {
  const origin = 'https://onepay.example';
  const { sync, read } = fixture(t, origin + '/');
  assert.doesNotMatch(sync(), /onepay\.example|sitemap\.xml/);
  assert.doesNotMatch(read('app/page.tsx'), /onepay\.example/);
  const route = sync('--public-beta');
  assert.match(route, /Sitemap: https:\/\/onepay\.example\/sitemap\.xml/);
  const urls = [...route.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(urls, [
    origin + '/',
    origin + '/pricing',
    origin + '/integrations',
    origin + '/docs',
    origin + '/deploy',
    origin + '/en',
    origin + '/en/pricing',
    origin + '/marketplace',
    origin + '/en/marketplace',
    origin + '/start',
    origin + '/en/start',
  ]);
  for (const url of urls) {
    const path = new URL(url).pathname;
    const page = read('app' + (path === '/' ? '' : path) + '/page.tsx');
    assert.ok(page.includes('"canonical":"' + url + '"'));
    assert.ok(page.includes('"url":"' + url + '"'));
    if (!['/integrations', '/docs', '/deploy'].includes(path))
      assert.ok(
        page.includes(
          '"languages":{"zh-CN":"' +
            origin +
            (path.endsWith('pricing')
              ? '/pricing'
              : path.endsWith('marketplace')
                ? '/marketplace'
                : path.endsWith('start')
                  ? '/start'
                  : '/') +
            '","en":"' +
            origin +
            (path.endsWith('pricing')
              ? '/en/pricing'
              : path.endsWith('marketplace')
                ? '/en/marketplace'
                : path.endsWith('start')
                  ? '/en/start'
                  : '/en') +
            '"}',
        ),
      );
  }
  for (const slug of ['demo', 'login', 'signup', 'referrals', 'ops', 'merchant'])
    assert.doesNotMatch(read('app/' + slug + '/page.tsx'), /onepay\.example/);
  assert.doesNotMatch(fixture(t).sync('--public-beta'), /sitemap\.xml/);
  assert.throws(() => fixture(t, 'http://onepay.example').sync('--public-beta'), /HTTPS domain/);
});

test('operator provisioning keeps the raw credential private and refuses to replace a key', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'onepay-operator-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const destination = join(dir, 'op.key');
  const provision = () =>
    execFileSync(process.execPath, [join(script, '..', 'operator.mjs'), destination], {
      stdio: 'pipe',
      encoding: 'utf8',
    });
  const printed = provision().trim();
  const key = readFileSync(destination, 'utf8').trim();
  assert.ok(/^op_ops_[a-f0-9]{64}$/.test(key));
  if (process.platform !== 'win32') assert.equal(statSync(destination).mode & 0o777, 0o600);
  assert.equal(printed, 'ONEPAY_OPS_HASH=' + createHash('sha256').update(key).digest('hex'));
  assert.throws(provision);
  assert.ok(readFileSync(destination, 'utf8').trim() === key);
});
