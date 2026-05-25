import { spawn } from "node:child_process";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { config } from "dotenv";
import { applyMigrations } from "../apps/api/src/db/client.js";
import { dataDir } from "../apps/api/src/config/paths.js";
import { volcengineProvider } from "../apps/api/src/services/providers.js";
import { buildTranscriptCredentials, readEffectiveSettings } from "../apps/api/src/services/settings.js";
import type { TranscriptSegment } from "../apps/api/src/services/transcript-provider.js";

config({ path: ".env" });
applyMigrations();

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

async function main() {
  const inputPath = process.argv[2];
  if (!inputPath) {
    console.error("用法: pnpm tsx scripts/compare-flash-vs-standard.ts <audio.mp3>");
    process.exit(1);
  }

  const audioStat = await stat(inputPath);
  const durationSec = await runFfprobe(inputPath);
  const creds = buildTranscriptCredentials(readEffectiveSettings());

  const startedAt = safeTimestamp(new Date());
  const outputDir = join(dataDir, "compare", startedAt);
  await mkdir(outputDir, { recursive: true });

  console.log(`开始对比: ${basename(inputPath)}`);
  console.log(`时长: ${Math.round(durationSec)}s, 大小: ${audioStat.size} bytes`);

  const flashPromise = runFlash(inputPath, durationSec, audioStat.size, creds);
  const standardPromise = runStandard(inputPath, durationSec, audioStat.size, creds);
  const [flashSegments, standardSegments] = await Promise.all([flashPromise, standardPromise]);

  const flashText = segmentsToText(flashSegments);
  const standardText = segmentsToText(standardSegments);

  await writeFile(join(outputDir, "flash.md"), segmentsToMarkdown("flash", inputPath, flashSegments), "utf8");
  await writeFile(join(outputDir, "standard.md"), segmentsToMarkdown("standard", inputPath, standardSegments), "utf8");

  const diff = countPositionDiffs(flashText, standardText);
  console.log("");
  console.log(`输出目录: ${outputDir}`);
  console.log(`flash 总字数: ${flashText.length}`);
  console.log(`standard 总字数: ${standardText.length}`);
  console.log(`不同位置数: ${diff}`);
}

async function runFlash(
  audioFilePath: string,
  duration: number,
  sizeBytes: number,
  creds: ReturnType<typeof buildTranscriptCredentials>
) {
  const result = await volcengineProvider.submit(creds, {
    audioFilePath,
    durationSec: duration,
    sizeBytes,
    transport: "flash",
  });
  return result.syncSegments ?? [];
}

async function runStandard(
  audioFilePath: string,
  duration: number,
  sizeBytes: number,
  creds: ReturnType<typeof buildTranscriptCredentials>
) {
  const submit = await volcengineProvider.submit(creds, {
    audioFilePath,
    durationSec: duration,
    sizeBytes,
    transport: "standard",
  });

  for (;;) {
    const result = await volcengineProvider.query(creds, submit.providerTaskId, "standard");
    if (result.status === "succeeded") {
      return result.segments ?? [];
    }
    if (result.status === "failed") {
      throw new Error(result.errorMessage ?? "standard 转写失败");
    }
    await delay(10_000);
  }
}

function segmentsToMarkdown(label: string, filePath: string, segments: TranscriptSegment[]) {
  const lines = [`# ${label}`, "", `文件: ${basename(filePath)}`, "", "## 分段", ""];
  for (const segment of segments) {
    lines.push(`**[${formatMs(segment.startMs)} - ${formatMs(segment.endMs)}]** ${segment.text}`, "");
  }
  return `${lines.join("\n").trim()}\n`;
}

function segmentsToText(segments: TranscriptSegment[]) {
  return segments.map((segment) => segment.text).join("");
}

function countPositionDiffs(left: string, right: string) {
  const length = Math.max(left.length, right.length);
  let diff = 0;
  for (let index = 0; index < length; index += 1) {
    if (left[index] !== right[index]) {
      diff += 1;
    }
  }
  return diff;
}

function runFfprobe(filePath: string) {
  return new Promise<number>((resolve, reject) => {
    const child = spawn("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      filePath,
    ]);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `ffprobe 退出码 ${code}`));
        return;
      }
      const duration = Number.parseFloat(stdout.trim());
      if (!Number.isFinite(duration)) {
        reject(new Error("ffprobe 未能解析音频时长"));
        return;
      }
      resolve(duration);
    });
  });
}

function formatMs(value: number) {
  const seconds = Math.floor(value / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

function safeTimestamp(value: Date) {
  return value.toISOString().replace(/[:.]/g, "-");
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
