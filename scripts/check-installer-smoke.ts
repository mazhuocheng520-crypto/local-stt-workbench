import { spawn, spawnSync } from "node:child_process";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Finding = {
  id: string;
  severity: "blocker" | "warning";
  message: string;
  evidence?: unknown;
};

type ApiHealthProbe = {
  ok: boolean;
  url: string;
  elapsedMs: number;
  status: number | null;
  body: unknown;
  error: string | null;
};

type LaunchProbe = {
  pid?: number;
  error: string | null;
  exitBeforeTimeout: unknown;
  aliveAfterTimeout: boolean;
  apiHealth: ApiHealthProbe;
  exitAfterCleanup: unknown;
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bundleDir = join(rootDir, "apps", "desktop", "src-tauri", "target", "release", "bundle");
const desktopApiHealthUrl = "http://127.0.0.1:5174/api/health";

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  if (process.platform !== "win32") {
    throw new Error("Installer smoke test currently supports Windows NSIS installers only.");
  }

  const outDir = readArg("--out-dir") ?? process.env.INSTALLER_SMOKE_OUT_DIR ?? null;
  const launchMs = Number(readArg("--launch-ms") ?? 8000);
  const apiHealthTimeoutMs = Number(readArg("--api-health-ms") ?? 30000);
  const installer = await findInstaller();
  const installDir = join(process.env.LOCALAPPDATA ?? join(rootDir, ".codex-run"), `TingKeSmoke-${Date.now()}`);
  const findings: Finding[] = [];
  const apiHealthBeforeLaunch = await probeDesktopApiHealth(1000);

  if (apiHealthBeforeLaunch.ok) {
    findings.push({
      id: "desktop-api-port-preoccupied",
      severity: "blocker",
      message: "安装前 5174 端口已经返回 API 健康响应，无法证明健康检查来自已安装桌面程序。",
      evidence: apiHealthBeforeLaunch,
    });
  }

  const install = spawnSync(installer, ["/S", `/D=${installDir}`], { encoding: "utf8", timeout: 120000 });
  if (install.status !== 0) {
    findings.push({
      id: "installer-install-failed",
      severity: "blocker",
      message: "安装器静默安装失败。",
      evidence: readProcessResult(install),
    });
  }

  const exePath = join(installDir, "local-stt-workbench-desktop.exe");
  const uninstallPath = join(installDir, "uninstall.exe");
  await waitFor(() => existsSync(exePath) && existsSync(uninstallPath), 30000);
  const installed = existsSync(exePath) && existsSync(uninstallPath);
  if (!installed) {
    findings.push({
      id: "installer-output-missing",
      severity: "blocker",
      message: "安装器返回后未发现主程序或卸载器。",
      evidence: { installDir, entries: listEntriesSafe(installDir) },
    });
  }
  const installedFiles = installed ? listEntriesSafe(installDir) : [];
  const installedRuntimeTools = installed ? inspectInstalledRuntimeTools(installDir) : null;
  if (installed && installedRuntimeTools && !installedRuntimeTools.complete) {
    findings.push({
      id: "installed-runtime-tools-missing",
      severity: "blocker",
      message: "Installed desktop app is missing bundled runtime tools required for media conversion and URL import.",
      evidence: installedRuntimeTools,
    });
  }

  let launch: LaunchProbe | null = null;
  if (installed) {
    launch = await launchAndProbe(exePath, installDir, launchMs, apiHealthTimeoutMs);
    if (!launch.aliveAfterTimeout) {
      findings.push({
        id: "installed-app-launch-failed",
        severity: "blocker",
        message: "安装后的桌面程序启动后没有保持运行。",
        evidence: launch,
      });
    }
    if (!launch.apiHealth.ok) {
      findings.push({
        id: "installed-app-api-health-failed",
        severity: "blocker",
        message: "安装后的桌面程序启动后，随包本地 API 未在 5174 返回健康响应。",
        evidence: launch.apiHealth,
      });
    }
  }

  let uninstall: ReturnType<typeof spawnSync> | null = null;
  if (existsSync(uninstallPath)) {
    uninstall = spawnSync(uninstallPath, ["/S"], { encoding: "utf8", timeout: 120000 });
    if (uninstall.status !== 0) {
      findings.push({
        id: "installer-uninstall-failed",
        severity: "blocker",
        message: "卸载器静默卸载失败。",
        evidence: readProcessResult(uninstall),
      });
    }
    await waitFor(() => !existsSync(installDir), 30000);
  }

  if (existsSync(installDir)) {
    findings.push({
      id: "installer-uninstall-left-files",
      severity: "blocker",
      message: "卸载后安装目录仍然存在。",
      evidence: { installDir, entries: listEntriesSafe(installDir) },
    });
  }

  const summary = {
    ok: findings.every((finding) => finding.severity !== "blocker"),
    generatedAt: new Date().toISOString(),
    rootDir,
    installer,
    installerSizeBytes: statSync(installer).size,
    installDir,
    install: readProcessResult(install),
    installedFiles,
    installedRuntimeTools,
    apiHealthBeforeLaunch,
    launch,
    uninstall: uninstall ? readProcessResult(uninstall) : null,
    installDirExistsAfterUninstall: existsSync(installDir),
    findings,
  };

  if (outDir) {
    await mkdir(resolve(outDir), { recursive: true });
    await writeFile(join(resolve(outDir), "installer-smoke.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    await writeFile(join(resolve(outDir), "INSTALLER_SMOKE.md"), renderMarkdown(summary), "utf8");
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

async function findInstaller() {
  const files = await listFiles(bundleDir);
  const installers = files.filter((file) => extname(file).toLowerCase() === ".exe" && /setup/i.test(file));
  if (installers.length === 0) {
    throw new Error(`No NSIS setup installer found in ${bundleDir}`);
  }
  installers.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return installers[0];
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

async function launchAndProbe(exePath: string, installDir: string, launchMs: number, apiHealthTimeoutMs: number) {
  const child = spawn(exePath, [], { cwd: installDir, stdio: "ignore", windowsHide: false });
  let error: string | null = null;
  let exitBeforeTimeout: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  const startedAt = Date.now();
  child.on("error", (err) => {
    error = err.message;
  });
  child.on("exit", (code, signal) => {
    exitBeforeTimeout = { code, signal };
  });

  const apiHealth = await probeDesktopApiHealth(apiHealthTimeoutMs);
  const remainingLaunchMs = Math.max(0, launchMs - (Date.now() - startedAt));
  await sleep(remainingLaunchMs);
  const exitBeforeTimeoutSnapshot = exitBeforeTimeout;
  const aliveAfterTimeout = exitBeforeTimeoutSnapshot === null && !child.killed;
  if (aliveAfterTimeout) {
    if (child.pid) {
      spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { encoding: "utf8" });
    } else {
      child.kill();
    }
    await sleep(1000);
  }
  const apiProcessCleanup = stopInstalledApiProcesses(installDir);

  return { pid: child.pid, error, exitBeforeTimeout: exitBeforeTimeoutSnapshot, aliveAfterTimeout, apiHealth, apiProcessCleanup, exitAfterCleanup: exitBeforeTimeout };
}

async function waitFor(predicate: () => boolean, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    await sleep(500);
  }
  return predicate();
}

function sleep(ms: number) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function probeDesktopApiHealth(timeoutMs: number) {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let lastError: string | null = null;
  let lastStatus: number | null = null;
  let lastBody: unknown = null;

  while (Date.now() <= deadline) {
    try {
      const response = await fetch(desktopApiHealthUrl);
      lastStatus = response.status;
      const text = await response.text();
      lastBody = parseJsonOrText(text);
      if (response.ok && typeof lastBody === "object" && lastBody !== null) {
        if (isExpectedDesktopHealth(lastBody)) {
          return {
            ok: true,
            url: desktopApiHealthUrl,
            elapsedMs: Date.now() - startedAt,
            status: response.status,
            body: lastBody,
            error: null,
          };
        }
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }

    await sleep(500);
  }

  return {
    ok: false,
    url: desktopApiHealthUrl,
    elapsedMs: Date.now() - startedAt,
    status: lastStatus,
    body: lastBody,
    error: lastError,
  };
}

function parseJsonOrText(value: string) {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function isKnownVersion(value: unknown) {
  return typeof value === "string" && value.trim().length > 0 && value !== "unknown";
}

function isExpectedDesktopHealth(value: unknown) {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const body = value as {
    ok?: unknown;
    service?: unknown;
    version?: unknown;
    ffmpegAvailable?: unknown;
    ytDlpAvailable?: unknown;
    ytDlpVersion?: unknown;
  };
  return (
    body.ok === true &&
    body.service === "api" &&
    isKnownVersion(body.version) &&
    body.ffmpegAvailable === true &&
    body.ytDlpAvailable === true &&
    isKnownVersion(body.ytDlpVersion)
  );
}

function listEntriesSafe(path: string) {
  try {
    return readdirSync(path, { withFileTypes: true }).map((entry) => {
      const fullPath = join(path, entry.name);
      return {
        name: entry.name,
        type: entry.isDirectory() ? "dir" : "file",
        size: entry.isFile() ? statSync(fullPath).size : null,
      };
    });
  } catch {
    return [];
  }
}

function readProcessResult(result: ReturnType<typeof spawnSync>) {
  return {
    status: result.status,
    signal: result.signal,
    error: result.error ? result.error.message : null,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
  };
}

function inspectInstalledRuntimeTools(installDir: string) {
  const exe = process.platform === "win32" ? ".exe" : "";
  const tools = {
    ffmpeg: pathInfo(join(installDir, "desktop-api", "bin", `ffmpeg${exe}`)),
    ffprobe: pathInfo(join(installDir, "desktop-api", "bin", `ffprobe${exe}`)),
    ytDlp: pathInfo(join(installDir, "desktop-api", "bin", `yt-dlp${exe}`)),
  };
  return {
    complete: Object.values(tools).every((tool) => tool.isFile),
    tools,
  };
}

function pathInfo(path: string) {
  try {
    const info = statSync(path);
    return {
      path,
      exists: true,
      isFile: info.isFile(),
      sizeBytes: info.size,
    };
  } catch {
    return {
      path,
      exists: false,
      isFile: false,
      sizeBytes: null,
    };
  }
}

function stopInstalledApiProcesses(installDir: string) {
  if (process.platform !== "win32") {
    return null;
  }

  const desktopApiPrefix = join(installDir, "desktop-api") + "\\";
  const command = [
    `$prefix=${quotePowerShellString(desktopApiPrefix)};`,
    "Get-CimInstance Win32_Process |",
      "Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase) } |",
      "ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
  ].join(" ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-Command", command], { encoding: "utf8" });
  return readProcessResult(result);
}

function quotePowerShellString(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

function renderMarkdown(summary: {
  ok: boolean;
  generatedAt: string;
  rootDir: string;
  installer: string;
  installerSizeBytes: number;
  installDir: string;
  install: unknown;
  installedFiles: unknown[];
  installedRuntimeTools: unknown;
  apiHealthBeforeLaunch: unknown;
  launch: unknown;
  uninstall: unknown;
  installDirExistsAfterUninstall: boolean;
  findings: Finding[];
}) {
  const rows = summary.findings.map((finding) => `| ${finding.severity} | ${finding.id} | ${finding.message} |`).join("\n");
  return `# Installer Smoke Report

Generated: ${summary.generatedAt}
Result: ${summary.ok ? "PASS" : "FAIL"}
Root: \`${summary.rootDir}\`

## Installer

- path: \`${summary.installer}\`
- size bytes: ${summary.installerSizeBytes}
- install dir: \`${summary.installDir}\`
- install dir exists after uninstall: ${summary.installDirExistsAfterUninstall ? "yes" : "no"}

## Process Results

- install: \`${JSON.stringify(summary.install)}\`
- api health before launch: \`${JSON.stringify(summary.apiHealthBeforeLaunch)}\`
- launch: \`${JSON.stringify(summary.launch)}\`
- uninstall: \`${JSON.stringify(summary.uninstall)}\`
- installed files: \`${JSON.stringify(summary.installedFiles)}\`
- installed runtime tools: \`${JSON.stringify(summary.installedRuntimeTools)}\`

## Findings

| Severity | ID | Message |
| --- | --- | --- |
${rows || "| none | none | No findings |"}
`;
}
