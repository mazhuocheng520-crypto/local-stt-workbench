import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { basename, extname, join } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { getProjectRawDir } from "../config/paths.js";
import { timeouts } from "../config/timeouts.js";
import { db } from "../db/client.js";
import { mediaFiles, projects } from "../db/schema.js";
import { HttpError, badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import { convertMediaNow } from "./media-processing.js";
import { resolveRuntimeToolBinary } from "./runtime-tools.js";
import { readEffectiveSettings } from "./settings.js";
import { createTranscriptJob } from "./transcription.js";
import type { TranscriptTransport } from "./transcript-provider.js";

const maxUrlDurationSec = 5 * 60 * 60;
const maxYtDlpFileSize = "2G";

export type UrlImportCookiesSource = "browser:firefox" | "browser:chrome" | "browser:edge" | "file" | "none";

export type ImportUrlInput = {
  projectId: string;
  url: string;
  overwrite?: boolean;
  autoTranscribe?: boolean;
  transport?: TranscriptTransport;
  dictionaryIds?: string[];
  includeProjectTerms?: boolean;
  cookiesSource?: UrlImportCookiesSource;
};

export type UrlImportOptions = {
  projectId: string;
  url: string;
  mediaId?: string;
  cookiesSource?: UrlImportCookiesSource;
  ytDlpPath?: string;
};

export type UrlImportResult = {
  filePath: string;
  title: string;
  durationSec: number | null;
  thumbnail?: string;
  uploader?: string;
};

export type ImportUrlPlatform = "douyin" | "bilibili" | "xiaoyuzhou" | "ximalaya" | "zhihu" | "youtube" | "generic";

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
  thumbnail?: string;
  uploader?: string;
};

type YtDlpRunResult = {
  stdout: string;
  stderr: string;
};

export class UrlImportError extends HttpError {
  constructor(
    code: string,
    message: string,
    readonly docsUrl?: string,
    statusCode = 400
  ) {
    super(statusCode, code, message);
  }
}

export function detectImportUrlPlatform(input: string): ImportUrlPlatform | null {
  const host = parseUrl(input)?.hostname.replace(/^www\./, "").toLowerCase();
  if (!host) return null;
  if (matchesDomain(host, "douyin.com") || matchesDomain(host, "iesdouyin.com") || matchesDomain(host, "amemv.com")) return "douyin";
  if (matchesDomain(host, "bilibili.com") || host === "b23.tv") return "bilibili";
  if (matchesDomain(host, "xiaoyuzhoufm.com") || matchesDomain(host, "xyzcdn.net") || matchesDomain(host, "xyz.fm")) return "xiaoyuzhou";
  if (matchesDomain(host, "ximalaya.com")) return "ximalaya";
  if (matchesDomain(host, "zhihu.com") || host === "zhi.hu") return "zhihu";
  if (matchesDomain(host, "youtube.com") || host === "youtu.be") return "youtube";
  return process.env.URL_IMPORT_ALLOW_GENERIC === "true" ? "generic" : null;
}

export function normalizeImportUrl(input: string) {
  const parsed = parseUrl(input);
  if (!parsed) {
    throw badRequest("请输入有效链接");
  }
  parsed.hash = "";
  return parsed.toString();
}

export async function createMediaFromUrlImport(input: ImportUrlInput, logger?: Logger) {
  const project = db.select().from(projects).where(and(eq(projects.id, input.projectId), isNull(projects.deletedAt))).get();
  if (!project) {
    throw notFound("项目不存在");
  }

  const sourceUrl = normalizeImportUrl(input.url);
  await assertSafeImportUrl(sourceUrl);
  const platform = detectImportUrlPlatform(sourceUrl);
  if (!platform) {
    throw badRequest("请输入有效链接");
  }

  const ytDlpPath = await resolveYtDlpBinary();
  if (!ytDlpPath) {
    throw new UrlImportError(
      "YT_DLP_NOT_FOUND",
      "未检测到 yt-dlp。请先安装 yt-dlp（推荐独立 exe，不需要 Python）",
      "https://github.com/yt-dlp/yt-dlp#installation",
      424
    );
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
    ...resolveUrlImportTranscriptionOptions(input),
    cookiesSource: input.cookiesSource,
    ytDlpPath,
    logger,
  });

  return { ...mediaFile, importPlatform: platform, duplicate: Boolean(duplicate) };
}

export async function importMediaFromUrl(options: UrlImportOptions): Promise<UrlImportResult> {
  const url = normalizeImportUrl(options.url);
  await assertSafeImportUrl(url);
  const platform = detectImportUrlPlatform(url);
  if (!platform) {
    throw badRequest("请输入有效链接");
  }

  const ytDlpPath = options.ytDlpPath ?? (await resolveYtDlpBinary());
  if (!ytDlpPath) {
    throw new UrlImportError(
      "YT_DLP_NOT_FOUND",
      "未检测到 yt-dlp。请先安装 yt-dlp（推荐独立 exe，不需要 Python）",
      "https://github.com/yt-dlp/yt-dlp#installation",
      424
    );
  }

  const rawDir = getProjectRawDir(options.projectId);
  const tmpDir = join(rawDir, ".import-tmp", options.mediaId ?? randomUUID());
  await mkdir(tmpDir, { recursive: true });

  try {
    const cookiesSource = normalizeCookiesSource(options.cookiesSource ?? readEffectiveSettings()["urlImport.cookiesSource"]);
    const info = await readUrlInfo(ytDlpPath, url, cookiesSource);
    if (typeof info.duration === "number" && info.duration > maxUrlDurationSec) {
      throw new UrlImportError("TOO_LONG", "视频时长超过 5 小时，请直接下载后上传文件");
    }

    const download = await runYtDlp(
      ytDlpPath,
      buildYtDlpDownloadArgs({
        url,
        outDir: tmpDir,
        cookiesSource,
      }),
      { timeoutMs: timeouts.urlImportMs }
    );
    const tempFilePath = parseDownloadedFilePath(download.stdout) ?? (await findDownloadedMediaFile(tmpDir));
    if (!tempFilePath) {
      throw new UrlImportError("OUTPUT_NOT_FOUND", "下载完成但没有找到输出文件，请检查 yt-dlp 和 FFmpeg 是否可用");
    }

    const finalPath = join(rawDir, `${options.mediaId ?? randomUUID()}.mp3`);
    await rm(finalPath, { force: true });
    await rename(tempFilePath, finalPath);

    return {
      filePath: finalPath,
      title: sanitizeMediaTitle(info.title || info.fulltitle || basename(finalPath, extname(finalPath))),
      durationSec: typeof info.duration === "number" && Number.isFinite(info.duration) ? info.duration : null,
      thumbnail: info.thumbnail,
      uploader: info.uploader,
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

export async function readUrlImportInfo(url: string, cookiesSource?: UrlImportCookiesSource) {
  const normalizedUrl = normalizeImportUrl(url);
  await assertSafeImportUrl(normalizedUrl);
  const ytDlpPath = await resolveYtDlpBinary();
  if (!ytDlpPath) {
    throw new UrlImportError(
      "YT_DLP_NOT_FOUND",
      "未检测到 yt-dlp。请先安装 yt-dlp（推荐独立 exe，不需要 Python）",
      "https://github.com/yt-dlp/yt-dlp#installation",
      424
    );
  }
  return readUrlInfo(ytDlpPath, normalizedUrl, cookiesSource);
}

async function runUrlImport(
  mediaId: string,
  options: {
    url: string;
    platform: ImportUrlPlatform;
    autoTranscribe: boolean;
    transport: TranscriptTransport;
    dictionaryIds: string[];
    includeProjectTerms: boolean;
    cookiesSource?: UrlImportCookiesSource;
    ytDlpPath: string;
    logger?: Logger;
  }
) {
  try {
    const media = db.select().from(mediaFiles).where(and(eq(mediaFiles.id, mediaId), isNull(mediaFiles.deletedAt))).get();
    if (!media) return;

    await mkdir(getProjectRawDir(media.projectId), { recursive: true });
    options.logger?.info({ mediaId, platform: options.platform }, "url import download started");
    const imported = await importMediaFromUrl({
      projectId: media.projectId,
      mediaId,
      url: options.url,
      cookiesSource: options.cookiesSource,
      ytDlpPath: options.ytDlpPath,
    });
    const fileStat = await stat(imported.filePath);

    db.update(mediaFiles)
      .set({
        originalName: `${imported.title}.mp3`,
        originalPath: imported.filePath,
        sizeBytes: fileStat.size,
        durationSec: imported.durationSec,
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
      try {
        await createTranscriptJob(mediaId, options.transport, {
          dictionaryIds: options.dictionaryIds,
          includeProjectTerms: options.includeProjectTerms,
          logger: options.logger,
        });
      } catch (error) {
        const message = normalizeUrlImportError(error);
        options.logger?.warn({ mediaId, message, error }, "url import auto transcription skipped");
        db.update(mediaFiles)
          .set({ errorMessage: `自动转写未启动：${message}`, updatedAt: nowIso() })
          .where(eq(mediaFiles.id, mediaId))
          .run();
      }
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

async function readUrlInfo(ytDlpPath: string, url: string, cookiesSource?: UrlImportCookiesSource) {
  const result = await runYtDlp(ytDlpPath, buildYtDlpInfoArgs({ url, cookiesSource }), { timeoutMs: timeouts.urlImportRequestMs });
  const jsonText = extractLastJsonObject(result.stdout);
  if (!jsonText) {
    throw new UrlImportError("METADATA_PARSE_FAILED", "yt-dlp 没有返回可解析的视频信息，请升级 yt-dlp 后重试");
  }
  return JSON.parse(jsonText) as YtDlpInfo;
}

export function buildYtDlpInfoArgs(input: { url: string; cookiesSource?: UrlImportCookiesSource }) {
  return [
    "--dump-single-json",
    "--skip-download",
    "--no-warnings",
    "--no-playlist",
    "--max-filesize",
    maxYtDlpFileSize,
    ...buildPlatformHeaderArgs(input.url),
    ...buildCookiesArgs(input.cookiesSource),
    input.url,
  ];
}

export function buildYtDlpDownloadArgs(input: { url: string; outDir: string; cookiesSource?: UrlImportCookiesSource }) {
  return [
    "-x",
    "--audio-format",
    "mp3",
    "--audio-quality",
    "64K",
    "-o",
    join(input.outDir, "%(title).200B.%(ext)s"),
    "--print",
    "after_move:filepath",
    "--no-warnings",
    "--no-playlist",
    "--max-filesize",
    maxYtDlpFileSize,
    "--windows-filenames",
    "--restrict-filenames",
    ...buildPlatformHeaderArgs(input.url),
    ...buildCookiesArgs(input.cookiesSource),
    input.url,
  ];
}

function buildPlatformHeaderArgs(url: string) {
  if (detectImportUrlPlatform(url) === "bilibili") {
    return ["--add-header", "Origin:https://www.bilibili.com"];
  }
  return [];
}

function buildCookiesArgs(cookiesSource?: UrlImportCookiesSource) {
  const source = normalizeCookiesSource(cookiesSource);
  if (source.startsWith("browser:")) {
    return ["--cookies-from-browser", source.split(":")[1] ?? ""];
  }
  if (source === "file") {
    const cookiesPath = readEffectiveSettings()["urlImport.cookiesFile"];
    if (cookiesPath && existsSync(cookiesPath)) {
      return ["--cookies", cookiesPath];
    }
  }
  return [];
}

function resolveUrlImportTranscriptionOptions(input: Pick<ImportUrlInput, "autoTranscribe" | "transport" | "dictionaryIds" | "includeProjectTerms">) {
  return {
    autoTranscribe: input.autoTranscribe ?? false,
    transport: input.transport ?? "standard",
    dictionaryIds: input.dictionaryIds ?? [],
    includeProjectTerms: input.includeProjectTerms !== false,
  };
}

export function classifyYtDlpError(stderr: string) {
  const text = stderr.toLowerCase();
  if (text.includes("precondition failed") || text.includes("http error 412")) {
    return {
      code: "LOGIN_REQUIRED",
      message: "B站返回 412 风控。请确认 yt-dlp 已更新；仍失败时到设置页配置「URL 导入 · 登录态」后重试",
    };
  }
  if (text.includes("login required") || text.includes("private video") || text.includes("403") || text.includes("cookies")) {
    return {
      code: "LOGIN_REQUIRED",
      message: "该视频需要登录才能下载。请到设置页配置「URL 导入 · 登录态」后重试",
    };
  }
  if (text.includes("video unavailable") || text.includes("not available") || text.includes("has been removed")) {
    return {
      code: "VIDEO_UNAVAILABLE",
      message: "视频不可用，可能已删除、地区限制或链接无效",
    };
  }
  if (text.includes("unsupported url") || text.includes("no suitable extractor")) {
    return {
      code: "PLATFORM_UNSUPPORTED",
      message: "该平台 yt-dlp 暂不支持。请升级 yt-dlp 或换一个平台链接",
    };
  }
  if (text.includes("filesize") && (text.includes("exceeds") || text.includes("larger than"))) {
    return {
      code: "TOO_LARGE",
      message: "视频超过 2GB，请用浏览器下载后再上传文件",
    };
  }
  if (text.includes("network") || text.includes("connection") || text.includes("timed out") || text.includes("timeout")) {
    return {
      code: "NETWORK",
      message: "网络问题。请检查网络或代理后重试",
    };
  }
  if (text.includes("ffmpeg") && (text.includes("not found") || text.includes("not installed"))) {
    return {
      code: "FFMPEG_NOT_FOUND",
      message: "未检测到 FFmpeg。请先安装 FFmpeg 后再导入链接",
    };
  }
  return {
    code: "UNKNOWN",
    message: `下载失败：${stderr.trim().slice(0, 500) || "yt-dlp 未返回错误详情"}`,
  };
}

export async function resolveYtDlpBinary() {
  return resolveRuntimeToolBinary("yt-dlp");
}

function runYtDlp(binary: string, args: string[], opts: { timeoutMs: number }) {
  return new Promise<YtDlpRunResult>((resolve, reject) => {
    const child = spawn(binary, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback();
    };

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => {
        reject(new UrlImportError("TIMEOUT", "下载超时（默认 90 分钟），请考虑直接下载后上传"));
      });
    }, opts.timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (error) => {
      finish(() => {
        const code = (error as NodeJS.ErrnoException).code;
        reject(
          code === "ENOENT"
            ? new UrlImportError(
                "YT_DLP_NOT_FOUND",
                "未检测到 yt-dlp。请先安装 yt-dlp（推荐独立 exe，不需要 Python）",
                "https://github.com/yt-dlp/yt-dlp#installation",
                424
              )
            : new UrlImportError("SPAWN_FAILED", `执行 yt-dlp 失败：${error.message}`)
        );
      });
    });

    child.on("close", (code) => {
      finish(() => {
        if (code === 0) {
          resolve({ stdout, stderr });
          return;
        }
        const friendly = classifyYtDlpError(stderr);
        reject(new UrlImportError(friendly.code, friendly.message));
      });
    });
  });
}

function parseUrl(input: string) {
  try {
    const parsed = new URL(input.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

function matchesDomain(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
}

async function assertSafeImportUrl(url: string) {
  const parsed = parseUrl(url);
  if (!parsed) {
    throw badRequest("请输入有效链接");
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");
  if (isBlockedHostname(host)) {
    throw badRequest("URL 导入不支持本机或内网地址");
  }

  if (isIP(host)) {
    if (isBlockedIp(host)) {
      throw badRequest("URL 导入不支持本机或内网地址");
    }
    return;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw badRequest("无法解析该链接域名");
  }

  if (addresses.length === 0) {
    throw badRequest("URL 导入不支持本机或内网地址");
  }

  const blockedAddresses = addresses.filter((item) => isBlockedIp(item.address));
  if (blockedAddresses.length > 0 && !isSupportedPlatformProxyFakeIp(url, addresses)) {
    throw badRequest("URL 导入不支持本机或内网地址");
  }
}

function isBlockedHostname(host: string) {
  return host === "localhost" || host.endsWith(".localhost") || host === "metadata.google.internal";
}

function isBlockedIp(value: string) {
  const version = isIP(value);
  if (version === 4) {
    const parts = value.split(".").map((part) => Number.parseInt(part, 10));
    const [a = 0, b = 0] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (version === 6) {
    const normalized = value.toLowerCase();
    if (normalized.startsWith("::ffff:")) {
      return isBlockedIp(normalized.slice("::ffff:".length));
    }
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    );
  }
  return true;
}

function isSupportedPlatformProxyFakeIp(url: string, addresses: Array<{ address: string }>) {
  if (readEffectiveSettings()["urlImport.allowProxyFakeIp"] !== "true") {
    return false;
  }
  const platform = detectImportUrlPlatform(url);
  return Boolean(platform && platform !== "generic" && addresses.every((item) => isProxyFakeIp(item.address)));
}

function isProxyFakeIp(value: string) {
  if (isIP(value) !== 4) {
    return false;
  }
  const [a = 0, b = 0] = value.split(".").map((part) => Number.parseInt(part, 10));
  return a === 198 && (b === 18 || b === 19);
}

function normalizeCookiesSource(value: string | undefined): UrlImportCookiesSource {
  if (value === "browser:firefox" || value === "browser:chrome" || value === "browser:edge" || value === "file" || value === "none") {
    return value;
  }
  return "none";
}

function extractLastJsonObject(stdout: string) {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (line?.startsWith("{") && line.endsWith("}")) {
      return line;
    }
  }
  return null;
}

function parseDownloadedFilePath(stdout: string) {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .reverse()
    .find((line) => line.toLowerCase().endsWith(".mp3") && existsSync(line));
}

async function findDownloadedMediaFile(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith(".mp3")) {
      return join(dir, entry.name);
    }
  }
  return null;
}

function sanitizeMediaTitle(value: string) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001F]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 80) || "url-import";
}

function normalizeUrlImportError(error: unknown) {
  if (error instanceof UrlImportError) {
    return error.message;
  }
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
    return "未检测到 yt-dlp。请先安装 yt-dlp 后重试";
  }
  return message || "URL 导入失败";
}

export const __urlImportTestInternals = {
  runYtDlp,
  normalizeCookiesSource,
  parseDownloadedFilePath,
  assertSafeImportUrl,
  resolveUrlImportTranscriptionOptions,
};
