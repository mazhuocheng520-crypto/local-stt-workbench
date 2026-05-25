# 生产级加固对账

## 总览

当前项目已经达到“本地单机试用 / 小范围真实使用”的水平：类型、构建、测试、Lint、健康检查、指标接口、备份和完整性检查都能跑通。

它还没有达到“可公开发布安装包”的水平。主要缺口是文档站、i18n、打包交付、凭证强加密、上传 magic bytes 校验和更高测试覆盖率。

## Phase A · 测试

- 状态：半完成
- 已有：Vitest、覆盖率、CI、Git hooks、`pnpm verify`。
- 最新验证：`pnpm test` 通过，`pnpm test:coverage` 通过。
- 缺口：API 行覆盖率约 50.8%，低于 60%；Playwright E2E 未接入。

## Phase B · 可观测性

- 状态：完成主要能力
- 已有：后端 requestId、`error_reports` 表、前端 ErrorBoundary、全局错误上报、`/api/metrics`、设置页系统状态、AuditHistory 筛选与 CSV 导出。

## Phase C · 数据健壮性

- 状态：半完成
- 已有：`pnpm backup`、`pnpm restore <备份目录>`、`pnpm check-integrity`。
- 缺口：设置页备份/恢复 UI、每天凌晨 3 点自动备份还未做。

## Phase D · 部署便利性

- 状态：半完成
- 已有：`start.bat`、`start.sh`、`DATA_DIR` 环境变量覆盖。
- 缺口：Docker、Tauri 打包、默认数据目录迁移到 `~/Documents/听课记/` 尚未做。

## Phase E · 文档站

- 状态：未做
- 原因：需要新增 VitePress/docs-site 结构和文档维护成本，超出本轮“只补漏不造新功能”的边界。

## Phase F · i18n

- 状态：未做
- 原因：需要引入 `react-i18next` / `i18next` 并改造大量 UI 文案，本轮不升级依赖、不做大范围重构。

## Phase G · 隐私加固

- 状态：半完成
- 已有：设置接口脱敏返回、CORS 白名单、敏感信息不进 URL/localStorage。
- 缺口：凭证 AES-256-GCM 加密、上传 magic bytes 校验仍未做。

## Phase H · Release 流程

- 状态：半完成
- 已有：版本号统一为 `0.1.0`、`CHANGELOG.md`、`scripts/release.ts`、`/api/health.version`。
- 缺口：正式 tag、安装包、发布产物需要人工验收后再做。
