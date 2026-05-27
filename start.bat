@echo off
setlocal
chcp 65001 > nul
cd /d "%~dp0"
where pnpm >nul 2>nul
if errorlevel 1 (
  echo 未找到 pnpm，请先安装 pnpm 10.x
  exit /b 1
)
echo 正在启动听课记本地工作台...
echo 前端：http://127.0.0.1:5173
echo 后端：http://127.0.0.1:5174
pnpm install
if errorlevel 1 exit /b 1
pnpm dev
