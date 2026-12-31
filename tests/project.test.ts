import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { integrate, original, seed } from '../lib/project';
const instruction = '每人终身免费 3 次，然后每包 20 次，国内支付宝 19.9 元，海外 Creem 4.99 美元。';
test('配置与两条服务端路由绑定，原始界面和报告引擎不被覆盖', () => {
  const { offer, changes, after } = integrate(instruction);
  const before = original();
  assert.deepEqual(offer, { free: 3, pack: 20, cny: 1990, usd: 499 });
  assert.equal(before['components/Briefly.tsx'], after['components/Briefly.tsx']);
  assert.equal(before['lib/report.ts'], after['lib/report.ts']);
  for (const path of ['app/api/generate/route.ts', 'app/api/billing/route.ts'])
    assert.match(after[path], /fixed: offer/);
  assert.ok(
    changes.find((c) => c.path === 'app/api/generate/route.ts')?.before.includes('generateReport'),
  );
  assert.ok(!after['.env'] && !after['.data/ledger.sqlite']);
  assert.deepEqual(integrate(instruction).after, after);
});
test('真实 CLI 仅为已识别样例输出新目录，不拷贝私有文件或覆盖', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'onepay-codegen-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const src = join(dir, 'before'),
    dest = join(dir, 'output');
  cpSync(seed, src, {
    recursive: true,
    filter: (file) => !file.includes('node_modules') && !file.includes('.next'),
  });
  writeFileSync(join(src, '.env'), 'SECRET=secret');
  const run = () =>
    execFileSync(process.execPath, ['--import', 'tsx', 'bin/onepay.ts', 'apply', '-', dest, src], {
      input: instruction,
      stdio: 'pipe',
    });
  run();
  assert.equal(existsSync(join(dest, '.env')), false);
  assert.equal(existsSync(join(src, 'billing.config.ts')), false);
  assert.ok(readFileSync(join(dest, 'billing.config.ts'), 'utf8').includes('1990'));
  assert.throws(run, /输出目录已存在/);
  writeFileSync(join(src, 'app/api/generate/route.ts'), 'export const custom = 1;');
  assert.throws(() => integrate(instruction, src), /未匹配/);
});
test('两个导出版本均不包含商户凭证或订单，沙箱工程有配置向导和通知路由', () => {
  const { after } = integrate(instruction);
  for (const file of [
    'lib/sandbox/creem.ts',
    'lib/sandbox/alipay.ts',
    'app/api/webhooks/[provider]/route.ts',
    'bin/setup.mjs',
    'bin/creem-sandbox.mjs',
    '.env.example',
    '.gitignore',
    'SANDBOX.md',
  ])
    assert.ok(after[file], file);
  for (const files of [after, original()]) {
    assert.equal(
      Object.keys(files).some(
        (p) =>
          p.includes('.data/') || p.endsWith('.pem') || p.endsWith('sqlite') || p.includes('.env.local'),
      ),
      false,
    );
    assert.equal(
      Object.values(files).some((text) =>
        /-----BEGIN (RSA )?PRIVATE KEY-----|creem_(claim|test)_[\w-]{12,}/.test(text),
      ),
      false,
    );
  }
});
