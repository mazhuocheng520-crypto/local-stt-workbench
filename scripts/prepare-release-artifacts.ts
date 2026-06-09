import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type CopyEntry = {
  label: string;
  source: string;
  target: string;
  sizeBytes: number;
  sha256: string;
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageJsonPath = join(rootDir, "package.json");
const bundleDir = join(rootDir, "apps", "desktop", "src-tauri", "target", "release", "bundle");
const noticesPath = join(rootDir, "docs", "THIRD_PARTY_RUNTIME_NOTICES.md");
const checklistPath = join(rootDir, "docs", "release-readiness-checklist.md");
const signingDocPath = join(rootDir, "docs", "release-signing-windows.md");
const runtimeMetadataPaths = [
  join(rootDir, ".codex-run", "tools", "ffmpeg.exe.sha256.json"),
  join(rootDir, ".codex-run", "tools", "ffprobe.exe.sha256.json"),
  join(rootDir, ".codex-run", "tools", "yt-dlp.exe.sha256.json"),
  join(rootDir, ".codex-run", "tools", "ffmpeg-lgpl-manifest.json"),
];
const installerExtensions = new Set([".msi", ".exe", ".msix", ".appx", ".dmg", ".deb", ".rpm", ".appimage"]);

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8")) as { version?: unknown };
  const version = typeof packageJson.version === "string" ? packageJson.version : null;
  if (!version) {
    throw new Error(`Unable to read package version from ${packageJsonPath}`);
  }

  const allowUnsigned = process.argv.includes("--allow-unsigned") || process.env.RELEASE_ARTIFACTS_ALLOW_UNSIGNED === "true";
  const outDir = resolve(readArg("--out-dir") ?? process.env.RELEASE_ARTIFACTS_OUT_DIR ?? join(rootDir, "artifacts", "release", version));
  const force = process.argv.includes("--force");

  if (existsSync(outDir) && !force) {
    throw new Error(`Release artifact directory already exists: ${outDir}. Pass --force to add/update files explicitly.`);
  }

  const installers = await listFiles(bundleDir);
  const installerFiles = installers.filter((file) => installerExtensions.has(extname(file).toLowerCase()));
  const currentInstallers = installerFiles.filter((file) => basename(file).includes(version));
  const staleInstallerFiles = installerFiles.filter((file) => !basename(file).includes(version));
  if (currentInstallers.length !== 1) {
    throw new Error(`Expected exactly one current-version installer for ${version}; found ${currentInstallers.length}: ${currentInstallers.join(", ")}`);
  }
  if (staleInstallerFiles.length > 0) {
    throw new Error(`Refusing to prepare release artifacts while stale installers remain in ${bundleDir}: ${staleInstallerFiles.join(", ")}`);
  }

  const installer = currentInstallers[0];
  const signature = readAuthenticodeSignature(installer);
  if (signature.status !== "Valid" && !allowUnsigned) {
    throw new Error(`Refusing to prepare public release artifacts from unsigned installer: ${installer}; status=${signature.status}`);
  }

  const requiredFiles = [noticesPath, checklistPath, signingDocPath, ...runtimeMetadataPaths];
  for (const file of requiredFiles) {
    if (!existsSync(file)) {
      throw new Error(`Required release support file is missing: ${file}`);
    }
  }

  await mkdir(outDir, { recursive: true });
  const copied: CopyEntry[] = [];
  copied.push(await copyWithHash("installer", installer, join(outDir, basename(installer))));
  copied.push(await copyWithHash("third-party-runtime-notices", noticesPath, join(outDir, "THIRD_PARTY_RUNTIME_NOTICES.md")));
  copied.push(await copyWithHash("release-readiness-checklist", checklistPath, join(outDir, "release-readiness-checklist.md")));
  copied.push(await copyWithHash("release-signing-windows", signingDocPath, join(outDir, "release-signing-windows.md")));

  const metadataDir = join(outDir, "runtime-metadata");
  await mkdir(metadataDir, { recursive: true });
  for (const file of runtimeMetadataPaths) {
    copied.push(await copyWithHash(`runtime-metadata:${basename(file)}`, file, join(metadataDir, basename(file))));
  }
  if (allowUnsigned && signature.status !== "Valid") {
    copied.push(
      await writeGeneratedFileWithHash(
        "unsigned-draft-marker",
        join(outDir, "UNSIGNED_DRAFT_DO_NOT_PUBLISH.txt"),
        [
          "This directory is an unsigned internal draft only.",
          "Do not publish it as a public release.",
          `Generated: ${new Date().toISOString()}`,
          `Installer signature status: ${signature.status}`,
          "",
        ].join("\n")
      )
    );
  }
  copied.push(
    await writeGeneratedFileWithHash(
      "internal-tester-readme",
      join(outDir, "INTERNAL_TESTER_README.md"),
      renderInternalTesterReadme({
        version,
        installerName: basename(installer),
        publishReady: signature.status === "Valid",
        signatureStatus: signature.status,
        releaseDecision:
          signature.status === "Valid"
            ? "Release artifact directory is ready for final human review."
            : "Unsigned draft artifacts only. Do not publish this directory as a public release.",
      })
    )
  );
  copied.push(
    await writeGeneratedFileWithHash(
      "package-verifier",
      join(outDir, "VERIFY_RELEASE_PACKAGE.ps1"),
      renderPackageVerifier({
        copied,
        outDir,
        installerName: basename(installer),
        expectedSignatureStatus: signature.status,
        publishReady: signature.status === "Valid",
      })
    )
  );

  const summary = {
    ok: signature.status === "Valid" || allowUnsigned,
    publishReady: signature.status === "Valid",
    generatedAt: new Date().toISOString(),
    rootDir,
    version,
    outDir,
    allowUnsigned,
    installer,
    installerFiles,
    staleInstallerFiles,
    signature,
    copied,
    releaseDecision:
      signature.status === "Valid"
        ? "Release artifact directory is ready for final human review."
        : "Unsigned draft artifacts only. Do not publish this directory as a public release.",
  };

  await writeFile(join(outDir, "release-artifacts.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  await writeFile(join(outDir, "RELEASE_ARTIFACTS.md"), renderMarkdown(summary), "utf8");
  console.log(JSON.stringify(summary, null, 2));

}

async function copyWithHash(label: string, source: string, target: string): Promise<CopyEntry> {
  await mkdir(dirname(target), { recursive: true });
  await copyFile(source, target);
  const info = await stat(target);
  return {
    label,
    source,
    target,
    sizeBytes: info.size,
    sha256: await fileSha256(target),
  };
}

async function writeGeneratedFileWithHash(label: string, target: string, content: string): Promise<CopyEntry> {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
  const info = await stat(target);
  return {
    label,
    source: "generated",
    target,
    sizeBytes: info.size,
    sha256: await fileSha256(target),
  };
}

function renderInternalTesterReadme(input: { version: string; installerName: string; publishReady: boolean; signatureStatus: string; releaseDecision: string }) {
  return `# Internal Tester Readme

Version: ${input.version}
Installer: ${input.installerName}
Publish ready: ${input.publishReady ? "yes" : "no"}
Installer signature status: ${input.signatureStatus}

## Before Installing

1. This package is for controlled internal validation only.
2. Run \`VERIFY_RELEASE_PACKAGE.ps1\` before installing.
3. If \`UNSIGNED_DRAFT_DO_NOT_PUBLISH.txt\` is present, do not share this package as a public release.
4. Keep \`RELEASE_ARTIFACTS.md\`, \`release-artifacts.json\`, and the \`runtime-metadata\` folder with the installer.

## Verification Command

\`\`\`powershell
powershell.exe -ExecutionPolicy Bypass -File .\\VERIFY_RELEASE_PACKAGE.ps1
\`\`\`

## Release Decision

${input.releaseDecision}
`;
}

function renderPackageVerifier(input: {
  copied: CopyEntry[];
  outDir: string;
  installerName: string;
  expectedSignatureStatus: string;
  publishReady: boolean;
}) {
  const expected = input.copied.map((entry) => ({
    label: entry.label,
    pathUtf8Base64: Buffer.from(relative(input.outDir, entry.target).replace(/\\/g, "/"), "utf8").toString("base64"),
    sizeBytes: entry.sizeBytes,
    sha256: entry.sha256,
  }));
  const expectedJson = JSON.stringify(expected, null, 2);
  const installerNameBase64 = Buffer.from(input.installerName, "utf8").toString("base64");
  return `$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Decode-Utf8Base64([string]$Value) {
  return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($Value))
}

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Expected = @'
${expectedJson}
'@ | ConvertFrom-Json
$InstallerName = Decode-Utf8Base64 ${quotePowerShellString(installerNameBase64)}

$Failures = New-Object System.Collections.Generic.List[string]

foreach ($ManifestFile in @("RELEASE_ARTIFACTS.md", "release-artifacts.json")) {
  $ManifestPath = Join-Path $Root $ManifestFile
  if (-not (Test-Path -LiteralPath $ManifestPath -PathType Leaf)) {
    $Failures.Add("Missing manifest file: $ManifestFile")
  }
}

foreach ($Item in $Expected) {
  $RelativePath = Decode-Utf8Base64 $Item.pathUtf8Base64
  $Path = Join-Path $Root ($RelativePath -replace '/', [System.IO.Path]::DirectorySeparatorChar)
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    $Failures.Add("Missing file: $RelativePath")
    continue
  }

  $Info = Get-Item -LiteralPath $Path
  if ($Info.Length -ne [int64]$Item.sizeBytes) {
    $Failures.Add("Size mismatch: $RelativePath expected=$($Item.sizeBytes) actual=$($Info.Length)")
  }

  $Hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
  if ($Hash -ne [string]$Item.sha256) {
    $Failures.Add("SHA256 mismatch: $RelativePath expected=$($Item.sha256) actual=$Hash")
  }
}

$InstallerFiles = Get-ChildItem -LiteralPath $Root -Recurse -File |
  Where-Object { @(".msi", ".exe", ".msix", ".appx", ".dmg", ".deb", ".rpm", ".appimage") -contains $_.Extension.ToLowerInvariant() }
$UnexpectedInstallers = @($InstallerFiles | Where-Object { $_.Name -ne $InstallerName })
if ($UnexpectedInstallers.Count -gt 0) {
  $Failures.Add("Unexpected installer-like files: " + (($UnexpectedInstallers | ForEach-Object { $_.FullName }) -join "; "))
}

$Installer = Join-Path $Root $InstallerName
if (Test-Path -LiteralPath $Installer -PathType Leaf) {
  $Signature = Get-AuthenticodeSignature -LiteralPath $Installer
  $SignatureStatus = [string]$Signature.Status
  if (${input.publishReady ? "$true" : "$false"} -and $SignatureStatus -ne "Valid") {
    $Failures.Add("Installer signature is not valid: $SignatureStatus")
  }
  if (-not ${input.publishReady ? "$true" : "$false"} -and $SignatureStatus -ne ${quotePowerShellString(input.expectedSignatureStatus)}) {
    $Failures.Add("Installer signature status changed: expected=${input.expectedSignatureStatus} actual=$SignatureStatus")
  }
}

if ($Failures.Count -gt 0) {
  Write-Host "Release package verification failed:" -ForegroundColor Red
  foreach ($Failure in $Failures) {
    Write-Host " - $Failure" -ForegroundColor Red
  }
  exit 1
}

Write-Host "Release package verification passed." -ForegroundColor Green
Write-Host "Installer: $InstallerName"
Write-Host "Expected signature status: ${input.expectedSignatureStatus}"
Write-Host "Publish ready: ${input.publishReady ? "yes" : "no"}"
`;
}

async function listFiles(path: string): Promise<string[]> {
  const info = await stat(path).catch(() => null);
  if (!info?.isDirectory()) {
    return [];
  }

  const entries = await readdir(path, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(path, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function readAuthenticodeSignature(path: string) {
  if (process.platform !== "win32" || extname(path).toLowerCase() !== ".exe") {
    return { status: "Unsupported", statusMessage: "Authenticode check is only implemented for Windows executable artifacts.", subject: null };
  }

  const command = [
    "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;",
    `$s=Get-AuthenticodeSignature -LiteralPath ${quotePowerShellString(path)};`,
    "$subject=$null;",
    "if ($s.SignerCertificate) { $subject=$s.SignerCertificate.Subject };",
    "[pscustomobject]@{Status=[string]$s.Status; StatusMessage=$s.StatusMessage; Subject=$subject} | ConvertTo-Json -Compress",
  ].join(" ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { encoding: "utf8", windowsHide: true });
  if (result.status !== 0 || !result.stdout.trim()) {
    return { status: "Unknown", statusMessage: result.stderr.trim() || "Unable to read Authenticode signature", subject: null };
  }

  try {
    const raw = JSON.parse(result.stdout) as Record<string, unknown>;
    return {
      status: String(raw.Status ?? raw.status ?? "Unknown"),
      statusMessage: String(raw.StatusMessage ?? raw.statusMessage ?? ""),
      subject: raw.Subject ?? raw.subject ?? null,
    };
  } catch {
    return { status: "Unknown", statusMessage: result.stdout.trim(), subject: null };
  }
}

async function fileSha256(path: string) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

function quotePowerShellString(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

function readArg(name: string) {
  const prefix = `${name}=`;
  return process.argv.slice(2).find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function renderMarkdown(summary: {
  ok: boolean;
  publishReady?: boolean;
  generatedAt: string;
  rootDir: string;
  version: string;
  outDir: string;
  allowUnsigned: boolean;
  installer: string;
  installerFiles: string[];
  staleInstallerFiles: string[];
  signature: { status: string; statusMessage: string; subject: unknown };
  copied: CopyEntry[];
  releaseDecision: string;
}) {
  const rows = summary.copied
    .map((entry) => `| ${entry.label} | \`${entry.target}\` | ${entry.sizeBytes} | \`${entry.sha256}\` |`)
    .join("\n");
  return `# Release Artifacts

Generated: ${summary.generatedAt}
Result: ${summary.publishReady ? "PASS" : summary.allowUnsigned ? "DRAFT" : "FAIL"}
Root: \`${summary.rootDir}\`
Version: ${summary.version}
Output: \`${summary.outDir}\`
Allow unsigned: ${summary.allowUnsigned ? "yes" : "no"}

## Installer

- source: \`${summary.installer}\`
- signature: \`${JSON.stringify(summary.signature)}\`
- bundle installer files: ${summary.installerFiles.length}
- stale installer files: ${summary.staleInstallerFiles.length}

## Files

| Label | Target | Size bytes | SHA-256 |
| --- | --- | ---: | --- |
${rows}

## Release Decision

${summary.releaseDecision}
`;
}
