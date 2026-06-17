# 工作台 v2 阶段工作区上线记录

日期：2026-06-17  
分支：`codex/workbench-v2-20260617`  
默认入口：`/app/jobs/:id`  
灰度别名：`/app/jobs/:id/v2`  
旧版回滚入口：`/app/jobs/:id/legacy`

## PM 结论

本轮已经把工作台从“单长滚动页”推进到“阶段工作区·三栏”，并完成默认入口切换。新默认页是 `JobWorkspacePage`，旧 `JobPage` 没有硬删，只降级到 `/legacy`，所以仍然可以回滚和对照。

这次没有改变产品定位，也没有删除核心功能。相反，目标是把原本散在长页面里的校对、核对、整理、总结、导出、同步和播放器收束成 5 个阶段，让用户一次只处理一个任务，同时保留花钱操作和危险操作的确认门。

数据层没有做高风险大重构。v2 和旧版当前仍各自声明查询接线，但共用同一批 `queryKey` 和 `@/lib/api` 函数；状态派生、待确认队列、导出可用性等判断仍以 `job-helpers.ts` 为单一来源。等旧版后续硬删时，接线重复会自然消失。

## 新范式

新工作台采用：

- 顶部细条：任务名、状态、唯一主操作、导出/同步入口、更多菜单。
- 左栏阶段轨道：转写校对、词组核对、AI 整理、成品总结、导出同步。
- 中栏单焦点工作区：当前阶段的主工作面。
- 右栏上下文检查器：当前段、修订、待办计数、上下文和同步状态。
- 底部常驻播放器：波形、播放、定位、倍速/音量能力继续保留。

产品理由：原长页最大问题不是能力少，而是能力都堆在一条滚动线上。阶段轨道让用户先判断“现在该做什么”，中栏让用户只处理当前阶段，右栏把相关上下文固定在旁边，减少来回找内容。

## 旧到新功能映射

| 功能 | v2 位置 | 状态 |
| --- | --- | --- |
| 原文分段校对、虚拟列表、单段编辑 | 阶段 1 转写校对 | 已迁入，复用 `ContinuousTranscriptView` / `SegmentRow` |
| 应用修订回写原文 | 阶段 3 AI 整理 | 已迁入，保留 `SimpleConfirmDialog` 二次确认 |
| 手动纠错/批量替换学习 | 阶段 1 转写校对 | 已迁入，保留 localStorage correction stats 与可学习词判定 |
| 词组/疑点待确认核对 | 阶段 2 词组核对 | 已迁入，复用 `FrequentTermsPanel` |
| 确认入库、替换、忽略、定位 | 阶段 2 词组核对 | 已迁入，请求体由 e2e 覆盖 |
| 重试失败批次、超过 200 自动分批提交 | 阶段 2/3 | 已迁入，继续复用原 helper 和 mutation |
| AI 整理多模式 | 阶段 3 AI 整理 | 已迁入 |
| 整理费用估算与确认 | 阶段 3 AI 整理 | 已迁入，确认前不会创建付费任务 |
| AI 过滤候选二次确认、取消 | 阶段 2/3 | 已迁入，危险/花钱确认保留 |
| 单段整理 | 阶段 1/3 | 已迁入，复用 `SegmentRevisionModeDialog` 与原 mutation |
| 整理上下文细粒度选择器 | 阶段 3 AI 整理 | 已迁入，复用 `RevisionContextSelector` |
| revision 版本历史 | 阶段 3 AI 整理 | 已迁入 |
| 单个整理稿单独导出 | 阶段 3 AI 整理版本区 | 已迁入，使用 `sanitizeFilename` 与浏览器下载 |
| 全文总结、章节、术语、行动建议、关键点 | 阶段 4 成品总结 | 已迁入，复用 `WorkbenchSummaryCard` / `ChapterStrip` |
| 导出多格式、内容偏好 | 阶段 5 导出同步 | 已迁入 |
| 空结果不能导出 | 阶段 5 导出同步 | 已迁入，复用 `getWorkbenchExportAvailability` |
| Obsidian 同步与配置入口 | 阶段 5 导出同步 | 已迁入 |
| 音频播放器 `WaveformView` | 底部常驻播放器 | 已迁入 |
| 失败诊断、复制诊断、重试入口 | 页面级与阶段内失败卡 | 已迁入，转写/核对/整理/导出均有阶段失败态 |
| 热词快照 | 顶部更多菜单 | 已迁入，复用 `JobHotwordSnapshotPanel` |
| 快捷键 | 顶部更多菜单 | 已迁入，复用 `ShortcutsDialog` |
| 加载态、错误态、空态 | 页面与阶段工作区 | 已迁入，保留 `LoadingSkeleton` / `QueryErrorState` 风格 |

## 自动化测试

新增 `tests/e2e/workbench-v2.spec.ts`，纳入 Playwright e2e，覆盖：

- 阶段轨道渲染与阶段切换。
- 更多菜单打开热词快照和快捷键。
- 词组核对确认入库，请求体正确。
- 词组核对忽略，请求体正确。
- AI 整理先估算费用，确认前不创建付费任务。
- 应用修订先弹确认，确认前不写回原文。
- 单段整理请求体正确。
- 单个整理稿单独导出。
- 导出空结果拦截。
- 正常导出请求体正确。
- 390px 移动端无横向溢出。

更新 `tests/e2e/smoke.spec.ts`：

- smoke 6 改为验证默认 `/app/jobs/:id` 已进入 v2、旧版 `/legacy` 回滚入口存在、AI 整理费用估算确认框出现、Obsidian 配置入口可达。
- smoke 7 改为验证 v2 移动端阶段轨道、播放器常驻、导出阶段可切换、390px 无横向溢出。

## Before/After 量化

| 核心任务 | 旧版 | v2 默认 |
| --- | --- | --- |
| 定位待确认词组 | 进入长页后滚动寻找待确认区域 | 左栏点“词组核对”，或顶部主操作直达 |
| 进入 AI 整理 | 在长页中定位整理区域 | 左栏点“AI 整理”，中栏直接显示模式、版本、费用入口 |
| 应用修订 | 在整理区域内操作，仍需二次确认 | 阶段 3 工具条操作，二次确认保留 |
| 导出 | 在长页导出区操作 | 阶段 5 独立配置格式/内容偏好，空结果按钮禁用 |
| Obsidian 同步 | 导出/同步入口分散在长页 | 阶段 5 统一处理导出和同步 |
| 移动端横向溢出 | 旧版已有 smoke 覆盖 | v2 390px e2e 覆盖，`scrollWidth <= 390` |

点击数不是所有路径都强行减少。费用确认、应用修订确认、花钱类操作确认属于产品安全护栏，不能为了压点击数删掉。v2 的收益主要来自“阶段直达”和“一次只处理一个阶段”，减少用户在长页里找区域、判断状态、上下文来回跳的成本。

## 截图证据

- `artifacts/workbench-v2-round1-desktop.png`
- `artifacts/workbench-v2-round2-stage-progress.png`
- `artifacts/workbench-v2-round4-export.png`
- `artifacts/workbench-v2-round5-precheck.png`
- `artifacts/workbench-v2-round6-revision-confirm.png`
- `artifacts/workbench-v2-round7-apply-confirm.png`
- `artifacts/workbench-v2-round8-mobile.png`
- `artifacts/workbench-v2-round9-more-menu.png`

## 回归验证

本轮最终回归结果：

- `pnpm verify`：通过，包含 `typecheck` / `lint` / `test` / `build`。
- `pnpm e2e`：通过，14/14。
- `pnpm smoke:api`：通过，`status=200`，`db=ok`。
- `pnpm exec playwright test tests/e2e/workbench-v2.spec.ts`：通过，5/5，且已加 console/pageerror 断言，v2 关键路径 console 0 errors。
- `pnpm exec playwright test tests/e2e/smoke.spec.ts -g "smoke 6|smoke 7"`：通过，2/2。

单测统计：shared 6/6，web 70/70，api 192/192。

## Commit 清单

- `8c86bed feat: add parallel staged workbench shell`：并行新建 v2 shell 和隐藏入口，避免直接重写旧工作台。
- `9b3ad59 feat: drive workspace stages from shared progress state`：阶段轨道接入共享进度状态。
- `48faa57 refactor: share precheck queue derivation`：待确认队列改为共享 helper。
- `9e52827 feat: enable staged workspace export sync`：迁入导出和 Obsidian 同步。
- `1fc47da feat: move precheck review into staged workspace`：迁入词组/疑点核对。
- `8f57f4e feat: gate staged workspace revisions with cost confirmation`：迁入 AI 整理费用估算和确认。
- `8d85730 feat: confirm applying revisions in staged workspace`：迁入应用修订二次确认。
- `f145174 docs: document staged workbench rebuild status`：记录灰度阶段交付状态。
- `f4befe4 feat: expose hotword snapshot and shortcuts in staged workspace`：更多菜单迁入热词快照和快捷键。
- `b0a8842 docs: update staged workbench rebuild handoff`：补充阶段工作区交接说明。
- `c045935 feat: align staged workbench long-tail actions`：补齐单段整理、上下文选择、单稿导出、纠错学习和阶段失败态。
- `7dc8f55 test: isolate llm provider tests from settings database`：隔离 provider 单测对设置库的间接依赖。
- `15e5738 test: cover workbench v2 critical paths`：新增 v2 e2e，并补稳定选择器。
- `b56157a feat: make workbench v2 the default route`：默认入口切到 v2，旧版降级到 `/legacy` 回滚入口。

## 风险与遗留

- 旧 `JobPage` 本轮没有硬删，仍保留在 `/app/jobs/:id/legacy`。是否删除旧版属于不可逆产品决策，留给后续拍板。
- v2 和旧版查询接线仍有重复，但 queryKey、API 函数和派生判断没有分叉。等旧版删除后再收敛，风险更低。
- `project-list.tsx` 未触碰；其它工作区中已有的首页未提交改动不属于本分支。
- 没有后端接口契约变更，没有数据库/用户数据变更，没有新增依赖。
