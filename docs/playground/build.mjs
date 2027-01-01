// Build a self-contained interactive example from public source files only.
import { readFile, writeFile, copyFile, mkdir, readdir } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const out = new URL('build/pages/', root);
const files = ['index.html', 'style.css', 'playground.mjs', 'session.mjs'];
const generated = ['prompt.mjs', 'rewrite.mjs', 'icon.svg'];
await mkdir(out, { recursive: true });
for (const file of files) await copyFile(new URL(file, import.meta.url), new URL(file, out));
await copyFile(new URL('app/icon.svg', root), new URL('icon.svg', out));
for (const [input, name, extra] of [
  ['lib/prompt.ts', 'prompt.mjs', ''],
  ['example/copylab/app/api/rewrite/route.ts', 'rewrite.mjs', '\nexport { rewrite };\n'],
]) {
  const source = await readFile(new URL(input, root), 'utf8');
  if (/^\s*import\b|\bprocess\.|\bfetch\s*\(/m.test(source))
    throw Error('Review new dependencies before publishing ' + input);
  await writeFile(new URL(name, out), stripTypeScriptTypes(source) + extra);
}
const allowed = new Set([...files, ...generated]);
for (const entry of await readdir(out, { withFileTypes: true })) {
  if (!entry.isFile() || !allowed.has(entry.name))
    throw Error('Unexpected file in public build. Use a clean output directory.');
}
console.log('Built ' + allowed.size + ' files in ' + fileURLToPath(out));
