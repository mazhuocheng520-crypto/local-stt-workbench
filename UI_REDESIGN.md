# UI 重设计交接记录

日期：2026-05-25

## 完成范围

本轮把 `local-stt-workbench` 从原来的本地工具界面升级为更接近 Linear / Vercel / Resend 风格的现代产品界面，同时保持单机本地工具定位，没有加入注册、登录、付费、邀请码、假额度等 SaaS 伪功能。

主要完成：

- 新增设计系统基础：颜色、暗色模式、全局主题切换、通用焦点态、动画 token。
- 新增共享 UI 组件：工作区布局、营销页布局、页面头、空状态、骨架屏、状态标签、快捷键样式、全局 toast。
- 重组信息架构：`/` 作为 Landing，`/app/*` 作为工作区；旧路径保留重定向。
- 重做 Landing、项目列表、设置、记忆中心、项目详情、转写工作台、新建页、词典详情页的外层视觉和核心信息层级。
- 新增全局命令面板：`Ctrl/Cmd + K` 搜索项目、词典、转写，并提供新建项目、打开记忆中心、设置、切换主题等动作。
- 搜索 API 返回路径改为 `/app/*`，和新路由保持一致。
- 转写工作台改用全局 toast，去掉本地固定通知。
- 清理新建词典页里旧的 M8/M9 内部里程碑文案。

## Commit 清单

| Commit | 内容 |
|---|---|
| `6f973d1` | `feat(web): UI 重设计 — 设计系统与主题基础` |
| `aff23e9` | `feat(web): UI 重设计 — Landing 与工作区路由` |
| `b4f1d8d` | `feat(web): UI 重设计 — 项目工作区` |
| `c6214eb` | `feat(web): UI 重设计 — 设置页` |
| `a24eabe` | `feat(web): UI 重设计 — 记忆中心` |
| `7174c7d` | `feat(web): UI 重设计 — 项目详情页` |
| `eca16cb` | `feat(web): UI 重设计 — 转写工作台` |
| `069b7ae` | `feat(web): UI 重设计 — 小页面与词典详情` |
| `f96a1c5` | `feat(web): UI 重设计 — 命令面板与全局通知` |
| `8644e77` | `fix(api): 搜索结果使用工作区新路径` |
| `d82a278` | `fix(web): 清理新建词典页旧里程碑文案` |

## 行数变化

相对前一个交接点 `d4cc1b5`：

- `apps/web/src` 和 `apps/api/src/routes/search.ts` 合计：`2075 insertions(+), 705 deletions(-)`。
- 新增主要页面/组件：
  - `apps/web/src/pages/landing.tsx`：260 行
  - `apps/web/src/pages/project-list.tsx`：629 行
  - `apps/web/src/pages/settings.tsx`：419 行
  - `apps/web/src/components/command-palette.tsx`：282 行
  - `apps/web/src/components/app-layout.tsx`：128 行
  - `apps/web/src/components/toast.tsx`：115 行
- `apps/web/src/App.tsx` 仍保持已删除状态。

## 设计 Token 摘要

已落地在 `apps/web/src/lib/design-tokens.ts` 和 `apps/web/src/index.css`：

- 主色：`indigo-600` / `#4f46e5`
- 主色 hover：`indigo-700`
- 强调色：`amber-500` / `#f59e0b`
- 文本：`zinc-900` / `zinc-50`
- 次级文本：`zinc-500` / `zinc-400`
- 边框：`zinc-200` / `zinc-800`
- 状态色：`emerald`、`amber`、`rose`、`sky`
- 圆角：按钮和输入框 `rounded-md`，卡片/dialog `rounded-xl`，大块 `rounded-2xl`
- 动效：`animate-fade-in`、`animate-scale-in`、`animate-slide-up`
- 暗色模式：跟随系统，支持 `light` / `dark` / `system`，写入 `localStorage.theme`

## 验证结果

已通过：

```bash
pnpm typecheck
pnpm build
```

dev 路由验证已通过：

```text
/ 200
/app 200
/app/projects/new 200
/app/projects/3f539a2c-60cc-4a98-aa32-1aa6376e9d83 200
/app/dictionaries 200
/app/dictionaries/new 200
/app/dictionaries/a13cf396-02b3-4356-8cc2-28b4143e0194 200
/app/settings 200
/app/jobs/0e1e9701-19fa-4a84-a637-373dbabed72a 200
/dictionaries 200
/api/health 200
```

健康检查返回：

```json
{
  "ok": true,
  "service": "api",
  "message": "后端服务运行正常",
  "db": "ok",
  "ffmpegAvailable": true,
  "asrConfigured": true,
  "tosConfigured": true
}
```

静态清理：

- `console.log`：未发现。
- `apps/web/src/App.tsx`：已删除。
- 前端旧路径直连：未发现 `to="/projects"`、`to="/dictionaries"` 等旧链接。
- 旧 `SearchDialog`：已删除，替换为 `CommandPalette`。
- 转写页本地固定 toast：已删除，替换为全局 toast。

## 截图清单

本轮没有生成自动截图。

原因：当前 Node 环境没有 `playwright` 包，且我没有为截图单独新增依赖，避免改动 `package.json`。已经用 `pnpm typecheck`、`pnpm build`、`pnpm dev` 和路由 200 验证替代。

建议你醒来后手动截图这些页面：

- `/` Landing
- `/app` 项目工作区
- `/app/settings` 设置页
- `/app/dictionaries` 记忆中心
- `/app/projects/:id` 项目详情
- `/app/jobs/:id` 转写工作台

## 降级和跳过项

- 未引入 `cmdk`：为了不新增依赖，命令面板用自写轻量组件实现。
- 未自动截图：本机缺 Playwright 包，未改依赖。
- 转写工作台没有做高风险大范围三栏重排：当前页面包含音频联动、虚拟列表、AI 修订、快捷键和批量替换。为避免破坏核心工作流，本轮优先统一外观、header、toast、加载态和路径。后续如果要做真正三栏重排，建议单独开一轮，用浏览器逐项回归。
- 部分深层空态仍保留文字提示：核心列表和主要页面已使用 `EmptyState` / `LoadingSkeleton`，但少数内部面板仍保留轻量文字提示，避免大范围改动影响业务逻辑。

## 后续建议

1. 用浏览器逐页人工验收暗色模式，重点看转写工作台和项目详情页。
2. 单独开一轮做转写工作台三栏重排，先保证音频联动、虚拟列表和快捷键不回退。
3. 给 `CommandPalette` 增加最近访问记录和更细的 segment 搜索命中高亮。
4. 给项目详情页媒体列表补真正的波形或音频峰值预览。
5. 如果以后允许新增依赖，再补 Playwright 截图回归脚本。

## 人工验收 Checklist

- 打开 `/`，确认 Landing 没有登录、注册、定价、邀请码、剩余分钟等伪 SaaS 内容。
- 打开 `/app`，确认项目列表、筛选、排序、卡片/列表切换正常。
- 按 `Ctrl + K`，确认命令面板能打开、搜索、跳转、切换主题。
- 打开 `/app/settings`，测试主题切换、SecretInput 显示/隐藏、ASR/TOS/LLM 测试按钮。
- 打开 `/app/dictionaries`，确认词典、错词本、项目词典、个人记忆 tab 可切换。
- 打开 `/app/projects/:id`，确认上传、项目资料、词典、历史入口还在。
- 打开 `/app/jobs/:id`，确认音频播放、分段编辑、导出、AI 校对、快捷键提示仍能用。
- 切到 375x812 移动视口，看是否有横向滚动。
