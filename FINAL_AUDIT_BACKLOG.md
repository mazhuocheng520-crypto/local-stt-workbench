# 终极审计移交清单

> ⚠️ **状态更新（2026-06-11 代码核对）：本清单大部分条目已完成，请勿按本文件重复施工。**
> 已落地：凭证 AES-256-GCM 加密（`apps/api/src/services/credential-crypto.ts`）、上传 magic bytes 校验（`apps/api/src/services/upload-validation.ts`）、docs-site 文档站、Playwright E2E（`playwright.config.ts` + `pnpm e2e`）、Docker（`Dockerfile`/`docker-compose.yml`）、Tauri 桌面壳（`apps/desktop/`）、`pnpm docs:build`、audit 告警清零（见 KNOWN_ISSUES.md 已修复记录）、设置页备份恢复相关脚本（`pnpm backup`/`restore`/`check-integrity`）。
> 仍然真实未决：API 测试覆盖率提升、i18n、默认数据目录迁移向导。当前未决事项的唯一入口见 `KNOWN_ISSUES.md`。

记录所有“前面承诺过，但本轮没有硬做”的事项。原则：超过小补漏范围、需要新增大依赖、需要真实浏览器/真实云凭证、或需要大规模重构的项目，移交后续单独处理。

## 高优先级

- API 测试覆盖率低于 60%  
  原因：当前 `pnpm test:coverage` 显示 api 行覆盖率约 50.8%，缺口集中在 ASR/TOS/FFmpeg/LLM 分支。  
  建议：先抽 provider/FFmpeg 可注入接口，再补失败、超时、异常响应分支测试。  
  估时：4-8 小时。

- 凭证 AES-256-GCM 加密未实现  
  原因：现有设置已脱敏返回，但数据库内仍不是强加密存储。改造需要 master key 生成、迁移、兼容旧数据。  
  建议：单独做隐私加固任务，先备份 `data/app.db`，再做迁移。  
  估时：4-8 小时。

- 上传文件 magic bytes 校验未实现  
  原因：现有前后端有大小和扩展/类型检查，但没有读取文件头做二次判断。  
  建议：后端上传落盘前读取首段 bytes，校验常见 mp3/wav/mp4/m4a/mkv 签名。  
  估时：3-5 小时。

- 文档站 `docs-site/` 未实现  
  原因：需要新增 VitePress 配置和多页文档结构，超出本轮“只补漏”的边界。  
  建议：后续单独做文档站任务，并把 README 精简成入口页。  
  估时：4-8 小时。

## 中优先级

- Playwright E2E 未接入  
  原因：当前没有浏览器测试依赖，本轮不新增大依赖。  
  建议：先做 2 条 smoke：打开 `/`、创建项目到项目详情。  
  估时：3-6 小时。

- 设置页备份/恢复 UI 未实现  
  原因：本轮已补 `pnpm backup`、`pnpm restore`、`pnpm check-integrity`，但 UI 操作需要更多权限提示和误操作防护。  
  建议：先把 UI 设计为“打开备份目录 / 触发备份 / 显示最近备份”，恢复必须二次确认。  
  估时：4-6 小时。

- 自动备份未实现  
  原因：需要调度策略、保留策略和关闭清理逻辑。  
  建议：先用后端启动时创建 daily timer，保留最近 7-14 份。  
  估时：3-5 小时。

- Docker / Tauri 打包未实现  
  原因：属于交付形态，不是当前代码补漏。  
  建议：先确定用户最终要“网页本地启动”还是“桌面 app”，再选 Docker 或 Tauri。  
  估时：8-16 小时。

- i18n 未实现  
  原因：需要新增依赖并重构大量 UI 文本。  
  建议：如果确实要英文版，先从 shared 错误码和导航文案做最小闭环。  
  估时：8-16 小时。

## 低优先级

- 默认数据目录仍是项目内 `data/`  
  原因：直接迁移到 `~/Documents/听课记/` 会影响现有数据路径和用户已有资料。  
  建议：增加迁移向导，而不是静默移动。  
  估时：3-5 小时。

- `pnpm docs:build` 未配置  
  原因：文档站未实现。  
  建议：完成 docs-site 后再补。  
  估时：跟随文档站。

- `pnpm audit` 高危告警未消除  
  原因：来源是 `@volcengine/tos-sdk` 的传递 axios 依赖，本轮不升级依赖版本。  
  建议：单独评估官方 SDK 新版本、pnpm overrides 或轻量 REST 客户端替代。  
  估时：2-6 小时。

## 验收时被跳过的验证

- 真实 ASR/TOS 调用：缺少可安全暴露的真实凭证。后续用真实设置页凭证手动验证。
- 真实浏览器视觉验收：本轮用 curl 和构建验证，未新增浏览器截图依赖。后续用 Chrome 手动检查暗色、移动端、F11 全屏。
- `pnpm docs:build`：脚本不存在，因为 docs-site 未实现。
- `pnpm restore <备份目录>`：恢复是破坏性操作，本轮只验证脚本存在和用法，不对真实数据执行恢复。
