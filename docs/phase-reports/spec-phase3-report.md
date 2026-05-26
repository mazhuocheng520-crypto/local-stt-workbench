# Phase 3 报告：功能扩展

## 范围

- 参考资料升级：上传限制改为图片 / 文档 / TXT / MD，拒绝音视频、压缩包；资料解析后保存提取文字、AI 总结和推荐关键词，关键词可批量加入专业词典。
- 自定义 Prompt 模板库：新增 `prompt_templates` 表，设置页增加「AI 整理模板」，支持新建、编辑、删除、复制；内置「逐句整理」「通顺流畅整理」可编辑但不可删除。
- 工作台整理入口：播放器右侧 `[整理]` 下拉改为读取内置 + 自定义模板，执行整理时把模板内容传给后端。
- 导出升级：支持 MD / TXT / SRT / VTT 多格式偏好，增加全文总结、AI 整理稿、原始分段、说话人标签、时间戳内容选项，并用 localStorage 记住偏好。

## 数据库迁移

- `apps/api/drizzle/0004_black_dreadnoughts.sql`
  - 新增 `prompt_templates` 表。
  - `project_assets` 新增 `ai_summary` 和 `recommended_keywords_json`。
  - 迁移文件内写明兼容规则：老参考资料默认新增字段为 `NULL`，重新解析后才补齐；内置模板由服务启动时补齐，不覆盖用户后续编辑。

## 降级项

- 图片 OCR 未在本阶段硬接入。原因是用户要求不新增大依赖，而 `tesseract.js` 属于大依赖；现有服务也没有封装可直接调用的豆包 OCR。已记录到 `KNOWN_ISSUES.md`，当前行为是允许图片上传但解析时给出明确错误，不影响文档资料路径。

## 验证

- `pnpm typecheck`：通过。
- `pnpm --filter @local-stt/web lint`：通过。
- `pnpm test`：通过，shared 5 / api 30 / web 12。
- `pnpm build`：通过。
- `GET http://127.0.0.1:5174/api/health`：200。
- `GET http://127.0.0.1:5174/api/prompt-templates`：200。
- `GET http://127.0.0.1:5173/app/projects/new`：200。

## 主要文件

- `apps/api/src/services/project-assets.ts`
- `apps/api/src/services/prompt-templates.ts`
- `apps/api/src/routes/prompt-templates.ts`
- `apps/api/src/services/revisions.ts`
- `apps/api/src/services/transcription.ts`
- `apps/web/src/pages/project-detail.tsx`
- `apps/web/src/pages/settings.tsx`
- `apps/web/src/pages/job.tsx`
- `apps/web/src/lib/api.ts`
- `packages/shared/src/index.ts`
