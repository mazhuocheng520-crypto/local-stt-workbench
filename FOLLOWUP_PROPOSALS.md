# v2 自检后续修改意见清单

> ⚠️ **状态更新（2026-06-11 代码核对）：本清单的 P0 已全部修复，请勿按本文件重复施工。**
> P0-1 批量上传已支持多文件（`project-detail.tsx` 媒体上传区 `multiple` + 队列）；P0-2 批量导出已生成 zip 并有下载接口（`apps/api/src/services/batch-jobs.ts` `writeBatchExportZip` + `/download`）；P1-1 批量删除已有二次确认；P2-1 凭证加密、P2-2 magic bytes 校验均已落地。
> 仍然未决：P2-3 图片 OCR（见 KNOWN_ISSUES.md）。当前未决事项的唯一入口见 `KNOWN_ISSUES.md`。

> 用法：用户可以直接把整份文件 copy 给 Claude，让 Claude 设计下一轮 Prompt。
> 每条问题都已分类 + 给修改建议，方便 Claude 排优先级。

## 总览

- 自检起点 commit：`fecb154`
- 自检终点 commit：`249232b`（自动修复后；本清单提交后以当前 HEAD 为准）
- 自动修复 1 条（详见下面“已自动修复”）
- 移交清单 14 条（详见下面“待用户决策”）
- 验证矩阵全过：是

## 已自动修复（参考，无需用户处理）

| commit | scope | 现象 | 修复 |
|---|---|---|---|
| `249232b` | api/web | 记忆中心请求项目术语 `size=5000`，后端 schema 只允许最大 1000，导致 `/app/dictionaries` 控制台反复 400；同时前端还有 v2 后不应露出的“专业词典”旧文案 | 后端分页上限对齐到 5000；前端旧文案改为“参考资料 / 参考词库”；复跑 typecheck、lint、API 请求和旧术语扫描通过 |

## 待用户决策清单

### 🔴 P0 阻塞主流程（必须最快处理）

| # | 现象 | 文件:行号 | 修改建议 | 估时 |
|---|---|---|---|---|
| 1 | 批量上传还不是真正的“批量”。媒体上传区仍只读取 `files[0]`，接口入参也是单个 `File`，无法一次拖 5 个文件形成 batch upload | `apps/web/src/pages/project-detail.tsx:993`, `apps/web/src/pages/project-detail.tsx:1023`, `apps/web/src/pages/project-detail.tsx:1031` | 把上传组件改为 `multiple`，前端维护文件队列；后端把 `batch_jobs.type='upload'` 的 payload 明确为文件上传任务，逐条记录成功/失败 | 3-5 小时 |
| 2 | 批量导出只逐个调用导出服务并丢弃返回内容，没有生成 zip，也没有可下载产物 | `apps/api/src/services/batch-jobs.ts:80`, `apps/api/src/services/batch-jobs.ts:88` | 为 batch export 生成临时 zip 或持久导出 artifact，把下载路径/文件名写入 `payload_json` 或新增结果字段；前端在批处理任务页展示下载入口 | 2-4 小时 |
| 3 | 记忆中心“参考资料”只能新建资料条目，缺少上传文件、抽取文本、AI 提取关键词的完整入口；这些能力目前主要在项目内参考资料里 | `apps/api/src/routes/reference-materials.ts:25`, `apps/api/src/routes/reference-materials.ts:30`, `apps/api/src/routes/reference-materials.ts:42`, `apps/web/src/lib/api.ts:561` | 复用 `project-assets` 的抽取能力，但要落到 `reference_material_files` 和 `reference_material_terms`；前端在参考资料详情页补上传/提词/启停词 UI | 4-8 小时 |
| 4 | 普通“导出 Markdown”仍走浏览器下载，没有按 v2 要求在配置 Vault 后直接写入 Obsidian Vault | `apps/web/src/lib/api.ts:707`, `apps/web/src/lib/api.ts:712`, `apps/web/src/pages/job.tsx:835`, `apps/api/src/routes/obsidian.ts:42` | 明确交互：Vault 已配置时，Markdown 导出改调 Obsidian 写入接口；或保留下载并新增“同步到 Obsidian”。建议先让用户拍板，避免改变老用户下载习惯 | 2-3 小时 |

### 🟡 P1 影响体验

| # | 现象 | 文件:行号 | 修改建议 | 估时 |
|---|---|---|---|---|
| 1 | 批量删除没有二次确认。当前点击“批量删除”会直接创建 delete batch job | `apps/web/src/pages/project-detail.tsx:254`, `apps/api/src/services/batch-jobs.ts:90` | 加确认弹窗，显示将删除的媒体数量和不可恢复提示；确认后再提交 mutation | 45-90 分钟 |
| 2 | Obsidian 配置页没有真正的目录选择器，“打开 Vault 文件夹”只是弹 toast 显示路径 | `apps/web/src/pages/obsidian.tsx:57`, `apps/web/src/pages/obsidian.tsx:91` | 浏览器环境下优先用 `showDirectoryPicker`；如果桌面壳支持本地打开，再接 native open-folder；不支持时保留手动输入并说明原因 | 1-3 小时 |
| 3 | AI 自检代码存在，但现有数据里没有 `hallucination_segments_json` 样本，无法在真实页面确认黄底标和三个按钮的视觉状态 | `apps/api/src/services/revisions.ts:389`, `apps/api/src/routes/revisions.ts:121`, `apps/web/src/pages/job.tsx:1550` | 增加一个 mock LLM 或 seed revision fixture，让测试环境稳定产出一条自检命中；补浏览器验收脚本 | 1-2 小时 |
| 4 | “按 R 标记”只在原文 textarea 聚焦时生效；点击段落时间按钮或段落容器后按 R 不会切换标记 | `apps/web/src/pages/job.tsx:667`, `apps/web/src/pages/job.tsx:1671` | 让整段容器可 focus，并在段落级 focus 时设置 `focusedSegmentId`；保留 textarea 内不会输入 `r` 的现有保护 | 45 分钟 |
| 5 | 本轮没有启动真实 ASR 新转写，避免在用户睡觉时消耗外部额度；只能确认已有 job、导出、热词和历史数据正常 | `apps/api/src/services/transcription.ts:34`, `apps/api/src/routes/projects.ts:214` | 用户允许后，用一段很短音频跑一次“上传 → 转 MP3 → ASR → AI 整理 → 自检”的真实外部链路 | 30-60 分钟 |
| 6 | 批处理任务页能看进度，但 batch export 成功后没有“结果文件/失败详情”的可操作输出，用户只能看到 done/failed | `apps/api/src/services/batch-jobs.ts:37`, `apps/api/src/services/batch-jobs.ts:66`, `apps/web/src/pages/batch-jobs.tsx` | 扩展 payload 或新增结果表，至少保存失败项 id、错误信息、导出产物地址 | 1-2 小时 |

### 🟢 P2 改进建议（非 bug）

| # | 现象 | 建议 | 估时 |
|---|---|---|---|
| 1 | Settings GET 已脱敏，但敏感 key 仍按普通设置值落库；如果本机数据库被复制，secret 不是加密态 | 给 `volcengine.tos.secretKey`、`volcengine.llm.apiKey` 做本机密钥加密，至少 AES-256-GCM；迁移时兼容旧明文 | 3-5 小时 |
| 2 | 上传校验主要看扩展名和 MIME type，没有做 magic bytes 内容嗅探 | 对音视频、PDF、图片、Office 文档加文件头校验；不符合时拒绝并保留错误日志 | 1-2 小时 |
| 3 | 参考资料支持图片上传，但 OCR 未接入，图片会提示“图片 OCR 暂未配置” | 若用户确实要扫图片课件，接入 OCR；否则前端把图片上传标成“可存档，暂不提词” | 2-6 小时 |
| 4 | 快速搜索目前是 LIKE 搜索，够用但不是 fuzzy match；错字、拼音、近似词支持弱 | 后续可加轻量 fuzzy；先不要上大依赖，优先用 SQLite FTS 或简单分词 | 2-4 小时 |

### ⚪ P3 锦上添花

| # | 现象 | 建议 |
|---|---|---|
| 1 | 精华页空状态可以更明确 | 显示“回到工作台，按 R 或点星标标记重要段” |
| 2 | AI 自检按钮 hover 才显示，移动端不一定好点 | 移动端改为常驻小按钮或放到段落菜单 |
| 3 | 批处理任务页可以增加筛选 | 按状态筛选：进行中 / 失败 / 已完成 |

### ❓ 设计争议（需用户拍板）

| # | 现象 | 方案 A | 方案 B | 我的建议 |
|---|---|---|---|---|
| 1 | “导出 Markdown”遇到已配置 Vault 时到底要不要直接写 Vault | 直接写 Vault，不再浏览器下载 | 保留下载，另设“同步到 Obsidian”按钮 | 建议 B。老用户导出习惯不被破坏，同时满足 Obsidian 深度同步 |
| 2 | 批量删除是立即建后台任务，还是前端先确认每个文件 | 二次确认后直接后台删 | 进入确认页逐项勾选再删 | 建议 A。删除前确认数量和文件名即可，避免流程过重 |
| 3 | AI 自检黄底的“接受/拒绝/重生”按钮放哪里 | 整理稿段落行内 hover | 段落底部统一操作栏 | 建议 A。当前实现已接近 A，更直观，但移动端要补可点区域 |

## 验证矩阵结果

| 项 | 命令 | 结果 |
|---|---|---|
| typecheck | `pnpm typecheck` | 0 error ✓ |
| lint | `cd apps/web && pnpm lint` | 0 error ✓ |
| test | `pnpm test` | shared 5 pass，web 12 pass，api 33 pass ✓ |
| build | `pnpm build` | shared/api/web 全部成功，Vite build 成功 ✓ |
| 启动 | `pnpm dev` + curl | `127.0.0.1:5173` 和 `127.0.0.1:5174/api/health` 均 200 ✓ |
| API smoke | `curl /api/search?q=咱们`, `curl /api/batch-jobs`, `curl /api/obsidian/config` | 均 200；搜索返回 6 组结果 ✓ |
| 导出 | `POST /api/jobs/:id/export` | md/txt/srt/vtt 均 200 且非空 ✓ |
| 精华页 | 标记 segment → `GET /api/jobs/:id/highlights` → 导出 MD → 还原标记 | 通过 ✓ |
| Obsidian 路径安全 | Vault 内写入 + `../escape` 越界测试 | 正常写入；越界返回 400 ✓ |
| 静态扫描 | ts-ignore/any/console/TODO/旧路由/旧“专业词典”文案 | 0 命中 ✓ |
| 工作树 | `git status --short` | 清理临时产物并忽略本地运行目录后为 clean ✓ |
| 清单生成 | `test -f FOLLOWUP_PROPOSALS.md` | 通过 ✓ |

## v2 spec 功能对账

| Spec 节 | 功能 | 状态 | 备注 |
|---|---|---|---|
| 10A.1 | 左侧快速搜索 | ✅ 完整 | UI 在顶部；Ctrl/Cmd+K 可唤起；API 返回 6 类结果 |
| 10A.1 | 项目项 📄 图标 + 底部菜单 | ✅ 完整 | 设置 / 记忆中心 / 批处理任务 / Obsidian 同步可见；用户要求的 3 个菜单均独立 |
| v2-B | 工作台标题、总结+章节、待确认上移 | ✅ 完整 | 实测页面顺序正确，待确认有 🟡 高亮 |
| v2-B | 播放器音量、静音、±15s、6 档速度 | ✅ 完整 | 速度写入 `localStorage.workbench.playbackRate` |
| 10A.2 | 重听标记 + 精华页 | ✅ 基本完整 | 星标、R 键、精华页、批注和导出可用；R 键 focus 范围进 P1 |
| 10A.3 | AI 自检防瞎编 | ⚠ 半完成 | 后端触发和前端按钮存在；缺少稳定样本，视觉状态无法完整验收 |
| 10A.4 | 批量处理 | ⚠ 半完成 | 批量转写/导出/删除任务能创建并限流；批量上传、导出 zip、删除二次确认进 P0/P1 |
| 10A.5 | Obsidian 同步 | ⚠ 半完成 | 配置、路径校验、Vault 写入、YAML/Wiki 链接存在；目录选择器、打开文件夹、MD 导出直写进 P0/P1/设计争议 |
| 11 | v2 schema | ✅ 已应用 | reference、highlight、revision hallucination、batch、obsidian 表/字段已在 schema |
| v2-A | 参考资料架构合并 | ✅ 迁移兼容 | 旧项目、旧关联、通用词汇自动热词通过 API/页面验证；新参考资料上传入口仍需补齐 |
| v1 回归 | 旧路由重定向 | ✅ 完整 | `/projects/new`、`/dictionaries`、`/settings`、`/jobs/:id` 均返回 200 |
| v1 回归 | 导出 MD/TXT/SRT/VTT | ✅ 完整 | 四种格式均通过 API 验证 |

