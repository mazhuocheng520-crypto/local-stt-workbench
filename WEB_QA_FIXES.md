# Web SaaS 通病扫雷修复清单

> 用法：用户直接 copy 整份给 Claude，做下一轮决策。
> 扫描范围：12 类通病（不是 spec 功能问题，是隐性坑）。
> 约束：不重做前 11+ 轮已完成项；本轮只做低风险修复，系统性改造进清单。

## 总览

- 自检起点 commit：`07915e1`
- 自动修复终点 commit：`8a588da`
- 自动修复 5 条
- 移交清单 10 条
- 基线：`pnpm install`、`pnpm typecheck`、`pnpm build`、`pnpm test` 均通过

## 12 类扫描结果

| 类别 | 命中 | 已自动修 | 进清单 |
|---|---:|---:|---:|
| A. z-index / 层级 | 45 | 0 | 2 |
| B. `&&` 短路渲染 0 | 3 | 0 | 0 |
| C. 焦点管理 | 59 | 1 | 2 |
| D. 表单边界 | 11 | 0 | 1 |
| E. 加载 / 空 / 错误三态 | 146 | 0 | 1 |
| F. ErrorBoundary 覆盖 | 4 | 0 | 1 |
| G. 网络异常 / 离线 | 87 | 0 | 1 |
| H. 并发操作 | 93 | 2 | 1 |
| I. 数据持久化坑 | 7 | 1 | 0 |
| J. 跨浏览器 / iOS Safari | 2 | 1 | 1 |
| K. 性能 | 2 | 0 | 1 |
| L. 安全 | 1 | 0 | 0 |

## 已自动修复

| commit | 类别 | 文件:行号 | 现象 | 修复 |
|---|---|---|---|---|
| `8a588da` | C. 焦点管理 | `apps/web/src/components/app-layout.tsx:252` | 路由切换后焦点仍留在侧边栏/按钮上，键盘用户不知道主内容已变化 | 给主内容区加 `ref + tabIndex=-1`，路由变化后聚焦主内容 |
| `8a588da` | H. 并发操作 | `apps/web/src/pages/batch-jobs.tsx:132` | 批处理取消 / 重试按钮可连点，可能重复发请求 | mutation 进行中禁用取消 / 重试按钮 |
| `8a588da` | H. 并发操作 | `apps/web/src/pages/job.tsx:866` | 导出菜单项可在导出中再次触发 | 导出 mutation 进行中禁用对应菜单项 |
| `8a588da` | I. 数据持久化坑 | `apps/web/src/lib/i18n.ts:17` | 语言偏好直接读写 `localStorage`，隐私模式或存储禁用时可能白屏 | 改走 `safeReadStorage / safeWriteStorage` |
| `8a588da` | J. 跨浏览器 | `apps/web/src/index.css:87` | `100vh` 在移动 Safari 容易被地址栏挤压 | 剩余显式 `100vh` 改为 `100dvh` |

## 待用户决策

### 🔴 高（用户用了真会崩）

| # | 类别 | 现象 | 文件:行号 | 修改建议 | 估时 |
|---|---|---|---|---|---|
| 1 | E. 错误三态 | `useQuery/useMutation` 命中 146 处，但不是每个查询都有可见错误态；部分侧边栏/列表失败时会静默变空 | 多页面 | 做一次页面级错误态抽样补齐：列表失败显示「加载失败 + 重试」，不要静默空白 | 4 小时 |
| 2 | A/C. 弹层与焦点 | 多个自定义 Dialog 是 `fixed z-50`，没有统一 body scroll lock；背景可能继续滚动，焦点返回也不统一 | `shared-dialogs.tsx`、`project-detail.tsx`、`job.tsx` | 抽出 `AppDialog`：统一锁滚动、初始焦点、Esc、关闭后焦点返回 | 6 小时 |

### 🟡 中（影响体验）

| # | 类别 | 现象 | 文件:行号 | 修改建议 | 估时 |
|---|---|---|---|---|---|
| 1 | F. ErrorBoundary | 当前只有根级 ErrorBoundary；某个 lazy page 崩溃会进入全站错误页 | `apps/web/src/AppShell.tsx:77` | 每个路由元素包轻量 `PageErrorBoundary`，只隔离当前页 | 3 小时 |
| 2 | G. 网络异常 | 有离线横幅，但 TanStack Query 没有项目级 retry 策略说明；查询失败重试行为依赖默认值 | `apps/web/src/main.tsx:14` | 给 QueryClient 加明确 retry / retryDelay 策略，避免 400/401 反复重试 | 1.5 小时 |
| 3 | D. 表单边界 | 表单提交有基础处理，但长文本粘贴、前后空格、错误触发时机没有统一规范 | 多页面表单 | 先写一页表单规范，再按设置页/项目页/词典页逐步补齐 | 4 小时 |
| 4 | H. 并发操作 | 仍有不少 checkbox / blur 保存类 mutation 可高频触发；本轮只修了明显按钮连点 | `dictionary-list.tsx`、`job.tsx` | 对高频 toggle 做 pending 禁用或乐观更新队列 | 3 小时 |
| 5 | K. 性能 | 工作台分段列表已虚拟化，但连续全文视图仍直接 map 全量 segments | `apps/web/src/pages/job.tsx:1868` | 长稿连续视图也接入虚拟列表，或超过阈值提示切换分段视图 | 4 小时 |

### 🟢 低（开源前打磨）

| # | 类别 | 现象 | 修改建议 |
|---|---|---|---|
| 1 | A. 层级 | 当前层级分散：Dialog `z-50`、CommandPalette `z-[70]`、Toast `z-[80]`、Offline `z-[90]` | 建一个注释化 layer 约定，避免后续新弹层随手写 z-index |
| 2 | J. 跨浏览器 | `showDirectoryPicker` 已有 fallback，但 Firefox/Safari 只能真机确认 | 在 README/帮助里说明不支持时手动填写完整路径 |
| 3 | L. 安全 | 本轮未发现 `dangerouslySetInnerHTML` 和外链 `target="_blank"` 漏 `rel`；CORS 是本地白名单 | 后续发布公网版前再做一次生产 CORS / 错误栈脱敏审计 |

### 💭 设计争议（需用户拍板）

| # | 现象 | 方案 A | 方案 B | 建议 |
|---|---|---|---|---|
| 1 | Toast 目前高于 Dialog 和 CommandPalette，错误提示不会被遮住，但也可能挡住弹框操作 | Toast 继续最高，仅离线横幅更高 | Dialog 最高，Toast 低于 Dialog | 保持 A；长错误提示本来就应该被用户看到 |
| 2 | 页面级 ErrorBoundary 的文案风格 | 每页统一「这个页面出了点问题」 | 按页面定制错误文案 | 先 A，低成本覆盖面更大 |

## 跨浏览器实测（无真机）

由于当前环境没有 Firefox/Safari/iOS Safari 真机，下列项目需要用户后续实测：

1. iOS Safari：工作台高度是否不再被地址栏遮挡（本轮已把显式 `100vh` 改为 `100dvh`）。
2. Safari / Firefox：Obsidian 目录选择器不可用时，fallback 手动路径提示是否清楚。
3. 移动端：侧边栏弹出时背景是否仍可滚动。
4. 键盘：从侧边栏进入项目、设置、工作台后，Tab 是否从主内容开始。
5. 长稿连续全文视图：1000+ 段时滚动是否卡顿。

## 验证矩阵

| 项 | 命令 | 结果 |
|---|---|---|
| 安装 | `pnpm install` | 通过 |
| 类型 | `pnpm typecheck` | 0 error |
| Lint | `pnpm --filter @local-stt/web lint` | 0 error |
| 测试 | `pnpm test` | 18 个 API 测试文件、5 个 Web 测试文件、shared 测试均通过 |
| 构建 | `pnpm build` | 成功；最大 gzip chunk 约 77.47 kB |
| 启动 | 临时启动 Web 5173 + curl；复用已有 API 5174 | 5173 `/` = 200；5174 `/api/health` = 200 |
| 清单文件 | `test -f WEB_QA_FIXES.md` | 存在且非空 |

## 本轮未重复处理的历史项

- `safe-storage` 已存在，本轮只把遗漏的 i18n 读写接进去。
- `beforeunload` 未保存离开保护已存在，本轮不重做。
- `OfflineBanner` 已存在，本轮只记录 QueryClient 策略仍可进一步显式化。
- 上传 magic bytes 校验已在 API 存在，本轮只核对，不重复实现。
- `dangerouslySetInnerHTML`、外链 `target="_blank"` 未命中，不做无意义改动。
