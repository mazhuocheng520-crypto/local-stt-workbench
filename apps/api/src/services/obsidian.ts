import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, normalize, relative, resolve } from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db/client.js";
import { mediaFiles, obsidianConfig, transcriptJobs } from "../db/schema.js";
import { badRequest } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import { collectProjectReferenceHotwords } from "./reference-materials.js";
import { exportTranscriptHighlights, exportTranscriptJob, getJob } from "./transcription.js";

export type ObsidianSyncOptions = {
  includeOriginal: boolean;
  includeAiDraft: boolean;
  includeSummary: boolean;
  includeHighlights: boolean;
  appendDailyNote: boolean;
};

const defaultOptions: ObsidianSyncOptions = {
  includeOriginal: true,
  includeAiDraft: true,
  includeSummary: true,
  includeHighlights: true,
  appendDailyNote: false,
};

export function getObsidianConfig() {
  const existing = db.select().from(obsidianConfig).where(eq(obsidianConfig.id, "singleton")).get();
  if (existing) {
    return serializeConfig(existing);
  }
  const timestamp = nowIso();
  db.insert(obsidianConfig)
    .values({
      id: "singleton",
      vaultPath: "",
      subfolder: "听课记/",
      autoSyncEnabled: false,
      syncOptionsJson: JSON.stringify(defaultOptions),
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();
  return serializeConfig(db.select().from(obsidianConfig).where(eq(obsidianConfig.id, "singleton")).get()!);
}

export function saveObsidianConfig(input: {
  vaultPath?: string;
  subfolder?: string;
  autoSyncEnabled?: boolean;
  syncOptions?: Partial<ObsidianSyncOptions>;
}) {
  const current = getObsidianConfig();
  const nextOptions = { ...current.syncOptions, ...input.syncOptions };
  const timestamp = nowIso();
  db.update(obsidianConfig)
    .set({
      vaultPath: input.vaultPath ?? current.vaultPath,
      subfolder: input.subfolder ?? current.subfolder,
      autoSyncEnabled: input.autoSyncEnabled ?? current.autoSyncEnabled,
      syncOptionsJson: JSON.stringify(nextOptions),
      updatedAt: timestamp,
    })
    .where(eq(obsidianConfig.id, "singleton"))
    .run();
  return getObsidianConfig();
}

export function syncJobToObsidian(jobId: string) {
  const config = getObsidianConfig();
  if (!config.vaultPath.trim()) {
    throw badRequest("还没有配置 Obsidian Vault 路径");
  }
  const job = getJob(jobId);
  const media = db.select().from(mediaFiles).where(and(eq(mediaFiles.id, job.mediaFileId), isNull(mediaFiles.deletedAt))).get();
  if (!media) {
    throw badRequest("媒体文件不存在");
  }

  const exportResult = exportTranscriptJob(jobId, "md", {
    includeOriginalSegments: config.syncOptions.includeOriginal,
    includeAiDraft: config.syncOptions.includeAiDraft,
    includeSummary: config.syncOptions.includeSummary,
    includeSpeakerLabels: false,
    includeTimestamps: true,
  });
  let content = withFrontmatter(exportResult.content, {
    project: job.projectName ?? "",
    media: job.mediaName ?? "",
    jobId,
    createdAt: job.createdAt,
  });

  const terms = media.projectId ? collectProjectReferenceHotwords(media.projectId).map((item) => item.word) : [];
  content = addWikiLinks(content, terms);

  if (config.syncOptions.includeHighlights) {
    const highlights = exportTranscriptHighlights(jobId);
    if (!highlights.content.includes("## ")) {
      // 没有标记段时不追加空精华页。
    } else {
      content += `\n\n---\n\n${highlights.content}`;
    }
  }

  const targetDir = resolveInsideVault(config.vaultPath, config.subfolder);
  mkdirSync(targetDir, { recursive: true });
  const targetPath = resolveMarkdownTargetPath(targetDir, `${job.projectName ?? "未命名项目"}-${job.mediaName ?? jobId}.md`, jobId);
  writeFileSync(targetPath, content, "utf8");

  if (config.syncOptions.appendDailyNote) {
    appendDailyNote(config.vaultPath, targetPath, job.mediaName ?? jobId);
  }

  return { path: targetPath };
}

export function syncAllJobsToObsidian() {
  const jobs = db.select().from(transcriptJobs).where(and(eq(transcriptJobs.status, "succeeded"), isNull(transcriptJobs.deletedAt))).all();
  const results: Array<{ jobId: string; path?: string; error?: string }> = [];
  for (const job of jobs) {
    try {
      const result = syncJobToObsidian(job.id);
      results.push({ jobId: job.id, path: result.path });
    } catch (error) {
      results.push({ jobId: job.id, error: error instanceof Error ? error.message : "同步失败" });
    }
  }
  return { total: jobs.length, results };
}

function serializeConfig(row: typeof obsidianConfig.$inferSelect) {
  return {
    id: row.id,
    vaultPath: row.vaultPath,
    subfolder: row.subfolder,
    autoSyncEnabled: row.autoSyncEnabled,
    syncOptions: parseOptions(row.syncOptionsJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function parseOptions(value: string): ObsidianSyncOptions {
  try {
    return { ...defaultOptions, ...(JSON.parse(value) as Partial<ObsidianSyncOptions>) };
  } catch {
    return defaultOptions;
  }
}

function resolveInsideVault(vaultPath: string, subfolder: string) {
  const vault = resolve(vaultPath);
  const target = resolve(vault, normalize(subfolder || ""));
  const rel = relative(vault, target);
  if (rel.startsWith("..") || rel === ".." || resolve(rel) === rel) {
    throw badRequest("同步路径不能在 Vault 外");
  }
  return target;
}

function sanitizeFilename(value: string) {
  return value.replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim().slice(0, 120) || "transcript";
}

function uniqueMarkdownFilename(dir: string, rawName: string) {
  const base = sanitizeFilename(rawName.replace(/\.md$/i, ""));
  let filename = `${base}.md`;
  if (!existsSync(join(dir, filename))) {
    return filename;
  }
  filename = `${base}-${new Date().toISOString().replace(/[:.]/g, "-")}.md`;
  return filename;
}

function resolveMarkdownTargetPath(dir: string, rawName: string, jobId: string) {
  const existing = findExistingWorkbenchNoteForJob(dir, jobId);
  if (existing) {
    return existing;
  }

  const filename = sanitizeFilename(rawName.replace(/\.md$/i, ""));
  const preferredPath = join(dir, `${filename}.md`);
  if (!existsSync(preferredPath)) {
    return preferredPath;
  }

  return join(dir, uniqueMarkdownFilename(dir, rawName));
}

function findExistingWorkbenchNoteForJob(dir: string, jobId: string) {
  try {
    const matches = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
      .map((entry) => join(dir, entry.name))
      .filter((path) => isWorkbenchNoteForJob(path, jobId))
      .map((path) => ({ path, mtimeMs: statSync(path).mtimeMs }))
      .sort((left, right) => right.mtimeMs - left.mtimeMs);
    return matches[0]?.path ?? null;
  } catch {
    return null;
  }
}

function isWorkbenchNoteForJob(path: string, jobId: string) {
  try {
    const content = readFileSync(path, "utf8");
    return content.includes("source: local-stt-workbench") && content.includes(`job_id: ${JSON.stringify(jobId)}`);
  } catch {
    return false;
  }
}

function withFrontmatter(content: string, data: Record<string, string>) {
  const lines = [
    "---",
    `project: ${JSON.stringify(data.project)}`,
    `media: ${JSON.stringify(data.media)}`,
    `job_id: ${JSON.stringify(data.jobId)}`,
    `created_at: ${JSON.stringify(data.createdAt)}`,
    `synced_at: ${JSON.stringify(nowIso())}`,
    "source: local-stt-workbench",
    "---",
    "",
    content,
  ];
  return lines.join("\n");
}

function addWikiLinks(content: string, terms: string[]) {
  let next = content;
  for (const term of terms.slice(0, 500).sort((a, b) => b.length - a.length)) {
    const clean = term.trim();
    if (!clean || next.includes(`[[${clean}]]`)) {
      continue;
    }
    next = next.replace(new RegExp(escapeRegExp(clean), "g"), `[[${clean}]]`);
  }
  return next;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function appendDailyNote(vaultPath: string, targetPath: string, title: string) {
  const today = new Date().toISOString().slice(0, 10);
  const dailyPath = resolveInsideVault(vaultPath, `Daily Notes/${today}.md`);
  if (!existsSync(dailyPath)) {
    return;
  }
  const noteName = sanitizeFilename(basename(targetPath, extname(targetPath)) || title);
  const existing = readFileSync(dailyPath, "utf8");
  if (existing.includes(targetPath) || existing.includes(`[[${noteName}]]`)) {
    return;
  }
  appendFileSync(dailyPath, `\n- [[${noteName}]]：${targetPath}\n`, "utf8");
}
