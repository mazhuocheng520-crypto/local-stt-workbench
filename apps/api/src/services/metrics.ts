import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { count, eq, isNull } from "drizzle-orm";
import type { AnySQLiteTable } from "drizzle-orm/sqlite-core";
import { dataDir } from "../config/paths.js";
import { db } from "../db/client.js";
import { dictEntries, dictionaries, mediaFiles, projectAssets, projectTerms, projects, transcriptJobs, transcriptSegments } from "../db/schema.js";

export async function buildMetrics() {
  const [disk, jobs] = await Promise.all([
    scanDiskUsage(dataDir),
    Promise.resolve(db.select().from(transcriptJobs).where(isNull(transcriptJobs.deletedAt)).all()),
  ]);
  const media = db.select().from(mediaFiles).where(isNull(mediaFiles.deletedAt)).all();
  const mediaById = new Map(media.map((item) => [item.id, item]));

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
    jobs: {
      total: jobs.length,
      pending: jobs.filter((job) => job.status === "pending").length,
      running: jobs.filter((job) => job.status === "running").length,
      succeeded: jobs.filter((job) => job.status === "succeeded").length,
      failed: jobs.filter((job) => job.status === "failed").length,
    },
    recent7Days: buildRecent7Days(jobs, mediaById),
    system: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      uptimeSec: Math.round(process.uptime()),
      memory: process.memoryUsage(),
      dataDir,
    },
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
      // 文件可能被转写任务移动或删除，统计时忽略即可。
    }
  }

  const key = path === root ? "." : path.slice(root.length + 1).split(/[\\/]/)[0] ?? ".";
  byDirectory[key] = (byDirectory[key] ?? 0) + total;
  return total;
}

function buildRecent7Days(
  jobs: Array<typeof transcriptJobs.$inferSelect>,
  mediaById: Map<string, typeof mediaFiles.$inferSelect>
) {
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - index));
    const key = toDateKey(date);
    return { date: key, transcriptionCount: 0, totalDurationSec: 0, totalSegments: 0 };
  });
  const byDate = new Map(days.map((day) => [day.date, day]));

  for (const job of jobs) {
    const key = toDateKey(new Date(job.createdAt));
    const row = byDate.get(key);
    if (!row) {
      continue;
    }
    row.transcriptionCount += 1;
    row.totalDurationSec += mediaById.get(job.mediaFileId)?.durationSec ?? 0;
    row.totalSegments += db
      .select({ total: count() })
      .from(transcriptSegments)
      .where(eq(transcriptSegments.transcriptJobId, job.id))
      .get()?.total ?? 0;
  }

  return days;
}

function toDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
