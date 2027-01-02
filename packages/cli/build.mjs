// Build a relocatable npx package. Start from a closed list of templates, never
// from a recursive copy of the checkout (which may contain local ledgers).
import { build } from 'esbuild';
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { assets } from '../../lib/integration/index.ts';
import { nodeAssets } from '../../lib/integration/node-project.ts';
import { notices } from './notices.mjs';

const out = 'build/cli';
const runtime = join(out, 'runtime');
const sample = [
  'app/api/rewrite/route.ts',
  'app/layout.tsx',
  'app/page.module.css',
  'app/page.tsx',
  'next.config.mjs',
  'package.json',
  'tsconfig.json',
];
const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const copy = (path, target) => {
  mkdirSync(dirname(target), { recursive: true });
  if (!lstatSync(path).isFile()) throw Error('Expected a regular file: ' + path);
  copyFileSync(path, target);
};
if (lstatSync('build', { throwIfNoEntry: false })?.isSymbolicLink())
  throw Error('Unexpected build symlink');
if (lstatSync(out, { throwIfNoEntry: false })) {
  if (
    !lstatSync(out).isDirectory() ||
    JSON.parse(readFileSync(join(out, 'package.json'), 'utf8')).name !== '@ethanalgox/onepay-cli'
  )
    throw Error('Unexpected output directory');
  rmSync(out, { recursive: true });
}
copy('packages/cli/package.json', join(out, 'package.json'));
copy('LICENSE', join(out, 'LICENSE'));
for (const name of sample) copy('example/copylab/' + name, join(out, 'example/copylab', name));
for (const name of [...assets, ...nodeAssets, 'packages/mcp/local.js']) copy(name, join(runtime, name));
// These versions are inserted in the generated app only. npx itself has no
// dependencies, lifecycle hooks, native executables or secondary downloads.
writeFileSync(
  join(runtime, 'package.json'),
  JSON.stringify(
    {
      private: true,
      type: 'module',
      dependencies: { 'alipay-sdk': dependencies['alipay-sdk'], creem: dependencies.creem },
    },
    null,
    2,
  ) + '\n',
);
const { metafile } = await build({
  entryPoints: {
    'bin/onepay': 'packages/cli/init.mjs',
    'runtime/packages/mcp/connect': 'packages/mcp/connect.js',
    'runtime/bin/onepay': 'bin/onepay.ts',
  },
  platform: 'node',
  target: 'node22.13',
  format: 'esm',
  bundle: true,
  splitting: true,
  chunkNames: 'runtime/chunks/[name]-[hash]',
  outExtension: { '.js': '.mjs' },
  outdir: out,
  define: { 'import.meta.onepayBundled': 'true' },
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url), __filename = import.meta.filename, __dirname = import.meta.dirname;",
  },
  minify: true,
  metafile: true,
  legalComments: 'eof',
});
// Preserve local.js's relative import without changing the original launcher.
renameSync(join(runtime, 'packages/mcp/connect.mjs'), join(runtime, 'packages/mcp/connect.js'));
writeFileSync(join(runtime, 'THIRD-PARTY-NOTICES.txt'), notices(metafile));
copy('LICENSE', join(runtime, 'LICENSE'));
chmodSync(join(out, 'bin/onepay.mjs'), 0o755);
