# Phase 1 实施报告

## 范围

- 左侧工作区改为「新项目 / 我的项目 / 最近转写 / 记忆中心」结构，桌面端支持折叠，移动端保留抽屉。
- 记忆中心拆成「通用词汇 / 专业词典 / 错词本 / 个人记忆」四个入口。
- 项目详情新增「关联词典」tab，只关联中心化的专业词典。
- 数据层新增 `dictionaries.kind` 和 `project_dictionary_associations`。
- 个人记忆从旧 7 section 兼容迁移为 3 section，并保留 `legacy_backup`。
- 错词本服务层增加 5000 条上限，优先清理 ignored/added 低优先级旧记录。

## 数据迁移

- migration: `apps/api/drizzle/0002_parched_paper_doll.sql`
- `dictionaries.kind` 默认 `common`，新建专业词典时写入 `professional`。
- `project_dictionary_associations` 保存项目与专业词典多对多关系。
- `personal_memories` 新增 `identity` / `terminology` / `style_guide` / `legacy_backup`。
- 旧个人记忆首次读取时迁移：
  - `我是谁` + `业务领域` -> `我是谁 / 我在做什么`
  - `常用产品、品种、品牌` + `常见客户和地区` -> `我常用的术语和品牌`
  - `表达习惯` + `不要乱改的词` + `自由补充` -> `AI 整理时要注意的事`

## 验证

- `pnpm typecheck`：通过
- `cd apps/web && pnpm lint`：通过
- `pnpm test`：通过，新增个人记忆迁移测试
- `pnpm build`：通过
- `pnpm dev` + curl：
  - `http://127.0.0.1:5173/` 200
  - `http://127.0.0.1:5173/app` 200
  - `http://127.0.0.1:5173/app/projects/new` 200
  - `http://127.0.0.1:5173/projects/new` 200
  - `http://127.0.0.1:5173/app/dictionaries` 200
  - `http://127.0.0.1:5174/api/health` 200

## 降级 / 未做

- 没有迁移删除旧 `project_terms` 模型；它仍作为参考资料抽取出的项目术语存在，避免破坏既有资料流程。
- 项目「设置」tab 先作为占位说明，未新增项目编辑能力。
