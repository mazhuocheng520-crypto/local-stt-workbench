# Prompt 工程修复排查记录

## 排查结论

- 前端工作台创建全文整理时，`createFullRevision(id, mode, templateId, profileId)` 已传入 `templateId`。
- API 路由 `POST /api/jobs/:id/revisions/full` 已接收 `templateId`，并传给 `createFullRevision`。
- 后端 `createFullRevision` 会读取 `prompt_templates` 表中的模板，并把模板内容传入整理任务。
- 原实现的问题是：`customPrompt?.trim() || buildSystemPrompt(mode)` 会让自定义模板完全替换系统 prompt，导致输出契约、标点规则、JSON Schema 约束容易丢失。
- 原实现中 summary 路径没有继续传递 `customPrompt`，总结归纳模式下自定义模板不会真正参与 LLM prompt。
- `transcript_revisions` 目前没有独立字段记录模板 id 或 prompt 全文；本轮不改数据库 schema，只通过调用前日志验证模板是否进入 prompt。

## 本轮修复

- 自定义模板改为作为「用户自定义整理模板」拼入系统 prompt，不再替代系统 prompt。
- 当自定义模板与 JSON 输出格式、事实保真、中文标点和段落规范冲突时，系统规则优先。
- summary 路径补齐 `customPrompt` 传递。
- LLM 调用前新增 `logger.info`，记录：
  - `revisionId`
  - `mode`
  - `providerKind`
  - `templateId`
  - `outputFormat`
  - `batchIndex` / `batchCount`
  - `systemPromptLength`
  - `systemPromptPreview`（前 100 字）
  - `userMessageLength`

## 日志验证方式

运行一次带模板的 AI 整理后，查看当天 API 日志：

```bash
tail -n 200 data/logs/api-YYYY-MM-DD.log
```

确认存在 `AI 整理调用 LLM 前 prompt 摘要`，并检查：

- `templateId` 是工作台选择的模板 id。
- `systemPromptLength` 大于未选择模板时的长度。
- `systemPromptPreview` 能看到 provider 提示或系统 prompt 开头。

日志不会打印完整 prompt，避免日志膨胀和泄露长模板内容。
