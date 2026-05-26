# v2-A 阶段报告：架构合并

## 范围

- 起点 commit：`aacd1e5`
- 目标：把 v1 的专业词典和项目参考资料统一迁移到「参考资料」体系，同时保留通用词汇独立存在并全局自动生效。

## 已完成

1. 新增 4 张 v2-A 表：
   - `reference_materials`
   - `reference_material_files`
   - `reference_material_terms`
   - `project_reference_associations`
2. 新增 Drizzle migration：`apps/api/drizzle/0006_married_nightmare.sql`
3. 新增回滚脚本：`scripts/rollback-v2-a.ts`
4. 迁移逻辑覆盖：
   - `dictionaries.kind='professional'` → `reference_materials`
   - 旧专业词典词条 → `reference_material_terms(source='manual')`
   - 旧项目-专业词典关联 → `project_reference_associations`
   - 旧 `project_assets` → `reference_material_files`，并保留原项目内资料
   - 旧 `project_terms` → `reference_material_terms`
5. 通用词汇调整：
   - `dictionaries.kind='common'` 保留为独立通用词汇
   - 转写热词构造时自动加载所有启用的通用词汇
   - 项目内不再需要手动选择通用词汇
6. 前端调整：
   - 记忆中心显示「通用词汇 / 参考资料 / 错词本 / 个人记忆」
   - 项目页 Tabs 精简为「媒体文件 / 关联参考资料 / 设置」
   - 项目转写侧栏显示只读热词来源，不再提供手动通用词汇选择

## 真实数据库迁移

- 迁移前备份目录：`data/backups/2026-05-26T08-49-42-625Z`
- 真实库迁移命令：

```bash
pnpm exec tsx -e "import { applyMigrations, closeDatabase } from './apps/api/src/db/client.ts'; applyMigrations(); closeDatabase(); console.log('真实数据库迁移完成');"
```

- 当前真实库迁移后计数：
  - `reference_materials`: 0
  - `reference_material_files`: 0
  - `reference_material_terms`: 0
  - `project_reference_associations`: 0
  - `dictionaries`: 2
  - `dict_entries`: 1181
  - `project_assets`: 0
  - `project_terms`: 0

说明：当前真实库只有 2 个 `kind='common'` 通用词汇词典，没有旧专业词典或旧项目参考资料，所以新参考资料数据量为 0 是预期结果。迁移 SQL 已覆盖有旧数据时的完整镜像迁移路径。

## 验证

| 项 | 命令 | 结果 |
|---|---|---|
| 类型 | `pnpm typecheck` | 通过 |
| Lint | `cd apps/web && pnpm lint` | 通过 |
| 测试 | `pnpm test` | 通过，shared 5 / web 12 / api 33 |
| 构建 | `pnpm build` | 通过 |
| API 健康 | `GET /api/health` via Fastify inject | 200 |
| 参考资料接口 | `GET /api/reference-materials` via Fastify inject | 200 |

## 风险和回滚

- 数据迁移只镜像旧数据，不删除旧 `dictionaries`、`project_assets`、`project_terms`。
- 如需回滚 v2-A 迁移出的新表数据，可执行 `scripts/rollback-v2-a.ts`；该脚本只删除由旧专业词典、旧项目资料、旧项目术语镜像出来的 v2-A 参考资料数据，不动 v1 原始数据。
