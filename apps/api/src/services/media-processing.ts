import { spawn } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { getProjectAudioDir } from "../config/paths.js";
import { db } from "../db/client.js";
import { mediaFiles } from "../db/schema.js";
import { nowIso } from "../utils/time.js";
import { resolveRuntimeToolBinary } from "./runtime-tools.js";

type RunningJob = {
  abortController: AbortController;
};

const minimumFfmpegTimeoutMs = 10 * 60 * 1000;
const fallbackFfmpegTimeoutMs = 30 * 60 * 1000;
const maxFfmpegStderrLength = 8 * 1024;
const runningJobs = new Map<string, RunningJob>();

export function enqueueMediaConversion(mediaId: string) {
  if (runningJobs.has(mediaId)) {
    return;
  }

  const abortController = new AbortController();
  runningJobs.set(mediaId, { abortController });

  void convertMedia(mediaId, abortController).finally(() => {
    runningJobs.delete(mediaId);
  });
}

export function abortMediaConversion(mediaId: string) {
  runningJobs.get(mediaId)?.abortController.abort();
}

export async function convertMediaNow(mediaId: string) {
  const abortController = new AbortController();
  await convertMedia(mediaId, abortController);
  return db.select().from(mediaFiles).where(and(eq(mediaFiles.id, mediaId), isNull(mediaFiles.deletedAt))).get() ?? null;
}

async function convertMedia(mediaId: string, abortController: AbortController) {
  const media = db.select().from(mediaFiles).where(and(eq(mediaFiles.id, mediaId), isNull(mediaFiles.deletedAt))).get();

  if (!media) {
    return;
  }

  try {
    db.update(mediaFiles)
      .set({
        status: "converting",
        errorMessage: null,
        updatedAt: nowIso(),
      })
      .where(eq(mediaFiles.id, mediaId))
      .run();

    await mkdir(getProjectAudioDir(media.projectId), { recursive: true });

    const durationSec = await runFfprobe(media.originalPath, abortController.signal);
    const audioPath = join(getProjectAudioDir(media.projectId), `${media.id}.mp3`);
    await runFfmpeg(media.originalPath, audioPath, abortController.signal, durationSec);
    const audioStat = await stat(audioPath);

    db.update(mediaFiles)
      .set({
        audioPath,
        audioSizeBytes: audioStat.size,
        durationSec,
        status: "converted",
        errorMessage: null,
        updatedAt: nowIso(),
      })
      .where(eq(mediaFiles.id, mediaId))
      .run();
  } catch (error) {
    if (abortController.signal.aborted) {
      return;
    }

    const message = error instanceof Error ? error.message : "音频转换失败";
    db.update(mediaFiles)
      .set({
        status: "failed",
        errorMessage: message,
        updatedAt: nowIso(),
      })
      .where(eq(mediaFiles.id, mediaId))
      .run();
  }
}

async function runFfprobe(inputPath: string, signal: AbortSignal) {
  const ffprobe = await resolveRuntimeToolBinary("ffprobe");
  if (!ffprobe) {
    throw new Error("未检测到 FFprobe。请安装 FFmpeg 或使用包含 FFmpeg 的桌面安装包");
  }

  return new Promise<number>((resolve, reject) => {
    const child = spawn(ffprobe, buildFfprobeArgs(inputPath), { signal, windowsHide: true });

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
        reject(new Error("ffprobe 未能解析媒体时长"));
        return;
      }

      resolve(duration);
    });
  });
}

async function runFfmpeg(inputPath: string, outputPath: string, signal: AbortSignal, durationSec?: number | null) {
  const ffmpeg = await resolveRuntimeToolBinary("ffmpeg");
  if (!ffmpeg) {
    throw new Error("未检测到 FFmpeg。请安装 FFmpeg 或使用包含 FFmpeg 的桌面安装包");
  }

  return new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpeg, buildFfmpegArgs(inputPath, outputPath), { signal, windowsHide: true });
    const timeoutMs = calculateFfmpegTimeoutMs(durationSec);

    let stderr = "";
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | null = null;

    const fail = (error: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeout) {
        clearTimeout(timeout);
      }
      reject(error);
    };

    child.stderr.on("data", (chunk: Buffer) => {
      stderr = appendTail(stderr, chunk.toString("utf8"), maxFfmpegStderrLength);
    });

    child.on("error", fail);

    timeout = setTimeout(() => {
      fail(new Error("转码超时，可重试"));
      child.kill("SIGKILL");
    }, timeoutMs);
    timeout.unref();

    child.on("close", (code) => {
      if (timeout) {
        clearTimeout(timeout);
      }
      if (settled) {
        return;
      }
      settled = true;
      if (code !== 0) {
        reject(new Error(lastLines(stderr) || `ffmpeg 退出码 ${code}`));
        return;
      }

      resolve();
    });
  });
}

export function buildFfprobeArgs(inputPath: string) {
  return ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", inputPath];
}

export function buildFfmpegArgs(inputPath: string, outputPath: string) {
  return ["-i", inputPath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "64k", "-y", outputPath];
}

export function calculateFfmpegTimeoutMs(durationSec?: number | null) {
  if (!Number.isFinite(durationSec) || (durationSec ?? 0) <= 0) {
    return fallbackFfmpegTimeoutMs;
  }
  return Math.max(minimumFfmpegTimeoutMs, Math.ceil((durationSec ?? 0) * 2 * 1000));
}

export function lastLines(value: string, count = 8) {
  return value
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-count)
    .join("\n");
}

function appendTail(current: string, next: string, maxLength: number) {
  return `${current}${next}`.slice(-maxLength);
}
