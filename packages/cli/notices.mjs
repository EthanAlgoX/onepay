import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Count only dependencies that contribute bytes to the final bundle, across all chunks.
export function notices(metafile) {
  const roots = new Set();
  for (const output of Object.values(metafile.outputs)) {
    for (const [path, { bytesInOutput }] of Object.entries(output.inputs)) {
      const root = path.replaceAll('\\', '/').match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/);
      if (bytesInOutput > 0 && root) roots.add(root[0]);
    }
  }

  const sections = new Set();
  for (const root of roots) {
    const read = (name) => readFileSync(join(root, name), 'utf8').replaceAll('\r\n', '\n').trim();
    const { name, version, license } = JSON.parse(read('package.json'));
    const files = readdirSync(root).sort();
    const licenses = files.filter((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f));
    const extras = files.filter((f) => /^(notice|thirdpartynoticetext)(\.(md|txt))?$/i.test(f));
    const texts = licenses.map(read);
    if (!texts.length || texts.some((s) => !s)) throw Error(`Missing license for ${name}@${version}`);
    sections.add([`${name}@${version} (${license})`, ...texts, ...extras.map(read)].join('\n\n'));
  }
  return [...sections].sort().join('\n\n' + '-'.repeat(72) + '\n\n') + '\n';
}
