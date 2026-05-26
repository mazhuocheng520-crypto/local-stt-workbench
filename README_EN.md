# Local STT Workbench

[中文](README.md) | [English](README_EN.md)

DEMO GIF: pending. Recording notes are in [`docs/SCREENSHOTS_TODO.md`](docs/SCREENSHOTS_TODO.md).

Local STT Workbench is a single-machine audio and video transcription tool. You can create projects, upload recordings or import supported media URLs, convert media to MP3, transcribe with Volcengine Doubao ASR, review the result while listening, and export Markdown, TXT, SRT, or VTT files.

## Requirements

- Node.js 20.x.
- pnpm 10.x.
- FFmpeg and ffprobe available in PATH.
- A Volcengine account with Doubao ASR and TOS object storage enabled.

## Install

```bash
git clone <your-repo-url>
cd <project-directory>
pnpm install
pnpm dev
```

Open:

- Web: http://127.0.0.1:5173
- API: http://127.0.0.1:5174

If Node is not 20.x:

```bash
nvm use 20.18.1
pnpm dev
```

## First Setup

1. Open the app settings page.
2. Fill in Doubao ASR credentials.
3. Fill in TOS bucket, region, endpoint, access key, and secret key.
4. Test ASR and TOS.
5. Save settings and refresh the page.

## Main Flow

1. Create a project.
2. Upload an audio/video file, or import one supported URL.
3. Wait for MP3 conversion.
4. Start transcription.
5. Review the transcript in the workbench.
6. Use personal memory, dictionaries, project terms, and prompt templates to improve AI cleanup.
7. Export Markdown, TXT, SRT, or VTT.

## Features

- Project workspace with recent transcripts and memory center.
- Common dictionaries and professional dictionaries.
- Project-level professional dictionary associations.
- Personal memory with three practical sections.
- Workbench with audio player, waveform, chapters, summary, original transcript, AI cleaned article, and pending confirmations.
- Reference materials with extracted text, AI summary, and recommended keywords.
- Custom AI cleanup prompt templates.
- URL import through yt-dlp for Douyin, Bilibili, Xiaoyuzhou, Ximalaya, Zhihu video, and YouTube.

## Verify

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm verify` runs the same core checks in sequence.

## Known Limits

- This is a local single-user app, not a team SaaS product.
- Standard transcription follows the 5-hour and 512MB limit.
- Fast transcription is limited to MP3 files under 90 minutes and 80MB.
- TOS is used as temporary storage for standard transcription.
- URL imports may fail when a platform requires login, cookies, or blocks automated downloads.

## License

MIT. See [`LICENSE`](LICENSE).
