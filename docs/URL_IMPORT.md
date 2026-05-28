# URL 导入

URL 导入依赖本机 `yt-dlp`。项目不会打包 `yt-dlp` 二进制文件，需要你自己安装一次。

## 第 1 步：安装 yt-dlp

### Windows（推荐独立 exe，不需要 Python）

1. 下载 `https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe`
2. 放到一个固定目录，例如 `C:\Tools\yt-dlp\yt-dlp.exe`
3. 二选一：
   - 把目录 `C:\Tools\yt-dlp` 加入系统 `PATH`
   - 或设置环境变量 `YT_DLP_PATH=C:\Tools\yt-dlp\yt-dlp.exe`
4. 重启后端服务：`pnpm dev`

### macOS / Linux

```bash
brew install yt-dlp
# 或
pip install yt-dlp
```

## 第 2 步：检查是否可用

打开后端健康检查：

```bash
curl http://127.0.0.1:5174/api/health
```

看到 `ytDlpAvailable: true` 就可以使用 URL 导入。

## 第 3 步：下载并转写

进入项目详情页，在「新增媒体」里选择「从链接导入」，粘贴 B 站、抖音、小宇宙、喜马拉雅、知乎视频、YouTube 或其他 yt-dlp 支持的网站链接。

下载和转换状态会显示在媒体列表里。完成后会自动提交标准转写。

## 需要登录的视频怎么办

### 方案 A：自动读取浏览器 cookies（推荐）

1. 用 Firefox、Chrome 或 Edge 打开目标网站并登录。
2. 进入「设置 → URL 导入 · 登录态」。
3. 选择对应浏览器。
4. 回到项目里重新导入链接。

Windows 提示：如果选择 Chrome / Edge，请先关闭所有浏览器窗口；Firefox 通常不需要关闭。

### 方案 B：上传 cookies.txt

1. 在浏览器安装「Get cookies.txt LOCALLY」或同类扩展。
2. 打开目标网站，导出 Netscape 格式 `cookies.txt`。
3. 进入「设置 → URL 导入 · 登录态」上传文件。
4. cookies 文件会保存到本机 `data/secrets/cookies.txt`，设置接口不会明文返回路径。

## 常见问题

### B 站 / 抖音要扫码登录怎么办？

先在你自己的浏览器里扫码登录。听课记会让 `yt-dlp` 读取浏览器 cookies，不需要在软件里再扫一次码。

### YouTube 下不下来怎么办？

先升级 `yt-dlp`。如果仍然失败，可能需要 cookies、代理，或该视频本身不可访问。

### 视频超过 2GB 怎么办？

URL 导入会拒绝超过 2GB 的文件。请用浏览器手动下载后，走「本地上传」。

### 报「未安装 yt-dlp」怎么办？

确认 `yt-dlp --version` 在终端里能运行；如果使用 `YT_DLP_PATH`，确认它指向完整 exe 路径，然后重启 `pnpm dev`。
