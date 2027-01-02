#!/usr/bin/env node
// Source checkout only. Do not resolve generator templates or tsconfig relative
// to an AI client's working directory (which might be the unreviewed app).
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

try {
  process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
  const { start } = await tsImport('./workflow-core.mjs', {
    parentURL: import.meta.url,
    tsconfig: false,
  });
  await start();
} catch {
  process.stderr.write(
    'OnePay local workflow failed to start. Check dependencies, local-only settings and distinct absolute directories.\n',
  );
  process.exitCode = 1;
}
