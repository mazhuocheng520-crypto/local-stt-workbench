# 终极对账与查漏补缺 · 报告

## 总览

- 审计起点 commit：`efbee44`（开始本轮终极对账时的仓库顶部）
- 本轮补做 commit：`76b9c83`、`1799b08`
- 终点 commit：包含本报告的最新提交，以 `git log --oneline -1` 为准
- 当前本地 commit 数：以 `git log --oneline | wc -l` 为准（本轮收尾时已超过 60 个）
- 补做 commit 数：1 个代码/脚本/报告补漏提交，另有本报告提交
- 跳过项：见 `FINAL_AUDIT_BACKLOG.md`

本轮定位是“审计员 + 补漏工”。没有新增业务大功能，没有改依赖版本，没有 push，没有 amend，没有 force 操作。

## Prompt 1（功能开发）对账

| 项 | 状态 | 证据 | 缺口 / 补做 |
|---|---|---|---|
| Batch 4 ProjectListPage 拆分 | ✅ | `apps/web/src/pages/project-list.tsx` 存在；`App.tsx` 已删除；`AppShell.tsx` 指向 pages | 无 |
| Batch 5 ProjectDetailPage 拆分 | ✅ | `apps/web/src/pages/project-detail.tsx` 存在；媒体、资料、词典组件已迁移 | 无 |
| Batch 6 DictionaryDetailPage 拆分 | ✅ | `apps/web/src/pages/dictionary-detail.tsx` 存在；`_dictionary-shared.ts` 被复用 | 无 |
| Batch 7 JobPage 拆分 + App.tsx 删除 | ✅ | `apps/web/src/pages/job.tsx` 存在；`apps/web/src/App.tsx` 不存在；无页面 import `./App` | 无 |
| B1 错词本 M8 | ✅ | `error_corrections` 表、`/api/error-corrections`、工作台编辑写入、记忆中心错词本 tab | 无 |
| B2 项目词典 M9 | ✅ | `project_terms` 表、项目详情词典区、记忆中心项目词典 tab、导出/启用/编辑能力 | 无 |
| B3 UI 一致性 | ✅ | 静态扫描无 `console.log`；主要按钮有 loading/disabled 文案 | 无 |
| B4 后端 timer cleanup | ✅ | `app.addHook("onClose")` 清理日志 timer、转写 poller、数据库 timer；`1799b08` 增加日志流关闭 | 无 |
| B5 健康检查丰富 | ✅ | `/api/health` 返回 `db/ffmpegAvailable/asrConfigured/tosConfigured/version` | 本轮确认 `version` 已在位 |
| B6 错误体验 | ✅ | 全局 toast、错误 5 秒、上传 2GB 前端预检 | 无 |
| B7 操作历史 | ⚠️ | `audit_logs` 已被主要 mutation 写入 | 本轮补做 `76b9c83`：操作历史筛选 + CSV 导出 |
| B8 快捷键文档 | ✅ | README 有快捷键；JobPage 有快捷键按钮/列表 | 无 |

## Prompt 2（UI 重设计）对账

| 分类 | 状态 | 证据 | 缺口 |
|---|---|---|---|
| 设计系统 | ✅ | `design-tokens.ts`、`index.css`、indigo/amber、主题 hook | 无 |
| 全局组件 | ✅ | `app-layout`、`marketing-layout`、`page-header`、`empty-state`、`loading-skeleton`、`status-pill`、`kbd`、`toast`、`command-palette` | 无 |
| 路由重组 | ✅ | `/` Landing、`/app/*` 工作区、旧路由 `<Navigate>` | 无 |
| Landing | ✅ | Hero、能力、流程、特性、FAQ、Footer | 无 |
| `/app` 项目列表 | ✅ | 筛选、排序、系统状态、最近转写、onboarding | 无 |
| 项目详情 | ✅ | tabs、上传、项目资料、词典、历史、流程条 | 无 |
| JobPage 工作台 | ⚠️ | 已三栏/宽屏铺开，核心播放/编辑/导出可用 | 真实浏览器 F11 验收需用户手动补 |
| 记忆中心 | ✅ | 词典/错词本/项目词典/个人记忆 tab | 无 |
| 设置页 | ✅ | 左 nav、系统状态、错误报告、凭证测试 | 无 |
| Dark mode | ✅ | 跟随系统 + localStorage + 全局 ThemeSwitcher | 无 |
| Toast | ✅ | 全局 toast，最大数量限制和自动消失 | 无 |
| Cmd+K | ✅ | 自写轻量命令面板，未引入新依赖 | 无 |

## Prompt 3（BUG 检查）对账

| 项 | 状态 | 证据 |
|---|---|---|
| `BUG_AUDIT.md` | ✅ | 文件存在且列出 P0-P4 |
| 静态扫描归档 | ✅ | 报告记录扫描结果 |
| 旧路径残留 | ✅ | `rg` 扫描内部旧链接为 0 |
| 页面 import App.tsx | ✅ | `App.tsx` 已删除；无页面 import `./App` |
| Settings secret 脱敏 | ✅ | 报告和 API 验证通过 |
| 依赖审计 | ⚠️ | `@volcengine/tos-sdk` 传递 axios 高危告警仍在 `KNOWN_ISSUES.md` |

本轮复扫结果：`@ts-ignore`、`any`、`console.log`、`alert/confirm/prompt`、`debugger`、`TODO/FIXME/HACK`、`dangerouslySetInnerHTML` 均未命中。

## Prompt 4（用户视角审计）对账

| 项 | 状态 | 证据 | 缺口 |
|---|---|---|---|
| 10 个 persona 文档 | ✅ | `docs/audits/persona-1-*` 到 `persona-10-*` 共 10 份 | 无 |
| `_notes.md` | ✅ | `docs/audits/_notes.md` | 无 |
| button inventory | ✅ | `docs/audits/button-inventory.md` | 无 |
| end-to-end flow | ✅ | `docs/audits/end-to-end-flow.md` | 无 |
| `USER_AUDIT.md` | ✅ | 文件存在 | 无 |
| 全屏 UI | ⚠️ | JobPage 已 `max-w-none`；工作区扩大到 `max-w-screen-2xl` | 仍需真实浏览器 F11 手动验收 |
| 按钮去重 | ✅ | 项目详情重复“记忆/设置”已移除；开始转写保留媒体行权威位置 | 无 |
| 新手 onboarding | ✅ | `/app` 有 4 步引导 | 无 |
| 设置字段帮助 | ✅ | secret 字段帮助和待补字段提示已在设置页 | 无 |
| 错误信息友好化 | ✅ | `error-messages` 映射存在 | 无 |

## Prompt 5（生产级加固）对账

| Phase | 状态 | 证据 | 缺口 / 处理 |
|---|---|---|---|
| A 测试 | ⚠️ | Vitest、coverage、CI、hooks、`verify` 均存在 | API 覆盖率约 50.8%，低于 60%，进 Backlog |
| B 可观测性 | ✅ | requestId、error reports、ErrorBoundary、`/api/metrics`、AuditHistory 筛选导出、按日滚动 API 日志 | 本轮补做 `76b9c83`、`1799b08` |
| C 数据健壮性 | ⚠️ | 本轮补 `backup/restore/check-integrity` 脚本 | 设置页 UI 和自动备份进 Backlog |
| D 部署便利性 | ⚠️ | 本轮补 `start.bat`、`start.sh`；`DATA_DIR` 已支持 | Docker/Tauri、默认数据目录迁移进 Backlog |
| E 文档站 | ❌ | `docs-site/` 不存在 | 超出小补漏范围，进 Backlog |
| F i18n | ❌ | 未安装 i18next | 需要大范围文案重构，进 Backlog |
| G 隐私加固 | ⚠️ | 脱敏、CORS 白名单、敏感信息不进 localStorage | AES 加密、magic bytes 校验进 Backlog |
| H Release | ⚠️ | `CHANGELOG.md`、`scripts/release.ts`、`health.version` | 正式 tag/安装包需人工验收后做 |

## 横切检查

### 完整性
- 所有主要 SPA 路由 curl 返回 200：`/`、`/app`、`/app/projects/new`、`/app/dictionaries`、`/app/dictionaries/new`、`/app/settings`。
- 旧路径 `/projects/new`、`/dictionaries`、`/settings` 返回 200，由 SPA 内部重定向。
- `/api/health` 返回 200，含完整字段。
- `/api/metrics` 返回 200，含数据库、任务、磁盘和系统字段。

### 文案一致
- 工作区继续使用“记忆”表示“词典 + 个人记忆”复合页面。
- 设置中心、项目、转写工作台文案基本统一。

### 数据一致
- DB schema 中已有 `error_corrections`、`error_reports`、`audit_logs`、`project_terms`。
- health schema 和 API 返回已对齐 `version`。

### 死代码
- `apps/web/src/App.tsx` 不存在。
- 本轮未自动删除疑似 0 引用文件，避免误删测试、路由或动态入口。

### commit 清洁
- 未发现需要改 history 的情况。
- 本轮未 rebase、未 amend、未 push。

### 依赖审计
- `pnpm audit --audit-level high` 仍报告 `@volcengine/tos-sdk` 传递 axios 高危问题。
- `pnpm outdated` 显示 `tsx`、`dotenv`、`typescript` 有新版；本轮按约束不升级。

## 验证矩阵结果

| # | 项 | 命令 | 结果 |
|---|---|---|---|
| 1 | 类型 | `pnpm typecheck` | 通过 |
| 2 | Lint | `pnpm lint` | 通过 |
| 3 | 测试 | `pnpm test` | 通过：shared 5、web 12、api 27 |
| 4 | 覆盖率 | `pnpm test:coverage` | 通过；shared 100%，web 80.5%，api 50.79%；API 低于 60% 已进 Backlog |
| 5 | 构建 | `pnpm build` | 通过 |
| 6 | 文档构建 | `pnpm docs:build` | 未配置；docs-site 未实现，已进 Backlog |
| 7 | 启动 | `pnpm dev` + curl | 通过，5173/5174 可访问 |
| 8 | Health | `curl /api/health` | 200，含 `ok/db/ffmpegAvailable/asrConfigured/tosConfigured/version` |
| 9 | Metrics | `curl /api/metrics` | 200，含 database/jobs/disk/system |
| 10 | 旧路径 | curl `/projects/new` 等 | 200 |
| 11 | Settings 脱敏 | `GET /api/settings` | 前任报告已验证；本轮未写入真实 secret |
| 12 | 工作树 | `git status` | 报告提交前将保持 clean |
| 13 | App.tsx 已删 | `test ! -f apps/web/src/App.tsx` | 通过 |
| 14 | 8 个 page | `ls apps/web/src/pages/*.tsx` | 10 个 `.tsx` page/helper 文件 |
| 15 | 报告齐 | HANDOVER/UI/BUG/USER/PRODUCTION/CHANGELOG/FINAL | 已补齐 |
| 16 | Backup | `pnpm backup` | 通过，生成 `data/backups/<timestamp>` |
| 17 | Integrity | `pnpm check-integrity` | 通过，SQLite `integrity_check=ok`，外键问题 0 |
| 18 | CI 语法 | `.github/workflows/ci.yml` 存在 | 通过存在性检查 |
| 19 | Git Hook | `simple-git-hooks` | 已配置 pre-commit/pre-push |
| 20 | Toast 不堆积 | 代码 review | `toast` 有最大数量限制 |

## 补做清单

| commit | 项 | 描述 |
|---|---|---|
| `76b9c83` | 操作历史 | 补筛选、CSV 导出、后端测试 |
| `76b9c83` | 运维脚本 | 补 `backup`、`restore`、`check-integrity`、`release` |
| `76b9c83` | 启动便利性 | 补 `start.bat`、`start.sh` |
| `76b9c83` | 报告 | 补 `CHANGELOG.md`、`PRODUCTION_READY.md`、`FINAL_AUDIT_BACKLOG.md`、Phase B-H 状态报告 |
| `1799b08` | 可观测性 | 补按日滚动 API 日志、requestId 绑定、转写关键节点结构化日志 |

## FINAL_AUDIT_BACKLOG.md 移交清单

| 项 | 原因 | 建议处理 | 优先级 |
|---|---|---|---|
| API 覆盖率低于 60% | provider/FFmpeg/LLM 分支多 | 抽可注入接口后补测试 | 高 |
| 凭证 AES 加密 | 需要 master key 和迁移 | 单独隐私加固 | 高 |
| 上传 magic bytes | 需要读取文件头并维护签名表 | 后端上传前校验 | 高 |
| docs-site | 新文档站超出小补漏 | 单独 VitePress 任务 | 高 |
| Playwright E2E | 需要浏览器依赖 | 先做 smoke | 中 |
| 备份/恢复 UI | 需要强确认和权限提示 | 设置页单独实现 | 中 |
| 自动备份 | 需要保留策略和 timer cleanup | 后端调度 | 中 |
| Docker/Tauri | 交付形态选择未定 | 先定产品形态 | 中 |
| i18n | 大范围文案重构 | 单独国际化任务 | 中 |

## 项目当前真实状态

这个项目现在可以作为本地录课转写工作台继续真实试用：可以创建项目、上传音视频、转码、调用豆包 ASR/TOS、进入校对工作台、维护词典/个人记忆、导出文本、查看操作历史、查看健康状态和系统指标。

它还不是完整“生产发布版”。发布前需要补文档站、安装/打包、隐私加密、上传文件头校验、更高 API 测试覆盖率，以及真实浏览器下的全屏和移动端验收。

## 给用户的最终验收 checklist

1. 运行 `pnpm dev`，打开 `http://127.0.0.1:5173/`。
2. 从 Landing 点“进入工作区”，确认 `/app` 新手引导清楚。
3. 新建一个项目，上传一段小音频，确认上传和转码状态能看懂。
4. 配置 ASR/TOS/LLM，分别点测试按钮，确认成功/失败文案可读。
5. 开始一次转写，完成后进入 `/app/jobs/:id`。
6. 在工作台播放、跳段、编辑一段文本，确认自动保存和错词本记录。
7. 在“记忆中心”查看错词本和项目词典，测试加入词典/忽略。
8. 打开设置页的操作历史，试筛选和导出 CSV。
9. 切换暗色模式，重点看项目详情和工作台。
10. 用 1920×1080 或 F11 全屏看工作台三栏是否符合你的实际使用习惯。
