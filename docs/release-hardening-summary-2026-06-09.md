# Release Hardening Summary - 2026-06-09

本文件汇总 2026-06-09 这一轮围绕 Windows 桌面软件交付、内部测试包、发布门禁和本地网页调试链路做过的改动。

## Current Product Shape

- 最终交付目标是 Windows 桌面软件，不是让普通用户打开网页。
- 桌面软件结构是 Tauri 桌面壳 + Web UI + 本地 API + Windows 安装包。
- 开发调试地址：
  - Web: `http://127.0.0.1:5173`
  - API: `http://127.0.0.1:5174`
- 普通用户最终应使用安装包：`听课记_1.0.2_x64-setup.exe`。

## Release Decision

- Internal controlled testing: allowed.
- Public release / broad ordinary-user distribution: No-Go.
- Remaining hard blocker: the Windows installer is not Authenticode signed.

The public release artifact command must keep failing while the installer is unsigned. Do not bypass this gate.

## Main Changes

### Release Artifact Guard

- Hardened `scripts/prepare-release-artifacts.ts`.
- Public artifact preparation now refuses:
  - unsigned installers;
  - stale old-version installer files in the Tauri bundle directory;
  - incomplete release support files.
- Unsigned packages are allowed only through the explicit internal-draft path.
- Unsigned internal drafts include `UNSIGNED_DRAFT_DO_NOT_PUBLISH.txt`.

### Internal Draft Package Verification

- Generated internal draft packages now include:
  - `INTERNAL_TESTER_README.md`;
  - `VERIFY_RELEASE_PACKAGE.ps1`;
  - `RELEASE_ARTIFACTS.md`;
  - `release-artifacts.json`;
  - runtime metadata;
  - release checklist/signing/runtime notice documents.
- The package verifier checks:
  - required files exist;
  - file sizes match;
  - SHA-256 hashes match;
  - no unexpected installer-like files are mixed in;
  - installer Authenticode signature state matches the package type.
- Chinese installer filenames are encoded as UTF-8 Base64 in the generated PowerShell verifier to avoid old Windows PowerShell mojibake/path failures.

### Automated Draft Gate

- Added `scripts/check-release-draft-artifacts.ts`.
- Added command:

```powershell
pnpm check:release-draft-artifacts
```

- Added `release-draft-artifacts` as a `scripts/quality-gate.ts` step.
- The new gate:
  - generates an unsigned internal draft package into a dedicated output directory;
  - runs the generated package-local verifier;
  - validates `release-artifacts.json`;
  - writes `RELEASE_DRAFT_ARTIFACTS.md` and `release-draft-artifacts.json`.

### Upgrade Smoke Isolation

- Previous-version installers are kept outside the dirty Tauri bundle directory under `artifacts/upgrade-fixtures/`.
- Upgrade smoke testing protects the real desktop AppData directory.
- The upgrade path verifies a `1.0.1 -> 1.0.2` install/upgrade flow and checks that sentinel data survives.

### Documentation

- Added/updated release docs:
  - `docs/release-readiness-checklist.md`;
  - `docs/release-signing-windows.md`;
  - `docs/THIRD_PARTY_RUNTIME_NOTICES.md`;
  - this summary file.
- The readiness checklist now requires:
  - runtime compliance;
  - Windows signing;
  - distribution check;
  - installer smoke;
  - upgrade smoke;
  - public release artifacts;
  - internal draft artifact verification before internal testing.

## Verification Performed

The latest combined gate passed:

```powershell
pnpm exec tsx scripts/quality-gate.ts --steps=typecheck,lint,test,build,e2e,release-draft-artifacts --out-dir=artifacts/pm-audit/quality-gate-stage32-code-and-release-draft-2026-06-09
```

Passed steps:

- `typecheck`
- `lint`
- `test`
- `build`
- `e2e`
- `release-draft-artifacts`

Whitespace check:

```powershell
git diff --check
```

Result: passed. Git printed normal Windows LF-to-CRLF warnings only.

Public release artifact gate:

```powershell
pnpm exec tsx scripts/quality-gate.ts --steps=release-artifacts --out-dir=artifacts/pm-audit/quality-gate-stage32-public-release-artifacts-unsigned-should-fail-2026-06-09
```

Result: failed as expected because `听课记_1.0.2_x64-setup.exe` is not signed.

## Local Web Debugging

When the web page did not open, both ports were initially down:

- `5173`: not listening;
- `5174`: not listening.

Started development services with:

```powershell
pnpm dev
```

Then verified:

- `http://127.0.0.1:5173` returned HTTP 200;
- `http://127.0.0.1:5174/api/health` returned HTTP 200.

## Next Required Step

To move from internal testing to public release:

1. Acquire/configure a trusted Windows code-signing certificate.
2. Sign `听课记_1.0.2_x64-setup.exe`.
3. Rerun:

```powershell
pnpm quality:gate:release
pnpm release:artifacts
```

4. Publish only after the public release artifact gate passes.
