# 已知问题

> 本文件是当前未决事项的唯一入口。根目录其他审计/清单文件（FINAL_AUDIT_BACKLOG、FOLLOWUP_PROPOSALS、PRODUCT_SIMULATION_AUDIT 等）为历史快照，其中大部分条目已完成，文件顶部均有状态标注。

> 数据库自动备份：API 启动和迁移前会在 `data/backups/auto/` 写入仅包含 `app.db` / `app.db-wal` / `app.db-shm` 的每日快照，并只保留最近 14 份；用户手动备份不参与轮换。

## 1. Phase 3 图片参考资料 OCR 暂时降级

- 发现方式：实施 spec 第 6 节「图片走 OCR」时评估依赖限制。
- 影响范围：参考资料上传已接受 PNG / JPG / JPEG / WebP，但图片解析阶段会返回清晰提示，不会生成 OCR 文本、AI 总结和关键词。
- 当前处理：没有引入 `tesseract.js`，因为本轮明确要求除 `wavesurfer.js` 和后续 `yt-dlp` 外不新增大依赖；现有火山 LLM 服务也没有已封装的图片 OCR 调用。
- 后续建议：Phase 3 后单独补一个轻量 OCR 方案，优先复用火山/豆包已有 OCR API；如果要引入本地 OCR，再评估 `tesseract.js` 包体和启动耗时。

## 2. Windows 安装包未做 Authenticode 签名（公开发布唯一硬阻塞）

- 影响范围：内部受控测试允许；公开发布 No-Go。`pnpm release:artifacts` 公开产物门禁会按设计持续失败，不要绕过。
- 后续处理：购买/配置受信任的 Windows 代码签名证书，签名 `听课记_1.0.2_x64-setup.exe` 后重跑 `pnpm quality:gate:release`。详见 `docs/release-hardening-summary-2026-06-09.md` 与 `docs/release-signing-windows.md`。

## 3. API 测试覆盖率偏低

- 现状：缺口集中在 ASR/TOS/FFmpeg/LLM 外部依赖分支（最近一次统计行覆盖率约 50%，以 `pnpm test:coverage` 实测为准）。
- 建议：先抽 provider/FFmpeg 可注入接口，再补失败、超时、异常响应分支测试。

## 已修复记录

- `@volcengine/tos-sdk` 传递 axios 高危审计告警已通过 pnpm 精确 override 修复；当前依赖树中相关 axios 均为 `0.32.0`。
- 开发/文档工具链的 Vite / esbuild 中危审计告警已通过精确 override 修复；当前 `pnpm audit` 已无已知漏洞。
