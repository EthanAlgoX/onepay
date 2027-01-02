// The standalone CLI bundles the same core with its own trusted templates.
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tsImport } from 'tsx/esm/api';
const { assess, runReadiness } = await tsImport('./readiness-core.mjs', {
  parentURL: import.meta.url,
  tsconfig: false,
});
export { assess };
if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url)
  runReadiness(process.argv.slice(2));
