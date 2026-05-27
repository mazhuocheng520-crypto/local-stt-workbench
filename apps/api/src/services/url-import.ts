import { randomUUID } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { youtubeDl } from "youtube-dl-exec";
import { and, eq, isNull } from "drizzle-orm";
import { getProjectRawDir } from "../config/paths.js";
import { timeouts } from "../config/timeouts.js";
import { db } from "../db/client.js";
import { mediaFiles, projects } from "../db/schema.js";
import { HttpError, badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import { convertMediaNow } from "./media-processing.js";
import { createTranscriptJob } from "./transcription.js";
import type { TranscriptTransport } from "./transcript-provider.js";

const maxUrlDurationSec = 5 * 60 * 60;

export type ImportUrlInput = {
  projectId: string;
  url: string;
  overwrite?: boolean;
  autoTranscribe?: boolean;
  transport?: TranscriptTransport;
};

export type ImportUrlPlatform =
  | "douyin"
  | "bilibili"
  | "xiaoyuzhou"
  | "ximalaya"
  | "zhihu"
  | "youtube";

type Logger = {
  info: (value: unknown, message?: string) => void;
  error: (value: unknown, message?: string) => void;
  warn: (value: unknown, message?: string) => void;
};

type YtDlpInfo = {
  title?: string;
  fulltitle?: string;
  duration?: number;
  webpage_url?: string;
};

export function detectImportUrlPlatform(input: string): ImportUrlPlatform | null {
  const host = parseUrl(input)?.hostname.replace(/^www\./, "").toLowerCase();
  if (!host) return null;
  if (host.includes("douyin.com") || host.includes("iesdouyin.com") || host.includes("amemv.com")) return "douyin";
  if (host.includes("bilibili.com") || host === "b23.tv") return "bilibili";
  if (host.includes("xiaoyuzhoufm.com")) return "xiaoyuzhou";
  if (host.includes("ximalaya.com")) return "ximalaya";
  if (host.includes("zhihu.com") || host === "zhi.hu") return "zhihu";
  if (host.includes("youtube.com") || host === "youtu.be") return "youtube";
  return null;
}

export function normalizeImportUrl(input: string) {
  const parsed = parseUrl(input);
  if (!parsed) {
    throw badRequest("请输入有效链接");
  }
  parsed.hash = "";
  return parsed.toString();
}

export function createMediaFromUrlImport(input: ImportUrlInput, logger?: Logger) {
  const project = db.select().from(projects).where(and(eq(projects.id, input.projectId), isNull(projects.deletedAt))).get();
  if (!project) {
    throw notFound("项目不存在");
  }

  const sourceUrl = normalizeImportUrl(input.url);
  const platform = detectImportUrlPlatform(sourceUrl);
  if (!platform) {
    throw badRequest("暂不支持这个平台，请使用抖音 / B 站 / 小宇宙 / 喜马拉雅 / 知乎视频 / YouTube 链接");
  }

  const duplicate = db
    .select()
    .from(mediaFiles)
    .where(and(eq(mediaFiles.projectId, input.projectId), eq(mediaFiles.sourceUrl, sourceUrl), isNull(mediaFiles.deletedAt)))
    .get();
  if (duplicate && !input.overwrite) {
    throw new HttpError(409, "DUPLICATE_URL", "这个链接已存在，是否覆盖后重新导入？");
  }

  const mediaId = duplicate?.id ?? randomUUID();
  const originalName = `${platform}-url-import.mp3`;
  const originalPath = join(getProjectRawDir(input.projectId), `${mediaId}-url-import.mp3`);
  const timestamp = nowIso();
  const mediaFile = {
    id: mediaId,
    projectId: input.projectId,
    originalName,
    originalPath,
    sourceUrl,
    audioPath: null,
    audioSizeBytes: null,
    mimeType: "audio/mpeg",
    sizeBytes: 0,
    durationSec: null,
    status: "converting" as const,
    errorMessage: null,
    createdAt: duplicate?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };

  if (duplicate) {
    db.update(mediaFiles).set(mediaFile).where(eq(mediaFiles.id, mediaId)).run();
  } else {
    db.insert(mediaFiles).values(mediaFile).run();
  }

  void runUrlImport(mediaId, {
    url: sourceUrl,
    platform,
    autoTranscribe: input.autoTranscribe ?? true,
    transport: input.transport ?? "standard",
    logger,
  });

  return { ...mediaFile, importPlatform: platform, duplicate: Boolean(duplicate) };
}

async function runUrlImport(
  mediaId: string,
  options: { url: string; platform: ImportUrlPlatform; autoTranscribe: boolean; transport: TranscriptTransport; logger?: Logger }
) {
  try {
    const media = db.select().from(mediaFiles).where(and(eq(mediaFiles.id, mediaId), isNull(mediaFiles.deletedAt))).get();
    if (!media) return;

    await mkdir(getProjectRawDir(media.projectId), { recursive: true });
    const info = await readUrlInfo(options.url);
    if (typeof info.duration === "number" && info.duration > maxUrlDurationSec) {
      throw new Error("视频时长超过 5 小时，暂不支持导入");
    }

    const title = sanitizeMediaTitle(info.title || info.fulltitle || basename(media.originalName));
    const outputTemplate = join(getProjectRawDir(media.projectId), `${media.id}.%(ext)s`);
    options.logger?.info({ mediaId, platform: options.platform }, "url import download started");
    await youtubeDl(options.url, {
      noPlaylist: true,
      extractAudio: true,
      audioFormat: "mp3",
      output: outputTemplate,
      noWarnings: true,
      windowsFilenames: true,
      restrictFilenames: true,
    }, { timeout: timeouts.urlImportMs });

    const originalPath = join(getProjectRawDir(media.projectId), `${media.id}.mp3`);
    const fileStat = await stat(originalPath);
    db.update(mediaFiles)
      .set({
        originalName: `${title}.mp3`,
        originalPath,
        sizeBytes: fileStat.size,
        errorMessage: null,
        updatedAt: nowIso(),
      })
      .where(eq(mediaFiles.id, mediaId))
      .run();

    const converted = await convertMediaNow(mediaId);
    if (!converted || converted.status !== "converted") {
      throw new Error(converted?.errorMessage || "URL 音频转换失败");
    }

    if (options.autoTranscribe) {
      await createTranscriptJob(mediaId, options.transport, { logger: options.logger });
    }
  } catch (error) {
    const message = normalizeUrlImportError(error);
    options.logger?.error({ mediaId, message, error }, "url import failed");
    db.update(mediaFiles)
      .set({ status: "failed", errorMessage: message, updatedAt: nowIso() })
      .where(eq(mediaFiles.id, mediaId))
      .run();
  }
}

async function readUrlInfo(url: string) {
  const result = await youtubeDl(url, {
    dumpSingleJson: true,
    skipDownload: true,
    noPlaylist: true,
    noWarnings: true,
  }, { timeout: timeouts.urlImportRequestMs });
  return typeof result === "string" ? (JSON.parse(result) as YtDlpInfo) : (result as YtDlpInfo);
}

function parseUrl(input: string) {
  try {
    const parsed = new URL(input.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

function sanitizeMediaTitle(value: string) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001F]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "url-import";
}

function normalizeUrlImportError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/not found|private|unavailable|404|403/i.test(message)) {
    return "链接失效或没有访问权限";
  }
  if (/unsupported url|no suitable extractor/i.test(message)) {
    return "平台暂不支持或链接格式不正确";
  }
  if (/timed out|timeout/i.test(message)) {
    return "下载超时，请稍后重试";
  }
  if (/ENOENT|yt-dlp/i.test(message)) {
    return "yt-dlp 工具不可用，请重新安装依赖后重试";
  }
  return message || "URL 导入失败";
}
