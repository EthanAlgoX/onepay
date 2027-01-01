// Railway attaches a root-owned volume at runtime. The default Compose user
// already owns /data and never needs elevated privileges.
import { chownSync, lstatSync } from 'node:fs';

if (process.getuid() === 0) {
  // Only the mount point is initialized. Never traverse tenant data or change
  // permissions on an environment-supplied path. The Node image uses 1000:1000.
  if (!lstatSync('/data').isDirectory()) throw Error('Expected a directory mounted at /data');
  chownSync('/data', 1000, 1000);
  process.setgroups([]);
  process.setgid(1000);
  process.setuid(1000);
}
if (!process.getuid() || !process.getgid()) throw Error('Refusing to serve as root');
await import('./start.mjs');
