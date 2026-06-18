import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { createProjectRequestSchema } from "@local-stt/shared";
import { getProjectRawDir } from "../config/paths.js";
import { db } from "../db/client.js";
import { createAuditLog } from "../services/audit.js";
import {
  mediaFiles,
  projects,
  transcriptJobs,
  transcriptRevisions,
  transcriptSegments,
  type MediaFileRow,
  type ProjectRow,
  type TranscriptJobRow,
  type TranscriptRevisionRow,
} from "../db/schema.js";
import { badRequest, notFound, unsupportedMediaType } from "../http/errors.js";
import { buildFileCacheHeaders, isETagFresh } from "../http/file-cache.js";
import { enqueueMediaConversion } from "../services/media-processing.js";
import { getLatestJobForMedia } from "../services/transcription.js";
import { softDeleteProject } from "../services/trash.js";
import { assertUploadMagicBytes } from "../services/upload-validation.js";
import { nowIso } from "../utils/time.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const projectsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).default(0),
});

const mediaTypeWhitelist = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "video/mp4",
  "video/quicktime",
  "video/x-matroska",
  "audio/x-matroska",
]);

export async function registerProjectRoutes(app: FastifyInstance) {
  app.post("/api/projects", async (request, reply) => {
    const body = createProjectRequestSchema.parse(request.body);
    const timestamp = nowIso();
    const project = {
      id: randomUUID(),
      name: body.name,
      description: body.description ?? null,
      projectType: body.projectType ?? null,
      speaker: body.speaker ?? null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    db.insert(projects).values(project).run();

    createAuditLog({
      action: "create",
      entityType: "project",
      entityId: project.id,
      entityName: project.name,
      changes: { name: project.name, description: project.description, projectType: project.projectType, speaker: project.speaker },
    });

    return reply.code(201).send(project);
  });

  app.get("/api/projects", async (request) => {
    const query = projectsQuerySchema.parse(request.query);
    const rows = db
      .select()
      .from(projects)
      .where(isNull(projects.deletedAt))
      .orderBy(desc(projects.createdAt))
      .limit(query.limit)
      .offset(query.offset)
      .all();
    return buildProjectListItems(rows).sort(
      (a, b) => Date.parse(b.latestJobUpdatedAt ?? b.updatedAt) - Date.parse(a.latestJobUpdatedAt ?? a.updatedAt)
    );
  });

  app.get("/api/projects/recent-jobs", async () => {
    return db
      .select()
      .from(transcriptJobs)
      .where(isNull(transcriptJobs.deletedAt))
      .orderBy(desc(transcriptJobs.updatedAt))
      .limit(20)
      .all()
      .map((job) => {
        const mediaFile = db.select().from(mediaFiles).where(eq(mediaFiles.id, job.mediaFileId)).get();
        if (!mediaFile || mediaFile.deletedAt) {
          return null;
        }
        const project = db.select().from(projects).where(eq(projects.id, mediaFile.projectId)).get();
        if (!project || project.deletedAt) {
          return null;
        }
        return {
          id: job.id,
          projectId: project.id,
          projectName: project.name,
          mediaFileId: mediaFile.id,
          mediaName: mediaFile.originalName,
          status: job.status,
          transport: job.transport,
          provider: job.provider,
          durationSec: mediaFile.durationSec,
          updatedAt: job.updatedAt,
          createdAt: job.createdAt,
        };
      })
      .filter(Boolean);
  });

  app.get("/api/projects/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const project = db.select().from(projects).where(and(eq(projects.id, params.id), isNull(projects.deletedAt))).get();

    if (!project) {
      throw notFound("项目不存在");
    }

    const projectMediaFiles = db
      .select()
      .from(mediaFiles)
      .where(and(eq(mediaFiles.projectId, params.id), isNull(mediaFiles.deletedAt)))
      .orderBy(desc(mediaFiles.createdAt))
      .all();

    return {
      ...project,
      mediaFiles: projectMediaFiles.map((mediaFile) => ({
        ...mediaFile,
        latestJob: getLatestJobForMedia(mediaFile.id) ?? null,
      })),
    };
  });

  app.delete("/api/projects/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const result = await softDeleteProject(params.id);
    const project = result.project;

    createAuditLog({
      action: "delete",
      entityType: "project",
      entityId: project.id,
      entityName: project.name,
      changes: { deleted: { name: project.name, description: project.description, mediaCount: result.mediaCount, softDelete: true } },
    });

    return reply.code(204).send();
  });

  app.delete("/api/projects/batch", async (request, reply) => {
    const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(50) }).parse(request.body);
    const deletedIds: string[] = [];

    for (const id of body.ids) {
      try {
        const result = await softDeleteProject(id);
        createAuditLog({
          action: "delete",
          entityType: "project",
          entityId: result.project.id,
          entityName: result.project.name,
          changes: { deleted: { name: result.project.name, mediaCount: result.mediaCount, softDelete: true } },
        });
        deletedIds.push(id);
      } catch {
        continue;
      }
    }

    return reply.send({ deletedCount: deletedIds.length, deletedIds });
  });

  app.post("/api/projects/:id/media", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const project = db.select().from(projects).where(and(eq(projects.id, params.id), isNull(projects.deletedAt))).get();

    if (!project) {
      throw notFound("项目不存在");
    }

    const uploadedFile = await request.file();
    if (!uploadedFile) {
      throw badRequest("请选择要上传的媒体文件");
    }

    if (!mediaTypeWhitelist.has(uploadedFile.mimetype)) {
      throw unsupportedMediaType(`不支持的文件类型：${uploadedFile.mimetype}`);
    }

    await mkdir(getProjectRawDir(params.id), { recursive: true });

    const id = randomUUID();
    const originalName = basename(uploadedFile.filename || "media-file");
    const safeName = buildSafeFileName(id, originalName);
    const originalPath = join(getProjectRawDir(params.id), safeName);

    let fileStat: Awaited<ReturnType<typeof stat>>;
    try {
      await pipeline(uploadedFile.file, createWriteStream(originalPath));
    } catch (error) {
      await rm(originalPath, { force: true });
      throw error;
    }

    if (uploadedFile.file.truncated) {
      await rm(originalPath, { force: true });
      throw badRequest("文件超过 2GB 上传上限");
    }

    try {
      await assertUploadMagicBytes(originalPath, originalName, uploadedFile.mimetype, "media");
      fileStat = await stat(originalPath);
    } catch (error) {
      await rm(originalPath, { force: true });
      throw error;
    }

    const timestamp = nowIso();
    const mediaFile = {
      id,
      projectId: params.id,
      originalName,
      originalPath,
      audioPath: null,
      audioSizeBytes: null,
      mimeType: uploadedFile.mimetype,
      sizeBytes: fileStat.size,
      durationSec: null,
      status: "uploaded" as const,
      errorMessage: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    db.insert(mediaFiles).values(mediaFile).run();

    createAuditLog({
      action: "upload",
      entityType: "media",
      entityId: mediaFile.id,
      entityName: mediaFile.originalName,
      changes: { projectId: mediaFile.projectId, sizeBytes: mediaFile.sizeBytes, mimeType: mediaFile.mimeType },
    });

    setImmediate(() => {
      enqueueMediaConversion(id);
    });

    return reply.code(201).send(mediaFile);
  });

  app.get("/api/media/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const mediaFile = db.select().from(mediaFiles).where(and(eq(mediaFiles.id, params.id), isNull(mediaFiles.deletedAt))).get();

    if (!mediaFile) {
      throw notFound("媒体文件不存在");
    }

    return {
      ...mediaFile,
      latestJob: getLatestJobForMedia(mediaFile.id) ?? null,
    };
  });

  app.get("/api/media/:id/file", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const mediaFile = db
      .select()
      .from(mediaFiles)
      .where(and(eq(mediaFiles.id, params.id), eq(mediaFiles.status, "converted"), isNull(mediaFiles.deletedAt)))
      .get();

    if (!mediaFile?.audioPath) {
      throw notFound("可播放音频不存在");
    }

    const fileStat = await stat(mediaFile.audioPath);
    const contentType = mediaFile.audioPath.endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
    const fileSize = fileStat.size;
    const range = request.headers.range;
    const cacheHeaders = buildFileCacheHeaders(fileStat);

    reply.header("Accept-Ranges", "bytes");
    reply.header("Cache-Control", cacheHeaders.cacheControl);
    reply.header("ETag", cacheHeaders.etag);
    reply.header("Last-Modified", cacheHeaders.lastModified);

    if (isETagFresh(request.headers["if-none-match"], cacheHeaders.etag)) {
      return reply.code(304).send();
    }

    if (range) {
      const match = range.match(/^bytes=(\d*)-(\d*)$/);
      if (!match) {
        return reply
          .code(416)
          .header("Content-Range", `bytes */${fileSize}`)
          .send();
      }

      const startText = match[1] ?? "";
      const endText = match[2] ?? "";
      let start = startText === "" ? 0 : Number.parseInt(startText, 10);
      let end = endText === "" ? fileSize - 1 : Number.parseInt(endText, 10);

      if (startText === "" && endText !== "") {
        const suffixLength = Number.parseInt(endText, 10);
        start = Math.max(fileSize - suffixLength, 0);
        end = fileSize - 1;
      }

      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= fileSize) {
        return reply
          .code(416)
          .header("Content-Range", `bytes */${fileSize}`)
          .send();
      }

      end = Math.min(end, fileSize - 1);
      return reply
        .code(206)
        .type(contentType)
        .header("Content-Range", `bytes ${start}-${end}/${fileSize}`)
        .header("Content-Length", String(end - start + 1))
        .send(createReadStream(mediaFile.audioPath, { start, end }));
    }

    return reply
      .type(contentType)
      .header("Content-Length", String(fileSize))
      .send(createReadStream(mediaFile.audioPath));
  });
}

function buildSafeFileName(id: string, originalName: string) {
  const extension = extname(originalName);
  const nameWithoutExtension = originalName.slice(0, originalName.length - extension.length);
  const safeBase = nameWithoutExtension.replace(/[^\w.-]+/g, "_").slice(0, 80) || "media";
  return `${id}-${safeBase}${extension}`;
}

function buildProjectListItems(projectRows: ProjectRow[]) {
  if (projectRows.length === 0) {
    return [];
  }

  const projectIds = projectRows.map((project) => project.id);
  const allMediaFiles = db
    .select()
    .from(mediaFiles)
    .where(and(inArray(mediaFiles.projectId, projectIds), isNull(mediaFiles.deletedAt)))
    .orderBy(desc(mediaFiles.updatedAt))
    .all();

  const mediaIds = allMediaFiles.map((mediaFile) => mediaFile.id);
  const allJobs =
    mediaIds.length > 0
      ? db
          .select()
          .from(transcriptJobs)
          .where(and(inArray(transcriptJobs.mediaFileId, mediaIds), isNull(transcriptJobs.deletedAt)))
          .all()
      : [];

  const jobIds = allJobs.map((job) => job.id);
  const allRevisions =
    jobIds.length > 0
      ? db
          .select()
          .from(transcriptRevisions)
          .where(inArray(transcriptRevisions.jobId, jobIds))
          .all()
      : [];

  const jobsByMedia = groupBy(allJobs, (job) => job.mediaFileId);
  const mediaByProject = groupBy(allMediaFiles, (mediaFile) => mediaFile.projectId);
  const revisionsByJob = groupBy(allRevisions, (revision) => revision.jobId);

  const latestJobIds = projectRows
    .map((project) => {
      const projectMediaFiles = mediaByProject.get(project.id) ?? [];
      const jobsWithMedia = jobsWithMediaForProject(projectMediaFiles, jobsByMedia);
      jobsWithMedia.sort((a, b) => Date.parse(b.job.updatedAt) - Date.parse(a.job.updatedAt));
      return jobsWithMedia[0]?.job.id ?? null;
    })
    .filter((id): id is string => Boolean(id));

  const segmentCountsByJob = latestJobIds.length > 0 ? getSegmentCountsForJobs(latestJobIds) : new Map<string, { total: number; edited: number }>();

  return projectRows.map((project) => {
    const projectMediaFiles = mediaByProject.get(project.id) ?? [];
    const jobsWithMedia = jobsWithMediaForProject(projectMediaFiles, jobsByMedia);
    jobsWithMedia.sort((a, b) => Date.parse(b.job.updatedAt) - Date.parse(a.job.updatedAt));
    const latest = jobsWithMedia[0] ?? null;
    const latestMedia = latest?.mediaFile ?? projectMediaFiles[0] ?? null;
    const segmentCounts = latest ? segmentCountsByJob.get(latest.job.id) ?? { total: 0, edited: 0 } : { total: 0, edited: 0 };
    const revisionCount = jobsWithMedia.reduce((count, item) => count + (revisionsByJob.get(item.job.id)?.length ?? 0), 0);

    return {
      ...project,
      mediaCount: projectMediaFiles.length,
      latestMediaId: latestMedia?.id ?? null,
      latestMediaName: latestMedia?.originalName ?? null,
      latestMediaStatus: latestMedia?.status ?? null,
      latestDurationSec: latestMedia?.durationSec ?? null,
      latestJobId: latest?.job.id ?? null,
      latestJobStatus: latest?.job.status ?? null,
      latestJobUpdatedAt: latest?.job.updatedAt ?? latestMedia?.updatedAt ?? project.updatedAt,
      latestSummaryOverview: latest ? getLatestSummaryOverviewFromRows(revisionsByJob.get(latest.job.id) ?? []) : null,
      segmentCount: segmentCounts.total,
      editedSegmentCount: segmentCounts.edited,
      transcriptJobCount: jobsWithMedia.length,
      revisionCount,
    };
  });
}

function jobsWithMediaForProject(
  projectMediaFiles: MediaFileRow[],
  jobsByMedia: Map<string, TranscriptJobRow[]>
) {
  return projectMediaFiles.flatMap((mediaFile) =>
    (jobsByMedia.get(mediaFile.id) ?? []).map((job) => ({ job, mediaFile }))
  );
}

function getSegmentCountsForJobs(jobIds: string[]) {
  const rows = db
    .select({
      jobId: transcriptSegments.transcriptJobId,
      total: sql<number>`count(*)`,
      edited: sql<number>`sum(case when ${transcriptSegments.edited} = 1 then 1 else 0 end)`,
    })
    .from(transcriptSegments)
    .where(inArray(transcriptSegments.transcriptJobId, jobIds))
    .groupBy(transcriptSegments.transcriptJobId)
    .all();

  return new Map(
    rows.map((row) => [
      row.jobId,
      {
        total: Number(row.total),
        edited: Number(row.edited ?? 0),
      },
    ])
  );
}

function groupBy<T>(items: T[], keyFn: (item: T) => string) {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFn(item);
    const group = map.get(key) ?? [];
    group.push(item);
    map.set(key, group);
  }
  return map;
}

function getLatestSummaryOverviewFromRows(revisions: TranscriptRevisionRow[]) {
  const revision = [...revisions]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .find((row) => row.mode === "summary" && row.status === "succeeded");
  return revision ? parseSummaryOverview(revision.contentJson ?? revision.resultJson) : null;
}

function parseSummaryOverview(value: string | null) {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === "object" && "overview" in parsed && typeof parsed.overview === "string") {
      return parsed.overview;
    }
    if (parsed && typeof parsed === "object" && "summary" in parsed && typeof parsed.summary === "string") {
      return parsed.summary;
    }
  } catch {
    return null;
  }
  return null;
}
