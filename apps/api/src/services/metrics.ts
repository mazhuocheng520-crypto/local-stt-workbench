import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { and, count, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { AnySQLiteTable } from "drizzle-orm/sqlite-core";
import { dataDir, workspaceRoot } from "../config/paths.js";
import { db } from "../db/client.js";
import { dictEntries, dictionaries, mediaFiles, projectAssets, projectTerms, projects, transcriptJobs, transcriptSegments } from "../db/schema.js";

const diskCacheTtlMs = 5_000;
let diskCache: { expiresAt: number; value: ReturnType<typeof scanDiskUsage> } | null = null;

export async function buildMetrics() {
  const [disk, jobStats, recent7Days] = await Promise.all([
    getCachedDiskUsage(),
    Promise.resolve(buildJobStats()),
    Promise.resolve(buildRecent7Days()),
  ]);

  return {
    database: {
      projects: countActiveRows(projects, projects.deletedAt),
      mediaFiles: countActiveRows(mediaFiles, mediaFiles.deletedAt),
      transcriptJobs: countActiveRows(transcriptJobs, transcriptJobs.deletedAt),
      transcriptSegments: countRows(transcriptSegments),
      dictionaries: countRows(dictionaries),
      dictEntries: countRows(dictEntries),
      projectAssets: countRows(projectAssets),
      projectTerms: countRows(projectTerms),
    },
    disk,
    jobs: jobStats,
    recent7Days,
    system: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      uptimeSec: Math.round(process.uptime()),
      memory: process.memoryUsage(),
      dataDir: describeDataDir(),
    },
  };
}

function getCachedDiskUsage() {
  const now = Date.now();
  if (diskCache && diskCache.expiresAt > now) {
    return diskCache.value;
  }
  const value = scanDiskUsage(dataDir);
  diskCache = { expiresAt: now + diskCacheTtlMs, value };
  return value;
}

function buildJobStats() {
  const row = db
    .select({
      total: count(),
      pending: sql<number>`coalesce(sum(case when ${transcriptJobs.status} = 'pending' then 1 else 0 end), 0)`,
      running: sql<number>`coalesce(sum(case when ${transcriptJobs.status} = 'running' then 1 else 0 end), 0)`,
      succeeded: sql<number>`coalesce(sum(case when ${transcriptJobs.status} = 'succeeded' then 1 else 0 end), 0)`,
      failed: sql<number>`coalesce(sum(case when ${transcriptJobs.status} = 'failed' then 1 else 0 end), 0)`,
    })
    .from(transcriptJobs)
    .where(isNull(transcriptJobs.deletedAt))
    .get();

  return {
    total: Number(row?.total ?? 0),
    pending: Number(row?.pending ?? 0),
    running: Number(row?.running ?? 0),
    succeeded: Number(row?.succeeded ?? 0),
    failed: Number(row?.failed ?? 0),
  };
}

function countRows(table: AnySQLiteTable) {
  return db.select({ total: count() }).from(table).get()?.total ?? 0;
}

function countActiveRows(table: AnySQLiteTable, deletedAtColumn: unknown) {
  return db
    .select({ total: count() })
    .from(table)
    .where(isNull(deletedAtColumn as Parameters<typeof isNull>[0]))
    .get()?.total ?? 0;
}

async function scanDiskUsage(root: string) {
  const byDirectory: Record<string, number> = {};
  const totalBytes = await directorySize(root, root, byDirectory);
  return { totalBytes, byDirectory };
}

async function directorySize(path: string, root: string, byDirectory: Record<string, number>): Promise<number> {
  let total = 0;
  let entries: Dirent[];
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch {
    return 0;
  }

  for (const entry of entries) {
    const entryPath = join(path, entry.name);
    if (entry.isDirectory()) {
      total += await directorySize(entryPath, root, byDirectory);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    try {
      total += (await stat(entryPath)).size;
    } catch {
      // 文件可能被转写任务移动或删除，容量统计可安全跳过该文件。
    }
  }

  const key = path === root ? "." : path.slice(root.length + 1).split(/[\\/]/)[0] ?? ".";
  byDirectory[key] = (byDirectory[key] ?? 0) + total;
  return total;
}

function buildRecent7Days() {
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    date.setHours(0, 0, 0, 0);
    const key = toDateKey(date);
    return { date: key, transcriptionCount: 0, totalDurationSec: 0, totalSegments: 0 };
  });
  const byDate = new Map(days.map((day) => [day.date, day]));
  const firstDay = days[0]?.date;
  if (!firstDay) {
    return days;
  }

  const recentJobs = db
    .select({
      id: transcriptJobs.id,
      createdAt: transcriptJobs.createdAt,
      durationSec: mediaFiles.durationSec,
    })
    .from(transcriptJobs)
    .leftJoin(mediaFiles, eq(transcriptJobs.mediaFileId, mediaFiles.id))
    .where(and(isNull(transcriptJobs.deletedAt), gte(transcriptJobs.createdAt, `${firstDay}T00:00:00.000Z`)))
    .all();

  const segmentCountByJob = new Map<string, number>();
  const jobIds = recentJobs.map((job) => job.id);
  if (jobIds.length > 0) {
    const segmentCounts = db
      .select({ jobId: transcriptSegments.transcriptJobId, total: count() })
      .from(transcriptSegments)
      .where(inArray(transcriptSegments.transcriptJobId, jobIds))
      .groupBy(transcriptSegments.transcriptJobId)
      .all();
    for (const item of segmentCounts) {
      segmentCountByJob.set(item.jobId, item.total);
    }
  }

  for (const job of recentJobs) {
    const key = toDateKey(new Date(job.createdAt));
    const row = byDate.get(key);
    if (!row) {
      continue;
    }
    row.transcriptionCount += 1;
    row.totalDurationSec += job.durationSec ?? 0;
    row.totalSegments += segmentCountByJob.get(job.id) ?? 0;
  }

  return days;
}

function describeDataDir() {
  const relativePath = relative(workspaceRoot, dataDir);
  if (!relativePath) {
    return ".";
  }
  if (!relativePath.startsWith("..") && !isAbsolute(relativePath)) {
    return relativePath;
  }
  return "custom DATA_DIR";
}

function toDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
