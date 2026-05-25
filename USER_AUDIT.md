# 用户视角审计与修复 · 总报告

## 总览
- 起点 commit：`b7f18bd`（BUG 审计报告完成后）
- 终点 commit：以 `git log` 顶部为准；代码修复与审计文档完成点为 `24ee4a2`
- 本轮新增 commit：以 `git log` 为准；本轮包含测试配置、前后端修复、审计文档、CI 与收尾报告更新
- 工作模式：先处理前任遗留未提交测试配置，再做用户视角修复和审计文档

## 用户痛点对应
1. 工作区项目界面逻辑错误  
   - 修复项目卡片/列表行“整卡可点 + 内部按钮”冲突，改为明确标题链接和操作按钮。
   - 新增 4 步新手引导，配置、建项目、上传、转写的顺序更清楚。
2. 录音校对逻辑错误  
   - 修复 JobPage 分段自动保存闭包问题，保存时携带明确的 `beforeText/value`。
   - 增加多窗口编辑冲突提示，避免另一窗口保存后被静默覆盖。
3. 全屏 UI 没展开  
   - AppLayout 对 JobPage 改为 `max-w-none`，项目/记忆/项目详情扩到 `max-w-screen-2xl`。
   - JobPage 改为响应式三栏：左播放器 / 中文本 / 右 AI 工具面板。
4. 功能按钮重复  
   - 删除项目详情头部重复的“记忆”“设置”入口，保留 sidebar 权威入口。
   - 保留媒体行作为“开始转写”的唯一权威位置。
5. 新手不友好  
   - 设置页增加待补充字段提示和关键凭证帮助文案。
   - 项目详情增加“创建项目 → 上传文件 → 转码完成 → 开始转写 → 进入校对”的流程条。
   - 上传区补充大文件不要刷新、MKV 支持和 2GB 上限说明。

## 10 个 Persona 结论
- Persona 1 张老师：首次流程可通过 `/app` 新手引导和设置页帮助跑通；剩余项是控制台字段截图链接。
- Persona 2 李讲师：最近转写入口可用；项目卡片点击冲突已修；上次段落恢复待后续。
- Persona 3 王主任：配置缺失可在项目详情直接跳设置；JobPage 失败恢复按钮待增强。
- Persona 4 赵研究员：上传中断半截文件清理已修；转码百分比待增强。
- Persona 5 陈记者：宽屏项目管理空间已扩大；全局任务托盘待后续。
- Persona 6 孙学生：上传失败清理已修；断点续传未做。
- Persona 7 韩助理：词典 helper 和导入相关工具已有测试覆盖；CSV 模板入口可再强化。
- Persona 8 周老师：个人记忆序列化/解析有测试；说明卡可继续丰富。
- Persona 9 吴编辑：前端已加多窗口冲突提示；服务端 version 冲突检测待后续。
- Persona 10 郑同学：工作台 full-bleed 和三栏布局已修；真实浏览器截图待人工验收。

## 全屏/响应式
- `apps/web/src/components/app-layout.tsx`：JobPage 使用 `max-w-none`；宽工作区使用 `max-w-screen-2xl`。
- `apps/web/src/pages/job.tsx`：`xl` 以上三栏布局，`lg` 双栏，较小屏幕自然单栏。
- `apps/web/src/pages/job.tsx`：分段行小屏改为单栏，`sm` 以上恢复时间 / 文本 / 操作三列。

## 按钮去重前后对比
详见 `docs/audits/button-inventory.md`。本轮删除/合并的核心项：
- 项目详情头部“记忆”“设置”重复入口已删除。
- 项目卡片/列表行不再整体作为按钮，避免和内部操作按钮冲突。

## 新手引导
- `/app`：新增 4 步引导卡，完成后写入 `localStorage:onboarding.completed`。
- `/app/settings`：每组显示待补充字段；关键凭证字段增加说明。
- `/app/projects/:id`：新增流程进度条和配置未完成提示。

## 端到端流程
流程图和失败点记录在 `docs/audits/end-to-end-flow.md`：
- 首次安装到第一次转写成功
- 上传到 ASR 完成
- 校对一段文本到导出
- 错误恢复
- 批量管理

## 跳过项
- 没有调用真实 ASR/TOS 服务：本地没有可安全暴露的真实测试凭证。
- 没有新增 Playwright/Puppeteer 依赖截图：遵守“不升级依赖/不新增大库”的约束。
- 没有实现服务端 segment version 冲突检测：需要 schema/API 变更，建议单独做。
- 没有做全局任务托盘和断点续传：属于新功能，不应塞进本轮修复。

## 验证矩阵结果
| 项 | 命令 / 方法 | 结果 |
|---|---|---|
| Node | `nvm use 20.18.1; node -v` | `v20.18.1` |
| Typecheck | `pnpm typecheck` | 通过 |
| Lint | `pnpm lint` | 通过 |
| Test | `pnpm test` | 通过：shared 5 tests，api 5 tests，web 12 tests |
| Build | `pnpm build` | 通过，Vite build 成功 |
| Dev 启动 | `pnpm dev` 后 curl | 5173 / 5174 均可访问 |
| Health | `curl http://127.0.0.1:5174/api/health` | 200，返回 `ok/db/ffmpegAvailable/asrConfigured/tosConfigured` |
| 路由 | `/` `/app` `/app/projects/new` `/app/dictionaries` `/app/dictionaries/new` `/app/settings` | 全部 200 |
| 旧路径 | `/projects/new` `/dictionaries` `/settings` | 全部 200 |
| 审计文档 | `docs/audits/` | 13 个文件：10 persona + notes + button inventory + flow |

## 给用户的下一步建议
1. 手动打开 `/app/jobs/:id`，用真实鼠标/键盘试一次“播放、跳段、编辑、自动保存、导出”。
2. 用 1920×1080 和 F11 全屏重点看 JobPage 三栏是否符合你的工作习惯。
3. 后续优先做：JobPage 失败重试按钮、上次段落恢复、全局任务托盘、服务端编辑冲突版本号。
