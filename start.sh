#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "正在启动听课记本地工作台..."
echo "前端：http://127.0.0.1:5173"
echo "后端：http://127.0.0.1:5174"
pnpm dev
