# 贡献指南 / Contributing

感谢你愿意改进听课记。这个项目优先保证本地可用、数据兼容和低门槛上手。

Thanks for helping improve local-stt-workbench. The project prioritizes local usability, data compatibility, and a low-friction first-run experience.

## 开发环境 / Development Setup

要求：

- Node.js 20.x
- pnpm 10.x
- FFmpeg / ffprobe in PATH

```bash
git clone <repo-url>
cd <repo-dir>
pnpm install
pnpm dev
```

打开：

- Web: `http://127.0.0.1:5173`
- API: `http://127.0.0.1:5174/api/health`

## 提交前检查 / Before You Commit

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

可选但推荐：

```bash
pnpm test:coverage
pnpm docs:build
pnpm e2e
```

## Commit Message

项目历史主要使用中文 Conventional Commits 风格：

```text
feat(模块): 增加某能力
fix(模块): 修复某问题
docs(模块): 更新某文档
test(模块): 补某测试
chore(模块): 调整工程配置
```

English commit messages are acceptable for external contributors, but keep the format clear:

```text
feat(scope): add something
fix(scope): fix something
docs(scope): update docs
```

## Pull Request

请在 PR 中说明：

- 改了什么。
- 为什么要改。
- 怎么验证。
- 是否影响旧数据。
- 是否需要新增迁移。

For pull requests, include what changed, why, how it was verified, whether old data is affected, and whether a migration is required.

## 代码风格 / Code Style

- 前端遵循现有 React + Tailwind + ESLint 风格。
- 后端遵循现有 Fastify service/route 分层。
- 不为小改动引入大依赖。
- 不破坏现有 SQLite 数据兼容。
- 数据删除必须优先软删除或可恢复。

## Issue

报 bug 时请提供：

- 操作系统和 Node 版本。
- 复现步骤。
- 期望结果和实际结果。
- 截图或日志。
- 是否使用 Docker / Tauri / 本地 dev。

Feature requests should describe the user scenario first, not only the technical solution.
