# Contributing

## Setup

```bash
git clone <repo-url>
cd <repo-directory>
nvm use 20.18.1
pnpm install
pnpm dev
```

The web app runs on http://127.0.0.1:5173 and the API runs on http://127.0.0.1:5174.

## Local Checks

Run these before opening a pull request:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Issues

When filing an issue, include:

- What you were trying to do.
- Exact steps to reproduce.
- Expected result.
- Actual result.
- Relevant logs or screenshots.
- OS, Node version, pnpm version, and FFmpeg version.

## Pull Requests

- Keep PRs focused on one behavior or phase.
- Include tests for new services, routes, or user-facing flows.
- Do not commit secrets, local databases, generated media, or `.codex-run/` logs.
- Do not change dependency major versions unless the PR is explicitly about dependency maintenance.
- Update docs when behavior, setup, or UI changes.

## Commit Messages

Use concise Conventional Commits:

```text
feat: add URL import
fix: handle duplicate dictionary entries
docs: update setup guide
test: cover prompt template routes
```
