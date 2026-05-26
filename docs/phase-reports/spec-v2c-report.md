# v2-C 阶段报告：新功能

## 范围

- 起点 commit：`fb185a8`
- 目标：完成重听标记与精华页、AI 自检防瞎编、批量处理、Obsidian 同步深度集成，并应用 v2 schema 增量。

## 已完成

1. 重听标记 + 精华页
   - `transcript_segments` 增加 `is_marked`、`reviewer_note` 字段。
   - 工作台原文分段右上角增加星标按钮。
   - 当前分段聚焦时按 `R` 可切换标记。
   - 已标记分段使用金色背景和实心星标。
   - 新增 `/app/jobs/:id/highlights` 精华页。
   - 精华页支持批注保存和导出精华 Markdown。
2. AI 自检防瞎编
   - `transcript_revisions` 增加 `hallucination_segments_json` 字段。
   - AI 整理完成后后台自动触发一次原文对比自检。
   - 自检结果以 JSON 数组保存，前端对应段落显示黄底。
   - 每个疑似段支持“接受 / 拒绝 / 重生”操作。
   - 没有 LLM 配置或自检失败时降级保存空数组，不阻塞用户。
3. 批量处理
   - 新增 `batch_jobs` 表。
   - 新增 `/api/batch-jobs` 系列接口：列表、创建、取消、重试。
   - 项目媒体页支持批量模式，多选后可批量转写、导出、删除。
   - 新增 `/app/batch-jobs` 页面查看进度、取消和重试。
   - 全局 sidebar 增加批处理任务入口，并显示进行中任务提示。
   - 转写并发限制为 2；上传、导出、删除并发限制为 3。
4. Obsidian 同步
   - 新增 `obsidian_config` singleton 表。
   - 新增 `/app/obsidian` 配置页。
   - 支持 Vault 路径、子文件夹、自动同步开关、同步选项保存。
   - 支持立即同步全部、单个 job 同步服务、Vault 路径提示。
   - Markdown 输出包含 YAML frontmatter。
   - 按关联参考资料热词自动追加 `[[词]]` Wiki 链接。
   - 写入前校验路径必须位于 vault 内；文件名做 Windows 非法字符清理；同名文件加时间戳后缀。

## Schema 变更

- `transcript_segments.is_marked`
- `transcript_segments.reviewer_note`
- `transcript_revisions.hallucination_segments_json`
- `batch_jobs`
- `obsidian_config`

## 真实数据库迁移

- 迁移前备份目录：`data/backups/2026-05-26T09-32-04-936Z`
- 真实库迁移命令：

```bash
pnpm exec tsx -e "import { applyMigrations, closeDatabase } from './apps/api/src/db/client.ts'; applyMigrations(); closeDatabase(); console.log('v2-C 真实数据库迁移完成');"
```

- 迁移后真实库状态：
  - `transcript_segments`: 4009 行，已具备 `is_marked`、`reviewer_note`
  - `transcript_revisions`: 9 行，已具备 `hallucination_segments_json`
  - `batch_jobs`: 0 行
  - `obsidian_config`: 通过接口访问后创建默认 singleton 配置
  - `__drizzle_migrations`: 8 条记录

## 验证

| 项 | 命令 | 结果 |
|---|---|---|
| 类型 | `pnpm typecheck` | 通过 |
| Lint | `cd apps/web && pnpm lint` | 通过 |
| 测试 | `pnpm test` | 通过，shared 5 / web 12 / api 33 |
| 构建 | `pnpm build` | 通过 |
| Health | `GET /api/health` via Fastify inject | 200 |
| 搜索 | `GET /api/search?q=数学` via Fastify inject | 200，当前真实库无匹配数据 |
| 批处理 | `GET /api/batch-jobs` via Fastify inject | 200 |
| Obsidian 配置 | `GET /api/obsidian/config` via Fastify inject | 200 |

## 降级说明

- Obsidian Vault 选择使用手动路径输入作为稳定 fallback；浏览器目录选择在当前技术栈里不是可靠跨环境能力。
- 没有可用 LLM 时，AI 自检保存空数组，避免整理流程失败。
- 批量导出当前按单个任务逐项执行导出服务，不额外生成压缩包；失败单条计入失败数，不影响其他条目。
