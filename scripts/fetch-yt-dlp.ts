import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultUrl = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
const outPath = resolve(readArg("--out") ?? process.env.YT_DLP_DOWNLOAD_PATH ?? join(rootDir, ".codex-run", "tools", "yt-dlp.exe"));
const url = readArg("--url") ?? process.env.YT_DLP_DOWNLOAD_URL ?? defaultUrl;
const metadataPath = resolve(readArg("--metadata") ?? process.env.YT_DLP_METADATA_PATH ?? `${outPath}.sha256.json`);

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  if (process.platform !== "win32" && !readFlag("--allow-non-windows")) {
    throw new Error("fetch-yt-dlp currently downloads the Windows yt-dlp.exe asset. Pass --allow-non-windows only for explicit cross-build preparation.");
  }

  const force = readFlag("--force");
  if (!force && (await existingUsable(outPath))) {
    const metadata = await writeChecksumMetadata({ reused: true, url, outPath, metadataPath });
    console.log(JSON.stringify({ ok: true, reused: true, ...metadata }, null, 2));
    return;
  }

  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(`Failed to download yt-dlp: ${response.status} ${response.statusText}`);
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 1024 * 1024) {
    throw new Error(`Downloaded yt-dlp asset is unexpectedly small: ${bytes.length} bytes`);
  }

  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, bytes);
  const metadata = await writeChecksumMetadata({ reused: false, url, outPath, metadataPath });

  console.log(
    JSON.stringify(
      {
        ok: true,
        ...metadata,
      },
      null,
      2
    )
  );
}

async function writeChecksumMetadata(options: { reused: boolean; url: string; outPath: string; metadataPath: string }) {
  const bytes = await readFile(options.outPath);
  const info = await stat(options.outPath);
  const version = readVersion(options.outPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const metadata = {
    generatedAt: new Date().toISOString(),
    reused: options.reused,
    url: options.url,
    outPath: options.outPath,
    sizeBytes: info.size,
    sha256,
    version,
  };
  await mkdir(dirname(options.metadataPath), { recursive: true });
  await writeFile(options.metadataPath, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  return { ...metadata, metadataPath: options.metadataPath };
}

async function existingUsable(path: string) {
  try {
    const info = await stat(path);
    return info.isFile() && info.size > 1024 * 1024 && Boolean(readVersion(path));
  } catch {
    return false;
  }
}

function readVersion(path: string) {
  const result = spawnSync(path, ["--version"], { encoding: "utf8", timeout: 15000 });
  if (result.status !== 0) {
    return null;
  }
  return result.stdout.trim() || result.stderr.trim() || null;
}

function readArg(name: string) {
  const prefix = `${name}=`;
  return process.argv.slice(2).find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? null;
}

function readFlag(name: string) {
  return process.argv.slice(2).includes(name);
}
