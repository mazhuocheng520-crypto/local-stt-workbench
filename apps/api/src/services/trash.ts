import { rm } from "node:fs/promises";
import type { FastifyBaseLogger } from "fastify";
import { and, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { getProjectDataDir } from "../config/paths.js";
import { db } from "../db/client.js";
import { mediaFiles, projects, transcriptJobs, type MediaFileRow, type ProjectRow } from "../db/schema.js";
import { notFound } from "../http/errors.js";
import { abortMediaConversion } from "./media-processing.js";
import { nowIso } from "../utils/time.js";

const trashRetentionMs = 30 * 24 * 60 * 60 * 1000;

export async function softDeleteProject(projectId: string) {
  const project = db.select().from(projects).where(and(eq(projects.id, projectId), isNull(projects.deletedAt))).get();
  if (!project) {
    throw notFound("项目不存在");
  }

  const timestamp = nowIso();
  const projectMediaFiles = db
    .select()
    .from(mediaFiles)
    .where(and(eq(mediaFiles.projectId, projectId), isNull(mediaFiles.deletedAt)))
    .all();

  for (const mediaFile of projectMediaFiles) {
    abortMediaConversion(mediaFile.id);
  }

  db.update(projects).set({ deletedAt: timestamp, updatedAt: timestamp }).where(eq(projects.id, projectId)).run();
  db.update(mediaFiles).set({ deletedAt: timestamp, updatedAt: timestamp }).where(eq(mediaFiles.projectId, projectId)).run();
  markJobsDeleted(projectMediaFiles.map((mediaFile) => mediaFile.id), timestamp);

  return { project, mediaCount: projectMediaFiles.length };
}

export function softDeleteMedia(mediaId: string) {
  const media = db.select().from(mediaFiles).where(and(eq(mediaFiles.id, mediaId), isNull(mediaFiles.deletedAt))).get();
  if (!media) {
    throw notFound("媒体文件不存在");
  }

  const timestamp = nowIso();
  abortMediaConversion(media.id);
  db.update(mediaFiles).set({ deletedAt: timestamp, updatedAt: timestamp }).where(eq(mediaFiles.id, media.id)).run();
  markJobsDeleted([media.id], timestamp);
  return media;
}

export function listTrash() {
  const deletedProjects = db
    .select()
    .from(projects)
    .where(isNotNull(projects.deletedAt))
    .orderBy(desc(projects.deletedAt))
    .all()
    .map((project) => ({ ...project, mediaCount: countProjectMedia(project.id) }));

  const deletedMediaFiles = db
    .select()
    .from(mediaFiles)
    .where(isNotNull(mediaFiles.deletedAt))
    .orderBy(desc(mediaFiles.deletedAt))
    .all()
    .filter((mediaFile) => {
      const project = db.select().from(projects).where(eq(projects.id, mediaFile.projectId)).get();
      return project && !project.deletedAt;
    })
    .map((mediaFile) => ({
      ...mediaFile,
      projectName: db.select({ name: projects.name }).from(projects).where(eq(projects.id, mediaFile.projectId)).get()?.name ?? "未知项目",
    }));

  return {
    projects: deletedProjects,
    mediaFiles: deletedMediaFiles,
    total: deletedProjects.length + deletedMediaFiles.length,
  };
}

export function getTrashCount() {
  return listTrash().total;
}

export function restoreProject(projectId: string) {
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project?.deletedAt) {
    throw notFound("回收站里找不到这个项目");
  }

  const timestamp = nowIso();
  const projectMediaFiles = db.select().from(mediaFiles).where(eq(mediaFiles.projectId, projectId)).all();
  db.update(projects).set({ deletedAt: null, updatedAt: timestamp }).where(eq(projects.id, projectId)).run();
  db.update(mediaFiles).set({ deletedAt: null, updatedAt: timestamp }).where(eq(mediaFiles.projectId, projectId)).run();
  restoreJobs(projectMediaFiles.map((mediaFile) => mediaFile.id), timestamp);
  return project;
}

export function restoreMedia(mediaId: string) {
  const media = db.select().from(mediaFiles).where(eq(mediaFiles.id, mediaId)).get();
  if (!media?.deletedAt) {
    throw notFound("回收站里找不到这个媒体文件");
  }
  const project = db.select().from(projects).where(eq(projects.id, media.projectId)).get();
  if (project?.deletedAt) {
    restoreProject(project.id);
  }

  const timestamp = nowIso();
  db.update(mediaFiles).set({ deletedAt: null, updatedAt: timestamp }).where(eq(mediaFiles.id, mediaId)).run();
  restoreJobs([mediaId], timestamp);
  return media;
}

export async function permanentlyDeleteProject(projectId: string) {
  const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
  if (!project) {
    throw notFound("项目不存在");
  }
  db.delete(projects).where(eq(projects.id, projectId)).run();
  await rm(getProjectDataDir(projectId), { recursive: true, force: true });
  return project;
}

export async function permanentlyDeleteMedia(mediaId: string) {
  const media = db.select().from(mediaFiles).where(eq(mediaFiles.id, mediaId)).get();
  if (!media) {
    throw notFound("媒体文件不存在");
  }
  db.delete(mediaFiles).where(eq(mediaFiles.id, mediaId)).run();
  await removeMediaFiles(media);
  return media;
}

export async function cleanupExpiredTrash(logger?: FastifyBaseLogger) {
  const cutoff = new Date(Date.now() - trashRetentionMs).toISOString();
  const expiredProjects = db.select().from(projects).where(and(isNotNull(projects.deletedAt), lt(projects.deletedAt, cutoff))).all();
  for (const project of expiredProjects) {
    await permanentlyDeleteProject(project.id);
    logger?.info({ projectId: project.id }, "已永久清理超过 30 天的回收站项目");
  }

  const expiredMedia = db
    .select()
    .from(mediaFiles)
    .where(and(isNotNull(mediaFiles.deletedAt), lt(mediaFiles.deletedAt, cutoff)))
    .all()
    .filter((mediaFile) => !expiredProjects.some((project) => project.id === mediaFile.projectId));
  for (const mediaFile of expiredMedia) {
    await permanentlyDeleteMedia(mediaFile.id);
    logger?.info({ mediaId: mediaFile.id }, "已永久清理超过 30 天的回收站媒体");
  }
}

export function startTrashCleanupTimer(logger: FastifyBaseLogger) {
  const clean = () => {
    void cleanupExpiredTrash(logger).catch((error) => logger.error(error, "回收站清理失败"));
  };
  const initialTimer = setTimeout(clean, 10 * 1000);
  const intervalTimer = setInterval(clean, 24 * 60 * 60 * 1000);
  initialTimer.unref();
  intervalTimer.unref();
  return [initialTimer, intervalTimer];
}

function markJobsDeleted(mediaIds: string[], timestamp: string) {
  if (mediaIds.length === 0) {
    return;
  }
  db.update(transcriptJobs)
    .set({ deletedAt: timestamp, updatedAt: timestamp })
    .where(inArray(transcriptJobs.mediaFileId, mediaIds))
    .run();
}

function restoreJobs(mediaIds: string[], timestamp: string) {
  if (mediaIds.length === 0) {
    return;
  }
  db.update(transcriptJobs)
    .set({ deletedAt: null, updatedAt: timestamp })
    .where(inArray(transcriptJobs.mediaFileId, mediaIds))
    .run();
}

function countProjectMedia(projectId: string) {
  return db.select({ id: mediaFiles.id }).from(mediaFiles).where(eq(mediaFiles.projectId, projectId)).all().length;
}

async function removeMediaFiles(media: MediaFileRow) {
  await Promise.all([
    rm(media.originalPath, { force: true }),
    media.audioPath ? rm(media.audioPath, { force: true }) : Promise.resolve(),
  ]);
}

export type TrashProject = ProjectRow & { mediaCount: number };
