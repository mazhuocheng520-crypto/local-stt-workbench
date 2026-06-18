# 工作台 v2 唯一化交付记录

日期：2026-06-18  
分支：`codex/remove-legacy-workbench-20260618`  
默认入口：`/app/jobs/:id`  
结论：v2 `JobWorkspacePage` 已是唯一工作台；旧版 `/app/jobs/:id/legacy` 路由与 legacy 独占代码已移除。

## PM 结论

本轮目标不是重新设计工作台，而是结束灰度期。v2 阶段工作区已经承担默认工作台职责，继续保留旧 `JobPage` 只会增加路由、测试、文案和 helper 的维护成本，也会让用户在错误态或 smoke 用例里看到已经不该存在的回滚入口。

产品判断：删除 legacy 是可接受的，因为新工作台已经覆盖原功能清单，花钱/危险操作确认、空导出拦截、阶段失败态、移动端无横向溢出和关键 e2e 都已在 v2 路径验证。删除范围严格限定在 legacy 独占代码；v2 仍在 import 的 `pages/job/*` 组件全部保留。

## 删除清单

| 项目 | 本轮处理 | 依据 |
| --- | --- | --- |
| `/app/jobs/:id/legacy` 路由 | 已移除 | `AppShell.tsx` 不再 lazy import `JobPage`，也不再注册 `/legacy` |
| `apps/web/src/pages/job.tsx` | 已删除 | 仅旧工作台主体使用，v2 默认页不 import |
| `apps/web/src/pages/job/progress-cards.tsx` legacy 驾驶舱 | 已瘦身 | 保留 v2 仍使用的 `RevisionProgressCard`、`RevisionErrorCategoryBadges`；删除 v1 驾驶舱/失败恢复/转写进度卡等旧壳专用导出 |
| v2 顶栏“回旧版”按钮 | 已移除 | legacy 路由删除后不能再暴露回滚入口 |
| smoke 中 `/legacy` 断言 | 已改 | `smoke 6` 改为断言页面不再暴露 legacy 链接 |

## 保留清单

| 项目 | 处理 | 原因 |
| --- | --- | --- |
| `apps/web/src/pages/job-workspace/index.tsx` | 保留并继续作为唯一工作台 | 默认 `/app/jobs/:id` 使用 |
| `apps/web/src/pages/job-workspace/use-job-workspace-data.ts` | 保留 | v2 唯一数据接线 hook |
| `apps/web/src/pages/job-helpers.ts` | 保留并扩展 | 状态派生、待确认队列、导出可用性、纠错学习 helper 的单一来源 |
| `pages/job/frequent-terms.tsx` | 保留 | v2 阶段 2 仍复用 |
| `pages/job/summary-card.tsx`、`article-view.tsx`、`chapter-strip.tsx` | 保留 | v2 成品总结/整理稿仍复用 |
| `pages/job/waveform-view.tsx`、`segment-views.tsx` | 保留 | v2 播放器和原文校对仍复用 |
| `pages/job/dialogs.tsx`、`revision-context-selector.tsx`、`hotword-snapshot-panel.tsx`、`shared.ts` | 保留 | v2 单段整理、快捷键、上下文选择、热词快照和共享文本逻辑仍复用 |

## 纯函数收敛

旧 `job.tsx` 删除后，原来复制在 v2 文件里的纯函数已收敛到 `job-helpers.ts`：

- `inferManualCorrectionPair`
- `isLearnableCorrectionTerm`
- `correctionPairKey`
- `correctionStatsStorageKey`
- `readCorrectionStats`
- `writeCorrectionStats`
- `getRemainingCorrectionOccurrences`
- `sanitizeFilename`

v2 现在只 import 这些 helper，不再在 `job-workspace/index.tsx` 内声明第二套逻辑。新增单测覆盖手动纠错 pair 推断、可学习词过滤、localStorage stats 读写/坏数据降级、剩余命中计数、单稿导出文件名净化。

## 数据层状态

旧 `JobPage` 删除后，工作台数据接线重复已经消除。当前唯一工作台通过 `use-job-workspace-data.ts` 读取任务、分段、修订、待确认、字典、参考资料、Obsidian 状态等数据；mutation 仍复用 `@/lib/api`。派生判断继续集中在 `job-helpers.ts`，没有新增后端接口契约，也没有数据库或用户数据变更。

## 自动化覆盖

保留并继续依赖：

- `tests/e2e/workbench-v2.spec.ts`：阶段轨道、词组核对、AI 整理费用确认、应用修订确认、空导出拦截、正常导出、单段整理、单稿导出、390px 移动端、更多菜单。
- `tests/e2e/smoke.spec.ts`：默认 `/app/jobs/:id` 进入 v2，AI 整理费用估算确认框可达，Obsidian 配置入口可达，且不再暴露 `/legacy` 链接。
- `apps/web/src/pages/job-helpers.test.ts`：状态机、导出可用性、待确认分批、总结展示、纠错学习和文件名净化。

## 验证记录

本轮最终验证以 PR 前本机输出为准：

- `pnpm verify`：通过，包含 `typecheck` / `lint` / `test` / `build`；测试统计为 shared 6/6、web 75/75、api 192/192。
- `pnpm e2e`：通过，14/14；包含 smoke 1-9 与 `workbench-v2.spec.ts` 5 条关键路径。
- `pnpm smoke:api`：通过，`ok=true`、`status=200`、`db=ok`。
- v2 console/pageerror：通过；`workbench-v2.spec.ts` 在每个用例 afterEach 断言 console/pageerror 数组为空。

## 风险与说明

- 这是一次确认后的不可逆产品决策：旧 `JobPage` 不再保留回滚入口。本分支只提交 PR，等待 review，不直接合并 main。
- 删除范围没有触碰 `apps/web/src/pages/project-list.tsx`。
- 未新增依赖，未修改 lockfile，未改后端契约，未动数据库或 `data/`。
- 历史审计文档中提到 `JobPage` 的记录保留为历史材料，没有批量改写。
