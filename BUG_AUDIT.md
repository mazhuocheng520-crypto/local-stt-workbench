# BUG 检查与修复报告

## 总览

- 起点 commit: `1e581cc`（UI 重设计交接记录后）
- 代码修复终点 commit: `61aa077`
- 修复 BUG 总数: 7
- 跳过 / Known issues: 1
- 总耗时: 约 2 小时

## 修复列表

### P0 阻塞类

| commit | scope | 现象 | 修复 |
|---|---|---|---|
| `8ab7fc3` | web | `apps/web` lint 有 11 个警告，包含 Hook 依赖和 Fast Refresh 混合导出 | 拆出 `job-status-badge`、`toast` context、稳定默认数组，并补全 `AuditHistory` Hook 依赖 |

### P1 崩溃 / 数据 / 安全

| commit | scope | 现象 | 修复 |
|---|---|---|---|
| `ba87caf` | api | `/api/search?q=...` 在 SQLite 下 500，报 `near "ilike": syntax error` | SQLite 改用 `like`，并给搜索类型默认值 `all` |
| `e4567d9` | api | 豆包大模型请求如果挂住，校对流程可能长时间无响应 | 为 LLM fetch 增加 `AbortController` 和 120 秒超时 |

### P2 功能错

| commit | scope | 现象 | 修复 |
|---|---|---|---|
| `dfba0b8` | web | theme / 项目视图偏好直接访问 `localStorage`，隐私模式或异常状态可能崩 | 增加 `safe-storage` 封装，所有本地偏好改走 try/catch |
| `dfba0b8` | web | Command Palette 搜索请求没有取消逻辑，快速输入可能回写过期结果 | 用 `AbortController` 取消旧请求，并忽略 abort 错误 |

### P3 视觉 / 体验

| commit | scope | 现象 | 修复 |
|---|---|---|---|
| `c5369f4` | web | landing 页引用未提交展示图，移动端顶部区域容易溢出 | 提交 marketing 图片资源，收紧 header 和 hero 移动端布局，忽略 Chrome 临时 profile |
| `e0f8f0b` | web | 最新移动端视觉检查里 hero 文案仍贴近边界 | 限制移动端标题/说明宽度，改首屏顶部对齐，并补最新截图 |

### P4 性能 / nice-to-have

本轮没有单独的 P4 修复；构建产物最大 chunk 为 `vendor-react` 238.45 kB（gzip 74.26 kB），未超过 500 kB gzip 阈值。

## 跳过项 (Known Issues)

1. `pnpm audit --audit-level high` 报出 `@volcengine/tos-sdk` 传递依赖旧版 axios 的 10 个 high 漏洞。
   - 原因：用户约束明确要求不升级依赖版本、不改 `package.json` 依赖版本。
   - 当前处理：已写入 `KNOWN_ISSUES.md`。
   - 建议：单独开依赖维护任务，评估升级火山引擎 TOS SDK、受控 override，或替换为更薄的 TOS REST 客户端。

## 验证矩阵结果

| 项 | 命令 / 方法 | 结果 |
|---|---|---|
| Typecheck | `pnpm typecheck` | 通过，`packages/shared`、`apps/api`、`apps/web` 0 error |
| Build | `pnpm build` | 通过，Vite 成功生成 `apps/web/dist` |
| Lint | `cd apps/web && pnpm lint` | 通过，0 error / 0 warning |
| Dev 启动 | `pnpm dev` | 通过，5173 和 5174 均监听 |
| Health | `GET http://127.0.0.1:5174/api/health` | 200，返回 `ok/db/ffmpegAvailable/asrConfigured/tosConfigured` |
| 前端路由 | `/`、`/app`、`/app/projects/new`、`/app/dictionaries`、`/app/dictionaries/new`、`/app/settings` | 全部 200 |
| 旧路径 | `/projects/new`、`/dictionaries`、`/settings` | 全部 200，交给 SPA 内部重定向 |
| 项目详情 | 创建临时项目后访问 `/api/projects/:id` 和 `/app/projects/:id` | 全部 200，验证后已删除临时项目 |
| Job SPA 路由 | `/app/jobs/00000000-0000-4000-8000-000000000000` | 前端 SPA 200 |
| API 边界 | `POST /api/projects {}`、`GET /api/projects/non-existent-id` | 均返回 400 |
| 搜索 | 临时项目搜索 `BUG_AUDIT_TEMP` | 返回 1 条，`href` 为 `/app/projects/:id` |
| Settings secret 脱敏 | `GET /api/settings` | 返回脱敏值，未返回完整原文 secret |
| 源码扫描 | `rg` 扫 `@ts-ignore`、`any`、`console.log`、阻塞弹窗、`debugger`、TODO、危险 HTML、eval | 源码无命中 |
| App.tsx 懒加载 | `rg` 扫 `from "./App"` / `from "../App"` | 无命中 |
| 旧导航残留 | `rg` 扫旧 `to="/projects"` / `navigate("/projects"` 等 | 无命中 |
| localStorage | `rg "localStorage" apps/web/src` | 只在 `lib/safe-storage.ts` 出现 |
| 依赖审计 | `pnpm audit --audit-level high` | 未通过，见 `KNOWN_ISSUES.md` |

## 给用户的建议

1. 下一步先真实跑一段录音，重点看上传、转写、校对、错词沉淀四个链路。
2. 依赖安全建议单独做一次维护，不要和功能开发混在一起。
3. 如果要继续 UI 验收，优先用 375px、768px、1440px 三档看 landing、工作区主页、项目详情、转写工作台。

