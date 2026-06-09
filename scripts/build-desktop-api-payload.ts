import { spawn, spawnSync } from "node:child_process";
import { copyFile, cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const apiPackageDir = join(rootDir, "apps", "api");
const defaultOutDir = join(rootDir, ".codex-run", "dap");
const outDir = resolve(readArg("--out-dir") ?? process.env.DESKTOP_API_PAYLOAD_DIR ?? defaultOutDir);

type RuntimeToolSpec = {
  id: "ffmpeg" | "ffprobe" | "yt-dlp";
  envName: string;
  targetName: string;
  names: string[];
  versionArgs: string[];
};

type PackageHoistContext = {
  topLevelNodeModulesDir: string;
  hoisted: Map<string, string>;
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const packageRelativeOutDir = join(apiPackageDir, ".codex-run", "dap");
  if (resolve(packageRelativeOutDir) !== outDir) {
    await rm(packageRelativeOutDir, { recursive: true, force: true });
  }
  await rm(outDir, { recursive: true, force: true });
  await mkdir(dirname(outDir), { recursive: true });

  run("pnpm", ["--filter", "@local-stt/shared", "build"]);
  run("pnpm", ["--filter", "@local-stt/api", "build"]);

  const deployTarget = relative(rootDir, outDir) || ".";
  run("pnpm", ["--filter", "@local-stt/api", "deploy", "--prod", "--legacy", deployTarget]);

  await pruneDeployOutput(outDir);
  await materializeMissingWorkspacePackages(outDir);
  await materializeTopLevelRuntimePackages(outDir);
  await materializeSharedRuntimePackage(outDir);
  await materializeNativeRuntimeBindings(outDir);
  const runtimeTools = await copyRuntimeTools(outDir);
  await assertNoNodeModuleSymlinks(outDir);
  await copyFile(process.execPath, join(outDir, process.platform === "win32" ? "node.exe" : "node"));

  const manifest = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    entrypoint: "dist/server.js",
    healthUrl: "http://127.0.0.1:5174/api/health",
    sharedRuntimePackage: "@local-stt/shared/dist/index.js",
    nativeBindings: ["better-sqlite3/build/Release/better_sqlite3.node"],
    runtimeTools,
  };
  await writeFile(join(outDir, "desktop-api-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  await verifyPayload(outDir);

  const sizeBytes = await directorySize(outDir);
  console.log(
    JSON.stringify(
      {
        ok: true,
        outDir,
        sizeBytes,
        manifest,
      },
      null,
      2
    )
  );
}

async function pruneDeployOutput(path: string) {
  await Promise.all([
    rm(join(path, ".codex-run"), { recursive: true, force: true }),
    rm(join(path, "coverage"), { recursive: true, force: true }),
    rm(join(path, "src"), { recursive: true, force: true }),
    rm(join(path, "test"), { recursive: true, force: true }),
    rm(join(path, "scripts"), { recursive: true, force: true }),
    rm(join(path, "tsconfig.json"), { force: true }),
    rm(join(path, "vitest.config.ts"), { force: true }),
    rm(join(path, "drizzle.config.ts"), { force: true }),
  ]);
}

async function materializeSharedRuntimePackage(path: string) {
  const sharedDir = join(path, "node_modules", "@local-stt", "shared");
  await ensureLocalPackageCopy(sharedDir, { stripNestedNodeModules: true });

  const sourcePath = join(sharedDir, "src", "index.ts");
  const packageJsonPath = join(sharedDir, "package.json");

  if (!existsSync(sourcePath) || !existsSync(packageJsonPath)) {
    throw new Error(`Deployed @local-stt/shared package is missing source or package.json: ${sharedDir}`);
  }

  const ts = await import("typescript");
  const source = await readFile(sourcePath, "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      isolatedModules: true,
      skipLibCheck: true,
    },
    fileName: sourcePath,
  });

  await mkdir(join(sharedDir, "dist"), { recursive: true });
  await writeFile(join(sharedDir, "dist", "index.js"), output.outputText, "utf8");
  await rm(join(sharedDir, "coverage"), { recursive: true, force: true });
  await rm(join(sharedDir, "src", "index.test.ts"), { force: true });
  await rm(join(sharedDir, "tsconfig.json"), { force: true });
  await rm(join(sharedDir, "vitest.config.ts"), { force: true });

  const packageJson = JSON.parse(await readFile(packageJsonPath, "utf8")) as Record<string, unknown>;
  packageJson.main = "./dist/index.js";
  packageJson.exports = {
    ".": {
      import: "./dist/index.js",
      default: "./dist/index.js",
    },
  };
  delete packageJson.types;
  delete packageJson.devDependencies;
  delete packageJson.scripts;
  await writeFile(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`, "utf8");
}

async function materializeMissingWorkspacePackages(path: string) {
  await materializeMissingTopLevelPackage(path, {
    packageDir: join(path, "node_modules", "@local-stt", "shared"),
    pnpmPrefix: "@local-stt+shared",
    pnpmPackagePath: join("node_modules", "@local-stt", "shared"),
  });
}

async function materializeMissingTopLevelPackage(
  path: string,
  options: { packageDir: string; pnpmPrefix: string; pnpmPackagePath: string }
) {
  if (existsSync(options.packageDir)) {
    return;
  }

  const pnpmDir = join(path, "node_modules", ".pnpm");
  const entries = await readdir(pnpmDir, { withFileTypes: true });
  const entry = entries.find((candidate) => candidate.isDirectory() && candidate.name.startsWith(`${options.pnpmPrefix}@`));
  if (!entry) {
    throw new Error(`Unable to find ${options.pnpmPrefix} in ${pnpmDir}`);
  }

  const sourceDir = join(pnpmDir, entry.name, options.pnpmPackagePath);
  if (!existsSync(sourceDir)) {
    throw new Error(`Unable to find ${options.pnpmPrefix} package dir: ${sourceDir}`);
  }

  await mkdir(dirname(options.packageDir), { recursive: true });
  await cp(sourceDir, options.packageDir, { recursive: true, dereference: true });
}

async function materializeTopLevelRuntimePackages(path: string) {
  const nodeModulesDir = join(path, "node_modules");
  const entries = await readdir(nodeModulesDir, { withFileTypes: true });
  const hoistContext: PackageHoistContext = { topLevelNodeModulesDir: nodeModulesDir, hoisted: new Map() };

  for (const entry of entries) {
    if (entry.name === ".bin" || entry.name === ".pnpm" || entry.name.startsWith(".")) {
      continue;
    }

    const fullPath = join(nodeModulesDir, entry.name);
    if (entry.isDirectory() && entry.name.startsWith("@")) {
      const scopedEntries = await readdir(fullPath, { withFileTypes: true });
      for (const scopedEntry of scopedEntries) {
        if (!scopedEntry.name.startsWith(".")) {
          await ensureLocalPackageCopy(join(fullPath, scopedEntry.name), {}, hoistContext);
        }
      }
    } else {
      const info = await lstat(fullPath).catch(() => null);
      if (info?.isDirectory() || info?.isSymbolicLink()) {
        await ensureLocalPackageCopy(fullPath, {}, hoistContext);
      }
    }
  }

  await rm(join(nodeModulesDir, ".pnpm"), { recursive: true, force: true });
  await rm(join(nodeModulesDir, ".modules.yaml"), { force: true });
}

async function ensureLocalPackageCopy(
  packageDir: string,
  options: { stripNestedNodeModules?: boolean } = {},
  hoistContext?: PackageHoistContext
) {
  const packageInfo = await lstat(packageDir).catch(() => null);
  if (!packageInfo) {
    throw new Error(`Package directory is missing: ${packageDir}`);
  }

  const resolvedPackageDir = await realpath(packageDir);
  const packageName = await readPackageName(resolvedPackageDir);
  if (hoistContext && packageName) {
    hoistContext.hoisted.set(packageName, resolvedPackageDir);
  }
  const materializedDir = `${packageDir}.materialized-${process.pid}`;
  await rm(materializedDir, { recursive: true, force: true });
  await copyPackageWithRuntimeDependencies(resolvedPackageDir, materializedDir, options, new Set(), hoistContext);
  await rm(packageDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  await renameWithRetry(materializedDir, packageDir);
}

async function copyPackageWithRuntimeDependencies(
  sourcePackageDir: string,
  targetPackageDir: string,
  options: { stripNestedNodeModules?: boolean } = {},
  ancestors = new Set<string>(),
  hoistContext?: PackageHoistContext
) {
  const resolvedSource = await realpath(sourcePackageDir).catch(() => sourcePackageDir);
  await cp(resolvedSource, targetPackageDir, { recursive: true, dereference: true });
  await rm(join(targetPackageDir, "node_modules"), { recursive: true, force: true });
  await prunePackageDevFiles(targetPackageDir);

  if (options.stripNestedNodeModules || ancestors.has(resolvedSource)) {
    return;
  }

  const deps = await readRuntimeDependencies(resolvedSource);
  if (deps.length === 0) {
    return;
  }

  const sourceNodeModulesDir = findNearestNodeModulesDir(resolvedSource);
  const nextAncestors = new Set(ancestors);
  nextAncestors.add(resolvedSource);

  for (const depName of deps) {
    const sourceDepDir = join(sourceNodeModulesDir, ...packageNameParts(depName));
    if (!existsSync(sourceDepDir)) {
      continue;
    }
    const resolvedDepSource = await realpath(sourceDepDir).catch(() => sourceDepDir);
    const existingHoist = hoistContext?.hoisted.get(depName);
    if (hoistContext && (!existingHoist || existingHoist === resolvedDepSource)) {
      hoistContext.hoisted.set(depName, resolvedDepSource);
      const hoistedTargetDir = join(hoistContext.topLevelNodeModulesDir, ...packageNameParts(depName));
      const hoistedInfo = await lstat(hoistedTargetDir).catch(() => null);
      if (!hoistedInfo || hoistedInfo.isSymbolicLink()) {
        await rm(hoistedTargetDir, { recursive: true, force: true });
        await mkdir(dirname(hoistedTargetDir), { recursive: true });
        await copyPackageWithRuntimeDependencies(sourceDepDir, hoistedTargetDir, {}, nextAncestors, hoistContext);
      }
      continue;
    }

    const targetDepDir = join(targetPackageDir, "node_modules", ...packageNameParts(depName));
    await mkdir(dirname(targetDepDir), { recursive: true });
    await copyPackageWithRuntimeDependencies(sourceDepDir, targetDepDir, {}, nextAncestors, hoistContext);
  }
}

async function prunePackageDevFiles(packageDir: string) {
  await Promise.all([
    rm(join(packageDir, ".github"), { recursive: true, force: true }),
    rm(join(packageDir, "coverage"), { recursive: true, force: true }),
    rm(join(packageDir, "test"), { recursive: true, force: true }),
    rm(join(packageDir, "tests"), { recursive: true, force: true }),
    rm(join(packageDir, ".nycrc"), { force: true }),
    rm(join(packageDir, ".eslintrc"), { force: true }),
    rm(join(packageDir, "eslint.config.js"), { force: true }),
    rm(join(packageDir, "tsconfig.json"), { force: true }),
    rm(join(packageDir, "vitest.config.ts"), { force: true }),
  ]);
}

async function readPackageName(packageDir: string) {
  try {
    const parsed = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8")) as { name?: unknown };
    return typeof parsed.name === "string" ? parsed.name : null;
  } catch {
    return null;
  }
}

async function readRuntimeDependencies(packageDir: string) {
  const packageJsonPath = join(packageDir, "package.json");
  try {
    const parsed = JSON.parse(await readFile(packageJsonPath, "utf8")) as {
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    return [...new Set([...Object.keys(parsed.dependencies ?? {}), ...Object.keys(parsed.optionalDependencies ?? {})])];
  } catch {
    return [];
  }
}

function findNearestNodeModulesDir(packageDir: string) {
  let current = dirname(packageDir);
  while (current !== dirname(current)) {
    if (basename(current) === "node_modules") {
      return current;
    }
    current = dirname(current);
  }
  return dirname(packageDir);
}

function packageNameParts(name: string) {
  return name.split("/");
}

async function renameWithRetry(from: string, to: string) {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      lastError = error;
      await rm(to, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      await sleep(200);
    }
  }
  throw lastError;
}

async function materializeNativeRuntimeBindings(path: string) {
  const sourcePackageDir = await findPnpmPackageDir(rootDir, "better-sqlite3");
  const targetPackageDir = existsSync(join(path, "node_modules", "better-sqlite3"))
    ? join(path, "node_modules", "better-sqlite3")
    : await findPnpmPackageDir(path, "better-sqlite3");
  const sourceBinding = join(sourcePackageDir, "build", "Release", "better_sqlite3.node");
  const targetBinding = join(targetPackageDir, "build", "Release", "better_sqlite3.node");

  if (!existsSync(sourceBinding)) {
    throw new Error(`Installed better-sqlite3 native binding is missing: ${sourceBinding}`);
  }

  await mkdir(dirname(targetBinding), { recursive: true });
  await copyFile(sourceBinding, targetBinding);
}

async function copyRuntimeTools(path: string) {
  const binDir = join(path, "bin");
  await mkdir(binDir, { recursive: true });
  const copied: Record<string, { source: string; target: string; version: string }> = {};

  for (const spec of runtimeToolSpecs()) {
    const source = await findRuntimeToolSource(spec);
    if (!source) {
      throw new Error(
        `Missing runtime tool ${spec.id}. Set ${spec.envName}, place ${spec.targetName} in .codex-run/tools, or install it on PATH before building the desktop API payload.`
      );
    }

    const resolvedSource = await realpath(source).catch(() => source);
    const target = join(binDir, spec.targetName);
    await copyFile(resolvedSource, target);
    copied[spec.id] = {
      source: resolvedSource,
      target,
      version: verifyRuntimeTool(target, spec),
    };
  }

  return copied;
}

function runtimeToolSpecs(): RuntimeToolSpec[] {
  const exe = process.platform === "win32" ? ".exe" : "";
  return [
    {
      id: "ffmpeg",
      envName: "FFMPEG_PATH",
      targetName: `ffmpeg${exe}`,
      names: process.platform === "win32" ? ["ffmpeg.exe", "ffmpeg"] : ["ffmpeg"],
      versionArgs: ["-version"],
    },
    {
      id: "ffprobe",
      envName: "FFPROBE_PATH",
      targetName: `ffprobe${exe}`,
      names: process.platform === "win32" ? ["ffprobe.exe", "ffprobe"] : ["ffprobe"],
      versionArgs: ["-version"],
    },
    {
      id: "yt-dlp",
      envName: "YT_DLP_PATH",
      targetName: `yt-dlp${exe}`,
      names: process.platform === "win32" ? ["yt-dlp.exe", "yt-dlp"] : ["yt-dlp"],
      versionArgs: ["--version"],
    },
  ];
}

async function findRuntimeToolSource(spec: RuntimeToolSpec) {
  const configured = process.env[spec.envName]?.trim();
  if (configured && existsSync(configured)) {
    return configured;
  }

  for (const name of spec.names) {
    const local = join(rootDir, ".codex-run", "tools", name);
    if (existsSync(local)) {
      return local;
    }
  }

  for (const name of spec.names) {
    const found = findExecutableOnPath(name);
    if (found) {
      return found;
    }
  }

  return null;
}

function findExecutableOnPath(command: string) {
  const locator = process.platform === "win32" ? "where.exe" : "which";
  const result = spawnSync(locator, [command], { encoding: "utf8" });
  if (result.status !== 0 || !result.stdout.trim()) {
    return null;
  }
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && existsSync(line)) ?? null;
}

function verifyRuntimeTool(path: string, spec: RuntimeToolSpec) {
  const result = spawnSync(path, spec.versionArgs, { encoding: "utf8", timeout: 15000 });
  if (result.status !== 0) {
    throw new Error(
      `Runtime tool ${spec.id} failed verification: ${path}; ${result.stderr.trim() || result.stdout.trim() || result.error?.message || `exit ${result.status}`}`
    );
  }

  const output = `${result.stdout}\n${result.stderr}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!output) {
    throw new Error(`Runtime tool ${spec.id} returned no version output: ${path}`);
  }
  return output;
}

async function assertNoNodeModuleSymlinks(path: string) {
  const nodeModulesDir = join(path, "node_modules");
  const symlinks = await collectSymlinks(nodeModulesDir);
  if (symlinks.length > 0) {
    throw new Error(`Desktop API payload still contains node_modules symlinks or junctions: ${symlinks.slice(0, 10).join(", ")}`);
  }
}

async function collectSymlinks(path: string): Promise<string[]> {
  const info = await lstat(path).catch(() => null);
  if (!info) {
    return [];
  }
  if (info.isSymbolicLink()) {
    return [path];
  }
  if (!info.isDirectory()) {
    return [];
  }

  const entries = await readdir(path, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    results.push(...(await collectSymlinks(join(path, entry.name))));
  }
  return results;
}

async function findPnpmPackageDir(baseDir: string, packageName: string) {
  const pnpmDir = join(baseDir, "node_modules", ".pnpm");
  const entries = await readdir(pnpmDir, { withFileTypes: true });
  const entry = entries.find((candidate) => candidate.isDirectory() && candidate.name.startsWith(`${packageName}@`));
  if (!entry) {
    throw new Error(`Unable to find ${packageName} in ${pnpmDir}`);
  }

  const packageDir = join(pnpmDir, entry.name, "node_modules", packageName);
  if (!existsSync(packageDir)) {
    throw new Error(`Unable to find ${packageName} package dir: ${packageDir}`);
  }
  return packageDir;
}

async function verifyPayload(path: string) {
  const nodePath = join(path, process.platform === "win32" ? "node.exe" : "node");
  const serverPath = join(path, "dist", "server.js");
  const migrationsDir = join(path, "drizzle");
  if (!existsSync(nodePath) || !existsSync(serverPath) || !existsSync(migrationsDir)) {
    throw new Error(`Desktop API payload is incomplete: ${path}`);
  }
  for (const spec of runtimeToolSpecs()) {
    const toolPath = join(path, "bin", spec.targetName);
    if (!existsSync(toolPath)) {
      throw new Error(`Desktop API payload runtime tool is missing: ${toolPath}`);
    }
    verifyRuntimeTool(toolPath, spec);
  }

  const port = 57174 + Math.floor(Math.random() * 1000);
  const dataDir = join(rootDir, ".codex-run", `desktop-api-payload-data-${Date.now()}`);
  const child = spawn(nodePath, [serverPath], {
    cwd: path,
    env: {
      ...process.env,
      API_ROOT_DIR: path,
      DATA_DIR: dataDir,
      HOST_API: "127.0.0.1",
      PORT_API: String(port),
      MIGRATIONS_DIR: migrationsDir,
      NODE_ENV: "production",
    },
    stdio: "ignore",
    windowsHide: true,
  });

  try {
    await waitForHealth(`http://127.0.0.1:${port}/api/health`, 30000);
  } finally {
    child.kill();
    await sleep(500);
    if (child.pid && process.platform === "win32") {
      spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { encoding: "utf8" });
    }
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function waitForHealth(url: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        const body = (await response.json()) as {
          ok?: unknown;
          service?: unknown;
          version?: unknown;
          ffmpegAvailable?: unknown;
          ytDlpAvailable?: unknown;
          ytDlpVersion?: unknown;
        };
        if (
          body.ok === true &&
          body.service === "api" &&
          isKnownVersion(body.version) &&
          body.ffmpegAvailable === true &&
          body.ytDlpAvailable === true &&
          isKnownVersion(body.ytDlpVersion)
        ) {
          return;
        }
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(500);
  }
  throw new Error(`Desktop API payload health check failed: ${url}; ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

function isKnownVersion(value: unknown) {
  return typeof value === "string" && value.trim().length > 0 && value !== "unknown";
}

async function directorySize(path: string): Promise<number> {
  const linkInfo = await lstat(path).catch(() => null);
  if (!linkInfo) {
    return 0;
  }
  if (linkInfo.isSymbolicLink()) {
    return linkInfo.size;
  }

  const info = await stat(path).catch(() => null);
  if (!info) {
    return 0;
  }
  if (!info.isDirectory()) {
    return info.size;
  }

  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(path, { withFileTypes: true });
  let total = 0;
  for (const entry of entries) {
    total += await directorySize(join(path, entry.name));
  }
  return total;
}

function run(command: string, args: string[]) {
  const invocation = resolveCommand(command, args);
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: rootDir,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    const detail = result.error ? `; ${result.error.message}` : result.signal ? `; signal ${result.signal}` : "";
    throw new Error(`${invocation.command} ${invocation.args.join(" ")} failed with exit ${result.status}${detail}`);
  }
}

function resolveCommand(command: string, args: string[]) {
  if (command === "pnpm" && process.platform === "win32") {
    const pnpmScript = join(dirname(process.execPath), "node_modules", "pnpm", "bin", "pnpm.cjs");
    if (existsSync(pnpmScript)) {
      return {
        command: process.execPath,
        args: [pnpmScript, ...args],
      };
    }
  }

  return {
    command,
    args,
  };
}

function readArg(name: string) {
  const prefix = `${name}=`;
  return process.argv.slice(2).find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function sleep(ms: number) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}
