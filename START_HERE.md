# 听课记：3 步就能跑

## 第 1 步：准备环境

安装：

- Node.js 20.x
- pnpm 10.x
- FFmpeg，并确认 `ffmpeg -version`、`ffprobe -version` 能在终端运行

Windows 推荐：

```bash
nvm use 20.18.1
```

## 第 2 步：安装并启动

```bash
pnpm install
pnpm dev
```

也可以双击：

- Windows：`start.bat`
- macOS / Linux：`./start.sh`

## 第 3 步：打开网页

浏览器打开：

```text
http://127.0.0.1:5173/
```

第一次进入 `/app` 后，按页面引导走：

1. 打开设置。
2. 填必填接入信息。
3. 测试连接。
4. 新建项目。
5. 上传录音或视频。
6. 开始转写。

## 常见问题

- 如果提示 Node 版本不对：切到 Node 20 后重新运行。
- 如果提示 FFmpeg 找不到：把 FFmpeg 的 `bin` 目录加入 PATH。
- 如果转写失败：先到设置页点「测试连接」。
