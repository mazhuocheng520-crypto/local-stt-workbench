# 更新日志

## 0.1.0 - 本地工作台可用版

### 已完成
- 拆分前端页面，删除旧的 `App.tsx` 上帝文件，所有页面通过懒加载进入。
- 首页改为本地工具入口，工作区迁移到 `/app/*`，旧路由保留重定向。
- 完成现代化 UI 重设计：Landing、工作区布局、暗色模式、命令面板、Toast、空状态、骨架屏。
- 增加错词本、项目词典、个人记忆、AI 校对、导出、操作历史等主流程能力。
- 增强 `/api/health`，返回数据库、FFmpeg、ASR、TOS 和版本状态。
- 新增 `/api/metrics`，用于设置页系统状态和基本运行指标。
- 增加错误上报表、前端 ErrorBoundary、后端错误记录。
- 增加 Vitest、CI、Git hooks、覆盖率报告、备份脚本、完整性检查脚本。

### 已知限制
- `docs-site/` 文档站、i18n、Docker/Tauri、凭证 AES 加密、上传 magic bytes 校验仍在 Backlog。
- API 覆盖率约 50.8%，未达到 60%，主要缺口在真实 ASR/TOS/FFmpeg/LLM 分支。
- `@volcengine/tos-sdk` 传递依赖 axios 存在高危审计告警，因本轮不升级依赖，已记录为后续维护项。
