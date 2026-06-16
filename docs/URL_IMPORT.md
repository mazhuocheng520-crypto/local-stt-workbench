# URL 导入

URL 导入用于把 B 站、抖音、小宇宙、喜马拉雅、知乎视频、YouTube 等平台链接下载为音频，并进入后续转写流程。

## 桌面安装包用户

Windows 桌面安装包会随包携带：

- `ffmpeg.exe`
- `ffprobe.exe`
- `yt-dlp.exe`

正常安装后不需要用户单独安装 `yt-dlp` 或 FFmpeg。可以在「设置」里的诊断入口，或访问后端健康检查确认：

```bash
curl http://127.0.0.1:5174/api/health
```

看到以下字段即可使用 URL 导入和音视频转换：

```json
{
  "ffmpegAvailable": true,
  "ytDlpAvailable": true,
  "ytDlpVersion": "2026.03.17"
}
```

## 源码开发用户

如果你是用 `pnpm dev` 从源码运行，后端会优先查找项目随包工具，其次查找环境变量和系统 `PATH`。

### Windows

推荐使用独立 exe：

1. 下载 `https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe`
2. 放到固定目录，例如 `C:\Tools\yt-dlp\yt-dlp.exe`
3. 二选一：
   - 把 `C:\Tools\yt-dlp` 加入系统 `PATH`
   - 或设置 `YT_DLP_PATH=C:\Tools\yt-dlp\yt-dlp.exe`
4. 安装 FFmpeg，并确认 `ffmpeg -version` 和 `ffprobe -version` 可运行。
5. 重启后端服务：`pnpm dev`

也可以运行：

```bash
pnpm fetch:yt-dlp
```

该命令会把 Windows `yt-dlp.exe` 下载到 `.codex-run/tools/yt-dlp.exe`，供桌面 payload 构建使用。

### macOS / Linux

```bash
brew install yt-dlp ffmpeg
# 或
pip install yt-dlp
```

## 使用方式

进入项目详情页，在「新增媒体」里选择「从链接导入」，粘贴平台链接。下载和转换状态会显示在媒体列表里；转换完成后，先核对热词和参考资料，再手动开始转写。

## 需要登录的视频

### 方案 A：读取浏览器 cookies

1. 用 Firefox、Chrome 或 Edge 打开目标网站并登录。
2. 进入「设置 -> URL 导入 -> 登录态」。
3. 选择对应浏览器。
4. 回到项目里重新导入链接。

Windows 提示：如果选择 Chrome / Edge，请先关闭所有浏览器窗口；Firefox 通常不需要关闭。

### 方案 B：上传 cookies.txt

1. 在浏览器安装「Get cookies.txt LOCALLY」或同类扩展。
2. 打开目标网站，导出 Netscape 格式 `cookies.txt`。
3. 进入「设置 -> URL 导入 -> 登录态」上传文件。
4. cookies 文件会保存到本机 `data/secrets/cookies.txt`，设置接口不会明文返回路径。

## 常见问题

### 报「未安装 yt-dlp」怎么办？

桌面安装包用户：重新安装最新版桌面包，然后在设置诊断里确认 `yt-dlp` 是否可用。

源码开发用户：确认 `yt-dlp --version` 能运行；如果使用 `YT_DLP_PATH`，确认它指向完整 exe 路径，然后重启 `pnpm dev`。

### 报「未检测到 FFmpeg」怎么办？

桌面安装包用户：重新安装最新版桌面包。

源码开发用户：确认 `ffmpeg -version` 和 `ffprobe -version` 都能运行。

### B 站 / 抖音要扫码登录怎么办？

先在自己的浏览器里扫码登录。听课记会让 `yt-dlp` 读取浏览器 cookies，不需要在软件里再扫一次码。

### YouTube 下载失败怎么办？

先升级 `yt-dlp`。如果仍然失败，可能需要 cookies、代理，或该视频本身不可访问。

### 视频超过 2GB 怎么办？

URL 导入会拒绝超过 2GB 的文件。请用浏览器手动下载后，走「本地上传」。
