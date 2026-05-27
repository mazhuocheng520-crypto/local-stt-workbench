#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "未找到 pnpm，请先安装 pnpm 10.x"
  exit 1
fi

echo "正在启动听课记本地工作台..."
echo "前端：http://127.0.0.1:5173"
echo "后端：http://127.0.0.1:5174"
pnpm install
pnpm dev
