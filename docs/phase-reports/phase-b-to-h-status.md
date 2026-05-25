# Phase B-H 状态报告

## Phase B · 可观测性

- `error_reports` 表、API 路由和前端 ErrorBoundary 已在位。
- `/api/metrics` 已补齐，设置页会读取数据库、磁盘、任务和运行时状态。
- `AuditHistory` 后端接口已支持筛选与 CSV 导出。

## Phase C · 数据健壮性

- 新增 `pnpm backup`。
- 新增 `pnpm restore <备份目录>`，恢复前会自动生成一次安全备份。
- 新增 `pnpm check-integrity`，会执行 SQLite `integrity_check` 和 `foreign_key_check`。
- 设置页备份/恢复 UI、自动备份未做，已移交 Backlog。

## Phase D · 部署便利性

- 新增 `start.bat` 和 `start.sh`。
- `DATA_DIR` 已可覆盖数据目录。
- Docker、Tauri、默认数据目录迁移未做，已移交 Backlog。

## Phase E · 文档站

- 未做。原因：需要新增 docs-site/VitePress 结构，不属于本轮小补漏。

## Phase F · i18n

- 未做。原因：需要新增依赖并重构大量文案，不属于本轮小补漏。

## Phase G · 隐私加固

- 已有：设置脱敏、CORS 白名单、敏感信息不放 localStorage。
- 未做：AES-256-GCM 凭证加密、上传 magic bytes 校验。

## Phase H · Release 流程

- 新增 `CHANGELOG.md`。
- 新增 `scripts/release.ts`，只做本地发布前检查提示，不自动打 tag、不推送。
- `/api/health` 已返回 `version`。
