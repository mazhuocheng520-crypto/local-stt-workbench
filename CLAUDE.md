# CLAUDE.md

Project-level instructions for Claude Code in `local-stt-workbench`.

## Project Shape

- This is a local-first audio/video transcription, proofreading, hotword, AI cleanup, export, and Obsidian-sync workbench.
- The repo is a pnpm monorepo: `apps/api`, `apps/web`, `apps/desktop`, `packages/shared`, `docs`, `docs-site`, `scripts`, and `data`.
- Use Node 20.x and pnpm 10.x. Do not switch package managers.
- Main local URLs are `http://127.0.0.1:5173/` for web and `http://127.0.0.1:5174/api/health` for API health.

## Read First

Before proposing non-trivial changes, skim the relevant current docs instead of guessing from memory:

- `START_HERE.md`
- `README.md`
- `KNOWN_ISSUES.md`
- `FOLLOWUP_PROPOSALS.md`
- `docs/release-hardening-summary-2026-06-09.md`
- `docs/USER_GUIDE_LLM_PROFILES.md`
- `docs/URL_IMPORT.md`

If Chinese text looks garbled in PowerShell, reread with explicit UTF-8 before judging or rewriting it.

## Behavior Rules

- Think before coding. State assumptions, ambiguity, and tradeoffs before making non-trivial edits.
- Ask when the user's request is ambiguous enough that a wrong assumption could damage data, security, UX, or scope.
- Keep changes surgical. Every changed line should trace to the user request.
- Do not refactor, reformat, rename, or "improve" adjacent code unless the task requires it.
- Prefer the smallest working implementation over generic frameworks, speculative flexibility, or one-use abstractions.
- If you find unrelated issues, report them separately instead of fixing them opportunistically.
- For review/audit requests, lead with concrete bugs, risks, missing tests, and file references.

## Data Safety

- Do not delete, overwrite, or reset `data/app.db`, `data/app.db-wal`, `data/app.db-shm`, or `data/backups`.
- Before schema, migration, restore, backup, or data-dir work, inspect the current DB code and migration state first.
- Prefer temp `DATA_DIR` or isolated test databases for smoke checks.
- If the UI looks empty after backend changes, inspect API logs, `/api/health`, `/api/metrics`, and migration state before assuming data loss.

## Security And Provider Boundaries

- Do not loosen URL import protections, SSRF checks, private/loopback IP blocking, metadata-host blocking, unsafe generic URL handling, or upload validation.
- Unknown URL import should stay rejected unless an explicit allow-generic setting is intentionally enabled.
- When touching `llm_profiles`, AI providers, model selection, prompt contracts, or Codex/OpenAI OAuth, trace the real local code path first.
- Do not blindly copy public Responses API examples into the Codex OAuth path.
- For Codex OAuth, preserve the established special handling unless live verification proves it changed.
- Do not log secrets or expose API keys in settings responses, tests, screenshots, or docs.

## Verification

- Define success criteria before editing multi-step tasks.
- Use the narrowest meaningful verification for small changes.
- Common commands:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test`
  - `pnpm build`
  - `pnpm verify`
  - `pnpm audit --audit-level moderate`
  - `pnpm smoke:api`
- For release or broad hardening work, prefer `pnpm verify:full` when time and environment allow.
- If a verification command cannot be run, say exactly why and what risk remains.

## Frontend And UX

- Match the existing React/Vite UI patterns in `apps/web`.
- Keep operational screens dense, practical, and workflow-oriented; do not turn app surfaces into marketing pages.
- Do not add visible instructional prose where normal controls, labels, tooltips, states, or validation messages would be better.
- For mobile or compact surfaces, verify that text does not overlap or overflow controls.

## Collaboration

- For Claude-as-reviewer workflows, start read-only and return prioritized findings before editing.
- Do not let multiple agents edit the same files at the same time.
- If the user asks Codex to execute Claude's plan, keep the implementation scoped to the accepted item and verify it.

## Media Generation

- If generating images for this project, prefer GPT-Image-2.0.
