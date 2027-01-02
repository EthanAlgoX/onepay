import { build } from 'esbuild';
import { renderToString } from 'react-dom/server';
import { copyFile, mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Site } from './Site';

// The brochure shares its canonical URLs with the full site. Account links use the original service.
const website = 'https://onepay.runs-at.dev';

const outdir = 'build/marketing';
await mkdir(outdir, { recursive: true });
const result = await build({
  entryPoints: { site: 'deploy/marketing/client.tsx' },
  bundle: true,
  outdir,
  entryNames: '[name]-[hash]',
  minify: true,
  metafile: true,
  jsx: 'automatic',
  format: 'esm',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const outputs = Object.keys(result.metafile.outputs);
const script = basename(outputs.find((name) => name.endsWith('.js'))!);
const styles = await build({
  stdin: {
    contents: ['workspace', 'public-home', 'marketing', 'integrations']
      .map((name) => '@import "./' + name + '.css";')
      .join('\n'),
    resolveDir: 'cloud/edge',
    loader: 'css',
  },
  bundle: true,
  minify: true,
  write: false,
});
await writeFile(join(outdir, 'site.css'), styles.outputFiles[0].contents);
await copyFile('app/icon.svg', join(outdir, 'favicon.svg'));
await writeFile(join(outdir, '.nojekyll'), '');
await copyFile('LICENSE', join(outdir, 'LICENSE'));
for (const [path, title, description] of [
  ['/', 'OnePay · 一句话给 AI 应用接入收费'],
  ['/pricing', '公开定价 · OnePay'],
  ['/integrations', 'AI 开发工具接入 · OnePay'],
  [
    '/en',
    'OnePay · Billing for AI apps',
    'Add a free trial, credit packs and simulated checkout to an AI app with one pricing prompt.',
  ],
  [
    '/en/pricing',
    'Pricing · OnePay',
    'Compare Free and Pro, then estimate simulated fees and net revenue in CNY or USD.',
  ],
]) {
  const body = renderToString(<Site path={path} />);
  const price = path.endsWith('/pricing');
  const alternates =
    path === '/integrations'
      ? ''
      : `<link rel="alternate" hreflang="zh-CN" href="${website}${price ? '/pricing' : '/'}">
<link rel="alternate" hreflang="en" href="${website}${price ? '/en/pricing' : '/en'}">`;
  await mkdir(join(outdir, path), { recursive: true });
  await writeFile(
    join(outdir, path, 'index.html'),
    `<!doctype html>
<html lang="${path.startsWith('/en') ? 'en' : 'zh-CN'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; style-src 'self' 'unsafe-inline'">
<title>${title}</title>
${description ? `<meta name="description" content="${description}">` : ''}
${alternates}
<link rel="canonical" href="${website}${path}">
<link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="/site.css">
</head>
<body><div id="site" data-page="${path}">${body}</div><script type="module" src="/${script}"></script></body>
</html>\n`,
  );
}
// Remove only bundles produced by older local builds.
for (const name of await readdir(outdir)) {
  if (name !== script && /^site-[A-Z0-9]{8}\.js$/.test(name)) await unlink(join(outdir, name));
}
console.log('Built the five public pages in ' + outdir);
