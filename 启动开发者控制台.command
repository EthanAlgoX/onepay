#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PORT=8787 ONEPAY_HOST=127.0.0.1 ONEPAY_PUBLIC_URL=http://127.0.0.1:8787
export ONEPAY_PLAN_MODE=mock ONEPAY_ENABLE_LIVE=0 ONEPAY_REGISTRATION=1
if ! command -v node >/dev/null || ! node -e "const [m,v]=process.versions.node.split('.').map(Number);process.exit(+(m<22 || (m===22 && v<13)))"; then
  echo "请先安装 Node.js 22.13 或更高版本。"
  read -r "?按回车键关闭"
  exit 1
fi
function onepay_mock_available() {
  curl -fsS --max-time 2 "$ONEPAY_PUBLIC_URL/healthz" 2>/dev/null | grep -q '"planMode":"mock"'
}
if onepay_mock_available; then
  open "$ONEPAY_PUBLIC_URL/portal"
  exit 0
fi
node cloud/init.mjs
(
  for i in {1..20}; do
    if onepay_mock_available; then
      open "$ONEPAY_PUBLIC_URL/portal"
      exit 0
    fi
    sleep 0.5
  done
) &
exec node --experimental-strip-types cloud/start.mjs
