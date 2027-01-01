import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
const random = () => randomBytes(32).toString('hex');
mkdirSync('.data', { recursive: true, mode: 0o700 });
try {
  writeFileSync(
    '.data/cloud.env',
    [
      'ONEPAY_API_KEY=op_test_' + random(),
      'ONEPAY_ADMIN_KEY=op_admin_' + random(),
      'ONEPAY_BASE_URL=http://127.0.0.1:8787',
      '',
    ].join('\n'),
    { mode: 0o600, flag: 'wx' },
  );
  console.log('Saved local test credentials in .data/cloud.env. Keep it private.');
} catch (e) {
  if (e.code !== 'EEXIST') throw e;
  console.log('Reusing .data/cloud.env. No credentials overwritten.');
}
