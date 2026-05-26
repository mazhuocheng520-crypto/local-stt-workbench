# Spec 实施总报告

## 总览

- 起点 commit：`3f751c0 docs(spec): 根据用户审定结果更新工作区重设计 spec`
- 终点 commit：`8278fce docs: 补充开源准备文档`
- Phase commit 数：5
- 本轮耗时：约 1 小时 20 分钟
- 总体状态：Phase 1-5 已完成，最终报告另行提交

## 各 Phase 详情

### Phase 1 · 基础架构

- commit：`79867b6 feat: 落地工作区与记忆中心基础架构`
- 主要改动：左 sidebar「我的项目 / 最近转写 / 记忆中心」；词典 kind 区分通用/专业；项目关联专业词典；个人记忆 7 段迁移为 3 段并保留 legacy backup。
- 主要文件：`apps/web/src/components/app-layout.tsx`、`apps/web/src/pages/dictionary-list.tsx`、`apps/web/src/pages/personal-memory.tsx`、`apps/api/src/services/dictionaries.ts`、`apps/api/src/services/personal-memory.ts`、`apps/api/drizzle/0002_parched_paper_doll.sql`。
- 跳过项：无。

### Phase 2 · 工作台体感大改

- commit：`09028f7 feat: 重设计转写工作台体验`
- 主要改动：工作台全屏自适应；总结、播放器/波形、章节横条、原文、AI 连续稿、待确认列表；wavesurfer 波形；当前段高亮和自动滚动；章节缓存；说话人字段；疑点和高频词合并；导出支持 SRT/VTT。
- 主要文件：`apps/web/src/pages/job.tsx`、`apps/api/src/services/revisions.ts`、`apps/api/src/services/transcription.ts`、`apps/api/src/services/volcengine-provider.ts`、`apps/api/drizzle/0003_absent_tattoo.sql`。
- 跳过项：豆包 ASR 若不返回说话人，UI 降级显示「单说话人」。

### Phase 3 · 功能扩展

- commit：`aceeca9 feat: 扩展参考资料模板和导出能力`
- 主要改动：参考资料 AI 总结和推荐关键词；Prompt 模板库；工作台按模板整理；导出格式和内容选项偏好；新增 route/service 单测。
- 主要文件：`apps/api/src/services/project-assets.ts`、`apps/api/src/services/prompt-templates.ts`、`apps/api/src/services/transcription.ts`、`apps/web/src/pages/settings.tsx`、`apps/web/src/pages/project-detail.tsx`、`apps/web/src/pages/job.tsx`、`apps/api/drizzle/0004_black_dreadnoughts.sql`。
- 跳过项：图片 OCR 暂时降级，已写入 `KNOWN_ISSUES.md`。原因是本轮不允许新增除 wavesurfer/yt-dlp 外的大依赖，且现有后端没有封装豆包 OCR。

### Phase 4 · URL 导入

- commit：`87f4342 feat: 增加媒体链接导入`
- 主要改动：新增 `media_files.source_url`；`/api/media/import-url`；yt-dlp 下载和 MP3 转换；自动标准转写；平台识别；重复 URL 覆盖确认；项目媒体页「从链接导入」入口。
- 主要文件：`apps/api/src/services/url-import.ts`、`apps/api/src/routes/media-import.ts`、`apps/web/src/pages/project-detail.tsx`、`apps/api/drizzle/0005_sleepy_steel_serpent.sql`、`pnpm-workspace.yaml`、`package.json`。
- 跳过项：未真实下载外部平台视频，避免平台风控、登录/cookie 和长任务不确定性。接口、依赖、构建和平台识别已验证。

### Phase 5 · 开源准备

- commit：`8278fce docs: 补充开源准备文档`
- 主要改动：`README_EN.md`、MIT `LICENSE`、`CONTRIBUTING.md`、README 语言切换和 DEMO 待补提示、`docs/SCREENSHOTS_TODO.md` GIF 录制指南。
- 跳过项：按 spec 不录浏览器，DEMO GIF 标注待补。

## 数据库迁移记录

- `0002_parched_paper_doll.sql`：`dictionaries.kind`、`project_dictionary_associations`、`personal_memories` 新 3 段字段和 legacy backup、`error_corrections.priority`。
- `0003_absent_tattoo.sql`：`media_files.chapters_json`、`media_files.speaker_segments_json`、`transcript_segments.speaker_id`。
- `0004_black_dreadnoughts.sql`：`prompt_templates` 新表；`project_assets.ai_summary`、`project_assets.recommended_keywords_json`。
- `0005_sleepy_steel_serpent.sql`：`media_files.source_url`，旧本地上传保持 `NULL`。

## 验证矩阵结果

| # | 项 | 实际结果 |
|---|---|---|
| 1 | `pnpm typecheck` | 通过，shared / api / web 均 0 error |
| 2 | `pnpm --filter @local-stt/web lint` | 通过，0 error |
| 3 | `pnpm test` | 通过，shared 5 / api 33 / web 12 |
| 4 | `pnpm build` | 通过，web 和 api 构建成功 |
| 5 | `pnpm dev` + curl | 5173 `/` 200，5173 `/app/projects/new` 200 |
| 6 | `/api/health` | 200，返回 ok/db/ffmpeg/asr/tos 字段 |
| 7 | Migration | 启动后 sqlite schema 已升级，旧数据兼容字段保持 nullable/backup |
| 8 | 旧路径 | `/app/projects/new` 200 |
| 9 | 工作树 | tracked files clean；`.codex-run/` 是本轮开发服务日志目录，按约束未纳入 git |

额外验证：

- `GET /api/prompt-templates`：200。
- `GET /api/media/import-url/detect?...youtube...`：200，返回 `{"platform":"youtube"}`。
- 本地 `yt-dlp.exe --version`：`2026.03.17`。
- `pnpm ignored-builds`：`None`。

## 给用户的手动验收 checklist

1. 打开 `/app` 看左 sidebar「我的项目」「最近转写」「记忆中心」。
2. 切换项目无延迟。
3. 进工作台看 5 区域布局是否符合预期。
4. 波形图能点击跳转。
5. 当前段会高亮并自动滚动。
6. AI 整理稿点句子能跳原段。
7. 章节横条点能跳。
8. 待确认列表 `[加入词典]` / `[忽略]` 能用。
9. 记忆中心 4 个 tab 齐全。
10. 个人记忆是 3 section，不是旧 7 个。
11. 上传参考资料后能看到提取文字、AI 总结和推荐关键词；图片 OCR 目前按 `KNOWN_ISSUES.md` 降级。
12. 粘贴 B 站链接能创建 URL 导入任务；真实下载可能受平台登录/cookie/风控影响。
13. 自定义 Prompt 模板能新建、编辑、复制、删除；内置模板不能删。
14. 导出能选 SRT/VTT，并能勾选全文总结、AI 整理稿、原始分段、说话人标签、时间戳。
