# 工作台整理 Workflow 重设计

日期：2026-06-16

## 0. 现状核实

### 已核实的产品能力

- 音频上传、URL 导入、转写发起在 `apps/web/src/pages/project-detail.tsx`。
- 转写任务工作台入口是 `/app/jobs/:id`，主页面组件是 `apps/web/src/pages/job.tsx`。
- 工作台已包含：原始转写分段校对、热词/疑点核对、AI 整理、全文总结、单段整理、修订应用、批量替换学习、导出、Obsidian 同步、音频播放器、失败诊断。
- 批量任务入口是 `/app/batch-jobs`，当前支持批量转写、导出、删除，失败/取消任务可重试。
- URL 导入接口在 `importMediaFromUrl()`，项目页当前默认 `autoTranscribe: false`。
- 花钱类操作已有部分防护：单次转写前有确认弹窗；AI 整理先走费用估算再确认；高频候选 AI 过滤有确认。
- 近期产品决策已在代码里体现：批量导出会过滤成功任务，空批处理在后端拒绝；批量重试测试覆盖“只保留失败项”；应用修订使用 `SimpleConfirmDialog`。

### 代码入口

- 路由：`apps/web/src/AppShell.tsx`，`/app/jobs/:id` -> `JobPage`。
- 工作台主状态与 API：`apps/web/src/pages/job.tsx`。
- 工作台流程 helper：`apps/web/src/pages/job-helpers.ts`。
- 进度与失败卡片：`apps/web/src/pages/job/progress-cards.tsx`。
- 待确认面板：`apps/web/src/pages/job/frequent-terms.tsx`。
- AI 结果展示：`apps/web/src/pages/job/article-view.tsx`。
- 项目上传/转写入口：`apps/web/src/pages/project-detail.tsx`。
- 批量页：`apps/web/src/pages/batch-jobs.tsx`。

### before 基线

真实运行环境：

- Web：`http://127.0.0.1:5173`
- API：`http://127.0.0.1:5174`
- 基线任务：`bef099db-9b97-4939-aef0-5a11da2566e9`
- 状态：`succeeded`
- 分段：185 段
- 整理版本：4 个，包含 `summary:succeeded`、`polished:succeeded`、`doubts:succeeded`
- Playwright：0 errors，2 个 React Router v7 future flag warning

截图存档：

- `output/playwright/workbench-before/before-01-desktop-summary.png`
- `output/playwright/workbench-before/before-02-export-menu.png`
- `output/playwright/workbench-before/before-03-editor-ai-grid.png`
- `output/playwright/workbench-before/before-04-mobile-top.png`

### before 主路径点击数

从“已完成转写，进入工作台”到拿到可交付结果：

| 场景 | before 用户动作 | 点击数 |
| --- | --- | ---: |
| 有待核对项，按推荐流程整理 | 开始词组核对 -> 处理/忽略待确认项 -> 开始整理 -> 费用确认 -> 导出 | 5+ |
| 没有待核对项，直接整理 | 开始整理 -> 费用确认 -> 导出 | 3 |
| 已有整理稿，按菜单导出 | 导出 -> 开始导出 | 2 |
| 已有整理稿，发现顶部“按偏好导出” | 按偏好导出 | 1 |

问题不只是绝对点击数，而是“下一步在哪里”不稳定：同一条动线同时出现在顶部步骤条、摘要卡、待确认面板、AI 整理右栏、导出菜单里。

## 1. PM 分析

### 目标用户与场景

目标用户不是专业剪辑师，而是把长音频变成可用文字资产的人：课程学习者、内容创作者、培训/咨询从业者、会议记录整理者。最高频场景是“上传一段长音频，等转写完成，把错词纠正掉，再生成一份能直接复制/导出的整理稿或笔记”。

用户在工作台里的核心心理不是探索功能，而是确认三件事：

1. 现在任务到哪一步了？
2. 下一步我该点什么？
3. 成品能不能放心导出？

### 核心 JTBD

主路径：

1. 进入已完成转写的工作台。
2. 核对热词/疑点，避免人名、品牌、术语错。
3. 生成 AI 整理稿或总结。
4. 快速检查结果。
5. 导出或同步到 Obsidian。

次要路径：

- 原文分段精校、播放定位、星标精华。
- 切换整理模式和历史版本。
- 单段整理。
- 应用修订回写原文。
- 失败任务诊断与重试。
- 批量任务查看与失败项重试。

### 现状诊断

1. 主操作分散。顶部有步骤条和导出，右栏有开始整理，摘要卡有重新生成，待确认面板还有开始核对。用户要先理解页面结构，才能判断下一步。
2. 信息层级倒置。before 首屏主要展示全文总结正文，但“待确认是否处理完”“当前成品是哪份”“下一步按钮”不够集中。
3. 待确认面板位置偏后。核对是整理质量的前置条件，却在总结和章节之后出现；用户容易先看总结，再发现还需要处理词组。
4. 导出状态不够明确。导出菜单可配置格式和内容，但顶部“按偏好导出”和菜单“导出”并列，用户不知道哪个更推荐。
5. 空结果防护不够前置。`segments.length === 0` 时按钮会禁用，但如果用户把导出内容偏好全部关掉，UI 层没有明确阻止。
6. 状态可见但不够解释。步骤条显示完成/进行中，却没有一句“现在建议你做什么”的判断。
7. 移动端切换成本高。移动端分“文本/待确认”，但主操作仍分散，长标题和多个按钮挤在首屏。

## 2. 机会点与优先级

| 优先级 | 机会点 | 价值 | 成本 | 本轮处理 |
| --- | --- | --- | --- | --- |
| P0 | 增加“下一步驾驶舱”，集中当前状态、主按钮、成品出口 | 高 | 中 | 是 |
| P0 | 将待确认面板提前到摘要前 | 高 | 低 | 是 |
| P0 | UI 层拦截空导出偏好 | 高 | 低 | 是 |
| P1 | 梳理导出入口，保留菜单但突出“一键导出成品” | 中 | 低 | 是 |
| P1 | 明确 AI 整理费用/发送内容说明的归属 | 中 | 中 | 是 |
| P2 | 大幅重做双栏编辑器 | 中 | 高 | 暂不做 |
| P2 | 改变项目页上传/转写入口 | 中 | 高 | 暂不做 |

## 3. 本轮重设计方案

### 信息架构

保留现有功能和接口，把工作台重组为：

1. 顶部驾驶舱：任务名、状态、下一步、阶段条、关键计数、导出/同步入口。
2. 待确认：热词/疑点/后置自检，放在摘要之前。
3. 成品摘要：全文总结、章节、术语、行动建议。
4. 校对与整理双栏：左侧原始转写，右侧 AI 整理结果。
5. 底部播放器。

### 主操作动线

驾驶舱只暴露一个主按钮：

- 转写未完成：显示转写进度，无整理动作。
- 转写成功但未词组核对：主按钮是“先核对词组”。
- 有待确认项：主按钮是“处理待确认项”。
- 核对完成但没有整理稿：主按钮是“开始整理”。
- 有整理稿：主按钮是“导出成品”。

二级操作保留：

- 校对原文
- 查看/调整整理
- 导出菜单
- 同步 Obsidian 或配置 Obsidian
- 更多：热词快照、快捷键

### 状态定义

- 进行中：转写 `pending/running`，或整理 revision `pending/running`，按钮显示 loading，保留取消/失败批次重试入口。
- 成功：转写完成且分段存在；整理成功后展示成品出口。
- 失败：转写失败显示诊断、回项目重试、检查设置。
- 待核对：`doubts` 结果存在且 visible pending count > 0，主按钮跳到待确认。
- 空态：无分段、无整理稿、无待确认项时都显示下一步引导。
- 加载态：保留 `LoadingSkeleton`、分段加载数量、query error retry。
- 错误态：保留 `QueryErrorState`，工作台失败卡保留复制诊断。
- 危险/花钱操作：继续使用 `SimpleConfirmDialog` 和费用估算确认；AI 过滤继续二次确认；应用修订继续二次确认。

### after 目标

| 场景 | after 目标动作 | 点击数 |
| --- | --- | ---: |
| 有待核对项，按推荐流程整理 | 处理待确认项 -> 开始整理 -> 费用确认 -> 导出成品 | 4+ |
| 没有待核对项，直接整理 | 开始整理 -> 费用确认 -> 导出成品 | 3 |
| 已有整理稿 | 导出成品 | 1 |

“没有待核对项直接整理”的点击数不会下降，因为费用确认不能取消；本轮重点是把下一步固定在一个位置，并把已有整理稿导出稳定收敛到 1 次点击。

## 4. 回归清单

- `pnpm typecheck`
- `pnpm lint`
- `pnpm test`
- `pnpm build`
- `pnpm e2e`
- `pnpm smoke:api`
- Playwright 真实工作台 before/after 截图对比
- 工作台关键路径：状态驾驶舱、待确认、AI 整理费用确认、导出菜单、Obsidian 入口、移动端无横向溢出
- 项目页回归：单个转写确认、批量导出空结果禁用、URL 导入入口仍可用
- 批量页回归：失败/取消任务重试入口仍在，后端测试覆盖只重试失败项

## 5. after 结果

### 实际实现

- 顶部步骤条重做为“下一步驾驶舱”：集中展示当前建议动作、阶段进度、分段数、已编辑数、待确认数、整理稿数、精华数。
- 主操作收敛为一个按钮：`先核对词组`、`处理待确认项`、`开始整理`、`导出成品` 按当前状态自动切换。
- `热词/疑点待处理` 面板提前到全文总结前面，核对任务不再藏在成品内容后面。
- 导出增加 UI 层可用性判断：无格式、无分段、只导出精华但没有精华、导出偏好未选中任何已有内容时，按钮禁用并给出原因。
- 导出菜单在低高度视口内使用 Radix 可用高度变量滚动，避免 Obsidian 同步入口被裁出视口。
- 保留现有确认防护：AI 整理仍先估算费用再确认；AI 过滤候选、应用修订仍使用二次确认。

### after 截图

- `output/playwright/workbench-after/after-01-desktop-command-center.png`
- `output/playwright/workbench-after/after-02-export-menu.png`
- `output/playwright/workbench-after/after-03-editor-ai-grid.png`
- `output/playwright/workbench-after/after-04-mobile-top.png`

### before / after 量化对比

| 场景 | before | after | 变化 |
| --- | ---: | ---: | --- |
| 有待核对项，按推荐流程整理 | 5+ 次 | 4+ 次 | 待确认直接前置，少一次寻找/回跳成本 |
| 无待核对项，直接整理 | 3 次 | 3 次 | 费用确认不能取消，点击数不压缩 |
| 已有整理稿，按菜单导出 | 2 次 | 1 次 | 顶部主按钮直接导出成品 |
| 已有整理稿，用户不知道该点哪里 | 多入口判断 | 单一主按钮 | 决策成本下降 |

Playwright 真实页面验证中，`导出成品` 直接触发下载，`download.failure()` 为 `null`，产生 `.md` 和 `.txt` 两个文件。移动端 `390x844` 下 `documentElement.scrollWidth = 390`，无横向溢出。

### 验证结果

- `pnpm verify` 通过：包含 `typecheck / lint / test / build`。
- 测试计数：`packages/shared` 6 passed，`apps/api` 192 passed，`apps/web` 67 passed。
- `pnpm smoke:api` 通过：`ok=true`、`status=200`、`db=ok`。
- `pnpm exec playwright test tests/e2e/smoke.spec.ts:444` 通过：覆盖工作台 AI 整理披露、导出菜单、Obsidian 同步入口。
- 干净临时 worktree `C:\w6e2e` 中执行 `pnpm --filter @local-stt/shared build && pnpm e2e` 通过：9/9 passed。临时 worktree 已删除。
- 当前主工作区直接跑 `pnpm e2e` 时，最初有 2 个项目列表用例受未提交的 `apps/web/src/pages/project-list.tsx` 影响；该文件按约束未修改、未暂存、未提交。工作台相关失败已修复并在干净 worktree 全量通过。
- Playwright after 页面：console 0 errors；仅保留 React Router v7 future flag warning。

### 回归覆盖

- 转写工作台入口 `/app/jobs/:id` 正常渲染。
- 热词/疑点核对入口仍可运行，待确认面板仍保留批量确认、忽略、定位、重试失败批次能力。
- AI 整理入口仍展示发送内容和费用披露，花钱前确认链路未取消。
- 导出格式、导出内容、Obsidian 配置同步入口均保留。
- 移动端工作台无横向溢出，播放器保持在底部。
- 批处理 e2e 覆盖部分失败和单项重试，后端测试继续覆盖只重试失败项。

### 风险与后续

- 本轮没有删除功能、没有改产品定位、没有改后端接口、没有改数据库。
- 顶部驾驶舱会让首屏更偏“任务导向”，正文总结下移；这是刻意取舍，因为工作台的核心 JTBD 是推进任务完成，而不是优先阅读总结。
- 导出偏好现在会在 UI 层阻止空结果导出；如果用户只想导出一个当前不存在的内容类型，需要先调整偏好或生成对应内容。

## 6. 需要事后拍板的不可逆决策

本轮不删除功能、不改变产品定位；暂无需要事后拍板的不可逆决策。
