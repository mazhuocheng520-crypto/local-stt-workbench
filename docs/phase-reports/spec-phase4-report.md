# Phase 4 报告：URL 导入

## 范围

- 新增 `POST /api/media/import-url`：提交项目 ID 和 URL 后创建媒体记录，后台用 `yt-dlp` 下载音频，转成统一 MP3，再自动提交标准转写。
- 新增 `GET /api/media/import-url/detect`：识别一期支持平台。
- 支持平台识别：抖音 / B 站 / 小宇宙 / 喜马拉雅 / 知乎视频 / YouTube。
- 限制：每次一个 URL；时长超过 5 小时会失败并写入媒体错误；重复 URL 返回 409，前端提示是否覆盖。
- 前端入口：项目「媒体文件」里的「新增媒体」下拉增加「从链接导入」，显示平台识别、下载中状态和覆盖确认。
- 工具依赖：新增 `youtube-dl-exec@3.1.7`，它实际下载并调用 `yt-dlp`；`pnpm-workspace.yaml` 和根 `package.json` 只允许这个依赖执行 build 脚本。

## 数据库迁移

- `apps/api/drizzle/0005_sleepy_steel_serpent.sql`
  - `media_files` 新增 `source_url`。
  - 旧本地上传数据保持 `source_url = NULL`。
  - URL 导入用规范化后的原始 URL 做重复检测。

## 验证

- `pnpm install`：通过，`youtube-dl-exec` build 脚本不再被忽略。
- `pnpm typecheck`：通过。
- `cd apps/web && pnpm lint` / `pnpm --filter @local-stt/web lint`：通过。
- `pnpm test`：通过，shared 5 / api 33 / web 12。
- `pnpm build`：通过。
- `GET http://127.0.0.1:5173/app/projects/new`：200。
- `GET http://127.0.0.1:5174/api/health`：200。
- `GET http://127.0.0.1:5174/api/media/import-url/detect?...youtube...`：200，返回 `{"platform":"youtube"}`。
- 本地 `yt-dlp.exe --version`：`2026.03.17`。

## 说明

- 没有在验证阶段下载真实外部视频，避免触发平台风控、版权登录或长时间任务；代码路径已通过类型、单测、构建和接口探活验证。
- 前端进度采用现有媒体状态轮询显示「下载中 / 转换中」，没有新增百分比进度字段，避免本阶段扩大 schema。
