// Test the actual npm tarball from outside the repository. Each fixture gets
// only its own preinstalled peer, so imports cannot rely on the other adapter.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const workspace = mkdtempSync(join(tmpdir(), 'onepay-package-'));
const npm = process.env.npm_execpath;
assert.ok(npm, 'Run through npm run test:pack');
const run = (cwd, ...args) =>
  execFileSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 30000 });
const metadata = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

try {
  const [archive] = JSON.parse(
    run(root, npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', workspace),
  );
  assert.deepEqual(archive.files.map((f) => f.path).sort(), [...metadata.files, 'package.json'].sort());
  for (const framework of ['react', 'vue']) {
    const cwd = join(workspace, framework);
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'package.json'), '{"type":"module","private":true}');
    run(
      cwd,
      npm,
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      join(workspace, archive.filename),
    );
    const peers = framework === 'react' ? ['react', 'react-dom', '@types'] : ['vue'];
    for (const peer of peers)
      symlinkSync(join(root, 'node_modules', peer), join(cwd, 'node_modules', peer), 'junction');

    const load =
      "import {OnePayCheckout} from '@onepay-dev/checkout/" +
      framework +
      "';\n" +
      "import {getEmbedUrl} from '@onepay-dev/checkout';\n" +
      "const link = 'https://onepay.runs-at.dev/pay/prj_'+'a'.repeat(32)+'.'+'0'.repeat(48);\n";
    const client =
      framework === 'react'
        ? "import {createElement} from 'react';\nimport {renderToStaticMarkup} from 'react-dom/server';\nconsole.log(renderToStaticMarkup(createElement(OnePayCheckout,{link})));"
        : "import {h} from 'vue';\nimport {renderToString} from 'vue/server-renderer';\nconsole.log(await renderToString(h(OnePayCheckout,{link})));";
    writeFileSync(join(cwd, 'app.mjs'), load + client);
    assert.match(run(cwd, 'app.mjs'), /<iframe src="https:\/\/onepay\.runs-at\.dev\/embed\/prj_/);

    const types =
      framework === 'react'
        ? 'type Props = Parameters<typeof OnePayCheckout>[0];'
        : 'type Props = InstanceType<typeof OnePayCheckout>["$props"];';
    writeFileSync(
      join(cwd, 'app.mts'),
      load +
        types +
        '\nconst props: Props = {link};\nconst url: string | null = getEmbedUrl(props.link, props.origin);\n// @ts-expect-error Only public payment links, never an API key.\nconst bad: Props = {link, apiKey: "secret"};\n// @ts-expect-error The payment link is required.\nconst empty: Props = {};',
    );
    run(
      cwd,
      join(root, 'node_modules/typescript/bin/tsc'),
      '--strict',
      '--noEmit',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      'app.mts',
    );
    console.log('PASS packed ' + framework + ' adapter, isolated peer, server render and TypeScript');
  }
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
