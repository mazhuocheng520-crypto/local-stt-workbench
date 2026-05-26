# 本地录课转写校对工作台

[中文](README.md) | [English](README_EN.md)

DEMO GIF 待补。录制步骤见 [`docs/SCREENSHOTS_TODO.md`](docs/SCREENSHOTS_TODO.md)。

这是一个单机版音视频转写工具：在本机浏览器里创建项目、上传录课或直播录屏，系统自动转成 MP3，调用火山引擎豆包 ASR 转写，然后在工作台里边听边校对，最后导出 Markdown 或 TXT。

## 系统要求

- Node.js 20.x。项目启动入口有硬检查，不是 Node 20 会直接退出。
- pnpm 10.x。
- FFmpeg 和 ffprobe 已加入 PATH，命令行能直接执行 `ffmpeg -version` 和 `ffprobe -version`。
- 火山引擎账号，并已开通：
  - 豆包语音识别 / 录音文件识别
  - TOS 对象存储

## 安装步骤

```bash
git clone <你的仓库地址>
cd <项目目录>
pnpm install
pnpm dev
```

启动后访问：

- 前端：http://127.0.0.1:5173
- 后端：http://127.0.0.1:5174

如果看到 Node 版本错误提示，先切换到 Node 20：

```bash
nvm use 20.18.1
pnpm dev
```

## 第一次使用配置

1. 登录火山引擎控制台。
2. 开通豆包语音识别，准备好应用信息和 API Key。
3. 新建一个 TOS 桶，建议区域使用 `cn-beijing`。
4. 在 TOS 桶里配置生命周期规则：`asr-temp/` 前缀下的临时文件 1 天后自动删除。
5. 打开应用的「设置」页，填写豆包 ASR 和 TOS 凭证。
6. 分别点击「测试 ASR」和「测试 TOS」，确认都能通过。
7. 保存设置。刷新页面后，敏感字段会脱敏显示。

截图待补（操作步骤见 [`docs/SCREENSHOTS_TODO.md`](docs/SCREENSHOTS_TODO.md)）：

- 设置页截图：`docs/screenshots/settings.png`
- 项目详情页截图：`docs/screenshots/project-detail.png`
- 校对工作台截图：`docs/screenshots/workbench.png`

## 完整使用流程

1. 创建项目。
2. 进入项目详情页。
3. 上传 MP4、MOV、MP3、WAV、M4A 等音视频文件。
4. 等待转换完成。新上传文件会统一转成 MP3：

```bash
ffmpeg -i <input> -vn -ac 1 -ar 16000 -c:a libmp3lame -b:a 64k -y <output>.mp3
```

5. 点击「开始转写」走标准版。短文件会额外显示「极速转写」下拉项。
6. 转写完成后进入工作台。
7. 边听边改分段文本，系统会自动保存。
8. 点击「导出」下载 Markdown 或 TXT。

## 工作台快捷键

| 快捷键 | 作用 |
|---|---|
| Space | 播放 / 暂停（焦点不在文本框时） |
| Tab | 跳到下一段文本框 |
| Shift+Tab | 跳到上一段文本框 |
| Ctrl+Enter | 跳转音频到当前编辑段 |
| Ctrl+↑ | 升一档倍速 |
| Ctrl+↓ | 降一档倍速 |
| Esc | 取消当前文本框焦点 |

## 已知限制

- 当前是单机版，不支持团队协作、账号权限和多人同时编辑。
- 大文件标准版转写按 5 小时 / 512MB 上限执行。
- 极速版只允许 90 分钟以内、80MB 以内的 MP3。
- 标准版需要 TOS 中转，任务结束后程序会删除 `asr-temp/` 临时文件。
- 建议仍然配置 TOS 生命周期规则，防止异常情况下临时文件残留。

## 故障排查

### FFmpeg not found

确认 FFmpeg 已安装，并且 `ffmpeg`、`ffprobe` 在 PATH 中：

```bash
ffmpeg -version
ffprobe -version
```

如果命令找不到，把 FFmpeg 的 `bin` 目录加入系统 PATH 后重新打开终端。

### better-sqlite3 NODE_MODULE_VERSION 不匹配

这是 Node 版本和原生依赖不一致导致的。先确认当前 Node：

```bash
node -v
```

必须是 20.x。切换后重新安装依赖：

```bash
nvm use 20.18.1
pnpm install
```

### Node 20.x 硬检查触发

项目不接受 Node 18、22、24 等版本启动。按提示执行：

```bash
nvm use 20.18.1
pnpm dev
```

### 转写失败

常见原因：

- ASR API Key、App Key、Access Key 填错。
- Resource ID 没权限。
- TOS bucket 名称、region、endpoint 填错。
- 网络临时失败。

处理顺序：

1. 到「设置」页重新点 ASR 测试。
2. 再点 TOS 测试。
3. 如果测试通过，再重新转写。

### TOS 桶 `asr-temp/` 有残留文件

正常情况下任务成功或失败后都会清理临时 MP3。如果仍有残留：

1. 先确认任务是否还在 running。
2. 如果任务已结束，可以手动删除 `asr-temp/` 下残留文件。
3. 检查 TOS 生命周期规则是否已配置为 1 天自动删除。

## 当前阶段

- M1：项目骨架、前后端启动、基础工程配置
- M2：项目 CRUD、媒体上传、SQLite、FFmpeg 转换
- M3：豆包 ASR 双通道、TOS、设置页、任务轮询
- M4：校对工作台
- M5：Markdown / TXT 导出与使用文档

## 开发与测试

提交代码前建议先跑完整本地验证：

```bash
pnpm verify
```

`pnpm verify` 会依次执行类型检查、前端 lint、单元测试和构建。日常开发时也可以按需单独运行：

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:coverage
pnpm build
```

测试框架使用 Vitest，覆盖率命令为 `pnpm test:coverage`。Git hook 已接入 `simple-git-hooks`：提交前会跑 `typecheck + lint`，推送前会额外跑 `test`。CI 会在 Ubuntu 和 Windows 上执行同样的基础质量门禁。
