# Spec v2 实施总报告

## 总览

- 起点 commit：`aacd1e5`（v2 spec 修订）
- 实施终点 commit：`1752dfb`（v2-C 新功能完成）
- 实施 commit 数：3
- 总耗时：约 1 小时 20 分钟（含最终验证）

## v2-A 架构合并

- 4 张新表 commit hash：`31c03cd`
- 新表：
  - `reference_materials`
  - `reference_material_files`
  - `reference_material_terms`
  - `project_reference_associations`
- Drizzle migration：`apps/api/drizzle/0006_married_nightmare.sql`
- 数据迁移脚本：migration 内置旧专业词典、旧项目关联、旧项目参考资料镜像迁移逻辑
- 回滚脚本：`scripts/rollback-v2-a.ts`
- 旧 v1 数据兼容验证：
  - 迁移前备份：`data/backups/2026-05-26T08-49-42-625Z`
  - 当前真实库没有旧专业词典或旧项目参考资料，所以新参考资料表为 0 行是预期结果
  - 旧通用词汇仍保留在 `dictionaries.kind='common'`
  - 转写热词构造已自动包含所有启用的通用词汇

## v2-B UI 调整

- UI 调整 commit hash：`fb185a8`
- 已完成：
  - sidebar 顶部快速搜索
  - 我的项目条目前置文件图标
  - 设置 / 记忆中心 / Obsidian 同步独立底部菜单
  - `GET /api/search?q=...` 覆盖项目、分段、AI 整理、词典、参考资料、个人记忆
  - 工作台顶栏突出项目名和录音名
  - 总结卡片与章节横条合并
  - 待确认区域上移并按严重度红黄高亮
  - 播放器增加音量、静音、-15s/+15s、6 档速度和 localStorage 偏好

## v2-C 新功能

- 重听标记 + 精华页 commit hash：`1752dfb`
- AI 自检防瞎编 commit hash：`1752dfb`
- 批量处理 commit hash：`1752dfb`
- Obsidian 同步 commit hash：`1752dfb`
- v2-C schema：
  - `transcript_segments.is_marked`
  - `transcript_segments.reviewer_note`
  - `transcript_revisions.hallucination_segments_json`
  - `batch_jobs`
  - `obsidian_config`
- 真实库迁移：
  - 迁移前备份：`data/backups/2026-05-26T09-32-04-936Z`
  - `transcript_segments`: 4009 行，字段 `is_marked,reviewer_note` 已存在
  - `transcript_revisions`: 9 行，字段 `hallucination_segments_json` 已存在
  - `batch_jobs`: 0 行
  - `obsidian_config`: 1 行默认 singleton 配置

## 验证矩阵结果

| # | 项 | 命令 | 结果 | 实际输出摘要 |
|---|---|---|---|---|
| 1 | 类型 | `pnpm typecheck` | 通过 | `packages/shared`, `apps/api`, `apps/web` 全部 `Done` |
| 2 | Lint | `cd apps/web && pnpm lint` | 通过 | `eslint .`，0 error |
| 3 | 测试 | `pnpm test` | 通过 | shared 5 passed / web 12 passed / api 33 passed |
| 4 | 构建 | `pnpm build` | 通过 | `vite built in 8.44s`，api/web/shared 全部完成 |
| 5 | 启动 | `pnpm dev` + curl | 通过 | 清理本项目旧 dev 端口后，`5173/` 200，`5174/api/health` 200 |
| 6 | Health | `curl /api/health` | 通过 | 200，字段：`asrConfigured, db, ffmpegAvailable, message, ok, service, timestamp, tosConfigured, version` |
| 7 | 数据迁移 | sqlite 升级后旧数据完整 | 通过 | reference 新表 0 行符合当前库；segment/revision 新字段存在；旧项目 4 个仍在 |
| 8 | 旧 v1 路由 | `/app/projects/:id` | 通过 | `/app/projects/3f539a2c-60cc-4a98-aa32-1aa6376e9d83` 返回 200 |
| 9 | 工作树 | `git status` | 通过 | tracked 工作树 clean；`.codex-run/` 为任务前已有未跟踪运行日志目录 |
| 10 | 搜索 | `curl /api/search?q=数学` | 通过 | 200，返回 `projects/transcripts/revisions/dictionaries/references/memories` 分组；当前库无“数学”匹配 |
| 11 | 批处理 | `curl /api/batch-jobs` | 通过 | 200，当前 `batchJobs` 数量 0 |
| 12 | Obsidian 配置 | `curl /api/obsidian/config` | 通过 | 200，默认 `subfolder` 为 `听课记/` |

## 给用户的手动验收 checklist

1. 打开 `/app` 看左 sidebar：顶部有快速搜索吗
2. 我的项目每项前有 📄 图标吗
3. 设置/记忆中心/Obsidian 同步是三个独立菜单吗
4. 进工作台：项目名突出吗 + 录音名放大吗
5. 总结+章节合并一栏吗
6. 待确认在章节下面 + 颜色高亮吗
7. 播放器有音量+15s/-15s+6 档速度吗
8. 原文段右上角有 ⭐ 吗，按 R 能标记吗
9. AI 整理稿有黄底标 + 接受/拒绝/重生按钮吗
10. 选多个文件能批量转写吗
11. Obsidian 同步菜单能选 vault 吗
12. 同步出去的 MD 有 YAML + `[[]]` 链接吗
13. 通用词汇还在记忆中心吗（默认全局自动用）
14. 旧的“专业词典”内容能在新「参考资料」tab 看到吗

## 说明

- Obsidian Vault 选择使用手动路径输入作为稳定 fallback；HTML5 directory picker 在当前桌面/浏览器组合里不作为唯一入口。
- AI 自检没有 LLM 配置或调用失败时会保存空数组，不阻塞用户继续使用 AI 整理稿。
- 批量导出当前按任务逐项执行导出逻辑，不额外生成压缩包；失败单条只增加失败数，不影响同批其他条目。
- 真实库当前没有“数学”相关内容，所以搜索验证是“接口 200 + 分组结构正确 + 空匹配”。
