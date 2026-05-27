# Phase C 收尾报告

## 总览

- 起点：`bf117f3`
- 代码终点：`ac8aec9`
- 本阶段新增代码/测试 commit：15 个
- 状态：ACCESSIBILITY 清单高/中/低条目已处理；Phase A 已覆盖的条目不重复实现。

## ACCESSIBILITY 条目对账

| 条目 | 状态 | commit | 说明 |
|---|---|---|---|
| C.1 渐进式设置 | 已完成 | `966051d` | Phase A.5 已覆盖 |
| C.2 首次进 `/app` 全屏引导 | 已完成 | `bf117f3` | 无项目时显示 4 步引导 |
| C.3 转写进度 | 已完成 | `e0777c9` | 后端进度字段接入工作台和项目页进度条 |
| C.4 软删除 | 已完成 | `67a33b6` | Phase A.6 已覆盖 |
| C.5 简单/专家模式 | 已完成 | `21e9fbd` | Phase A.4 已覆盖 |
| C.6 字体大小 | 已完成 | `cd75383` | Phase A.8 已覆盖 |
| C.7 表格/辅助文字提到 16px | 已完成 | `1fd20b3` | `text-sm` 默认提升到 16px，`text-xs` 提升到 14px |
| C.8 HelpHint + 字段问号 | 已完成 | `2d027c3` | 设置字段增加可点、可键盘聚焦的帮助提示 |
| C.9 长任务预估时间文案 | 已完成 | `6ac5877` | AI 整理、导出、批处理增加等待说明 |
| C.10 错误 toast 技术详情折叠 | 已完成 | `cb392e9` | 错误 toast 保留友好文案和技术详情 |
| C.11 段落编辑鼠标导航按钮 | 已完成 | `844de1d` | 每段增加上一段、下一段、跳到开头 |
| C.12 未保存离开保护 | 已完成 | `2c4be17` | 设置表单和模板编辑新增离开确认 |
| C.13 AuditHistory 控件升 44px | 已完成 | `fa52ce1` | 筛选、刷新、导出、关闭控件扩大点击区 |
| C.14 Obsidian 入口副标题 | 已完成 | `3b9a39d` | 改为“本地笔记同步”，英文术语做补充 |
| C.15 简单模式首页隐藏技术栈 | 已完成 | `5bfed52` | 简单模式隐藏技术栈按钮和技术栈区块 |
| C.16 高对比/大字 toast 顶部居中 | 已完成 | `6751e98` | 高对比或非默认字号时 toast 顶部居中 |
| C.17 表格舒适行距 | 已完成 | `b345d0f` | 词典表格和项目术语表启用舒适行距 |
| C.18 aria-label + 可见 tooltip | 已完成 | `9b1af60` | 图标控件补 title/aria，操作历史补 dialog 语义 |
| C.19 图片 alt | 已完成 | `ac8aec9` | 营销图片补中文替代文本 |

## 验证矩阵

| 项 | 命令 / 动作 | 结果 |
|---|---|---|
| 类型 | `pnpm typecheck` | 通过 |
| Lint | `pnpm --filter @local-stt/web lint` | 通过 |
| 测试 | `pnpm test` | 通过：shared 5 / web 13 / api 38 |
| 构建 | `pnpm build` | 通过 |
| Web 启动 | `Invoke-WebRequest http://127.0.0.1:5173` | 200 |
| API 启动 | `Invoke-WebRequest http://127.0.0.1:5174/api/health` | 200 |
| 工作树 | `git status --short` | clean（写报告前） |

## 浏览器验收说明

- Python Playwright 不可用：`ModuleNotFoundError: No module named 'playwright'`。
- Node Playwright 也不可用：项目未安装 `playwright`，`pnpm exec playwright --version` 返回 command not found。
- 按约束不新增大依赖；本轮用 curl + typecheck/lint/test/build 完成验证。

## 已知说明

- C.12 的应用内跳转保护覆盖普通 `<a href>` 点击和刷新/关闭页；浏览器后退按钮的完整拦截需要切到 React Router data router，属于路由架构改造，本轮未做。
- C.18 只补了图标控件和弹窗语义的高价值缺口；全量逐行 a11y 扫描建议后续用 axe 或 Playwright 环境做自动化审计。
