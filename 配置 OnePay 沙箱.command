#!/bin/zsh
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
node bin/setup.mjs
read -r "?按回车键关闭"
