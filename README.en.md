# local-stt-workbench

[中文 README](README.md) · [Docs site](docs-site/index.md) · [Changelog](CHANGELOG.md)

![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)
![Node.js](https://img.shields.io/badge/Node.js-20.x-339933.svg)
![pnpm](https://img.shields.io/badge/pnpm-10.x-F69220.svg)
![Tests](https://img.shields.io/badge/tests-Vitest%20%2B%20Playwright-4f46e5.svg)

local-stt-workbench is a local-first workspace for audio/video transcription, proofreading, and note generation. It helps you create projects, upload recordings, convert media to MP3, run speech recognition, proofread transcript segments while listening, export notes, and sync Markdown to an Obsidian vault.

![Transcript workbench screenshot](docs/screenshots/workbench.png)

## Who It Is For

- Teachers, students, and interviewers who need accurate long-form transcripts.
- Creators who turn lectures, live streams, meetings, and interviews into notes.
- Local-first users who want project files and metadata stored on their own machine.
- Obsidian users who want Markdown exports in a local vault.

## Features

- Project management for courses, interviews, meetings, and reference material.
- Media upload and FFmpeg-based conversion to transcription-ready MP3.
- Standard and fast transcription paths for different file sizes.
- Transcript workbench with audio playback, segment editing, navigation buttons, highlights, and correction memory.
- AI note generation, self-check, summaries, key points, action items, and terminology.
- Memory center for global dictionaries, project dictionaries, and reference material.
- Export to Markdown, TXT, SRT, and VTT, plus optional Obsidian sync.
- Accessibility-focused UI: simple/standard/expert mode, large text, high-contrast text, trash recovery, and friendly error messages.
- Production-readiness basics: Vitest coverage, Playwright smoke tests, Docker, backup/restore scripts, and a VitePress docs site.

## Requirements

- Windows 11, macOS, or Linux.
- Node.js 20.x. The app checks the Node major version at startup.
- pnpm 10.x.
- FFmpeg and ffprobe available in PATH.
- For real transcription: a Volcengine account with Doubao ASR and TOS Object Storage enabled.
- For AI note generation: a configured LLM provider.

## Quick Start

```bash
git clone <your-repo-url>
cd <project-dir>
pnpm install
pnpm dev
```

Open:

- Web app: <http://127.0.0.1:5173>
- API health: <http://127.0.0.1:5174/api/health>

On Windows, if the Node version check fails:

```bash
nvm use 20.18.1
pnpm dev
```

## Configuration

On first launch, open Settings and fill the required groups first:

- Doubao Speech Recognition: App Key, Access Key, Resource ID.
- Volcengine TOS: Access Key, Secret Key, Bucket.
- AI service: provider and API key.

Use the "Test connection" buttons before creating real transcription jobs. Advanced fields can stay at their defaults unless you know you need them.

See [Configuration](docs-site/guide/configure.md) for details.

## Docker

```bash
docker compose up --build
```

Exposed ports:

- Web: <http://127.0.0.1:5173>
- API: <http://127.0.0.1:5174>

The local `./data` directory is mounted to `/app/data` inside the container.

## Common Commands

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm test:coverage
pnpm build
pnpm docs:build
pnpm docs:screenshots
pnpm e2e
pnpm smoke:api
pnpm verify
pnpm verify:full
```

`pnpm verify` is the everyday development check. Before release or handoff, run `pnpm verify:full`; it also covers docs build, browser smoke tests, temporary-database API health, and dependency audit. `pnpm smoke:api` uses a temporary `DATA_DIR` and does not read or write the repository's `data/app.db`.

Data tools:

```bash
pnpm backup
pnpm restore
pnpm check-integrity
pnpm migrate:data-dir
```

Desktop shell experiment:

```bash
pnpm --filter @local-stt/desktop tauri --version
cd apps/desktop/src-tauri && cargo check
```

## Repository Layout

```text
apps/
  api/       Fastify API, SQLite, transcription, export, and sync services
  web/       React + Vite frontend
  desktop/   Tauri desktop shell experiment
packages/
  shared/    Shared zod schemas and TypeScript types
docs-site/   VitePress documentation site
docs/        Audits, phase reports, and stability docs
scripts/     Backup, restore, integrity check, migration, and acceptance scripts
```

## Open Source Readiness

Current version: `1.0.0`.

The repository includes an MIT License, contributing guide, code of conduct, issue and pull request templates, Chinese and English README files, docs site, changelog, unit tests, coverage command, and Playwright smoke tests.

## Screenshots and Demo

The repository includes 3 tracked screenshots. Run `pnpm docs:screenshots` to regenerate them. Demo GIF recording steps are in [docs/SCREENSHOTS_TODO.md](docs/SCREENSHOTS_TODO.md).

![Settings screenshot](docs/screenshots/settings.png)

![Project detail screenshot](docs/screenshots/project-detail.png)

![Transcript workbench screenshot](docs/screenshots/workbench.png)

## Known Limitations

- This is a single-user local app. It does not include accounts, permissions, or real-time collaboration.
- The Tauri desktop app is a development shell only; Windows/macOS installers are not published.
- Image reference material is currently marked as not extracted for hotwords; OCR remains future work.

See [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## License

MIT. See [LICENSE](LICENSE).
