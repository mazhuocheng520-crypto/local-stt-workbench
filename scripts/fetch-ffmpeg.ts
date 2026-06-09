import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type RuntimeDetails = {
  path: string;
  sizeBytes: number;
  sha256: string;
  version: string;
  configuration: string | null;
};

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultUrl = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n7.1-latest-win64-lgpl-7.1.zip";
const url = readArg("--url") ?? process.env.FFMPEG_DOWNLOAD_URL ?? defaultUrl;
const toolsDir = resolve(readArg("--tools-dir") ?? process.env.FFMPEG_TOOLS_DIR ?? join(rootDir, ".codex-run", "tools"));
const archivePath = resolve(readArg("--archive") ?? process.env.FFMPEG_ARCHIVE_PATH ?? join(toolsDir, "ffmpeg-lgpl.zip"));
const ffmpegPath = resolve(readArg("--ffmpeg-out") ?? process.env.FFMPEG_DOWNLOAD_OUT ?? join(toolsDir, "ffmpeg.exe"));
const ffprobePath = resolve(readArg("--ffprobe-out") ?? process.env.FFPROBE_DOWNLOAD_OUT ?? join(toolsDir, "ffprobe.exe"));
const manifestPath = resolve(readArg("--manifest") ?? process.env.FFMPEG_METADATA_PATH ?? join(toolsDir, "ffmpeg-lgpl-manifest.json"));

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  if (process.platform !== "win32" && !readFlag("--allow-non-windows")) {
    throw new Error("fetch-ffmpeg currently prepares Windows ffmpeg.exe and ffprobe.exe. Pass --allow-non-windows only for explicit cross-build preparation.");
  }

  const force = readFlag("--force");
  if (!force && (await existingUsable())) {
    const manifest = await writeMetadata({ reused: true, archiveSha256: await optionalFileSha256(archivePath) });
    console.log(JSON.stringify({ ok: true, reused: true, ...manifest }, null, 2));
    return;
  }

  await mkdir(toolsDir, { recursive: true });
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(`Failed to download FFmpeg: ${response.status} ${response.statusText}`);
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 10 * 1024 * 1024) {
    throw new Error(`Downloaded FFmpeg archive is unexpectedly small: ${bytes.length} bytes`);
  }
  await writeFile(archivePath, bytes);

  const extractDir = join(toolsDir, `ffmpeg-lgpl-extract-${process.pid}`);
  await rm(extractDir, { recursive: true, force: true });
  await mkdir(extractDir, { recursive: true });

  try {
    expandArchive(archivePath, extractDir);
    const extractedFfmpeg = await findFile(extractDir, "ffmpeg.exe");
    const extractedFfprobe = await findFile(extractDir, "ffprobe.exe");
    if (!extractedFfmpeg || !extractedFfprobe) {
      throw new Error(`FFmpeg archive did not contain both ffmpeg.exe and ffprobe.exe: ${archivePath}`);
    }

    await copyFile(extractedFfmpeg, ffmpegPath);
    await copyFile(extractedFfprobe, ffprobePath);
  } finally {
    await rm(extractDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  const manifest = await writeMetadata({ reused: false, archiveSha256: createHash("sha256").update(bytes).digest("hex") });
  console.log(JSON.stringify({ ok: true, reused: false, ...manifest }, null, 2));
}

async function existingUsable() {
  if (!existsSync(ffmpegPath) || !existsSync(ffprobePath)) {
    return false;
  }
  try {
    assertReviewedBuild(await describeRuntime(ffmpegPath));
    assertReviewedBuild(await describeRuntime(ffprobePath));
    return true;
  } catch {
    return false;
  }
}

async function writeMetadata(options: { reused: boolean; archiveSha256: string | null }) {
  const ffmpeg = await describeRuntime(ffmpegPath);
  const ffprobe = await describeRuntime(ffprobePath);
  assertReviewedBuild(ffmpeg);
  assertReviewedBuild(ffprobe);

  const archive = existsSync(archivePath)
    ? {
        path: archivePath,
        sizeBytes: (await stat(archivePath)).size,
        sha256: options.archiveSha256 ?? (await fileSha256(archivePath)),
      }
    : null;

  const baseMetadata = {
    generatedAt: new Date().toISOString(),
    reused: options.reused,
    source: "BtbN/FFmpeg-Builds",
    url,
    assetName: basename(url),
    archive,
  };
  const manifest = {
    ...baseMetadata,
    ffmpeg,
    ffprobe,
  };

  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  await writeFile(`${ffmpegPath}.sha256.json`, `${JSON.stringify({ ...baseMetadata, tool: "ffmpeg", ...ffmpeg }, null, 2)}\n`, "utf8");
  await writeFile(`${ffprobePath}.sha256.json`, `${JSON.stringify({ ...baseMetadata, tool: "ffprobe", ...ffprobe }, null, 2)}\n`, "utf8");

  return { manifestPath, ffmpegMetadataPath: `${ffmpegPath}.sha256.json`, ffprobeMetadataPath: `${ffprobePath}.sha256.json`, ...manifest };
}

async function describeRuntime(path: string): Promise<RuntimeDetails> {
  const info = await stat(path);
  const result = spawnSync(path, ["-version"], { encoding: "utf8", timeout: 15000, windowsHide: true });
  if (result.status !== 0) {
    throw new Error(`Unable to read FFmpeg runtime version: ${path}; ${result.stderr.trim() || result.stdout.trim() || result.error?.message || `exit ${result.status}`}`);
  }

  const output = `${result.stdout}\n${result.stderr}`;
  const version = firstNonEmptyLine(output);
  if (!version) {
    throw new Error(`FFmpeg runtime returned no version output: ${path}`);
  }

  return {
    path,
    sizeBytes: info.size,
    sha256: await fileSha256(path),
    version,
    configuration: readFfmpegConfiguration(output),
  };
}

function assertReviewedBuild(details: RuntimeDetails) {
  const configuration = details.configuration ?? "";
  if (configuration.includes("--enable-gpl")) {
    throw new Error(`Refusing GPL-enabled FFmpeg runtime: ${details.path}`);
  }
  if (configuration.includes("--enable-nonfree")) {
    throw new Error(`Refusing nonfree FFmpeg runtime: ${details.path}`);
  }
}

function expandArchive(path: string, destination: string) {
  const command = [
    "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;",
    `$ErrorActionPreference='Stop';`,
    `Expand-Archive -LiteralPath ${quotePowerShellString(path)} -DestinationPath ${quotePowerShellString(destination)} -Force`,
  ].join(" ");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
  });
  if (result.status !== 0) {
    throw new Error(`Failed to expand FFmpeg archive: ${result.stderr.trim() || result.stdout.trim() || result.error?.message || `exit ${result.status}`}`);
  }
}

async function findFile(path: string, name: string): Promise<string | null> {
  const entries = await readdir(path, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(path, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) {
      return fullPath;
    }
    if (entry.isDirectory()) {
      const found = await findFile(fullPath, name);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

async function optionalFileSha256(path: string) {
  try {
    return await fileSha256(path);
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

function quotePowerShellString(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}

function readArg(name: string) {
  const prefix = `${name}=`;
  return process.argv.slice(2).find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function readFlag(name: string) {
  return process.argv.slice(2).includes(name);
}
