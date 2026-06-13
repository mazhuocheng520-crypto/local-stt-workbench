import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Finding = {
  id: string;
  severity: "blocker" | "warning";
  message: string;
  evidence?: unknown;
};

type ApiProbe = {
  ok: boolean;
  url: string;
  elapsedMs: number;
  status: number | null;
  body: unknown;
  error: string | null;
};

type LaunchHandle = {
  pid?: number;
  exePath: string;
  installDir: string;
  env: NodeJS.ProcessEnv;
  apiHealth: ApiProbe;
  stop: () => Promise<unknown>;
};

type DesktopAppDataIsolation = {
  appDataDir: string;
  backupDir: string;
  hadExistingData: boolean;
  movedExistingData: boolean;
  removedSmokeData: boolean;
  restoredExistingData: boolean;
  errors: string[];
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageJsonPath = join(rootDir, "package.json");
const tauriConfigPath = join(rootDir, "apps", "desktop", "src-tauri", "tauri.conf.json");
const bundleDir = join(rootDir, "apps", "desktop", "src-tauri", "target", "release", "bundle");
const upgradeFixtureDir = join(rootDir, "artifacts", "upgrade-fixtures");
const desktopApiHealthUrl = "http://127.0.0.1:5174/api/health";
const desktopApiProjectsUrl = "http://127.0.0.1:5174/api/projects";
const localClientHeaderName = "x-local-stt-client";
const localClientHeaderValue = "web";
const smokeProjectNamePrefix = "升级烟测项目-";

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  if (process.platform !== "win32") {
    throw new Error("Upgrade smoke test currently supports Windows NSIS installers only.");
  }

  const outDir = readArg("--out-dir") ?? process.env.UPGRADE_SMOKE_OUT_DIR ?? null;
  const launchMs = Number(readArg("--launch-ms") ?? 8000);
  const apiHealthTimeoutMs = Number(readArg("--api-health-ms") ?? 30000);
  const currentVersion = readPackageVersion();
  const currentInstaller = resolve(readArg("--to-installer") ?? process.env.UPGRADE_SMOKE_TO_INSTALLER ?? (await findCurrentInstaller(currentVersion)));
  const previousInstaller = resolve(
    readArg("--from-installer") ?? process.env.UPGRADE_SMOKE_FROM_INSTALLER ?? (await findPreviousInstaller(currentVersion))
  );
  const previousVersion = parseInstallerVersion(previousInstaller) ?? "unknown";
  const tempRoot = join(process.env.LOCALAPPDATA ?? join(rootDir, ".codex-run"), `TingKeUpgradeSmoke-${Date.now()}`);
  const installDir = join(tempRoot, "install");
  const appDataRoot = join(tempRoot, "appdata");
  const localAppDataRoot = join(tempRoot, "localappdata");
  const desktopAppDataDir = resolve(join(process.env.APPDATA ?? join(tempRoot, "roaming"), readDesktopIdentifier()));
  const env = {
    ...process.env,
    APPDATA: appDataRoot,
    LOCALAPPDATA: localAppDataRoot,
  } as NodeJS.ProcessEnv;
  const findings: Finding[] = [];
  const probeBefore = await probeDesktopApiHealth(1000);
  const projectName = `升级烟测项目-${randomUUID()}`;
  let previousLaunch: LaunchHandle | null = null;
  let currentLaunch: LaunchHandle | null = null;
  let createProjectResult: unknown = null;
  let previousProjectsBeforeCreate: unknown = null;
  let previousProjects: unknown = null;
  let currentProjects: unknown = null;
  let previousHealth: ApiProbe | null = null;
  let currentHealth: ApiProbe | null = null;
  let installPrevious: ReturnType<typeof spawnSync> | null = null;
  let installCurrent: ReturnType<typeof spawnSync> | null = null;
  let uninstall: ReturnType<typeof spawnSync> | null = null;
  let appDataIsolation: DesktopAppDataIsolation | null = null;
  let sentinelCreated = false;

  if (probeBefore.ok) {
    findings.push({
      id: "desktop-api-port-preoccupied",
      severity: "blocker",
      message: "升级烟测前 5174 端口已经返回 API 健康响应，无法证明响应来自本次安装的桌面程序。",
      evidence: probeBefore,
    });
  }

  try {
    await mkdir(installDir, { recursive: true });
    await mkdir(appDataRoot, { recursive: true });
    await mkdir(localAppDataRoot, { recursive: true });
    appDataIsolation = prepareDesktopAppDataIsolation(tempRoot, desktopAppDataDir);
    if (appDataIsolation.errors.length > 0) {
      findings.push({
        id: "desktop-app-data-isolation-failed",
        severity: "blocker",
        message: "升级烟测无法安全隔离真实桌面数据目录，继续运行可能污染用户数据。",
        evidence: appDataIsolation,
      });
    }

    if (!hasBlockingFindings(findings)) {
    installPrevious = runInstaller(previousInstaller, installDir);
    if (installPrevious.status !== 0) {
      findings.push({
        id: "previous-installer-install-failed",
        severity: "blocker",
        message: "旧版本安装器静默安装失败。",
        evidence: readProcessResult(installPrevious),
      });
    }

    const previousExePath = join(installDir, "local-stt-workbench-desktop.exe");
    const uninstallPath = join(installDir, "uninstall.exe");
    await waitFor(() => existsSync(previousExePath) && existsSync(uninstallPath), 30000);
    if (!existsSync(previousExePath)) {
      findings.push({
        id: "previous-install-output-missing",
        severity: "blocker",
        message: "旧版本安装后未发现主程序。",
        evidence: { installDir, entries: listEntriesSafe(installDir) },
      });
    }

    if (existsSync(previousExePath)) {
      previousLaunch = await launchAndProbe(previousExePath, installDir, env, launchMs, apiHealthTimeoutMs);
      previousHealth = previousLaunch.apiHealth;
      if (!previousLaunch.apiHealth.ok) {
        findings.push({
          id: "previous-api-health-failed",
          severity: "blocker",
          message: "旧版本启动后本地 API 未返回健康响应。",
          evidence: previousLaunch.apiHealth,
        });
      }
      if (!healthVersionMatches(previousLaunch.apiHealth.body, previousVersion)) {
        findings.push({
          id: "previous-version-mismatch",
          severity: "blocker",
          message: "旧版本健康检查返回的版本号与旧安装包文件名不一致。",
          evidence: { previousVersion, health: previousLaunch.apiHealth.body },
        });
      }

      if (previousLaunch.apiHealth.ok) {
        try {
          previousProjectsBeforeCreate = await readProjects();
          if (projectListContainsSmokeSentinel(previousProjectsBeforeCreate)) {
            findings.push({
              id: "upgrade-smoke-data-not-isolated",
              severity: "blocker",
              message: "创建本轮哨兵项目前已经读到旧升级烟测项目，说明测试数据目录没有被正确隔离。",
              evidence: { desktopAppDataDir, previousProjectsBeforeCreate },
            });
          }
          if (!hasBlockingFindings(findings)) {
            createProjectResult = await createProject(projectName);
            sentinelCreated = true;
            previousProjects = await readProjects();
          }
        } catch (error) {
          findings.push({
            id: "previous-project-api-failed",
            severity: "blocker",
            message: "旧版本创建或读取项目 API 失败。",
            evidence: error instanceof Error ? error.message : String(error),
          });
        }
        if (sentinelCreated && previousProjects && !projectListContains(previousProjects, projectName)) {
          findings.push({
            id: "previous-project-create-not-persisted",
            severity: "blocker",
            message: "旧版本创建的项目未能从项目列表读回。",
            evidence: { projectName, createProjectResult, previousProjects },
          });
        }
      }

      await previousLaunch.stop();
      previousLaunch = null;
      await waitForApiDown(10000);
    }

    installCurrent = runInstaller(currentInstaller, installDir);
    if (installCurrent.status !== 0) {
      findings.push({
        id: "current-installer-upgrade-failed",
        severity: "blocker",
        message: "当前版本安装器覆盖安装失败。",
        evidence: readProcessResult(installCurrent),
      });
    }

    const currentExePath = join(installDir, "local-stt-workbench-desktop.exe");
    await waitFor(() => existsSync(currentExePath), 30000);
    if (!existsSync(currentExePath)) {
      findings.push({
        id: "current-install-output-missing",
        severity: "blocker",
        message: "当前版本覆盖安装后未发现主程序。",
        evidence: { installDir, entries: listEntriesSafe(installDir) },
      });
    }

    if (existsSync(currentExePath)) {
      currentLaunch = await launchAndProbe(currentExePath, installDir, env, launchMs, apiHealthTimeoutMs);
      currentHealth = currentLaunch.apiHealth;
      if (!currentLaunch.apiHealth.ok) {
        findings.push({
          id: "current-api-health-failed",
          severity: "blocker",
          message: "当前版本升级后本地 API 未返回健康响应。",
          evidence: currentLaunch.apiHealth,
        });
      }
      if (!healthVersionMatches(currentLaunch.apiHealth.body, currentVersion)) {
        findings.push({
          id: "current-version-mismatch",
          severity: "blocker",
          message: "当前版本健康检查返回的版本号与 package.json 不一致。",
          evidence: { currentVersion, health: currentLaunch.apiHealth.body },
        });
      }

      if (currentLaunch.apiHealth.ok) {
        try {
          currentProjects = await readProjects();
        } catch (error) {
          findings.push({
            id: "current-project-api-failed",
            severity: "blocker",
            message: "当前版本升级后读取项目 API 失败。",
            evidence: error instanceof Error ? error.message : String(error),
          });
        }
        if (sentinelCreated && currentProjects && !projectListContains(currentProjects, projectName)) {
          findings.push({
            id: "upgrade-project-data-lost",
            severity: "blocker",
            message: "旧版本创建的项目在升级到当前版本后未能读回。",
            evidence: { projectName, previousProjects, currentProjects },
          });
        }
      }

      await currentLaunch.stop();
      currentLaunch = null;
      await waitForApiDown(10000);
    }

    if (existsSync(uninstallPath)) {
      uninstall = spawnSync(uninstallPath, ["/S"], { encoding: "utf8", timeout: 120000, env });
      if (uninstall.status !== 0) {
        findings.push({
          id: "upgrade-uninstall-failed",
          severity: "blocker",
          message: "升级烟测后的卸载器静默卸载失败。",
          evidence: readProcessResult(uninstall),
        });
      }
      await waitFor(() => !existsSync(installDir), 30000);
    }
    }
  } finally {
    if (previousLaunch) {
      await previousLaunch.stop();
    }
    if (currentLaunch) {
      await currentLaunch.stop();
    }
    stopInstalledApiProcesses(installDir);
    if (appDataIsolation) {
      restoreDesktopAppDataIsolation(appDataIsolation);
    }
  }

  if (appDataIsolation?.errors.length) {
    findings.push({
      id: appDataIsolation.movedExistingData && !appDataIsolation.restoredExistingData ? "desktop-app-data-restore-failed" : "desktop-app-data-isolation-warning",
      severity: appDataIsolation.movedExistingData && !appDataIsolation.restoredExistingData ? "blocker" : "warning",
      message: "升级烟测真实桌面数据目录隔离过程出现异常，需要人工复核真实 AppData 目录和备份目录。",
      evidence: appDataIsolation,
    });
  }

  const tempRootExistsBeforeCleanup = existsSync(tempRoot);
  if (isSafeTempRoot(tempRoot)) {
    rmSync(tempRoot, { recursive: true, force: true });
  } else {
    findings.push({
      id: "upgrade-temp-cleanup-skipped",
      severity: "warning",
      message: "临时目录路径不符合安全前缀，已跳过自动清理。",
      evidence: { tempRoot },
    });
  }

  const summary = {
    ok: findings.every((finding) => finding.severity !== "blocker"),
    generatedAt: new Date().toISOString(),
    rootDir,
    currentVersion,
    previousVersion,
    previousInstaller,
    currentInstaller,
    installDir,
    tempRoot,
    appDataRoot,
    localAppDataRoot,
    desktopAppDataDir,
    appDataIsolation,
    tempRootExistsBeforeCleanup,
    tempRootExistsAfterCleanup: existsSync(tempRoot),
    probeBefore,
    installPrevious: installPrevious ? readProcessResult(installPrevious) : null,
    previousHealth,
    createProjectResult,
    previousProjectsBeforeCreate,
    previousProjects,
    installCurrent: installCurrent ? readProcessResult(installCurrent) : null,
    currentHealth,
    currentProjects,
    uninstall: uninstall ? readProcessResult(uninstall) : null,
    findings,
  };

  if (outDir) {
    await mkdir(resolve(outDir), { recursive: true });
    await writeFile(join(resolve(outDir), "upgrade-smoke.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    await writeFile(join(resolve(outDir), "UPGRADE_SMOKE.md"), renderMarkdown(summary), "utf8");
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

function readPackageVersion() {
  const parsed = JSON.parse(readFileSyncUtf8(packageJsonPath)) as { version?: unknown };
  if (typeof parsed.version !== "string") {
    throw new Error(`Unable to read package version from ${packageJsonPath}`);
  }
  return parsed.version;
}

function readDesktopIdentifier() {
  const parsed = JSON.parse(readFileSyncUtf8(tauriConfigPath)) as { identifier?: unknown };
  if (typeof parsed.identifier !== "string" || parsed.identifier.trim().length === 0) {
    throw new Error(`Unable to read Tauri identifier from ${tauriConfigPath}`);
  }
  return parsed.identifier;
}

function readFileSyncUtf8(path: string) {
  return readFileSync(path, "utf8");
}

async function findCurrentInstaller(version: string) {
  const installers = (await findSetupInstallers(bundleDir)).filter((file) => basenameIncludesVersion(file, version));
  if (installers.length !== 1) {
    throw new Error(`Expected exactly one current installer for ${version}; found ${installers.length}: ${installers.join(", ")}`);
  }
  return installers[0];
}

async function findPreviousInstaller(currentVersion: string) {
  const installers = [
    ...(await findSetupInstallers(upgradeFixtureDir)),
    ...(await findSetupInstallers(bundleDir)),
  ].filter((file) => !basenameIncludesVersion(file, currentVersion));
  installers.sort((a, b) => {
    const fixtureDelta = Number(isUnderDir(b, upgradeFixtureDir)) - Number(isUnderDir(a, upgradeFixtureDir));
    return fixtureDelta !== 0 ? fixtureDelta : statSync(b).mtimeMs - statSync(a).mtimeMs;
  });
  const selected = installers[0];
  if (!selected) {
    throw new Error(
      `No previous-version installer found. Put a trusted setup.exe under ${upgradeFixtureDir}, set UPGRADE_SMOKE_FROM_INSTALLER, or pass --from-installer=<path>.`
    );
  }
  return selected;
}

async function findSetupInstallers(searchDir: string) {
  const files = await listFiles(searchDir);
  return files.filter((file) => extname(file).toLowerCase() === ".exe" && /setup/i.test(file));
}

function isUnderDir(path: string, dir: string) {
  const normalizedPath = resolve(path).toLowerCase();
  const normalizedDir = resolve(dir).toLowerCase();
  return normalizedPath === normalizedDir || normalizedPath.startsWith(`${normalizedDir}\\`);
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

function basenameIncludesVersion(path: string, version: string) {
  return path.split(/[\\/]/).pop()?.includes(version) ?? false;
}

function parseInstallerVersion(path: string) {
  return /[_-](\d+\.\d+\.\d+)[_-]/.exec(path.split(/[\\/]/).pop() ?? "")?.[1] ?? null;
}

function runInstaller(installer: string, installDir: string) {
  return spawnSync(installer, ["/S", `/D=${installDir}`], { encoding: "utf8", timeout: 120000 });
}

async function launchAndProbe(exePath: string, installDir: string, env: NodeJS.ProcessEnv, launchMs: number, apiHealthTimeoutMs: number): Promise<LaunchHandle> {
  const child = spawn(exePath, [], { cwd: installDir, env, stdio: "ignore", windowsHide: false });
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });
  const apiHealth = await probeDesktopApiHealth(apiHealthTimeoutMs);
  await sleep(launchMs);
  if (exited) {
    return {
      pid: child.pid,
      exePath,
      installDir,
      env,
      apiHealth,
      stop: async () => stopInstalledApiProcesses(installDir),
    };
  }
  return {
    pid: child.pid,
    exePath,
    installDir,
    env,
    apiHealth,
    stop: async () => {
      if (child.pid) {
        spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { encoding: "utf8" });
      } else {
        child.kill();
      }
      await sleep(1000);
      return stopInstalledApiProcesses(installDir);
    },
  };
}

async function probeDesktopApiHealth(timeoutMs: number): Promise<ApiProbe> {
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
      if (response.ok && isExpectedDesktopHealth(lastBody)) {
        return {
          ok: true,
          url: desktopApiHealthUrl,
          elapsedMs: Date.now() - startedAt,
          status: response.status,
          body: lastBody,
          error: null,
        };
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

async function waitForApiDown(timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const probe = await probeDesktopApiHealth(100);
    if (!probe.ok) {
      return true;
    }
    await sleep(500);
  }
  return false;
}

async function createProject(name: string) {
  const response = await fetch(desktopApiProjectsUrl, {
    method: "POST",
    headers: { "content-type": "application/json", [localClientHeaderName]: localClientHeaderValue },
    body: JSON.stringify({
      name,
      description: "upgrade smoke sentinel project",
      projectType: "升级烟测",
      speaker: "Codex",
    }),
  });
  const text = await response.text();
  const body = parseJsonOrText(text);
  if (!response.ok) {
    throw new Error(`Failed to create sentinel project: ${response.status} ${text}`);
  }
  return body;
}

async function readProjects() {
  const response = await fetch(desktopApiProjectsUrl);
  const text = await response.text();
  const body = parseJsonOrText(text);
  if (!response.ok) {
    throw new Error(`Failed to read projects: ${response.status} ${text}`);
  }
  return body;
}

function projectListContains(projects: unknown, name: string) {
  return Array.isArray(projects) && projects.some((item) => typeof item === "object" && item !== null && (item as { name?: unknown }).name === name);
}

function projectListContainsSmokeSentinel(projects: unknown) {
  return (
    Array.isArray(projects) &&
    projects.some(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as { name?: unknown }).name === "string" &&
        ((item as { name: string }).name.startsWith(smokeProjectNamePrefix) ||
          ((item as { description?: unknown }).description === "upgrade smoke sentinel project" &&
            (item as { speaker?: unknown }).speaker === "Codex"))
    )
  );
}

function hasBlockingFindings(findings: Finding[]) {
  return findings.some((finding) => finding.severity === "blocker");
}

function parseJsonOrText(value: string) {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function healthVersionMatches(body: unknown, version: string) {
  return typeof body === "object" && body !== null && (body as { version?: unknown }).version === version;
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

function isSafeTempRoot(path: string) {
  const normalized = resolve(path).toLowerCase();
  return /tingkeupgradesmoke-\d+$/.test(normalized) && (normalized.includes("\\appdata\\local\\") || normalized.includes("\\.codex-run\\"));
}

function prepareDesktopAppDataIsolation(tempRoot: string, appDataDir: string): DesktopAppDataIsolation {
  const isolation: DesktopAppDataIsolation = {
    appDataDir,
    backupDir: join(tempRoot, "desktop-app-data-backup", readDesktopIdentifier()),
    hadExistingData: existsSync(appDataDir),
    movedExistingData: false,
    removedSmokeData: false,
    restoredExistingData: false,
    errors: [],
  };

  if (!isSafeDesktopAppDataDir(appDataDir)) {
    isolation.errors.push(`Unsafe desktop app data dir: ${appDataDir}`);
    return isolation;
  }

  try {
    if (existsSync(appDataDir)) {
      mkdirSync(dirname(isolation.backupDir), { recursive: true });
      renameSync(appDataDir, isolation.backupDir);
      isolation.movedExistingData = true;
    }
  } catch (error) {
    isolation.errors.push(error instanceof Error ? error.message : String(error));
  }

  return isolation;
}

function restoreDesktopAppDataIsolation(isolation: DesktopAppDataIsolation) {
  if (!isSafeDesktopAppDataDir(isolation.appDataDir)) {
    isolation.errors.push(`Unsafe desktop app data dir during restore: ${isolation.appDataDir}`);
    return isolation;
  }

  try {
    if (existsSync(isolation.appDataDir)) {
      rmSync(isolation.appDataDir, { recursive: true, force: true });
      isolation.removedSmokeData = true;
    }
  } catch (error) {
    isolation.errors.push(error instanceof Error ? error.message : String(error));
  }

  try {
    if (isolation.movedExistingData) {
      mkdirSync(dirname(isolation.appDataDir), { recursive: true });
      if (existsSync(isolation.appDataDir)) {
        throw new Error(`Refusing to restore over existing directory: ${isolation.appDataDir}`);
      }
      renameSync(isolation.backupDir, isolation.appDataDir);
    }
    isolation.restoredExistingData = true;
  } catch (error) {
    isolation.errors.push(error instanceof Error ? error.message : String(error));
  }

  return isolation;
}

function isSafeDesktopAppDataDir(path: string) {
  if (!process.env.APPDATA) {
    return false;
  }
  const expected = resolve(process.env.APPDATA, readDesktopIdentifier()).toLowerCase();
  return resolve(path).toLowerCase() === expected;
}

function renderMarkdown(summary: {
  ok: boolean;
  generatedAt: string;
  rootDir: string;
  currentVersion: string;
  previousVersion: string;
  previousInstaller: string;
  currentInstaller: string;
  installDir: string;
  tempRoot: string;
  appDataRoot: string;
  localAppDataRoot: string;
  desktopAppDataDir: string;
  appDataIsolation: DesktopAppDataIsolation | null;
  tempRootExistsBeforeCleanup: boolean;
  tempRootExistsAfterCleanup: boolean;
  probeBefore: unknown;
  installPrevious: unknown;
  previousHealth: unknown;
  createProjectResult: unknown;
  previousProjectsBeforeCreate: unknown;
  previousProjects: unknown;
  installCurrent: unknown;
  currentHealth: unknown;
  currentProjects: unknown;
  uninstall: unknown;
  findings: Finding[];
}) {
  const rows = summary.findings.map((finding) => `| ${finding.severity} | ${finding.id} | ${finding.message} |`).join("\n");
  return `# Upgrade Smoke Report

Generated: ${summary.generatedAt}
Result: ${summary.ok ? "PASS" : "FAIL"}
Root: \`${summary.rootDir}\`

## Installers

- from version: ${summary.previousVersion}
- from installer: \`${summary.previousInstaller}\`
- to version: ${summary.currentVersion}
- to installer: \`${summary.currentInstaller}\`
- install dir: \`${summary.installDir}\`
- temp root: \`${summary.tempRoot}\`
- APPDATA root: \`${summary.appDataRoot}\`
- LOCALAPPDATA root: \`${summary.localAppDataRoot}\`
- desktop app data dir: \`${summary.desktopAppDataDir}\`
- desktop app data isolation: \`${JSON.stringify(summary.appDataIsolation)}\`
- temp root existed before cleanup: ${summary.tempRootExistsBeforeCleanup ? "yes" : "no"}
- temp root exists after cleanup: ${summary.tempRootExistsAfterCleanup ? "yes" : "no"}

## Process Results

- api health before launch: \`${JSON.stringify(summary.probeBefore)}\`
- install previous: \`${JSON.stringify(summary.installPrevious)}\`
- previous health: \`${JSON.stringify(summary.previousHealth)}\`
- previous projects before create: \`${JSON.stringify(summary.previousProjectsBeforeCreate)}\`
- create project: \`${JSON.stringify(summary.createProjectResult)}\`
- previous projects: \`${JSON.stringify(summary.previousProjects)}\`
- install current: \`${JSON.stringify(summary.installCurrent)}\`
- current health: \`${JSON.stringify(summary.currentHealth)}\`
- current projects: \`${JSON.stringify(summary.currentProjects)}\`
- uninstall: \`${JSON.stringify(summary.uninstall)}\`

## Findings

| Severity | ID | Message |
| --- | --- | --- |
${rows || "| none | none | No findings |"}
`;
}
