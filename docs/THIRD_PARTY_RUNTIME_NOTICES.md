# Third-Party Runtime Notices

This project bundles third-party command-line runtime tools in the Windows desktop installer so ordinary users can import URLs and convert audio/video without installing developer dependencies.

This file is a release engineering notice, not legal advice. Public redistribution still needs a human license/compliance review.

## Bundled Tools

### FFmpeg / FFprobe

- Installed paths:
  - `desktop-api/bin/ffmpeg.exe`
  - `desktop-api/bin/ffprobe.exe`
- Source used by `pnpm fetch:ffmpeg`:
  - `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n7.1-latest-win64-lgpl-7.1.zip`
- Build observed in the current payload:
  - `ffmpeg version n7.1.4-9-gc06af95f12-20260608`
  - `ffprobe version n7.1.4-9-gc06af95f12-20260608`
- Current local SHA-256 records:
  - archive: `6c6b5c8782b9ec04b783455bef0365bd6fa9cf9b5722c66697c94f2508db72ef`
  - `ffmpeg.exe`: `29a9c007533ae4811d4b0a75f6e46696c9d96bc66af04f0c150722808d894647`
  - `ffprobe.exe`: `afb1b817d8f519ec029c124e8713433fbcd5f9f6d6a7a49457c37154ddf86d78`
- Local build flags observed from `ffmpeg -version` include:
  - `--enable-version3`
  - `--disable-libx264`
  - `--disable-libx265`
  - `--disable-libxvid`
- Local build flags observed from `ffmpeg -version` do not include:
  - `--enable-gpl`
  - `--enable-nonfree`

Release implication:

- Keep FFmpeg notices and corresponding source/build information with the release package or linked from the download page.
- `pnpm check:runtime-compliance` rejects GPL-enabled and nonfree FFmpeg builds.
- If the bundled FFmpeg source changes, re-run `pnpm fetch:ffmpeg`, `pnpm build:desktop-api-payload`, `pnpm --filter @local-stt/desktop build`, and `pnpm check:runtime-compliance`.

Official reference:

- `https://www.ffmpeg.org/legal.html`
- `https://github.com/BtbN/FFmpeg-Builds`

### yt-dlp

- Installed path: `desktop-api/bin/yt-dlp.exe`
- Current downloaded binary version: `2026.03.17`
- Current downloaded SHA-256: `3db811b366b2da47337d2fcfdfe5bbd9a258dad3f350c54974f005df115a1545`
- Download URL used by `pnpm fetch:yt-dlp`:
  - `https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe`

Release implication:

- The yt-dlp project source is under the Unlicense.
- The official README says release files can contain code from other projects, and PyInstaller-bundled executables include GPLv3+ licensed code.
- Keep this notice with release artifacts and review `THIRD_PARTY_LICENSES.txt` for the exact release file before public redistribution.

Official references:

- `https://github.com/yt-dlp/yt-dlp`
- `https://github.com/yt-dlp/yt-dlp/blob/master/README.md`
- `https://github.com/yt-dlp/yt-dlp/blob/master/LICENSE`

## Release Checklist

Before broad public distribution:

- Verify the exact `ffmpeg.exe`, `ffprobe.exe`, and `yt-dlp.exe` versions in the installer.
- Run `pnpm fetch:ffmpeg` before building so `.codex-run/tools/ffmpeg.exe.sha256.json` and `.codex-run/tools/ffprobe.exe.sha256.json` record the exact binaries.
- Run `pnpm fetch:yt-dlp` before building so `.codex-run/tools/yt-dlp.exe.sha256.json` records the exact binary checksum.
- Keep this notice in the release package or linked from the download page.
- Keep corresponding source/build information for the FFmpeg build you redistribute.
- Review yt-dlp release-file third-party licenses for the exact binary shipped.
- Run `pnpm check:runtime-compliance` and resolve all blocker findings.
- Re-run:

```bash
pnpm fetch:ffmpeg
pnpm fetch:yt-dlp
pnpm build:desktop-api-payload
pnpm --filter @local-stt/desktop build
pnpm quality:gate:release
```
