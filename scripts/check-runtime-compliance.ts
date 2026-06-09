import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Finding = {
  id: string;
  severity: "blocker" | "warning";
  message: string;
  evidence?: unknown;
};

type ToolCheck = {
  id: "ffmpeg" | "ffprobe" | "yt-dlp";
  path: string;
  exists: boolean;
  sizeBytes: number | null;
  version: string | null;
  sha256?: string | null;
  configuration?: string | null;
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const desktopApiPayloadDir = resolve(readArg("--payload-dir") ?? process.env.DESKTOP_API_PAYLOAD_DIR ?? join(rootDir, ".codex-run", "dap"));
const runtimeBinDir = join(desktopApiPayloadDir, "bin");
const manifestPath = join(desktopApiPayloadDir, "desktop-api-manifest.json");
const noticesPath = join(rootDir, "docs", "THIRD_PARTY_RUNTIME_NOTICES.md");
const ffmpegMetadataPath = resolve(
  readArg("--ffmpeg-metadata") ?? process.env.FFMPEG_METADATA_PATH ?? join(rootDir, ".codex-run", "tools", "ffmpeg.exe.sha256.json")
);
const ffprobeMetadataPath = resolve(
  readArg("--ffprobe-metadata") ?? process.env.FFPROBE_METADATA_PATH ?? join(rootDir, ".codex-run", "tools", "ffprobe.exe.sha256.json")
);
const ytdlpMetadataPath = resolve(
  readArg("--yt-dlp-metadata") ?? process.env.YT_DLP_METADATA_PATH ?? join(rootDir, ".codex-run", "tools", "yt-dlp.exe.sha256.json")
);
const outDir = readArg("--out-dir") ?? process.env.RUNTIME_COMPLIANCE_OUT_DIR ?? null;
const installerWarningBytes = readMegabytes("--max-installer-mb", "RUNTIME_COMPLIANCE_MAX_INSTALLER_MB", 150);
const payloadWarningBytes = readMegabytes("--max-payload-mb", "RUNTIME_COMPLIANCE_MAX_PAYLOAD_MB", 500);
const gplReviewed = readBool(process.env.RUNTIME_COMPLIANCE_GPL_REVIEWED);
const exe = process.platform === "win32" ? ".exe" : "";

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const findings: Finding[] = [];
  const tools = await inspectRuntimeTools(findings);
  const manifest = await readOptionalJson(manifestPath);
  const notices = await inspectNotices(findings);
  const runtimeMetadata = {
    ffmpeg: await inspectRuntimeChecksumMetadata(tools.ffmpeg, ffmpegMetadataPath, "ffmpeg", findings),
    ffprobe: await inspectRuntimeChecksumMetadata(tools.ffprobe, ffprobeMetadataPath, "ffprobe", findings),
    ytdlp: await inspectRuntimeChecksumMetadata(tools.ytdlp, ytdlpMetadataPath, "yt-dlp", findings),
  };
  const payloadSizeBytes = await directorySize(desktopApiPayloadDir);
  const installer = await inspectLatestInstaller();

  if (!manifest) {
    findings.push({
      id: "desktop-api-manifest-missing",
      severity: "blocker",
      message: "Desktop API payload manifest is missing; runtime provenance cannot be verified.",
      evidence: { manifestPath },
    });
  }

  if (payloadSizeBytes > payloadWarningBytes) {
    findings.push({
      id: "desktop-api-payload-large",
      severity: "warning",
      message: "Desktop API payload is large; ordinary-user downloads and updates should be reviewed.",
      evidence: { payloadSizeBytes, warningThresholdBytes: payloadWarningBytes, payloadDir: desktopApiPayloadDir },
    });
  }

  if (installer && installer.sizeBytes > installerWarningBytes) {
    findings.push({
      id: "installer-large",
      severity: "warning",
      message: "Windows installer is large; release notes and update strategy should set user expectations.",
      evidence: { installer, warningThresholdBytes: installerWarningBytes },
    });
  }

  const ffmpegConfig = tools.ffmpeg.configuration ?? "";
  if (ffmpegConfig.includes("--enable-nonfree")) {
    findings.push({
      id: "ffmpeg-nonfree-build-blocked",
      severity: "blocker",
      message: "Bundled FFmpeg was built with --enable-nonfree; do not redistribute this installer until the runtime is replaced or legally cleared.",
      evidence: { configuration: ffmpegConfig },
    });
  }

  if (ffmpegConfig.includes("--enable-gpl") && !gplReviewed) {
    findings.push({
      id: "ffmpeg-gpl-review-required",
      severity: "blocker",
      message:
        "Bundled FFmpeg was built with --enable-gpl. Set RUNTIME_COMPLIANCE_GPL_REVIEWED=true only after human redistribution/license review is complete.",
      evidence: { configuration: ffmpegConfig, noticesPath },
    });
  }

  for (const tool of Object.values(tools)) {
    if (tool.sizeBytes !== null && tool.sizeBytes > 100 * 1024 * 1024) {
      findings.push({
        id: `${tool.id}-binary-large`,
        severity: "warning",
        message: `${tool.id} binary is large; consider a smaller reviewed runtime build before broad distribution.`,
        evidence: { path: tool.path, sizeBytes: tool.sizeBytes },
      });
    }
  }

  const summary = {
    ok: findings.every((finding) => finding.severity !== "blocker"),
    generatedAt: new Date().toISOString(),
    rootDir,
    desktopApiPayloadDir,
    manifestPath,
    ffmpegMetadataPath,
    ffprobeMetadataPath,
    ytdlpMetadataPath,
    noticesPath,
    policy: {
      gplReviewed,
      installerWarningBytes,
      payloadWarningBytes,
    },
    payload: {
      sizeBytes: payloadSizeBytes,
      manifest,
      runtimeBinDir,
      tools,
    },
    installer,
    notices,
    runtimeMetadata,
    findings,
  };

  if (outDir) {
    const resolvedOutDir = resolve(outDir);
    await mkdir(resolvedOutDir, { recursive: true });
    await writeFile(join(resolvedOutDir, "runtime-compliance.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    await writeFile(join(resolvedOutDir, "RUNTIME_COMPLIANCE.md"), renderMarkdown(summary), "utf8");
  }

  console.log(JSON.stringify(summary, null, 2));
  if (!summary.ok) {
    process.exit(1);
  }
}

async function inspectRuntimeTools(findings: Finding[]) {
  const ffmpeg = await inspectTool("ffmpeg", join(runtimeBinDir, `ffmpeg${exe}`), ["-version"], { sha256: true, readConfiguration: true });
  const ffprobe = await inspectTool("ffprobe", join(runtimeBinDir, `ffprobe${exe}`), ["-version"], { sha256: true });
  const ytdlp = await inspectTool("yt-dlp", join(runtimeBinDir, `yt-dlp${exe}`), ["--version"], { sha256: true });

  for (const tool of [ffmpeg, ffprobe, ytdlp]) {
    if (!tool.exists) {
      findings.push({
        id: `${tool.id}-missing`,
        severity: "blocker",
        message: `Bundled runtime tool is missing: ${tool.id}.`,
        evidence: { path: tool.path },
      });
    } else if (!tool.version) {
      findings.push({
        id: `${tool.id}-version-unknown`,
        severity: "blocker",
        message: `Bundled runtime tool did not return a known version: ${tool.id}.`,
        evidence: { path: tool.path },
      });
    }
  }

  return { ffmpeg, ffprobe, ytdlp };
}

async function inspectTool(
  id: ToolCheck["id"],
  path: string,
  versionArgs: string[],
  options: { sha256?: boolean; readConfiguration?: boolean } = {}
): Promise<ToolCheck> {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) {
    return { id, path, exists: false, sizeBytes: null, version: null, sha256: null, configuration: null };
  }

  const versionResult = spawnSync(path, versionArgs, { encoding: "utf8", timeout: 15000, windowsHide: true });
  const versionOutput = `${versionResult.stdout ?? ""}\n${versionResult.stderr ?? ""}`;
  const version = versionResult.status === 0 ? firstNonEmptyLine(versionOutput) : null;
  const configuration = options.readConfiguration ? readFfmpegConfiguration(versionOutput) : null;
  const sha256 = options.sha256 ? await fileSha256(path) : null;

  return {
    id,
    path,
    exists: true,
    sizeBytes: info.size,
    version,
    sha256,
    configuration,
  };
}

async function inspectRuntimeChecksumMetadata(tool: ToolCheck, metadataPath: string, label: string, findings: Finding[]) {
  const metadata = await readOptionalJson(metadataPath);
  if (!metadata) {
    findings.push({
      id: `${tool.id}-checksum-metadata-missing`,
      severity: "blocker",
      message: `${label} checksum metadata is missing. Run the runtime fetch scripts before building and releasing.`,
      evidence: { metadataPath },
    });
    return null;
  }

  const expectedSha = typeof metadata.sha256 === "string" ? metadata.sha256.toLowerCase() : null;
  const expectedVersion = typeof metadata.version === "string" ? metadata.version : null;

  if (!expectedSha || !/^[a-f0-9]{64}$/.test(expectedSha)) {
    findings.push({
      id: `${tool.id}-checksum-invalid`,
      severity: "blocker",
      message: `${label} checksum metadata does not contain a valid SHA-256 value.`,
      evidence: { metadataPath, metadata },
    });
  }

  if (expectedSha && tool.sha256 && expectedSha !== tool.sha256.toLowerCase()) {
    findings.push({
      id: `${tool.id}-checksum-mismatch`,
      severity: "blocker",
      message: `Bundled ${label} does not match the recorded SHA-256 metadata.`,
      evidence: { expectedSha256: expectedSha, actualSha256: tool.sha256, toolPath: tool.path, metadataPath },
    });
  }

  if (expectedVersion && tool.version && expectedVersion !== tool.version) {
    findings.push({
      id: `${tool.id}-version-mismatch`,
      severity: "blocker",
      message: `Bundled ${label} version does not match the recorded metadata.`,
      evidence: { expectedVersion, actualVersion: tool.version, toolPath: tool.path, metadataPath },
    });
  }

  return metadata;
}

async function inspectNotices(findings: Finding[]) {
  const content = await readOptionalText(noticesPath);
  const requirements = {
    exists: Boolean(content),
    mentionsFfmpeg: Boolean(content?.toLowerCase().includes("ffmpeg")),
    mentionsYtDlp: Boolean(content?.toLowerCase().includes("yt-dlp")),
    mentionsGpl: Boolean(content?.toLowerCase().includes("gpl")),
    ffmpegLegalLink: Boolean(content?.includes("https://www.ffmpeg.org/legal.html")),
    ytDlpLicenseLink: Boolean(content?.includes("https://github.com/yt-dlp/yt-dlp/blob/master/LICENSE")),
  };
  const missing = Object.entries(requirements)
    .filter(([, ok]) => !ok)
    .map(([key]) => key);

  if (missing.length > 0) {
    findings.push({
      id: "third-party-runtime-notices-incomplete",
      severity: "blocker",
      message: "Third-party runtime notice file is missing required release/compliance references.",
      evidence: { noticesPath, missing },
    });
  }

  return requirements;
}

async function inspectLatestInstaller() {
  const bundleDir = join(rootDir, "apps", "desktop", "src-tauri", "target", "release", "bundle");
  const files = await listFiles(bundleDir);
  const installerExtensions = new Set([".msi", ".exe", ".msix", ".appx", ".dmg", ".deb", ".rpm", ".appimage"]);
  const installers = [];
  for (const file of files.filter((candidate) => installerExtensions.has(extname(candidate).toLowerCase()))) {
    const info = await stat(file).catch(() => null);
    if (info?.isFile()) {
      installers.push({ path: file, sizeBytes: info.size, mtimeMs: info.mtimeMs });
    }
  }
  installers.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return installers[0] ?? null;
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

async function directorySize(path: string): Promise<number> {
  const info = await stat(path).catch(() => null);
  if (!info) {
    return 0;
  }
  if (info.isFile()) {
    return info.size;
  }
  if (!info.isDirectory()) {
    return 0;
  }

  const entries = await readdir(path, { withFileTypes: true });
  let total = 0;
  for (const entry of entries) {
    total += await directorySize(join(path, entry.name));
  }
  return total;
}

async function readOptionalJson(path: string) {
  try {
    return JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function readOptionalText(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

async function fileSha256(path: string) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

function readFfmpegConfiguration(output: string) {
  const configLine = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("configuration:"));
  return configLine ? configLine.replace(/^configuration:\s*/, "") : null;
}

function firstNonEmptyLine(output: string) {
  return (
    output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? null
  );
}

function readArg(name: string) {
  const prefix = `${name}=`;
  return process.argv.slice(2).find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function readMegabytes(argName: string, envName: string, defaultMb: number) {
  const raw = readArg(argName) ?? process.env[envName];
  const mb = raw ? Number.parseFloat(raw) : defaultMb;
  return Number.isFinite(mb) && mb > 0 ? Math.round(mb * 1024 * 1024) : Math.round(defaultMb * 1024 * 1024);
}

function readBool(value: string | undefined) {
  return /^(1|true|yes)$/i.test(value ?? "");
}

function renderMarkdown(summary: {
  ok: boolean;
  generatedAt: string;
  rootDir: string;
  desktopApiPayloadDir: string;
  manifestPath: string;
  ytdlpMetadataPath: string;
  ffmpegMetadataPath?: string;
  ffprobeMetadataPath?: string;
  noticesPath: string;
  policy: Record<string, unknown>;
  payload: {
    sizeBytes: number;
    runtimeBinDir: string;
    tools: Record<string, ToolCheck>;
  };
  installer: { path: string; sizeBytes: number; mtimeMs: number } | null;
  notices: Record<string, boolean>;
  findings: Finding[];
}) {
  const toolRows = Object.values(summary.payload.tools)
    .map(
      (tool) =>
        `| ${tool.id} | ${tool.exists ? "yes" : "no"} | ${tool.sizeBytes ?? "unknown"} | ${tool.version ?? "unknown"} | ${tool.sha256 ?? "unknown"} |`
    )
    .join("\n");
  const findingRows = summary.findings
    .map((finding) => `| ${finding.severity} | ${finding.id} | ${finding.message} |`)
    .join("\n");

  return `# Runtime Compliance Check

Generated: ${summary.generatedAt}
Result: ${summary.ok ? "PASS" : "FAIL"}
Root: \`${summary.rootDir}\`

## Inputs

- payload dir: \`${summary.desktopApiPayloadDir}\`
- manifest: \`${summary.manifestPath}\`
- ffmpeg metadata: \`${summary.ffmpegMetadataPath ?? "not configured"}\`
- ffprobe metadata: \`${summary.ffprobeMetadataPath ?? "not configured"}\`
- yt-dlp metadata: \`${summary.ytdlpMetadataPath}\`
- notices: \`${summary.noticesPath}\`
- policy: \`${JSON.stringify(summary.policy)}\`

## Sizes

- payload bytes: ${summary.payload.sizeBytes}
- installer: ${summary.installer ? `\`${summary.installer.path}\` (${summary.installer.sizeBytes} bytes)` : "not found"}

## Runtime Tools

| Tool | Exists | Size bytes | Version | SHA-256 |
| --- | --- | ---: | --- | --- |
${toolRows || "| none | no | unknown | unknown | unknown |"}

## Notices

\`${JSON.stringify(summary.notices)}\`

## Findings

| Severity | ID | Message |
| --- | --- | --- |
${findingRows || "| none | none | No findings |"}

## Release Decision

${summary.ok ? "Runtime compliance gate passed." : "Runtime compliance gate failed. Do not release to ordinary users until blocker findings are fixed."}
`;
}
