#!/bin/zsh
set -e
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export NEXT_TELEMETRY_DISABLED=1
url="http://127.0.0.1:3188"
if curl -fsS --max-time 2 "$url/" 2>/dev/null | grep -q "OnePay"; then
  open "$url/connect"
  exit 0
fi
if ! command -v node >/dev/null || ! node -e "const [m,v]=process.versions.node.split('.').map(Number);process.exit(+(m<22 || (m===22 && v<13)))"; then
  echo "请先安装 Node.js 22.13 或更高版本。"
  read -r "?按回车键关闭"
  exit 1
fi
if [[ ! -x node_modules/.bin/next ]]; then
  npm ci --no-audit --no-fund
fi
npm run build
(
  for i in {1..180}; do
    if curl -fsS --max-time 2 "$url/" 2>/dev/null | grep -q 'OnePay'; then
      open "$url/connect"
      exit 0
    fi
    sleep 0.5
  done
) &
exec npm run showcase
