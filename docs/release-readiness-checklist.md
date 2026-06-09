# Release Readiness Checklist

This checklist is the minimum gate for distributing the Windows desktop installer to ordinary users.

## Go / No-Go

Release is **No-Go** if any blocker appears in:

- `pnpm quality:gate:release`
- `pnpm check:runtime-compliance`
- `pnpm check:windows-signing`
- `pnpm check:distribution`
- `pnpm check:installer-smoke`
- `pnpm check:upgrade-smoke`
- `pnpm release:artifacts`

Warnings are still release-manager work items. They do not automatically block, but they must be reviewed before a broad public release.

`pnpm quality:gate:release` runs `distribution-check` in strict stale-artifact mode. If old installer versions are still present in the Tauri bundle directory, the release gate blocks until they are removed or the bundle directory is rebuilt cleanly.

## Required Evidence

Before publishing a Windows installer, keep these artifacts under `artifacts/pm-audit/`:

- `QUALITY_GATE.md`
- `runtime-compliance/RUNTIME_COMPLIANCE.md`
- `windows-signing/WINDOWS_SIGNING.md`
- `distribution-check/DISTRIBUTION_CHECK.md`
- `installer-smoke/INSTALLER_SMOKE.md`
- `upgrade-smoke/UPGRADE_SMOKE.md`
- `release-artifacts/RELEASE_ARTIFACTS.md`

The public release folder must be produced by `pnpm release:artifacts` after the installer is signed. That command refuses unsigned installers by default, refuses stale installer artifacts in the Tauri bundle directory, and copies only the current-version installer plus runtime notices and checksum metadata.

## Current Hard Blocks

As of the latest local audit, the installer must not be treated as broadly releasable until:

- The Windows installer is signed with a trusted code-signing certificate.
- `pnpm check:windows-signing` passes.
- `pnpm check:distribution` no longer reports `installer-not-signed`.

The current local runtime payload uses the BtbN LGPL FFmpeg build prepared by `pnpm fetch:ffmpeg`; `pnpm check:runtime-compliance` now passes. Keep the third-party runtime notices and source/build information with the release package or download page.

## Release Commands

```bash
pnpm fetch:ffmpeg
pnpm fetch:yt-dlp
pnpm build:desktop-api-payload
pnpm --filter @local-stt/desktop build
pnpm quality:gate:release
pnpm release:artifacts
```

For upgrade validation, keep a trusted previous-version installer outside the dirty bundle directory. `pnpm check:upgrade-smoke` searches `artifacts/upgrade-fixtures/` first for previous-version setup installers, or you can pass the fixture explicitly:

```bash
pnpm check:upgrade-smoke -- --from-installer=artifacts/upgrade-fixtures/听课记_1.0.1_x64-setup.exe
```

For a focused release-blocker check after a desktop build:

```bash
pnpm exec tsx scripts/quality-gate.ts --steps=runtime-compliance,windows-signing,distribution-check,installer-smoke --out-dir=artifacts/pm-audit/quality-gate-release-blockers
```

For an internal unsigned draft package only:

```bash
pnpm exec tsx scripts/prepare-release-artifacts.ts --allow-unsigned --out-dir=artifacts/release-drafts/1.0.2-unsigned
```

Do not publish an unsigned draft directory. Unsigned drafts must include `UNSIGNED_DRAFT_DO_NOT_PUBLISH.txt`, `INTERNAL_TESTER_README.md`, and `VERIFY_RELEASE_PACKAGE.ps1` as deliberate release-manager warnings and tester checks.

Before any internal tester installs a draft package, run:

```bash
pnpm check:release-draft-artifacts
```

For a copied package folder, run the package-local verifier:

```powershell
powershell.exe -ExecutionPolicy Bypass -File .\VERIFY_RELEASE_PACKAGE.ps1
```
