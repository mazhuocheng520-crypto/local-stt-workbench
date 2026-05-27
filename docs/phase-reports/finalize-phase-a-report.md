# Phase A 收尾报告：8 个设计决策落地

## 总览

- 起点 commit：`b27428b`
- 终点 commit：`3e3dc17`
- 本阶段新增 commit：10 个
- 状态：8 个用户已批设计决策全部落地；另补 1 个软删除迁移启动阻塞修复。

## 决策落地记录

| # | 决策 | commit | 状态 |
|---|---|---|---|
| A.1 | 导出 MD 保留下载，Vault 已配置时新增「同步到 Obsidian」 | `e22beac` | 已完成 |
| A.2 | 批量删除加二次确认，显示数量和前 5 个文件名 | `f7569a4`、`b25861b` | 已完成 |
| A.3 | AI 自检按钮移动端常驻可点，桌面保留 hover | `d6bacd3` | 已完成 |
| A.4 | 设置页新增简单 / 标准 / 专家显示模式 | `21e9fbd` | 已完成 |
| A.5 | 设置页分组折叠，必填组默认展开，高级组默认折叠 | `966051d` | 已完成 |
| A.6 | 项目 / 媒体 / 转写任务软删除，新增 30 天回收站页 | `67a33b6` | 已完成 |
| A.7 | 高对比度文字模式，仅强化文字颜色 | `f91e39d` | 已完成 |
| A.8 | 字体大小小 / 中 / 大切换，写入 localStorage | `cd75383` | 已完成 |
| A.6 修补 | 兼容旧库已存在软删除列但 Drizzle 迁移未记录的启动场景 | `3e3dc17` | 已完成 |

## 数据库迁移

- 新增 Drizzle migration：`apps/api/drizzle/0008_freezing_swordsman.sql`
- `projects`：新增 `deleted_at`
- `media_files`：新增 `deleted_at`
- `transcript_jobs`：新增 `deleted_at`、`progress_percent`、`progress_message`
- 兼容处理：如果旧库已经由兼容迁移加过上述列但缺少 `0008` 迁移记录，启动时会补齐缺列并标记该迁移为已执行，避免重复 `ALTER TABLE`。

## 验证结果

| 项 | 命令 / 动作 | 结果 |
|---|---|---|
| 类型 | `pnpm typecheck` | 通过，0 error |
| Lint | `pnpm --filter @local-stt/web lint` | 通过，0 error |
| 测试 | `pnpm test` | 通过：shared 5、web 12、api 33 |
| 构建 | `pnpm build` | 通过 |
| 启动 Web | `http://127.0.0.1:5173` | 200 |
| 启动 API | `http://127.0.0.1:5174/api/health` | 200，`db:"ok"` |
| 软删除烟测 | 临时项目创建 -> 删除 -> 回收站可见 -> 恢复 -> 再删除并永久清理 | 通过 |

## 备注

- 启动验收时发现本地库已经存在软删除列，但 `__drizzle_migrations` 没有 0008 记录，导致 API 启动时报 duplicate column。已用 `3e3dc17` 修复。
- 软删除烟测使用临时项目 `PhaseA 临时回收站验证 ...`，验证后已永久删除该临时数据。
- 本阶段没有 push，没有 amend，没有 force，没有 reset。
