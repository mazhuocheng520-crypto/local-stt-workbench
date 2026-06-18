# 更新日志

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的结构记录重要变更。

## [1.0.2] - 2026-06-09

### Added

- 新增 Windows 发布就绪清单、签名说明、第三方运行时声明和本轮发布硬化汇总文档。
- 新增 `pnpm check:release-draft-artifacts`，用于生成内部 unsigned 草稿包、运行包内校验器并验证 release manifest。
- 新增 release artifact 生成脚本，输出安装包、运行时元数据、发布清单、内部测试说明和包内 PowerShell 校验器。

### Changed

- `quality-gate` 增加 release/draft artifact 相关步骤，正式发布链路继续阻断未签名安装包。
- 内部测试包现在必须带 `UNSIGNED_DRAFT_DO_NOT_PUBLISH.txt`、`INTERNAL_TESTER_README.md` 和 `VERIFY_RELEASE_PACKAGE.ps1`。
- 升级测试链路改为使用独立 fixture 目录，避免旧安装包污染正式 bundle 目录。

### Fixed

- 修复 Windows PowerShell 下中文安装包名导致 verifier 路径乱码的问题。
- 修复内部草稿包自动门禁在 Windows 下调用 `pnpm`、处理带空格路径和执行 PowerShell verifier 的问题。

### Known Limitations

- `听课记_1.0.2_x64-setup.exe` 当前仍未签名，只允许内部受控测试，不允许公开发布给普通用户。

## [1.0.1] - 2026-06-07

### Changed

- 补丁版本升级：同步 root、API、Web、Desktop、docs-site、shared workspace package 与 Tauri 桌面元数据版本到 `1.0.1`。
- 升级测试工具链补丁版本：`vitest` / `@vitest/coverage-v8` 到 `4.1.8`，`tsx` 到 `4.22.4`。
- e2e 版本显示断言改为读取 root `package.json`，避免 mock 健康接口继续测试旧版本号。
- 本轮发布前自动验证已通过 `pnpm verify`、`pnpm check-integrity` 与 `pnpm audit --audit-level moderate`。

## [1.0.0] - 2026-05-27

### Added

- 完成本地工作区主流程：项目、媒体上传、FFmpeg 转码、转写任务、工作台校对和导出。
- 支持标准转写与极速转写，转写任务记录进度百分比和进度文案。
- 新增记忆中心、全局词典、项目词典、个人记忆、参考资料上传与术语抽取。
- 新增 AI 整理、AI 自检、摘要、重点、行动项、术语解释和整理稿差异展示。
- 新增批量上传、批量转写、批量导出 zip、批量删除二次确认和批处理状态筛选。
- 新增 Obsidian 本地笔记同步、目录选择器和导出菜单中的「同步到 Obsidian」入口。
- 新增软删除、30 天回收站、恢复和永久删除入口。
- 新增首次使用引导、简单/标准/专家模式、大字模式、高对比度文字、舒适表格行距和帮助提示。
- 新增友好错误提示、技术详情折叠、前端错误上报、操作历史和系统指标页。
- 新增凭证 AES-256-GCM 加密、旧明文兼容迁移、上传 magic bytes 校验。
- 新增 API 覆盖率测试，API 行覆盖率达到 60% 以上。
- 新增 Playwright 冒烟测试、Docker 本地运行配置、Tauri 桌面壳试水和数据目录迁移脚本。
- 新增 VitePress 文档站、英文 README、MIT License、贡献指南、行为准则和 GitHub 模板。
- 新增 README 截图资产和 `pnpm docs:screenshots` 生成脚本，截图使用 mock 演示数据，不触碰本地数据库。

### Changed

- 首页和工作区路由迁移到 `/app/*`，旧路由保留重定向。
- UI 文案去技术化，保留专业术语副标题。
- 默认正文提升到更适合阅读的字号，图标按钮和危险按钮增强可达性。
- 设置页改为分组折叠，必填项优先，高级项默认收起。
- 删除项目和批量删除改为明确确认，避免误删。
- README 更新为开源发布入口，版本标记为 `1.0.0`。

### Fixed

- 修复 `@volcengine/tos-sdk` 传递旧版 axios 导致 `pnpm audit --audit-level high` 失败的问题。
- 修复 docs-site / drizzle-kit 开发工具链中的 Vite / esbuild 中危审计告警，`pnpm audit` 已无已知漏洞。
- 修复多文件上传只能处理单文件的问题。
- 修复批量导出没有可下载产物的问题。
- 修复移动端 AI 自检按钮依赖 hover、不可稳定点击的问题。
- 修复 R 快捷键只在局部焦点生效的问题。
- 修复错误 toast 缺少工程师可读原始详情的问题。
- 修复设置和模板编辑未保存离开没有提醒的问题。
- 修复辅助文字、表格和操作历史控件在弱视/手抖场景下过小的问题。

### Known Limitations

- Tauri 目前只验证开发壳和 Rust 编译，尚未发布 Windows/macOS 安装包。
- 图片参考资料暂不做 OCR 提词。

## [0.1.0] - 2026-05-26

### Added

- 建立 monorepo 工程骨架：React + Vite 前端、Fastify API、共享 schema 包。
- 增加 SQLite 数据库、项目 CRUD、媒体上传、基础转写任务和 Markdown/TXT 导出。
- 增加本地开发脚本、基础测试、CI、备份恢复和完整性检查脚本。
