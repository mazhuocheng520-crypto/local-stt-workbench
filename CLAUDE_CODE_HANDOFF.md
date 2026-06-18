# Claude Code desktop handoff

Generated: 2026-06-11

## Project address

Local path:

```text
C:\Users\Admin\Documents\New project 6
```

Project name: `local-stt-workbench`

## Project introduction

This is a local-first speech/video transcription, proofreading, and AI note-cleanup workbench. It lets a user manage local projects, upload audio/video, transcode media, run ASR, proofread transcript segments against audio, extract/confirm hotwords and dictionaries, generate AI summaries or article-style revisions, export notes, and sync Markdown to local note workflows such as Obsidian.

The product is intentionally single-machine and data-preserving. Local user data lives under `data/`, including the SQLite database and backups, so any schema/data work must be conservative and backup-aware.

## Tech stack

- Package manager: `pnpm@10.12.1`
- Node requirement: Node 20.x
- Workspace shape: pnpm monorepo
- Web app: React 18 + Vite + TypeScript, served on `http://127.0.0.1:5173/`
- API: Fastify + TypeScript + SQLite/better-sqlite3 + Drizzle, served on `http://127.0.0.1:5174/`
- Shared package: zod schemas and shared types in `packages/shared`
- Desktop shell: Tauri experiment in `apps/desktop`
- Docs site: VitePress in `docs-site`
- Tests: Vitest, Playwright, repo scripts

## Important directories

```text
apps/api/        Fastify API, SQLite, migrations, media import, ASR, AI revision services
apps/web/        React/Vite frontend and workbench UI
apps/desktop/    Tauri desktop experiment
packages/shared/ Shared schemas and types
docs/            audits, release docs, user guides, URL import notes
docs-site/       VitePress documentation site
data/            local SQLite DB, backups, uploaded/project data
scripts/         verification, backup, restore, release, smoke tools
```

## Read first

Start with these files before proposing changes:

1. `START_HERE.md`
2. `README.md`
3. `KNOWN_ISSUES.md`
4. `FOLLOWUP_PROPOSALS.md`
5. `PRODUCT_SIMULATION_AUDIT_2026-06-01.md`
6. `docs/release-hardening-summary-2026-06-09.md`
7. `docs/USER_GUIDE_LLM_PROFILES.md`
8. `docs/URL_IMPORT.md`

If Chinese text appears garbled in PowerShell, reread files with explicit UTF-8 handling before judging the content.

## Current collaboration plan

Claude Code desktop should be used as the "deep review / strongest brain" partner:

- Read the repo and reason about architecture, UX, risks, and optimization opportunities.
- Produce concrete findings with file paths, impacted behavior, and suggested fixes.
- Prefer high-signal improvements over broad redesign.
- Avoid changing files until the user or Codex confirms the specific target.

Codex should be used as the execution partner:

- Apply the selected fixes.
- Preserve local data.
- Run repo-native verification.
- Produce the final handoff and evidence.

Avoid letting two agents edit the same files at the same time.

## Development commands

Install:

```bash
pnpm install
```

Run local app:

```bash
nvm use 20.18.1
pnpm dev
```

Open:

```text
Web: http://127.0.0.1:5173/
API health: http://127.0.0.1:5174/api/health
```

Daily verification:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
pnpm verify
```

Security/hardening verification:

```bash
pnpm verify
pnpm audit --audit-level moderate
```

Data safety tools:

```bash
pnpm backup
pnpm restore
pnpm check-integrity
```

## Guardrails for changes

- Do not delete or rewrite `data/app.db` or `data/backups`.
- Before schema or migration work, inspect `apps/api/src/db/client.ts` and `apps/api/drizzle/`.
- Preserve compatibility with old settings when touching `llm_profiles` or AI-provider settings.
- The Codex/OpenAI OAuth provider path is special: it reads `%USERPROFILE%\.codex\auth.json` and should not require storing an OpenAI API key.
- For the Codex OAuth request path, do not blindly copy public Responses API parameters. Prior validated behavior required top-level `instructions`, `store: false`, `stream: true`, and omitted unsupported options such as `temperature`.
- URL import and upload validation have had security hardening. Do not loosen SSRF, localhost/private-IP, metadata-domain, or unsafe-generic-URL protections.
- For workbench wording, keep user-facing action labels practical and operator-oriented, such as "确认入库 / 替换当前 / 全部替换 / 忽略".
- If generating images for this project, prefer GPT-Image-2.0.

## Paste this into Claude Code desktop

```text
你现在协助优化这个本地项目：

C:\Users\Admin\Documents\New project 6

项目名：local-stt-workbench。它是一个本地优先的音视频转写、校对、热词/词典管理、AI整理和笔记导出工作台。技术栈是 pnpm monorepo：apps/web 是 React + Vite 前端，apps/api 是 Fastify + SQLite/Drizzle 后端，packages/shared 放共享 zod schema/types，docs 和 docs-site 放审计与文档，data 目录保存本地数据库和用户数据。

请先只读项目，不要改文件。请按这个顺序阅读：
1. START_HERE.md
2. README.md
3. KNOWN_ISSUES.md
4. FOLLOWUP_PROPOSALS.md
5. PRODUCT_SIMULATION_AUDIT_2026-06-01.md
6. docs/release-hardening-summary-2026-06-09.md
7. docs/USER_GUIDE_LLM_PROFILES.md
8. docs/URL_IMPORT.md

然后请输出：
1. 你对项目定位和核心数据流的理解。
2. 你认为最值得优化的 5 个点，按重要性排序。
3. 每个点要标明：问题、影响、涉及文件、建议修法、验证命令。
4. 特别注意 bug、安全、性能、边界情况、用户体验，不要泛泛表扬。
5. 不要动 data/app.db、data/backups，不要做破坏性 git 操作。
6. 如果涉及 AI provider / llm_profiles / Codex OAuth，请先追踪真实代码路径，不要直接套公开 API 经验。
7. 如果涉及 URL import，请重点检查 SSRF 和 unsafe URL 防护不能倒退。

我会把你的审计结论交给 Codex 执行落地和跑验证，所以请把建议写得能直接转成开发任务。
```

## Optional direct-action prompt

Use this only after the read-only review is accepted:

```text
请只实现第 X 个优化点。保持改动最小，先说明会改哪些文件，然后再动手。完成后运行相关最小验证，并说明还需要 Codex 继续跑哪些完整验证。
```
