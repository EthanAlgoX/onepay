#!/usr/bin/env bash
# Build and test local release files. This script never uploads them.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$PWD/build/distributions"
# Isolate release artifacts when an earlier SDK has already been packaged.
if (( $# )); then
  if (( $# != 1 )) || [[ ! "$1" =~ ^v[0-9]+[.][0-9]+[.][0-9]+$ ]]; then
    echo "Usage: bash bin/distributions.sh [vMAJOR.MINOR.PATCH]" >&2
    exit 1
  fi
  out="$out-$1"
fi
mkdir -p "$PWD/build"
work="$(mktemp -d "$PWD/build/.distributions.XXXXXX")"
trap 'rm -r -- "$work"' EXIT
artifacts="$work/artifacts"
mkdir -p "$artifacts" "$work/js" "$work/python/src/onepay" "$work/python/tests"

# Keep local registry credentials, lifecycle scripts and network access out of the rehearsal.
export NPM_CONFIG_USERCONFIG=/dev/null NPM_CONFIG_OFFLINE=true
unset NODE_AUTH_TOKEN NPM_TOKEN
for name in sdk checkout; do
  npm pack "./packages/$name" --ignore-scripts --pack-destination "$artifacts" --silent
done
(
  cd "$work/js"
  printf '%s\n' '{"private":true,"type":"module"}' > package.json
  for file in "$artifacts"/*.tgz; do
    npm publish --dry-run --offline --ignore-scripts --access public --registry=http://127.0.0.1:9/ "$file"
  done
  npm install --offline --ignore-scripts --no-audit --no-fund "$artifacts"/*.tgz
  node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { OnePay, OnePayDirect } from '@onepay-dev/sdk';
import { billFetch, billExpress } from '@onepay-dev/sdk/middleware';
import { verifyWebhook } from '@onepay-dev/sdk/webhook';
import { selectChannel } from '@onepay-dev/sdk/channels';
import { getEmbedUrl } from '@onepay-dev/checkout';

for (const fn of [OnePay, OnePayDirect, billFetch, billExpress, verifyWebhook]) {
  assert.equal(typeof fn, 'function');
}
for (const name of ['events','recovery','retryRecovery']) {
  assert.equal(typeof OnePayDirect.prototype[name], 'function');
  assert.equal(OnePay.prototype[name], undefined);
}
const project = { mode: 'test', enabled: true, channels: ['creem'], offer: { cny: 1990, usd: 499 } };
assert.equal(selectChannel(project, { currency: 'USD' }).channel, 'creem');
const link = 'https://onepay.runs-at.dev/pay/prj_' + 'a'.repeat(32) + '.' + 'b'.repeat(48);
assert.equal(getEmbedUrl(link), link.replace('/pay/', '/embed/'));
JS
)

# Exclude local build caches and stale package metadata. Build the wheel from the sdist.
cp packages/python/{LICENSE,README.md,pyproject.toml,setup.cfg} "$work/python/"
cp packages/python/src/onepay/{*.py,py.typed} "$work/python/src/onepay/"
cp packages/python/tests/test_*.py "$work/python/tests/"
export PIP_NO_INDEX=1 PIP_DISABLE_PIP_VERSION_CHECK=1
python3 -m build --no-isolation --outdir "$artifacts" "$work/python"
python3 -m twine check --strict "$artifacts"/*.whl "$artifacts"/*.tar.gz

python3 -m venv "$work/wheel"
"$work/wheel/bin/python" -m pip install --no-index --no-deps "$artifacts"/*.whl
"$work/wheel/bin/python" -I -B -m unittest discover -s "$work/python/tests"
python3 -m pip install --no-index --no-deps --no-build-isolation --no-cache-dir \
  --target "$work/sdist" "$artifacts"/*.tar.gz
python3 -I - "$work/sdist" <<'PY'
import sys
from pathlib import Path
from importlib.metadata import version
sys.path.insert(0, sys.argv[1])
from onepay import OnePay, bill_task, verify_webhook
import onepay
assert Path(onepay.__file__).parent == Path(sys.argv[1]) / "onepay"
assert version("onepay-dev") == "0.10.0"
PY

# Fail on version drift or old files before updating the release directory.
(
  cd "$artifacts"
  python3 - "$out" <<'PY'
import hashlib
import sys
from pathlib import Path
names = [
    "onepay-dev-checkout-0.1.0.tgz",
    "onepay-dev-sdk-0.11.0.tgz",
    "onepay_dev-0.10.0-py3-none-any.whl",
    "onepay_dev-0.10.0.tar.gz",
]
if sorted(p.name for p in Path.cwd().iterdir()) != names:
    raise SystemExit("Unexpected artifacts. Check package names and versions.")
out = Path(sys.argv[1])
if out.is_symlink() or (out.exists() and any(
    p.is_symlink() or not p.is_file() or p.name not in names + ["SHA256SUMS"]
    for p in out.iterdir()
)):
    raise SystemExit("Inspect stale or unexpected entries in build/distributions before continuing.")
with open("SHA256SUMS", "w", encoding="ascii") as sums:
    for name in names:
        print(hashlib.sha256(Path(name).read_bytes()).hexdigest(), name, sep="  ", file=sums)
PY
  if command -v sha256sum >/dev/null; then
    sha256sum -c SHA256SUMS
  else
    shasum -a 256 -c SHA256SUMS
  fi
)
mkdir -p "$out"
mv "$artifacts"/* "$out/"
printf 'Verified four packages and SHA256SUMS in %s\n' "$out"
