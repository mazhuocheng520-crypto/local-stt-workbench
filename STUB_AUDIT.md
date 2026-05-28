# 「承诺 vs 实际」功能真假大排查

> 用法：用户可以直接把整份报告给下一轮 Claude / Codex，决定先修哪一类。
> 排查对象：前面报告里写过、UI 里露出过、或测试脚本声称覆盖过的功能。

## 总览

- 起点 commit：`373692e`
- 终点 commit：本报告提交后的最新 commit
- 排查功能总数：66
- ✅ 真实：50 个
- 🟡 半成品 / 需真实凭证复验：10 个
- ⚠️ Mock：1 个
- ❌ Stub / 承诺但未落地：3 个
- 🚧 明确降级或推迟：2 个

本轮没有改业务代码。原因：发现的问题大多不是 30 分钟内能安全补上的小洞，而是需要外部工具、真实凭证或新设计的数据流。为了避免把大 stub 改成新半成品，本轮只做验真和清单。

## 本轮实跑证据

| 项 | 结果 |
|---|---|
| `node -v` | `v20.18.1` |
| `pnpm install` | 通过 |
| `pnpm typecheck` | 通过 |
| `pnpm build` | 通过 |
| `pnpm test` | 单独重跑后通过，API 20 files / 115 tests，Web 5 files / 13 tests，Shared 1 file / 5 tests |
| `pnpm verify` | 通过：typecheck / lint / test / build |
| `pnpm e2e` | 通过：2 个 Chromium smoke |
| `pnpm e2e:flow` | 通过，但脚本内明确使用 mock ASR / mock LLM / mock 文件 |
| `pnpm check-integrity` | 通过：`ok=true`，`foreignKeyIssues=0`，`tableCount=23` |
| `pnpm backup` | 通过：生成 `data/backups/2026-05-28T01-26-12-279Z` |
| `pnpm restore` | 用临时 `DATA_DIR` 实跑通过，恢复出 `app.db` 和 `projects`，未覆盖真实数据 |
| `pnpm docs:build` | 通过 |
| `pnpm test:coverage` | 通过，但 API statements 只有 `59%`，低于旧报告里的 `60.27%` |
| `pnpm dev + curl` | 5173 / 5174 都 200，`/api/health` 返回真实健康字段 |
| `cargo check` | `apps/desktop/src-tauri` 通过 |

临时库 API 副作用验真结果：项目创建、媒体上传、多文件上传循环、MP4 转 MP3、0 字节拦截、伪 exe magic bytes 拦截、文本资料提取、图片资料降级保存、MD/TXT/SRT/VTT 导出、精华导出、错词记录、错误上报、metrics、软删除、回收站恢复都触发了真实 DB 或文件副作用。

## 自动修复

| commit | 功能 | 修复 |
|---|---|---|
| 无 | 无 | 本轮只产出排查报告；未发现适合无风险当场修的简单代码问题 |

## 详细清单

### A 组：数据采集

| 功能 | 状态 | 验证方法 | 实际结果 | 处理 |
|---|---|---|---|---|
| URL 导入 | 🟡 半成品 | 看 `url-import.ts`、`media-import.ts`、`/api/health` | 已从旧 stub 变成真实 `yt-dlp` 子进程调用；本机 `ytDlpAvailable=false`，未做真实站点下载 | 需用户安装 yt-dlp 后复验真实 URL |
| 图片 OCR | 🚧 明确降级 | 看 `project-assets.ts`、`KNOWN_ISSUES.md`，上传图片 | 图片会保存，但 `extracted_text=null`，摘要是“图片 OCR 识字暂未接入” | 不冒充完成；后续单独接 OCR |
| 批量上传多文件 | ✅ 真实 | 前端 `multiple` + 循环调单文件 API，临时库实跑 | 多个 `media_files` 行真实插入 | 保持 |
| 视频转 MP3 | ✅ 真实 | 上传测试 MP4，查 `data/projects/*/audio/*.mp3` | ffmpeg 生成 MP3，媒体状态变 `converted` | 保持 |
| 文件大小 / 空文件校验 | ✅ 真实 | multipart limit、0 字节实跑 | 0 字节返回 415；2GB 上限在 Fastify multipart 和路由中都有保护 | 保持 |
| magic bytes 校验 | ✅ 真实 | `.exe` 内容伪装媒体上传 | 返回 415，未插入媒体 | 保持 |

### B 组：AI / ASR

| 功能 | 状态 | 验证方法 | 实际结果 | 处理 |
|---|---|---|---|---|
| 火山 ASR 调用 | 🟡 需真实凭证复验 | 看 `volcengine-provider.ts`、健康检查 | 代码是真 HTTP/TOS/ASR；本地健康显示 ASR/TOS 已配置，但未消耗真实音频跑外部任务 | 需拿真实凭证和音频跑一次 |
| 讯飞 ASR provider | ❌ Stub | 看 `providers.ts`、`transcript-provider.ts` | `xunfeiProvider = EmptyTranscriptProvider("xunfei")`，submit/query 直接抛“暂未实现” | 如果 UI/配置暴露，需隐藏或真正实现 |
| Whisper ASR provider | ❌ Stub | 同上 | `whisperProvider = EmptyTranscriptProvider("whisper")` | 如果 UI/配置暴露，需隐藏或真正实现 |
| 说话人识别 | 🟡 半成品 | 看 `buildAsrRequest`、parseSegments | 火山请求有 `enable_speaker_info: true`，解析 `speaker_id/speaker/spk`；但未用真实 ASR 响应复验 | 真实 ASR 复验 |
| AI 整理基础 | 🟡 需真实凭证复验 | 看 `revisions.ts`、LLM provider | 代码会调用 active LLM，支持 JSON 修复与重试；本轮未真实消耗 LLM key | 需真实 key 跑长稿 |
| AI 自检防瞎编 | 🟡 半成品 | 看 `runHallucinationCheck` | 有独立 JSON schema 检查；但无 key 或失败时会写 `[]`，容易让“已跑自检”看起来正常 | 需要日志标记“跳过/失败/真实完成” |
| 章节自动划分 | 🟡 需真实凭证复验 | 看 summary mode | summary revision 会解析 `chapters` 并写 `media_files.chapters_json`；未真实 LLM 复验 | 需真实 key 验章节质量 |
| 全文总结归纳 | 🟡 字段口径不一致 | 看 schema / revisions | 总结保存在 `transcript_revisions.content_json/result_json`，章节在 `media_files.chapters_json`；没有 `media_files.summary_json` 字段 | 文档和验收口径需统一 |
| 自定义 Prompt 模板 | ✅ 代码真实 | 看 `prompt-templates` + `revisions.ts` | revision 构造会取模板内容覆盖系统 prompt | 真实 LLM 时顺带复验 |
| 个人记忆喂 AI | ✅ 代码真实 | 看 `personal-memory.ts` + prompt 构造 | system prompt 会追加个人记忆内容 | 真实 LLM 时顺带复验 |
| AI 推荐关键词 | 🟡 需真实凭证复验 | 看资料上传和 reference terms | 文本/PDF/DOCX/PPTX 可提取关键词；AI 强相关路径仍依赖 LLM，图片无 OCR | 真实 key + 文档样本复验 |
| AI 播客版总结 | 🚧 推迟 | 查 UI 和报告 | 没有正式按钮或完整功能链 | 保持为 V2 |

### C 组：数据持久化

| 功能 | 状态 | 验证方法 | 实际结果 | 处理 |
|---|---|---|---|---|
| 错词本自动录入 | ✅ 真实 | 改 segment，查 `error_corrections` | 真实插入 1 条 | 保持 |
| 错词本 5000 上限 | ✅ 真实 | 查 `error-corrections.ts` | 有 `maxErrorCorrections = 5000` 和清理逻辑 | 保持 |
| 专业词 5000 上限 | ✅ 真实 | 查前端 helper 和后端查询限制 | 前端保存限制 5000，后端列表最大 5000 | 保持 |
| 软删除 | ✅ 真实 | 删除项目，查 DB | `projects.deleted_at` 被写入，不是物理 DELETE | 保持 |
| 30 天清理任务 | ✅ 真实 | 查 `trash.ts` 和 app 启动 | 有清理服务和测试；本轮未时间旅行等 30 天 | 保持 |
| 凭证 AES 加密 | ✅ 真实 | 查 `credential-crypto.ts`、测试 | 敏感设置走加密 helper，测试覆盖 encrypt/decrypt | 保持 |
| 数据备份脚本 | ✅ 真实 | `pnpm backup` | 生成真实备份目录，含 SQLite 和 projects | 保持 |
| 数据恢复脚本 | ✅ 真实 | 临时 `DATA_DIR` 跑 `pnpm restore` | 恢复出 `app.db`、wal/shm、projects | 保持 |
| 完整性检查 | ✅ 真实 | `pnpm check-integrity` | SQLite quick_check + foreign_key_check 通过 | 保持 |
| 自动备份 | ❌ 未实现 | 搜索启动定时器 / backup 调用 | 只有手动脚本，没有启动时自动备份调度 | 后续决策：要不要做定时自动备份 |
| 操作历史 audit logs | ✅ 真实 | 创建/上传/删除等路由检查 | 多数 mutation 创建 audit log；设置更新也记录 | 保持 |

### D 组：输出 / 同步

| 功能 | 状态 | 验证方法 | 实际结果 | 处理 |
|---|---|---|---|---|
| 导出 MD | ✅ 真实 | 临时库 job 导出 | 响应非空，含转写正文 | 保持 |
| 导出 TXT | ✅ 真实 | 同上 | 响应非空 | 保持 |
| 导出 SRT | ✅ 真实 | 同上 | 时间戳使用 `00:00:01,000` 格式 | 保持 |
| 导出 VTT | ✅ 真实 | 同上 | 时间戳使用 `00:00:01.000` 格式 | 保持 |
| 批量导出 zip | ✅ 真实 | 看 `batch-jobs.ts` + 测试 | 使用 PizZip 写 `data/batch-exports/<id>.zip` | 保持 |
| Obsidian 写 Vault | ✅ 真实 | `pnpm e2e:flow` + `obsidian.test.ts` | 会向 vault 写 `.md` | 保持 |
| Wiki 链接 `[[]]` | ✅ 真实 | 查 `obsidian.ts` + 测试 | 参考词会被替换成 `[[火山引擎]]` 形式 | 保持 |
| YAML frontmatter | ✅ 真实 | 查 `obsidian.ts` | Markdown 文件写 frontmatter | 保持 |
| Daily Note 追加 | ✅ 真实 | `obsidian.test.ts` | 若 Daily Note 存在，会 append 一行链接 | 保持 |
| Vault 路径安全 | ✅ 真实 | `resolveInsideVault` + 测试 | `../escape` 会被拦截 | 保持 |

### E 组：UI 功能

| 功能 | 状态 | 验证方法 | 实际结果 | 处理 |
|---|---|---|---|---|
| 简单 / 专家模式 | ✅ 真实 | 查 settings/nav/render 条件 | 简单模式会隐藏高级项，如 prompt 模板入口 | 保持 |
| 字体大小切换 | ✅ 真实 | 查 `display-preferences.ts`、CSS | root 写 `--font-scale`，CSS 使用该变量 | 保持 |
| 高对比度模式 | ✅ 真实 | 查 CSS 和 class toggle | root 切 `high-contrast-text` | 保持 |
| 暗色模式 | ✅ 真实 | 查 `use-theme.ts` | html 切 `class="dark"` | 保持 |
| 重听标记 R 键 | ✅ 真实 | 查 `job.tsx` keydown | 排除输入框后可触发 segment mark | 保持 |
| 精华页 | ✅ 真实 | 临时库标记 + 查询 | 只返回 marked 片段 | 保持 |
| 精华页导出 | ✅ 真实 | 临时库导出 selected/highlights | 导出内容只含标记段 | 保持 |
| 快速搜索 6 类 | ✅ 真实 | 查 `/api/search` | 返回 projects / transcripts / revisions / dictionaries / references / memories 六类 | 保持 |
| Cmd/Ctrl+K 命令面板 | ✅ 真实 | 查 `AppShell.tsx` | 全局 keydown 打开 CommandPalette | 保持 |
| AI 自检接受/拒绝/重生 | 🟡 依赖数据 | 查 routes + UI mutation | 后端会更新 hallucination JSON；但真实 hallucination 数据依赖 LLM 自检 | 和真实 LLM 自检一起复验 |
| 回收站恢复 | ✅ 真实 | 临时库删除后 restore | `deleted_at` 清空 | 保持 |
| 拖拽上传 | ✅ 真实 | 查 `project-detail.tsx` | 注册 drag/drop 处理 file | 保持 |
| 滚动播放高亮 | ✅ 真实 | 查 `timeupdate` + active segment | 音频时间更新会计算当前段 | 保持 |

### F 组：系统 / 监控

| 功能 | 状态 | 验证方法 | 实际结果 | 处理 |
|---|---|---|---|---|
| `/api/health` 字段 | ✅ 真实 | `pnpm dev` 后 curl | 返回 db / ffmpegAvailable / asrConfigured / tosConfigured / ytDlpAvailable / version | 保持 |
| `/api/metrics` 数字 | ✅ 真实 | 临时库插入后请求 | 数字与临时 DB 行数一致 | 保持 |
| 错误上报 `error_reports` | ✅ 真实 | POST 后查 metrics/DB | 真实插入 | 保持 |
| 设置「最近错误」 | ✅ 真实 | 查 settings page 和 API | 设置页请求 `listErrorReports(20)` | 保持 |
| batch_jobs 取消 | ✅ 真实 | 查 `cancelBatchJob` | status 变 `cancelled` | 保持 |
| batch_jobs 重试 | ✅ 真实 | 查 `retryBatchJob` | 基于旧 payload 创建新 batch | 保持 |
| 批处理任务页 | ✅ 真实 | 查 `/app/batch-jobs` | 读取真实 batch_jobs API | 保持 |
| 测试覆盖率 60% | 🟡 报告失真 | `pnpm test:coverage` | API statements 当前 `59%`，不是旧报告 `60.27%` | 报告需更新；若要硬性 60%，补测试 |
| 文档站构建 | ✅ 真实 | `pnpm docs:build` | VitePress build 成功 | 保持 |
| 一键启动脚本 | ✅ 静态真实 | 查 `start.bat` / `start.sh`，另跑 `pnpm dev + curl` | 脚本存在；实际 dev 服务 5173/5174 可 200 | 后续可人工双击验证 |
| Docker build | 🟡 未实际 build | 查 `Dockerfile` / compose | 文件存在，但本轮按要求没有真 build | 后续需要 Docker 环境时再 build |
| Tauri 桌面壳 | 🟡 半成品 | `tauri --version`、`cargo check` | CLI 存在，Rust 编译通过；未运行桌面 dev，也未打正式包 | 若要桌面版，单独做桌面验收 |

### G 组：测试 / 开发体验

| 功能 | 状态 | 验证方法 | 实际结果 | 处理 |
|---|---|---|---|---|
| 单元测试 | ✅ 真实 | `pnpm test` | 全 pass | 保持 |
| Playwright E2E | ✅ 真实 | `pnpm e2e` | 2 个 Chromium smoke pass | 保持 |
| `pnpm e2e:flow` | ⚠️ Mock | 读脚本 + 实跑 | 明确 mock ASR、mock LLM、mock 文件，仅验证内部流程 | 不作为外部服务验真证据 |
| Git hook | ✅ 真实 | `package.json`、`pnpm install` | simple-git-hooks 安装 pre-commit / pre-push | 保持 |
| CI 配置 | ✅ 真实 | `.github/workflows/ci.yml` | Ubuntu + Windows 跑 install/typecheck/lint/test/build | 保持 |
| `pnpm verify` | ✅ 真实 | 实跑 | 完整通过 | 保持 |

## 待用户决策清单

### 🔴 高优先

| # | 功能 | 现状 | 建议 | 估时 |
|---|---|---|---|---|
| 1 | URL 导入真实下载 | 代码已接 yt-dlp，但本机未安装，`ytDlpAvailable=false` | 安装 yt-dlp 后用 B 站 / 小宇宙 / YouTube 各跑 1 条真实链接 | 1-3 小时 |
| 2 | 真实 ASR / TOS / LLM 联调 | 代码看起来真实，但本轮没有消耗真实外部任务 | 用一段 1 分钟音频跑火山 ASR，再跑一次 AI 整理和自检 | 2-4 小时 |
| 3 | AI 自检状态口径 | 失败或无 key 时会写 `[]`，容易被误认为真自检通过 | 增加 `hallucination_check_status` 或在 revision detail 记录 skipped/failed/real | 2-4 小时 |
| 4 | 图片 OCR | 明确未接入，上传图片不会识字 | 决定接本地 OCR、火山 OCR，还是继续标“只保存图片” | 4-8 小时 |

### 🟡 中优先

| # | 功能 | 现状 | 建议 | 估时 |
|---|---|---|---|---|
| 1 | 讯飞 / Whisper ASR provider | 代码里是 `EmptyTranscriptProvider` | UI 隐藏，或真正实现；不要让用户误选 | 2-8 小时 |
| 2 | 自动备份 | 只有手动 `pnpm backup`，没有启动定时任务 | 若要承诺“自动”，加配置项和调度器 | 2-4 小时 |
| 3 | 覆盖率报告 | 旧报告写 60.27%，当前 API statements 59% | 更新报告或补 API 测试到 60% 以上 | 1-3 小时 |
| 4 | 总结字段口径 | 验收表写 `media_files.summary_json`，实际没有这个字段 | 统一文档：总结在 revision，章节在 media file | 1 小时 |

### 🟢 低优先

| # | 功能 | 现状 | 建议 | 估时 |
|---|---|---|---|---|
| 1 | Docker 真 build | 只静态确认文件存在 | 发布前跑一次 `docker build` | 1-2 小时 |
| 2 | Tauri 桌面版 | `cargo check` 通过，但没跑桌面窗口/没打包 | 要桌面版时单独开验收轮 | 4-12 小时 |
| 3 | 一键启动脚本双击验收 | 脚本存在，服务用 `pnpm dev` 验过 | Windows 双击场景可最后人工验 | 30 分钟 |

### 🚧 明确降级 / 推迟

| 功能 | 现状 | 说明 |
|---|---|---|
| 图片 OCR | 降级 | 目前只保存图片元数据和文件，不做 OCR |
| AI 播客版总结 | V2 推迟 | 不应在当前版本 UI 中包装成已完成 |

## 给用户的总结

1. 最影响日常使用的不是普通 CRUD，而是“外部服务真跑”：URL 导入、ASR、LLM 自检都需要真实工具/真实 key 再验一遍。
2. 明确的假完成有 3 个：讯飞 ASR、Whisper ASR、自动备份。它们不是“坏了”，而是现在还没实现。
3. 图片 OCR 不是隐藏 bug，是前面文档里写过的降级；但如果用户以为“上传图片就能识字”，现在实际做不到。
4. 现有本地核心链路比较实：上传、转码、分段存储、导出、Obsidian、软删除、恢复、metrics、错误上报、备份恢复都能产生真实副作用。
5. 下一轮优先建议：先安装 yt-dlp 复验 URL 导入；再用真实火山 ASR + LLM key 跑 1 个短音频，确认“转写 → 整理 → 自检 → 导出”全链路。

## 验证矩阵

| 项 | 命令 / 方法 | 结果 |
|---|---|---|
| 类型 | `pnpm typecheck` | 通过 |
| Lint | `pnpm verify` 内含 `pnpm lint` | 通过 |
| 测试 | `pnpm test` | 通过 |
| 构建 | `pnpm build` | 通过 |
| 启动 | `pnpm dev` + curl 5173/5174 | 200 |
| E2E | `pnpm e2e` | 通过 |
| Mock 流程 | `pnpm e2e:flow` | 通过，但只算 mock 流程 |
| 覆盖率 | `pnpm test:coverage` | 通过，但 API statements 59% |
| 文档站 | `pnpm docs:build` | 通过 |
| 完整性 | `pnpm check-integrity` | 通过 |
| 备份 | `pnpm backup` | 通过 |
| 恢复 | 临时 `DATA_DIR` 跑 `pnpm restore` | 通过 |
| 桌面壳 | `cargo check` | 通过 |
| 工作树 | `git status --short` | 只有一个既有未跟踪 mp4，未触碰 |
