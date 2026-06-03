# 产品全量审计报告 2026-05-31

审计对象：`C:\Users\Admin\Documents\New project 6`

审计角色：产品负责人视角，覆盖产品体验、主链路可用性、质量体系、安全风险、工程可维护性。

审计边界：本次覆盖仓库内源码、配置、文档、测试、主要界面、开发环境、API、数据库、外部 ASR/LLM/TOS 链路。`node_modules`、`dist`、`.git`、运行期数据库正文、生成截图和临时产物不计入“产品代码”逐行审计范围。

## 一、结论

这个项目已经不是“原型能不能跑”的阶段，而是“主链路可用，但还没有达到可放心交付给非技术用户长期使用”的阶段。

当前最关键的正向结论：

1. 真实外部链路已跑通：上传音频、转换、火山标准 ASR、AI 整理、Markdown 导出全部成功。
2. 核心数据没有表现出丢失风险：健康检查、数据库、备份流程正常。
3. 多个历史高风险点已经修复：上传魔数校验、敏感凭证加密、批量任务导出下载、设置页模式分层等都不能再作为当前 bug 重复上报。
4. 当前主要风险集中在测试稳定性、依赖安全、工作台噪声、少数交互承诺不兑现、覆盖率不足和超大页面文件维护成本。

当前不能上线交付的原因：

1. 根命令 `pnpm test` 在 Windows 上仍会出现并行执行导致的 API 测试超时，默认质量门禁不稳定。
2. `pnpm audit --audit-level high` 发现 14 个 high 级漏洞，主要来自 `@volcengine/tos-sdk` 的 axios 依赖链。
3. 真实界面跑测中，工作台页存在可复现的 AbortError/媒体请求中止日志，会污染错误判断。
4. Obsidian 页面存在“打开笔记本文件夹”的产品承诺，但当前浏览器环境下只是 toast 路径。
5. API/Web 覆盖率仍在 56%-65% 区间，距离稳定迭代所需的回归保护不足。

## 二、审计证据

### 代码与规模

排除构建、缓存、依赖、运行期数据后，源码/配置/文档约：

- 文件数：333
- 行数：67,148

最大维护风险文件：

| 文件 | 行数 | 产品风险 |
| --- | ---: | --- |
| `apps/web/src/pages/job.tsx` | 5,032 | 主工作台承载过多状态、导出、播放、整理、同步逻辑，后续 bug 定位成本高 |
| `apps/api/src/services/revisions.ts` | 3,380 | AI 整理链路复杂，失败分类、提示词、JSON 降级、持久化耦合高 |
| `apps/web/src/pages/settings.tsx` | 1,880 | 设置页已分层，但业务概念仍多，非技术用户容易误配 |
| `apps/web/src/pages/project-detail.tsx` | 1,740 | 项目详情同时承担上传、批处理、参考资料、删除等多任务 |
| `apps/api/src/services/transcription.ts` | 1,303 | 转写主链路风险集中，需要更强端到端回归 |
| `apps/web/src/lib/api.ts` | 1,303 | 前端 API 聚合层过大，容易出现类型和错误语义漂移 |

### 验证命令

已执行并记录：

| 命令 | 结果 | 结论 |
| --- | --- | --- |
| `pnpm typecheck` | 通过 | 类型基线可用 |
| `pnpm --filter @local-stt/web lint` | 通过 | 前端 lint 基线可用 |
| `pnpm build` | 通过 | 构建可用 |
| `pnpm --filter @local-stt/api test` | 通过，137 tests | API 单包测试稳定 |
| `pnpm --filter @local-stt/web test:coverage` | 通过，38 tests | Web 测试可跑 |
| `pnpm --workspace-concurrency=1 -r test` | 通过 | 串行 workspace 测试稳定 |
| `pnpm test` | 失败一次 | 根测试命令存在并行超时风险 |
| `pnpm audit --audit-level high` | 失败 | 存在 high 级依赖漏洞 |
| `pnpm backup` | 通过 | 本地备份流程可用 |

### 服务与环境

API 健康检查返回：

```json
{
  "ok": true,
  "service": "api",
  "db": "ok",
  "ffmpegAvailable": true,
  "ytDlpAvailable": false,
  "asrConfigured": true,
  "tosConfigured": true
}
```

产品含义：

- 后端、数据库、FFmpeg、ASR、TOS 当前可用。
- `yt-dlp` 不可用，但产品仍提供 URL 导入相关入口时，需要在界面上明确提示依赖缺失，否则用户会以为是产品 bug。

### UI 覆盖

已用浏览器覆盖 11 条主要路由，并在桌面、平板、移动三种视口跑测：

- `/`
- `/app`
- `/app/projects/new`
- `/app/settings`
- `/app/dictionaries`
- `/app/batch-jobs`
- `/app/obsidian`
- `/app/trash`
- `/app/projects/46434d6d-82ab-4014-b2ef-c87e55bc91ac`
- `/app/jobs/dea44742-9fc9-49a1-b1e2-de327d878e43`
- `/app/jobs/dea44742-9fc9-49a1-b1e2-de327d878e43/highlights`

所有页面 HTTP 状态均为 200。

证据文件：

- `output/product-audit-2026-05-31/ui-audit-summary.json`
- `output/product-audit-2026-05-31/*.png`

### 真实外部链路

测试音频：`output/product-audit-2026-05-31/real-chain-test.wav`

链路结果：成功。

关键结果：

- 新建临时项目成功。
- 上传 WAV 成功。
- 音频转换成功，时长约 7.45 秒。
- 火山标准转写成功。
- 识别文本：`今天测试本地转写流程，上传、识别、整理、导出。`
- AI 整理成功，进度 100%。
- Markdown 导出成功。
- 临时项目已软删除。

证据文件：

- `output/product-audit-2026-05-31/real-external-chain.json`

## 三、已校正的历史问题

以下问题不要继续作为当前 bug 进入修复清单：

| 历史问题 | 当前状态 | 代码/证据 |
| --- | --- | --- |
| 上传缺少真实文件魔数校验 | 已修复 | `apps/api/src/routes/projects.ts` 已使用上传内容做 magic bytes 校验 |
| 敏感凭证明文保存 | 已修复 | `apps/api/src/services/credential-crypto.ts` 已实现 AES-GCM；OpenAI OAuth token 也走加密存储 |
| 批量任务没有导出下载入口 | 已修复 | `apps/api/src/routes/batch-jobs.ts` 有下载路由，`apps/web/src/pages/batch-jobs.tsx` 有下载链接 |
| 设置页没有用户分层 | 已明显改善 | 设置页已有“简单/标准/专家”、高对比度、字体大小等入口 |
| 批量删除无确认 | 当前未作为主要问题 | 项目详情已有共享确认对话框相关逻辑 |

产品管理上要避免一个误区：旧审计结论如果不复测，会变成错误需求，浪费后续研发资源。

## 四、P0-P3 问题清单

### P0 必须先处理

| 编号 | 问题 | 用户影响 | 证据 | 解决方案 |
| --- | --- | --- | --- | --- |
| P0-1 | 根命令 `pnpm test` 不稳定 | CI 或人工验收会误判失败，阻塞发布 | `pnpm test` 出现 `test/routes.test.ts` beforeAll 10s timeout；`pnpm --workspace-concurrency=1 -r test` 通过 | 将根 `test` 脚本改成串行 workspace，或给 API Vitest 配置独立超时/进程池；验收标准是默认 `pnpm test` 必须稳定通过 |
| P0-2 | 依赖存在 high 级漏洞 | 若软件联网或处理外部文件，安全背书不足 | `pnpm audit --audit-level high` 报 39 个漏洞，其中 14 high，主要来自 `@volcengine/tos-sdk` axios 链 | 优先升级 `@volcengine/tos-sdk`；若上游未修，评估 pnpm override 或用最小 TOS REST 客户端替换高风险链路 |
| P0-3 | 质量门禁缺少“一键可信结果” | 每次验收都要人工判断哪些失败可忽略 | 当前 `pnpm test` 与串行测试结果不一致 | 固化唯一验收命令：类型、lint、测试、build、audit、真实链路 smoke 都要写入发布清单 |

### P1 影响核心体验

| 编号 | 问题 | 用户影响 | 证据 | 解决方案 |
| --- | --- | --- | --- | --- |
| P1-1 | 工作台页出现可复现 AbortError/媒体中止日志 | 用户或开发者会误以为转写/播放失败 | 浏览器跑测记录 `Progress tracking error: AbortError`，媒体请求 `net::ERR_ABORTED` | 对预期内的 AbortError 做静默处理；只把真正失败展示到 UI 和错误报告 |
| P1-2 | Obsidian “打开笔记本文件夹”没有真正打开 | 用户点击后没有完成动作，信任感下降 | `apps/web/src/pages/obsidian.tsx` 当前只 toast 路径 | Tauri 桌面环境调用 shell open；浏览器环境改文案为“复制路径/查看路径”，不要承诺打开 |
| P1-3 | 项目详情参考资料上传仍偏单文件逻辑 | 用户拖多份参考材料时只处理第一份，容易丢预期 | `project-detail.tsx` 参考资料 drop 使用 `files[0]`，媒体上传已经支持 multiple | 参考资料区改为多文件队列，显示每个文件状态，失败不影响其他文件 |
| P1-4 | 关键确认仍使用原生 `window.confirm` | 体验割裂，移动端和桌面端表现不可控 | `use-unsaved-changes.ts`、`settings.tsx` 存在 `window.confirm` | 替换为应用内 Dialog，明确动作、后果、取消按钮；统一视觉和可访问性 |
| P1-5 | 设置页虽有分层，但仍暴露大量供应商概念 | 非技术用户容易不知道自己该填什么 | 设置页截图显示 ASR、LLM、TOS、OAuth 等信息密度高 | 简单模式只保留“账号状态、当前可用、测试连接、修复建议”；专家模式再展示字段 |

### P2 影响稳定迭代

| 编号 | 问题 | 用户影响 | 证据 | 解决方案 |
| --- | --- | --- | --- | --- |
| P2-1 | 测试覆盖率不足 | 修一个链路容易带出另一个回归 | API statements 约 56.68%，Web statements 约 63.86% | 先把 API/Web 都拉到 65%，再针对 revisions、transcription、project routes、settings、job workbench 拉到 75% |
| P2-2 | React Router v7 future warning 污染控制台 | 真问题被噪声掩盖 | 所有页面都有 v7 future flag warning | 明确升级计划，或在当前 Router 配置加入 future flags |
| P2-3 | 生产安全头/网络暴露策略不清晰 | 一旦从本机工具变成局域网/公网服务，安全边界不足 | 当前 API CORS 有 allowlist，但未看到统一安全头策略 | 若继续本地单机，写明威胁模型；若局域网/公网，补安全头、速率限制、上传扫描、审计日志 |
| P2-4 | 工作台和整理服务文件过大 | 后续需求开发慢，bug 定位慢 | `job.tsx` 5,032 行，`revisions.ts` 3,380 行 | 不在本轮大拆；先补测试，再按播放器、导出、AI 整理、同步、提示词模块拆分 |

### P3 可作为体验优化

| 编号 | 问题 | 用户影响 | 解决方案 |
| --- | --- | --- | --- |
| P3-1 | 工作台信息密度仍高 | 新手第一次进入会害怕误操作 | 增加“只看结果/高级编辑”切换，默认聚焦播放、文本、整理、导出四件事 |
| P3-2 | URL 导入依赖缺失没有前置解释 | 用户不知道是本机缺少工具还是产品坏了 | 检测 `yt-dlp` 不可用时，在 URL 导入入口显示安装/禁用状态 |
| P3-3 | 失败分类可以更产品化 | 用户不关心技术异常，只关心怎么修 | 把错误分类映射成“凭证问题、网络问题、文件问题、服务商问题、稍后重试” |
| P3-4 | 设置页测试连接结果可以更像体检报告 | 用户不知道绿色/红色之后下一步是什么 | 输出“当前可用/需要处理/可忽略”三类，以及直接修复按钮 |

## 五、修复路线图

### 第一阶段：发布阻塞项

目标：让项目具备稳定验收条件。

1. 修复根 `pnpm test` 默认失败问题。
2. 处理 `@volcengine/tos-sdk` axios high 漏洞：升级、override、替换三选一，并记录取舍。
3. 清理工作台预期内 AbortError，不进入用户错误面板和开发告警。
4. 明确发布验收命令，并写入 `README` 或 `SPEC_IMPLEMENTATION.md`。

验收标准：

```powershell
pnpm typecheck
pnpm --filter @local-stt/web lint
pnpm test
pnpm build
pnpm audit --audit-level high
```

其中 `pnpm audit --audit-level high` 如果暂时无法清零，必须有书面豁免，写清楚依赖来源、影响面、替代计划、截止日期。

### 第二阶段：核心体验修复

目标：消除用户能直接感知的不可信动作。

1. Obsidian 打开文件夹在 Tauri 环境真实打开；浏览器环境改成复制路径/查看路径。
2. 参考资料上传改为多文件队列。
3. 替换 `window.confirm` 为应用内确认框。
4. 设置页简单模式改成体检式体验：状态、问题、下一步。
5. 给 URL 导入补 `yt-dlp` 缺失提示。

验收标准：

- 桌面、平板、移动三种视口截图无明显遮挡。
- 所有主路由无非预期 console error。
- 设置页非技术用户只看简单模式也能完成“检查是否可用”。

### 第三阶段：质量护城河

目标：让后续迭代不会反复打坏主链路。

1. API/Web 覆盖率先达到 65%，再拉到 75%。
2. 增加真实短音频 smoke test 文档或脚本。
3. 拆分 `job.tsx` 和 `revisions.ts` 前先补回归测试。
4. 对外部服务错误做统一用户语义映射。
5. 如果项目要局域网或公网使用，补安全头、速率限制、上传审计和日志脱敏。

## 六、建议的最终验收清单

每次发布前必须跑：

```powershell
pnpm typecheck
pnpm --filter @local-stt/web lint
pnpm test
pnpm build
pnpm audit --audit-level high
pnpm --filter @local-stt/api test:coverage
pnpm --filter @local-stt/web test:coverage
```

每次涉及上传、转写、整理、导出时必须额外跑：

1. 上传一个 5-10 秒短音频。
2. 确认音频转换成功。
3. 确认标准 ASR 成功。
4. 确认 AI 整理成功。
5. 确认 Markdown 导出成功。
6. 确认临时测试项目可软删除。

每次涉及界面时必须额外跑：

1. `/app`
2. `/app/projects/new`
3. `/app/settings`
4. `/app/batch-jobs`
5. `/app/obsidian`
6. `/app/trash`
7. 项目详情页
8. 工作台页
9. 高亮页

桌面、平板、移动三种视口至少各跑一次。

## 七、产品判断

如果只问“这个软件现在能不能完成核心工作”，答案是：能。

如果问“能不能交给一个不懂技术的人长期稳定使用”，答案是：还不能。

最优先的产品策略不是继续加功能，而是先把默认验收链路、依赖安全、工作台噪声和几个承诺不兑现的交互修掉。修完这些之后，再做设置页新手化和工作台降噪，产品会从“技术人员能用”提升到“真实用户敢用”。

本轮审计的核心判断：项目方向是成立的，主链路是真通的，接下来要从功能堆叠转向可信交付。
