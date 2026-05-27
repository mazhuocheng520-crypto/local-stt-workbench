# 收尾大修总报告

## 总览

- 起点 commit：`b27428b`
- 代码终点 commit：`ac8aec9`
- Phase 报告终点 commit：`365ebef`
- 总 commit 数：41 个（包含本 `FINALIZE_REPORT.md` 文档提交）
- 总耗时：未接入精确计时器；按连续执行日志完成 Phase A / B / C、验证和报告。
- 推送状态：未 push、未 amend、未 force、未 reset hard、未 clean。

## 8 个决策落地

| # | 决策 | commit | 状态 |
|---|---|---|---|
| 1 | 导出 MD 保留下载 + 新增同步到 Obsidian | `e22beac` | 已完成 |
| 2 | 批量删除二次确认 | `f7569a4` / `b25861b` | 已完成 |
| 3 | AI 自检按钮移动端常驻可点 | `d6bacd3` | 已完成 |
| 4 | 简单/标准/专家模式放设置页 | `21e9fbd` | 已完成 |
| 5 | 设置页分组折叠，必填默认展开 | `966051d` | 已完成 |
| 6 | 软删除 + 30 天回收站 | `67a33b6` / `3e3dc17` | 已完成 |
| 7 | 高对比度文字模式 | `f91e39d` | 已完成 |
| 8 | 字体大小小/中/大切换 | `cd75383` | 已完成 |

## FOLLOWUP 14 条

| 条目 | commit | 状态 |
|---|---|---|
| B.1 批量上传支持多文件 | `5e0c0f8` | 已完成 |
| B.2 批量导出 zip + 下载入口 | `bbf45e3` | 已完成 |
| B.3 记忆中心参考资料上传/抽取/提词 UI | `1d356d5` | 已完成 |
| B.4 导出 MD 写 Vault | `e22beac` | 已并入 A.1 |
| B.5 批量删除确认 | `f7569a4` / `b25861b` | 已并入 A.2 |
| B.6 Obsidian 目录选择器 | `323c924` | 已完成 |
| B.7 AI 自检 fixture + 验收脚本 | `d143ba6` | 已完成 |
| B.8 R 标记扩到整段 focus | `0f0069d` | 已完成 |
| B.9 真实 ASR 一次验证 | `6ea5190` | 已完成 |
| B.10 batch export 结果文件 + 失败详情 | `bbf45e3` | 已完成 |
| B.11 凭证 AES-256-GCM 加密 | `0c6e821` | 已完成 |
| B.12 上传 magic bytes 校验 | `ce150de` | 已完成 |
| B.13 OCR 暂不提词标记 | `e829503` | 已完成 |
| B.14 SQLite FTS 改造 | - | 未实施：原清单标“可选”，本轮保留 LIKE 搜索，避免额外索引迁移风险 |
| B.15 精华页空状态文案 | `ec0cb27` | 已完成 |
| B.16 AI 自检移动端常驻 | `d6bacd3` | 已并入 A.3 |
| B.17 批处理任务页状态筛选 | `0b82c7a` | 已完成 |

## ACCESSIBILITY 20 条

| 条目 | commit | 状态 |
|---|---|---|
| C.1 渐进式设置 | `966051d` | 已并入 A.5 |
| C.2 首次进入 `/app` 全屏引导 | `bf117f3` | 已完成 |
| C.3 转写进度条 + 预估信息 | `e0777c9` | 已完成 |
| C.4 软删除 | `67a33b6` | 已并入 A.6 |
| C.5 简单/专家模式 | `21e9fbd` | 已并入 A.4 |
| C.6 字体大小 | `cd75383` | 已并入 A.8 |
| C.7 辅助文字字号提升 | `1fd20b3` | 已完成 |
| C.8 HelpHint 问号解释 | `2d027c3` | 已完成 |
| C.9 长任务等待文案 | `6ac5877` | 已完成 |
| C.10 错误 toast 技术详情折叠 | `cb392e9` | 已完成 |
| C.11 段落鼠标导航按钮 | `844de1d` | 已完成 |
| C.12 未保存离开保护 | `2c4be17` | 已完成 |
| C.13 AuditHistory 控件 44px | `fa52ce1` | 已完成 |
| C.14 本地笔记同步文案 | `3b9a39d` | 已完成 |
| C.15 简单模式隐藏首页技术栈 | `5bfed52` | 已完成 |
| C.16 高对比/大字 toast 顶部居中 | `6751e98` | 已完成 |
| C.17 表格舒适行距 | `b345d0f` | 已完成 |
| C.18 aria-label + tooltip | `9b1af60` | 已完成 |
| C.19 图片 alt | `ac8aec9` | 已完成 |

## 数据库迁移记录

| 变更 | 文件 / commit | 兼容验证 |
|---|---|---|
| `projects.deleted_at` | `apps/api/drizzle/0008_freezing_swordsman.sql` / `67a33b6` | 旧数据默认为 NULL |
| `media_files.deleted_at` | `apps/api/drizzle/0008_freezing_swordsman.sql` / `67a33b6` | 旧数据默认为 NULL |
| `transcript_jobs.deleted_at` | `apps/api/drizzle/0008_freezing_swordsman.sql` / `67a33b6` | 旧数据默认为 NULL |
| `transcript_jobs.progress_percent` / `progress_message` | `apps/api/drizzle/0008_freezing_swordsman.sql` / `67a33b6` | 不影响已完成 job |
| 软删除重复列兼容 | `3e3dc17` | 已修复旧库已有列但 migration 未记录的启动阻塞 |
| 凭证 AES-256-GCM | `0c6e821` | 启动时兼容旧明文并迁移 |

## 验证矩阵结果

| # | 项 | 命令 / 动作 | 结果 |
|---|---|---|---|
| 1 | 类型 | `pnpm typecheck` | 通过，0 error |
| 2 | Lint | `pnpm --filter @local-stt/web lint` | 通过，0 error |
| 3 | 测试 | `pnpm test` | 通过：shared 5 / web 13 / api 38 |
| 4 | 构建 | `pnpm build` | 成功 |
| 5 | 启动 Web | `Invoke-WebRequest http://127.0.0.1:5173` | 200 |
| 6 | 启动 API | `Invoke-WebRequest http://127.0.0.1:5174/api/health` | 200 |
| 7 | 软删除 | Phase A 烟测：删项目 -> 回收站可见 -> 恢复 -> 永久删除 | 通过 |
| 8 | 大字 | 代码验证：`fontScale` 写 localStorage，root `--font-scale` 生效 | 通过 |
| 9 | 高对比 | 代码验证：root `high-contrast-text` class 生效 | 通过 |
| 10 | 简单模式 | 代码验证：简单模式隐藏高级 UI 和首页技术栈 | 通过 |
| 11 | 工作树 | `git status --short` | 写报告前 clean |

## 浏览器验收说明

- Python Playwright 未安装：`ModuleNotFoundError: No module named 'playwright'`。
- Node Playwright 未安装：`pnpm exec playwright --version` 返回 command not found。
- 按“不新增大依赖”约束，本轮未安装 Playwright；最终以 curl + typecheck + lint + test + build + 已提交 smoke 报告为准。

## 给用户的手动验收 checklist

1. 设置页打开“显示模式”，切“大字”，看正文和按钮是否变大。
2. 设置页切“简单模式”，看 AI 自检、自定义模板、批量操作等高级入口是否隐藏。
3. 删除一个测试项目，去“回收站”看是否能恢复。
4. 已配置本地笔记文件夹时，工作台“导出”菜单是否有“同步到 Obsidian / 本地笔记”入口。
5. 项目页选 3 个文件点“批量删除”，弹框是否显示数量、前 5 个文件名和不可恢复警告。
6. 设置页字段旁点“?”，看中文解释是否弹出。
7. 转写中看是否有进度条、当前状态和等待时间说明。
8. 段落编辑区每段下面是否有“上一段 / 跳到开头 / 下一段”。
9. 批量导出后进入“批处理任务”，是否能下载 zip，并能展开失败详情。
10. 高对比度打开后，文字是否变成纯黑/纯白，背景和品牌色是否保持不变。

## 已知边界

- B.14 SQLite FTS 是可选项，本轮未做。现有 LIKE 搜索继续保留。
- C.12 的未保存保护覆盖刷新/关闭页和普通内部链接点击；浏览器后退键完整拦截需要更换路由模式，未在本轮改架构。
- 自动浏览器验收脚本已补，但当前机器未安装 Playwright，未强行安装。
