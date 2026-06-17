# 工作台换范式重建记录

日期：2026-06-17  
分支：`codex/workbench-v2-20260617`  
入口：`/app/jobs/:id/v2`，旧版 `/app/jobs/:id` 保持可用

## PM 结论

本轮没有原地重写旧 `JobPage`，而是按“并行新建 + 灰度切换”落地阶段工作区。原因很明确：旧工作台承载了转写校对、词组核对、AI 整理、导出、Obsidian、播放器等高风险能力，直接替换会把回归面放大；先用隐藏路由验证新范式，可以做到功能迁移可逆、旧版不受影响。

当前 v2 已经从“静态新壳”推进到可操作灰度版：阶段轨道、共享数据层、词组核对、AI 整理费用确认、应用修订确认、导出同步、常驻播放器、热词快照、快捷键和移动端基础响应式均已接入。旧版仍保留为默认入口，因为整理上下文细粒度选择、单段整理、单个整理稿导出和手动纠错学习等长尾能力还需要继续迁入后再切默认。

## 新范式说明

新工作台采用“顶部细条 + 左侧阶段轨道 + 中央单焦点工作区 + 右侧检查器 + 底部播放器”。

- 顶部细条：任务状态、当前主操作、回旧版入口、更多入口。
- 左侧阶段轨道：转写校对、词组核对、AI 整理、成品总结、导出同步。
- 中央工作区：一次只处理一个阶段，减少单长页来回滚动。
- 右侧检查器：当前阶段、当前片段、待处理计数、整理稿、Obsidian 状态。
- 底部播放器：保持波形、播放、定位能力常驻。

## 旧到新功能映射

| 旧版能力 | v2 当前位置 | 状态 |
| --- | --- | --- |
| 原文分段校对、单段编辑 | 阶段① 转写校对 | 已迁入，复用 `ContinuousTranscriptView` |
| 应用修订回写原文 | 阶段③ AI 整理工具条 | 已迁入，保留 `SimpleConfirmDialog` 二次确认 |
| 手动纠错/批量替换学习 | 阶段①/② | 部分迁入；词组替换已迁入，手动纠错学习仍依赖旧版 |
| 词组/疑点待确认 | 阶段② 词组核对 | 已迁入，复用 `FrequentTermsPanel` |
| >200 自动分批提交 | 阶段② 词组核对 | 已保留，复用 `chunkPendingTermInputs` |
| 失败批次重试 | 阶段②/③ | 已接入 `retryFailedRevisionBatches` |
| AI 整理多模式 | 阶段③ AI 整理 | 已迁入基础模式切换 |
| AI 费用估算与确认 | 阶段③ AI 整理 | 已迁入，确认前不创建整理任务 |
| AI 取消/重试/重新生成 | 阶段③ AI 整理 | 已接入 |
| 单段整理 | 阶段③ 后续迁入 | 未切入 v2，旧版保留 |
| 全文总结/章节/术语/行动建议/关键点 | 阶段④ 成品总结 | 已迁入，复用 `WorkbenchSummaryCard`/`ChapterStrip` |
| 导出多格式/内容偏好 | 阶段⑤ 导出同步 | 已迁入 |
| 空结果不能导出 | 阶段⑤ 导出同步 | 已保留，复用 `getWorkbenchExportAvailability` |
| 单个整理稿单独导出 | 阶段③ 后续迁入 | 未切入 v2，旧版保留 |
| Obsidian 同步与配置入口 | 阶段⑤ 导出同步 | 已迁入 |
| 波形播放器/定位 | 底部播放器 | 已迁入 |
| 失败诊断 | 页面级错误态 | 部分迁入；阶段内细粒度诊断仍需补齐 |
| 热词快照 | 顶部“更多” | 已迁入，复用 `JobHotwordSnapshotPanel` |
| 整理上下文选择 | 阶段③ 后续迁入 | 当前使用项目已关联上下文；细粒度选择器未迁入 |
| 快捷键弹窗 | 顶部“更多” | 已迁入，复用 `ShortcutsDialog` |
| 加载/错误/空态 | 页面和主要阶段 | 基础已迁入，细分阶段还需完善 |

## Before/After 量化

| 路径 | 旧版 | v2 灰度版 |
| --- | --- | --- |
| 进入工作台后定位待处理词组 | 单长页滚动到待确认区 | 左侧点“词组核对”或顶部主操作进入 |
| AI 整理前费用确认 | 旧版大页按钮后弹确认 | v2 阶段③按钮后弹同一费用确认 |
| 应用修订 | AI 区内按钮 + 二次确认 | 阶段③工具条按钮 + 二次确认 |
| 导出空结果防护 | 顶部/导出区拦截 | 阶段⑤拦截，同一判断函数 |
| 移动端横向溢出 | 旧 e2e 已覆盖旧版 | v2 390px 实测 `scrollWidth=390` |

核心任务点击数目前是“持平或下降”，不是所有路径都下降：费用确认和应用修订确认属于必要防护，不能为了压点击数取消。下降主要来自阶段轨道直达，用户不需要在长页中查找待确认、整理、导出区域。

## 截图证据

- v2 桌面壳：`artifacts/workbench-v2-round1-desktop.png`
- 阶段状态：`artifacts/workbench-v2-round2-stage-progress.png`
- 导出同步：`artifacts/workbench-v2-round4-export.png`
- 词组核对：`artifacts/workbench-v2-round5-precheck.png`
- AI 费用确认：`artifacts/workbench-v2-round6-revision-confirm.png`
- 应用修订确认：`artifacts/workbench-v2-round7-apply-confirm.png`
- 移动端无溢出：`artifacts/workbench-v2-round8-mobile.png`
- 更多菜单：`artifacts/workbench-v2-round9-more-menu.png`

## 验证结果

- `pnpm verify`：通过
- `pnpm e2e`：9/9 通过
- Playwright v2 导出验证：通过，`POST /api/jobs/:id/export` 请求体正确
- Playwright v2 词组核对验证：通过，确认入库和忽略请求体正确
- Playwright v2 AI 费用确认验证：通过，确认前不会创建整理任务
- Playwright v2 应用修订验证：通过，确认前不会应用修订
- Playwright v2 移动端验证：通过，390px 无横向溢出
- Playwright v2 更多菜单验证：通过，热词快照和快捷键入口可用

## Commit 清单

- `8c86bed feat: add parallel staged workbench shell`：新增 v2 并行路由和三栏外壳，避免原地重写旧页。
- `9b3ad59 feat: drive workspace stages from shared progress state`：阶段轨道接入真实状态，让“下一步”由同一状态机驱动。
- `48faa57 refactor: share precheck queue derivation`：抽出待确认队列推导，避免新旧壳复制筛选逻辑。
- `9e52827 feat: enable staged workspace export sync`：阶段⑤接入导出与 Obsidian，同步空结果拦截。
- `1fc47da feat: move precheck review into staged workspace`：阶段②迁入词组/疑点核对。
- `8f57f4e feat: gate staged workspace revisions with cost confirmation`：阶段③迁入 AI 整理费用估算和确认。
- `8d85730 feat: confirm applying revisions in staged workspace`：阶段③迁入应用修订二次确认。
- `f145174 docs: document staged workbench rebuild status`：记录灰度态交付、映射、验证与风险。
- `f4befe4 feat: expose hotword snapshot and shortcuts in staged workspace`：顶部更多菜单迁入热词快照与快捷键。

## 风险与下一步

- v2 仍为隐藏入口，不建议立即切默认。
- 单段整理、整理上下文选择器、单个整理稿导出、手动纠错学习提示还需要迁入。
- `project-list.tsx` 未触碰；原工作区首页未提交改动不属于本分支。
- 没有不可逆产品决策；旧版仍保留，可随时回退。
