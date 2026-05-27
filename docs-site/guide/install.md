# 安装

## 环境要求

- Windows 11、macOS 或 Linux。
- Node.js 20.x，推荐 `20.18.1`。
- pnpm 10.x。
- FFmpeg 和 ffprobe 已加入系统 PATH。

Windows 用户可先确认：

```bash
node -v
pnpm -v
ffmpeg -version
ffprobe -version
```

## 安装依赖

```bash
pnpm install
```

## 启动

```bash
pnpm dev
```

默认端口：

- Web：`http://127.0.0.1:5173`
- API：`http://127.0.0.1:5174`

## 常见问题

如果提示 Node 版本不对：

```bash
nvm use 20.18.1
pnpm install
pnpm dev
```

如果提示 FFmpeg 找不到，把 FFmpeg 的 `bin` 目录加入 PATH 后重新打开终端。
