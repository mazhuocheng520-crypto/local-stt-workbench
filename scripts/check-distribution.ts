import { readdir, readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Finding = {
  id: string;
  severity: "blocker" | "warning";
  message: string;
  evidence?: unknown;
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const desktopDir = join(rootDir, "apps", "desktop");
const tauriConfigPath = join(desktopDir, "src-tauri", "tauri.conf.json");
const tauriTargetReleaseDir = join(desktopDir, "src-tauri", "target", "release");
const tauriBundleDir = join(tauriTargetReleaseDir, "bundle");
const desktopApiPayloadDir = join(rootDir, ".codex-run", "dap");
const thirdPartyRuntimeNoticesPath = join(rootDir, "docs", "THIRD_PARTY_RUNTIME_NOTICES.md");
const installerExtensions = new Set([".msi", ".exe", ".msix", ".appx", ".dmg", ".deb", ".rpm", ".appimage"]);

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const outDir = readArg("--out-dir") ?? process.env.DISTRIBUTION_CHECK_OUT_DIR ?? null;
  const strictStaleArtifacts =
    process.argv.includes("--strict-stale-artifacts") || process.env.DISTRIBUTION_CHECK_STRICT_STALE_ARTIFACTS === "true";
  const packageJson = await readJson(join(rootDir, "package.json"));
  const desktopPackageJson = await readJson(join(desktopDir, "package.json"));
  const tauriConfig = await readJson(tauriConfigPath);
  const topLevelReleaseFiles = await listTopLevelFiles(tauriTargetReleaseDir);
  const bundleFiles = await listFiles(tauriBundleDir);
  const installerFiles = bundleFiles.filter((file) => installerExtensions.has(extname(file).toLowerCase()));
  const currentVersion = typeof packageJson.version === "string" ? packageJson.version : null;
  const currentInstallerFiles = currentVersion
    ? installerFiles.filter((file) => basename(file).includes(currentVersion))
    : [];
  const staleInstallerFiles = currentVersion ? installerFiles.filter((file) => !basename(file).includes(currentVersion)) : [];
  const rootExeFiles = topLevelReleaseFiles.filter((file) => extname(file).toLowerCase() === ".exe");
  const webApiFile = join(rootDir, "apps", "web", "src", "lib", "api.ts");
  const webApiUrlFile = join(rootDir, "apps", "web", "src", "lib", "api-url.ts");
  const webApiSource = await readFile(webApiFile, "utf8");
  const webApiUrlSource = await readOptionalFile(webApiUrlFile);
  const apiRoutingSupport = hasDesktopApiRoutingSupport(webApiSource, webApiUrlSource);
  const tauriSource = await readTauriSource();
  const desktopApiPayload = await inspectDesktopApiPayload(desktopApiPayloadDir);
  const desktopBackendBootstrap = inspectDesktopBackendBootstrap(tauriConfig, tauriSource, desktopApiPayload);
  const installerSignatures = currentInstallerFiles.map((file) => ({ file, signature: readAuthenticodeSignature(file) }));
  const findings: Finding[] = [];

  if (typeof packageJson.version !== "string" || packageJson.version !== tauriConfig.version) {
    findings.push({
      id: "version-mismatch",
      severity: "blocker",
      message: "根 package.json 和 Tauri 配置版本不一致。",
      evidence: { packageVersion: packageJson.version, tauriVersion: tauriConfig.version },
    });
  }

  if (desktopPackageJson.version !== packageJson.version) {
    findings.push({
      id: "desktop-version-mismatch",
      severity: "blocker",
      message: "desktop package 版本与根版本不一致。",
      evidence: { packageVersion: packageJson.version, desktopVersion: desktopPackageJson.version },
    });
  }

  if (tauriConfig.bundle?.active !== true) {
    findings.push({
      id: "tauri-bundle-disabled",
      severity: "blocker",
      message: "Tauri bundle.active 不是 true，不会生成正式安装包。",
      evidence: tauriConfig.bundle ?? null,
    });
  }

  if (installerFiles.length === 0) {
    findings.push({
      id: "installer-missing",
      severity: "blocker",
      message: "未在 Tauri bundle 目录发现安装包产物。裸 release exe 不等于普通用户安装包。",
      evidence: { bundleDir: tauriBundleDir, rootExeFiles },
    });
  }

  if (installerFiles.length > 0 && currentInstallerFiles.length === 0) {
    findings.push({
      id: "current-version-installer-missing",
      severity: "blocker",
      message: "Tauri bundle 目录存在安装包，但没有发现当前版本号对应的安装包。",
      evidence: { version: currentVersion, installerFiles },
    });
  }

  if (staleInstallerFiles.length > 0) {
    findings.push({
      id: "stale-installer-artifacts",
      severity: strictStaleArtifacts ? "blocker" : "warning",
      message: strictStaleArtifacts
        ? "Tauri bundle 目录存在旧版本安装包。严格发布模式下必须先清理旧安装包，避免上传错误版本。"
        : "Tauri bundle 目录存在旧版本安装包。发布时应只上传当前版本安装包，避免用户下载错误版本。",
      evidence: { version: currentVersion, staleInstallerFiles, strictStaleArtifacts },
    });
  }

  for (const { file, signature } of installerSignatures) {
    if (signature?.status !== "Valid") {
      findings.push({
        id: "installer-not-signed",
        severity: "blocker",
        message: "安装包未通过 Authenticode 签名验证。大量普通 Windows 用户会遇到信任和 SmartScreen 阻断风险。",
        evidence: { file, signature },
      });
    }
  }

  if (usesRelativeApi(webApiSource) && !apiRoutingSupport) {
    findings.push({
      id: "desktop-api-routing-missing",
      severity: "blocker",
      message: "Desktop production API routing support is missing from the web client.",
      evidence: {
        webApiFile,
        webApiUrlFile,
        apiRoutingSupport,
      },
    });
  }

  if (usesRelativeApi(webApiSource) && !desktopBackendBootstrap.ok) {
    findings.push({
      id: "desktop-api-backend-missing",
      severity: "blocker",
      message: apiRoutingSupport
        ? "桌面前端已具备本地 API 路由支持，但未发现随包启动本地 API 后端或 sidecar 的证据。"
        : "桌面包只包含前端壳，且 Web 端生产代码仍调用相对 /api；未发现随包启动本地 API 后端或 sidecar 的证据。",
      evidence: {
        webApiFile,
        webApiUrlFile,
        apiRoutingSupport,
        tauriSourceFiles: tauriSource.files,
        desktopBackendBootstrap,
        desktopApiPayload,
      },
    });
  }

  if (desktopBackendBootstrap.hasBundledResource && !desktopApiPayload.runtimeToolsComplete) {
    findings.push({
      id: "desktop-runtime-tools-missing",
      severity: "blocker",
      message: "Desktop API payload is missing bundled runtime tools required for ordinary-user media import and conversion.",
      evidence: desktopApiPayload.runtimeTools,
    });
  }

  if (desktopApiPayload.runtimeToolsComplete && !hasThirdPartyRuntimeNotices()) {
    findings.push({
      id: "third-party-runtime-notices-missing",
      severity: "warning",
      message: "Bundled runtime tools are present, but docs/THIRD_PARTY_RUNTIME_NOTICES.md is missing or incomplete.",
      evidence: { thirdPartyRuntimeNoticesPath },
    });
  }

  if (rootExeFiles.length > 0) {
    findings.push({
      id: "bare-exe-only-risk",
      severity: "warning",
      message: "release 目录存在裸 exe，但它未证明安装、卸载、升级、依赖和后端启动链路可用。",
      evidence: rootExeFiles,
    });
  }

  const summary = {
    ok: findings.every((finding) => finding.severity !== "blocker"),
    generatedAt: new Date().toISOString(),
    rootDir,
    policy: {
      strictStaleArtifacts,
    },
    versions: {
      root: packageJson.version ?? null,
      desktop: desktopPackageJson.version ?? null,
      tauri: tauriConfig.version ?? null,
    },
    tauri: {
      productName: tauriConfig.productName ?? null,
      bundle: tauriConfig.bundle ?? null,
      targetReleaseDir: tauriTargetReleaseDir,
      bundleDir: tauriBundleDir,
      installerFiles,
      currentInstallerFiles,
      staleInstallerFiles,
      installerSignatures,
      rootExeFiles,
    },
    web: {
      apiFile: webApiFile,
      apiUrlFile: webApiUrlFile,
      apiRoutingSupport,
    },
    desktopApi: {
      payloadDir: desktopApiPayloadDir,
      payload: desktopApiPayload,
      bootstrap: desktopBackendBootstrap,
    },
    compliance: {
      thirdPartyRuntimeNoticesPath,
      thirdPartyRuntimeNoticesPresent: hasThirdPartyRuntimeNotices(),
    },
    findings,
  };

  if (outDir) {
    await mkdir(resolve(outDir), { recursive: true });
    await writeFile(join(resolve(outDir), "distribution-check.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    await writeFile(join(resolve(outDir), "DISTRIBUTION_CHECK.md"), renderMarkdown(summary), "utf8");
  }

  console.log(JSON.stringify(summary, null, 2));
  if (!summary.ok) {
    process.exit(1);
  }
}

function readArg(name: string) {
  const prefix = `${name}=`;
  return process.argv.slice(2).find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
}

async function readJson(path: string): Promise<Record<string, any>> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  if (typeof parsed === "object" && parsed !== null) {
    return parsed as Record<string, any>;
  }
  throw new Error(`Expected JSON object: ${path}`);
}

async function readOptionalFile(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

async function listFiles(path: string): Promise<string[]> {
  try {
    const info = await stat(path);
    if (!info.isDirectory()) {
      return [];
    }
  } catch {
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

async function listTopLevelFiles(path: string): Promise<string[]> {
  try {
    const info = await stat(path);
    if (!info.isDirectory()) {
      return [];
    }
  } catch {
    return [];
  }

  const entries = await readdir(path, { withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(path, entry.name));
}

async function readTauriSource() {
  const files = [join(desktopDir, "src-tauri", "Cargo.toml"), join(desktopDir, "src-tauri", "src", "lib.rs"), join(desktopDir, "src-tauri", "src", "main.rs")];
  const contents = await Promise.all(
    files.map(async (file) => {
      try {
        return await readFile(file, "utf8");
      } catch {
        return "";
      }
    })
  );
  return { files, content: contents.join("\n") };
}

function usesRelativeApi(source: string) {
  return /["'`]\/api[/?"][^"'`]*/.test(source) || /xhr\.open\([^,]+,\s*`?\/api/.test(source);
}

function hasDesktopApiRoutingSupport(apiSource: string, apiUrlSource: string) {
  const source = `${apiSource}\n${apiUrlSource}`;
  return /apiUrl\(/.test(apiSource) && /tauri\.localhost|protocol\s*===\s*["']tauri:|127\.0\.0\.1:5174|VITE_API_BASE_URL/i.test(source);
}

async function inspectDesktopApiPayload(path: string) {
  const nodeFile = process.platform === "win32" ? "node.exe" : "node";
  const runtimeTools = await inspectRuntimeTools(path);
  const required = {
    root: await pathState(path),
    node: await pathState(join(path, nodeFile)),
    server: await pathState(join(path, "dist", "server.js")),
    migrations: await pathState(join(path, "drizzle")),
    nodeModules: await pathState(join(path, "node_modules")),
    manifest: await pathState(join(path, "desktop-api-manifest.json")),
    runtimeTools,
  };
  const manifest = required.manifest.isFile ? await readJson(join(path, "desktop-api-manifest.json")) : null;
  const runtimeToolsComplete = Object.values(runtimeTools).every((state) => state.isFile);
  const complete =
    required.root.isDirectory &&
    required.node.isFile &&
    required.server.isFile &&
    required.migrations.isDirectory &&
    required.nodeModules.isDirectory &&
    required.manifest.isFile &&
    runtimeToolsComplete;

  return {
    complete,
    runtimeToolsComplete,
    required,
    runtimeTools,
    manifest,
  };
}

async function inspectRuntimeTools(path: string) {
  const exe = process.platform === "win32" ? ".exe" : "";
  return {
    ffmpeg: await pathState(join(path, "bin", `ffmpeg${exe}`)),
    ffprobe: await pathState(join(path, "bin", `ffprobe${exe}`)),
    ytDlp: await pathState(join(path, "bin", `yt-dlp${exe}`)),
  };
}

async function pathState(path: string) {
  try {
    const info = await stat(path);
    return {
      path,
      exists: true,
      isFile: info.isFile(),
      isDirectory: info.isDirectory(),
      sizeBytes: info.size,
    };
  } catch {
    return {
      path,
      exists: false,
      isFile: false,
      isDirectory: false,
      sizeBytes: null,
    };
  }
}

function inspectDesktopBackendBootstrap(
  tauriConfig: Record<string, any>,
  tauriSource: { content: string },
  desktopApiPayload: { complete: boolean }
) {
  const externalBin = tauriConfig.bundle?.externalBin;
  const resources = tauriConfig.bundle?.resources;
  const hasExternalBin = Array.isArray(externalBin) && externalBin.some((value) => /api|server|backend/i.test(String(value)));
  const hasBundledResource = resourceValues(resources).some((value) => /desktop-api|api|server|backend|node|ffmpeg/i.test(String(value)));
  const sourceStartsBackend = /sidecar|Command::new|process::Command|PORT_API|127\.0\.0\.1:5174|localhost:5174|api server/i.test(tauriSource.content);
  return {
    ok: (hasExternalBin || hasBundledResource) && sourceStartsBackend && desktopApiPayload.complete,
    hasExternalBin,
    hasBundledResource,
    sourceStartsBackend,
    payloadComplete: desktopApiPayload.complete,
    bundleExternalBin: externalBin ?? null,
    bundleResources: resources ?? null,
  };
}

function resourceValues(resources: unknown): unknown[] {
  if (Array.isArray(resources)) {
    return resources;
  }
  if (typeof resources === "object" && resources !== null) {
    return Object.entries(resources).flatMap(([key, value]) => [key, value]);
  }
  return [];
}

function readAuthenticodeSignature(path: string) {
  if (process.platform !== "win32" || extname(path).toLowerCase() !== ".exe") {
    return null;
  }

  const command = [
    "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;",
    `$s=Get-AuthenticodeSignature -LiteralPath ${quotePowerShellString(path)};`,
    "$subject=$null;",
    "if ($s.SignerCertificate) { $subject=$s.SignerCertificate.Subject };",
    "[pscustomobject]@{Status=[string]$s.Status; StatusMessage=$s.StatusMessage; Subject=$subject} | ConvertTo-Json -Compress",
  ].join(" ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], { encoding: "utf8" });
  if (result.status !== 0 || !result.stdout.trim()) {
    return { status: "Unknown", statusMessage: result.stderr.trim() || "Unable to read Authenticode signature" };
  }

  try {
    const raw = JSON.parse(result.stdout) as Record<string, unknown>;
    return {
      status: raw.Status ?? raw.status ?? "Unknown",
      statusMessage: raw.StatusMessage ?? raw.statusMessage ?? "",
      subject: raw.Subject ?? raw.subject ?? null,
    };
  } catch {
    return { status: "Unknown", statusMessage: result.stdout.trim() };
  }
}

function hasThirdPartyRuntimeNotices() {
  if (!existsSync(thirdPartyRuntimeNoticesPath)) {
    return false;
  }
  try {
    const content = readFileSync(thirdPartyRuntimeNoticesPath, "utf8").toLowerCase();
    return content.includes("ffmpeg") && content.includes("yt-dlp") && content.includes("gpl");
  } catch {
    return false;
  }
}

function quotePowerShellString(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

function renderMarkdown(summary: {
  ok: boolean;
  generatedAt: string;
  rootDir: string;
  policy?: {
    strictStaleArtifacts?: boolean;
  };
  versions: Record<string, unknown>;
  tauri: {
    productName: unknown;
    bundle: unknown;
    targetReleaseDir: string;
    bundleDir: string;
    installerFiles: string[];
    currentInstallerFiles?: string[];
    staleInstallerFiles?: string[];
    installerSignatures: Array<{ file: string; signature: unknown }>;
    rootExeFiles: string[];
  };
  web: {
    apiFile: string;
    apiUrlFile: string;
    apiRoutingSupport: boolean;
  };
  desktopApi: unknown;
  compliance?: unknown;
  findings: Finding[];
}) {
  const rows = summary.findings
    .map((finding) => `| ${finding.severity} | ${finding.id} | ${finding.message} |`)
    .join("\n");
  return `# Distribution Check

Generated: ${summary.generatedAt}
Result: ${summary.ok ? "PASS" : "FAIL"}
Root: \`${summary.rootDir}\`

## Versions

- root: ${String(summary.versions.root ?? "unknown")}
- desktop: ${String(summary.versions.desktop ?? "unknown")}
- tauri: ${String(summary.versions.tauri ?? "unknown")}

## Policy

- strict stale artifacts: ${summary.policy?.strictStaleArtifacts ? "yes" : "no"}

## Tauri

- product: ${String(summary.tauri.productName ?? "unknown")}
- bundle: \`${JSON.stringify(summary.tauri.bundle)}\`
- release dir: \`${summary.tauri.targetReleaseDir}\`
- bundle dir: \`${summary.tauri.bundleDir}\`
- installer files: ${summary.tauri.installerFiles.length}
- current version installer files: ${summary.tauri.currentInstallerFiles?.length ?? 0}
- stale installer files: ${summary.tauri.staleInstallerFiles?.length ?? 0}
- installer signatures: \`${JSON.stringify(summary.tauri.installerSignatures)}\`
- bare exe files outside bundle: ${summary.tauri.rootExeFiles.length}

## Web API Routing

- api client: \`${summary.web.apiFile}\`
- api url helper: \`${summary.web.apiUrlFile}\`
- desktop api routing support: ${summary.web.apiRoutingSupport ? "yes" : "no"}

## Desktop API Payload

\`${JSON.stringify(summary.desktopApi)}\`

## Findings

| Severity | ID | Message |
| --- | --- | --- |
${rows || "| none | none | No findings |"}

## Release Decision

${summary.ok ? "Distribution gate passed." : "Distribution gate failed. Do not release to ordinary users until blocker findings are fixed."}
`;
}
