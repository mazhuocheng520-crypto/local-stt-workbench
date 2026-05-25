import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { createProjectRequestSchema } from "@local-stt/shared";
import { getProjectDataDir, getProjectRawDir } from "../config/paths.js";
import { db } from "../db/client.js";
import { createAuditLog } from "../services/audit.js";
import {
  mediaFiles,
  projects,
  transcriptJobs,
  transcriptRevisions,
  transcriptSegments,
  type ProjectRow,
} from "../db/schema.js";
import { badRequest, notFound, unsupportedMediaType } from "../http/errors.js";
import { abortMediaConversion, enqueueMediaConversion } from "../services/media-processing.js";
import { getLatestJobForMedia } from "../services/transcription.js";
import { nowIso } from "../utils/time.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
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

  app.get("/api/projects", async () => {
    const rows = db.select().from(projects).orderBy(desc(projects.createdAt)).all();
    return rows
      .map((project) => buildProjectListItem(project))
      .sort((a, b) => Date.parse(b.latestJobUpdatedAt ?? b.updatedAt) - Date.parse(a.latestJobUpdatedAt ?? a.updatedAt));
  });

  app.get("/api/projects/recent-jobs", async () => {
    return db
      .select()
      .from(transcriptJobs)
      .orderBy(desc(transcriptJobs.updatedAt))
      .limit(20)
      .all()
      .map((job) => {
        const mediaFile = db.select().from(mediaFiles).where(eq(mediaFiles.id, job.mediaFileId)).get();
        if (!mediaFile) {
          return null;
        }
        const project = db.select().from(projects).where(eq(projects.id, mediaFile.projectId)).get();
        if (!project) {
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
    const project = db.select().from(projects).where(eq(projects.id, params.id)).get();

    if (!project) {
      throw notFound("项目不存在");
    }

    const projectMediaFiles = db
      .select()
      .from(mediaFiles)
      .where(eq(mediaFiles.projectId, params.id))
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
    const project = db.select().from(projects).where(eq(projects.id, params.id)).get();

    if (!project) {
      throw notFound("项目不存在");
    }

    const projectMediaFiles = db
      .select({ id: mediaFiles.id })
      .from(mediaFiles)
      .where(eq(mediaFiles.projectId, params.id))
      .all();

    for (const mediaFile of projectMediaFiles) {
      abortMediaConversion(mediaFile.id);
    }

    createAuditLog({
      action: "delete",
      entityType: "project",
      entityId: project.id,
      entityName: project.name,
      changes: { deleted: { name: project.name, description: project.description, mediaCount: projectMediaFiles.length } },
    });

    db.delete(projects).where(eq(projects.id, params.id)).run();
    await rm(getProjectDataDir(params.id), { recursive: true, force: true });

    return reply.code(204).send();
  });

  app.delete("/api/projects/batch", async (request, reply) => {
    const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(50) }).parse(request.body);
    const deletedIds: string[] = [];

    for (const id of body.ids) {
      const project = db.select().from(projects).where(eq(projects.id, id)).get();
      if (!project) {
        continue;
      }

      const projectMediaFiles = db
        .select({ id: mediaFiles.id })
        .from(mediaFiles)
        .where(eq(mediaFiles.projectId, id))
        .all();

      for (const mediaFile of projectMediaFiles) {
        abortMediaConversion(mediaFile.id);
      }

      createAuditLog({
        action: "delete",
        entityType: "project",
        entityId: project.id,
        entityName: project.name,
        changes: { deleted: { name: project.name, mediaCount: projectMediaFiles.length } },
      });

      db.delete(projects).where(eq(projects.id, id)).run();
      await rm(getProjectDataDir(id), { recursive: true, force: true });
      deletedIds.push(id);
    }

    return reply.send({ deletedCount: deletedIds.length, deletedIds });
  });

  app.post("/api/projects/:id/media", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const project = db.select().from(projects).where(eq(projects.id, params.id)).get();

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

    const fileStat = await stat(originalPath);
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
    const mediaFile = db.select().from(mediaFiles).where(eq(mediaFiles.id, params.id)).get();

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
      .where(and(eq(mediaFiles.id, params.id), eq(mediaFiles.status, "converted")))
      .get();

    if (!mediaFile?.audioPath) {
      throw notFound("可播放音频不存在");
    }

    const fileStat = await stat(mediaFile.audioPath);
    const contentType = mediaFile.audioPath.endsWith(".mp3") ? "audio/mpeg" : "audio/wav";
    const fileSize = fileStat.size;
    const range = request.headers.range;

    reply.header("Accept-Ranges", "bytes");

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

function buildProjectListItem(project: ProjectRow) {
  const projectMediaFiles = db
    .select()
    .from(mediaFiles)
    .where(eq(mediaFiles.projectId, project.id))
    .orderBy(desc(mediaFiles.updatedAt))
    .all();
  const jobsWithMedia = projectMediaFiles.flatMap((mediaFile) =>
    db
      .select()
      .from(transcriptJobs)
      .where(eq(transcriptJobs.mediaFileId, mediaFile.id))
      .all()
      .map((job) => ({ job, mediaFile }))
  );
  jobsWithMedia.sort((a, b) => Date.parse(b.job.updatedAt) - Date.parse(a.job.updatedAt));
  const latest = jobsWithMedia[0] ?? null;
  const latestMedia = latest?.mediaFile ?? projectMediaFiles[0] ?? null;
  const segmentCounts = latest ? getSegmentCounts(latest.job.id) : { total: 0, edited: 0 };
  const revisionCount = jobsWithMedia.reduce(
    (count, item) =>
      count +
      db
        .select({ id: transcriptRevisions.id })
        .from(transcriptRevisions)
        .where(eq(transcriptRevisions.jobId, item.job.id))
        .all().length,
    0
  );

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
    latestSummaryOverview: latest ? getLatestSummaryOverview(latest.job.id) : null,
    segmentCount: segmentCounts.total,
    editedSegmentCount: segmentCounts.edited,
    transcriptJobCount: jobsWithMedia.length,
    revisionCount,
  };
}

function getSegmentCounts(jobId: string) {
  const rows = db
    .select({ edited: transcriptSegments.edited })
    .from(transcriptSegments)
    .where(eq(transcriptSegments.transcriptJobId, jobId))
    .all();
  return {
    total: rows.length,
    edited: rows.filter((row) => row.edited).length,
  };
}

function getLatestSummaryOverview(jobId: string) {
  const revision = db
    .select()
    .from(transcriptRevisions)
    .where(eq(transcriptRevisions.jobId, jobId))
    .orderBy(desc(transcriptRevisions.createdAt))
    .all()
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
