// Generate an application-level operator credential, never a hosting credential.
// The printable value is the one-way verifier used by the deployed Worker.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
if (process.argv.length !== 3) throw Error('Pass a new private file path outside the repository.');
const destination = resolve(process.argv[2]);
mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
const token = 'op_ops_' + randomBytes(32).toString('hex');
writeFileSync(destination, token + '\n', { mode: 0o600, flag: 'wx' });
console.log('ONEPAY_OPS_HASH=' + createHash('sha256').update(token).digest('hex'));
