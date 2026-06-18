import { randomUUID } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { desc, eq } from "drizzle-orm";
import PizZip from "pizzip";
import { dataDir } from "../config/paths.js";
import { db } from "../db/client.js";
import { batchJobs } from "../db/schema.js";
import { badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import { createTranscriptJob, exportTranscriptJob } from "./transcription.js";
import type { TranscriptTransport } from "./transcript-provider.js";
import { softDeleteMedia } from "./trash.js";

type BatchType = "upload" | "transcribe" | "export" | "delete";
type BatchStatus = "pending" | "running" | "succeeded" | "failed" | "cancelled";

type BatchPayload = {
  mediaIds?: string[];
  jobIds?: string[];
  format?: "md" | "txt" | "srt" | "vtt";
  transport?: TranscriptTransport;
  dictionaryIds?: string[];
  includeProjectTerms?: boolean;
  result?: BatchExportResult;
  failures?: BatchFailure[];
};

type BatchFailure = {
  itemId: string;
  message: string;
};

type BatchExportFile = {
  jobId: string;
  filename: string;
  content: string;
};

type BatchExportResult = {
  filename: string;
  filePath: string;
  contentType: "application/zip";
  sizeBytes: number;
  exportedFiles: number;
  createdAt: string;
};

const concurrencyByType: Record<BatchType, number> = {
  upload: 3,
  transcribe: 2,
  export: 3,
  delete: 3,
};

export function listBatchJobs() {
  return db.select().from(batchJobs).orderBy(desc(batchJobs.createdAt)).all();
}

export function getBatchJob(id: string) {
  const job = db.select().from(batchJobs).where(eq(batchJobs.id, id)).get();
  if (!job) {
    throw notFound("批处理任务不存在");
  }
  return job;
}

export function createBatchJob(type: BatchType, payload: BatchPayload) {
  const items = requirePayloadItems(type, payload);
  const timestamp = nowIso();
  const job = {
    id: randomUUID(),
    type,
    total: items.length,
    done: 0,
    failed: 0,
    status: "pending" as BatchStatus,
    payloadJson: JSON.stringify(payload),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  db.insert(batchJobs).values(job).run();
  setImmediate(() => {
    void processBatchJob(job.id);
  });
  return getBatchJob(job.id);
}

export function cancelBatchJob(id: string) {
  getBatchJob(id);
  db.update(batchJobs).set({ status: "cancelled", updatedAt: nowIso() }).where(eq(batchJobs.id, id)).run();
  return getBatchJob(id);
}

export function retryBatchJob(id: string) {
  const job = getBatchJob(id);
  const payload = parsePayload(job.payloadJson);
  return createBatchJob(job.type, buildRetryPayload(job.type, payload));
}

export function getBatchExportDownload(id: string) {
  const job = getBatchJob(id);
  const payload = parsePayload(job.payloadJson);
  const result = payload.result;
  if (job.type !== "export" || !result) {
    throw notFound("批量导出结果不存在");
  }
  return result;
}

async function processBatchJob(id: string) {
  const job = getBatchJob(id);
  if (job.status === "cancelled") {
    return;
  }
  updateBatchStatus(id, "running");
  const payload = parsePayload(job.payloadJson);
  const items = listPayloadItems(job.type, payload);
  let done = 0;
  let failed = 0;
  const failures: BatchFailure[] = [];
  const exportFiles: BatchExportFile[] = [];

  await runWithConcurrency(items, concurrencyByType[job.type], async (itemId) => {
    if (getBatchJob(id).status === "cancelled") {
      return;
    }
    try {
      if (job.type === "transcribe") {
        await createTranscriptJob(itemId, payload.transport ?? "standard", {
          dictionaryIds: payload.dictionaryIds ?? [],
          includeProjectTerms: payload.includeProjectTerms !== false,
        });
      } else if (job.type === "export") {
        const result = exportTranscriptJob(itemId, payload.format ?? "md");
        exportFiles.push({ jobId: itemId, filename: result.filename, content: result.content });
      } else if (job.type === "delete") {
        softDeleteMedia(itemId);
      }
      done += 1;
    } catch (error) {
      failed += 1;
      failures.push({ itemId, message: error instanceof Error ? error.message : "未知错误" });
    } finally {
      db.update(batchJobs)
        .set({ done, failed, updatedAt: nowIso() })
        .where(eq(batchJobs.id, id))
        .run();
    }
  });

  const latest = getBatchJob(id);
  if (latest.status === "cancelled") {
    return;
  }
  const nextPayload: BatchPayload = { ...payload };
  if (failures.length > 0) {
    nextPayload.failures = failures;
  }
  if (job.type === "export" && exportFiles.length > 0) {
    nextPayload.result = await writeBatchExportZip(id, payload.format ?? "md", exportFiles);
  }
  updateBatchPayload(id, nextPayload);
  updateBatchStatus(id, failed > 0 ? "failed" : "succeeded", done, failed);
}

function updateBatchStatus(id: string, status: BatchStatus, done?: number, failed?: number) {
  db.update(batchJobs)
    .set({
      status,
      done: done ?? undefined,
      failed: failed ?? undefined,
      updatedAt: nowIso(),
    })
    .where(eq(batchJobs.id, id))
    .run();
}

function updateBatchPayload(id: string, payload: BatchPayload) {
  db.update(batchJobs)
    .set({
      payloadJson: JSON.stringify(payload),
      updatedAt: nowIso(),
    })
    .where(eq(batchJobs.id, id))
    .run();
}

function parsePayload(payloadJson: string): BatchPayload {
  try {
    return JSON.parse(payloadJson) as BatchPayload;
  } catch {
    return {};
  }
}

function listPayloadItems(type: BatchType, payload: BatchPayload) {
  if (type === "export") {
    return payload.jobIds ?? [];
  }
  return payload.mediaIds ?? [];
}

function requirePayloadItems(type: BatchType, payload: BatchPayload) {
  const items = listPayloadItems(type, payload);
  if (items.length === 0) {
    throw badRequest(emptyBatchMessage(type));
  }
  return items;
}

function emptyBatchMessage(type: BatchType) {
  if (type === "export") {
    return "批量导出至少需要一个已完成的转写任务";
  }
  if (type === "transcribe") {
    return "批量转写至少需要一个媒体文件";
  }
  if (type === "delete") {
    return "批量删除至少需要一个媒体文件";
  }
  return "批处理至少需要一个待处理文件";
}

function buildRetryPayload(type: BatchType, payload: BatchPayload): BatchPayload {
  const failedItemIds = payload.failures?.map((failure) => failure.itemId).filter(Boolean) ?? [];
  const retryPayload: BatchPayload = {
    format: payload.format,
    transport: payload.transport,
    dictionaryIds: payload.dictionaryIds,
    includeProjectTerms: payload.includeProjectTerms,
  };

  if (type === "export") {
    retryPayload.jobIds = failedItemIds.length > 0 ? failedItemIds : payload.jobIds;
  } else {
    retryPayload.mediaIds = failedItemIds.length > 0 ? failedItemIds : payload.mediaIds;
  }

  return retryPayload;
}

async function writeBatchExportZip(batchId: string, format: NonNullable<BatchPayload["format"]>, files: BatchExportFile[]) {
  const outputDir = join(dataDir, "batch-exports");
  await mkdir(outputDir, { recursive: true });

  const zip = new PizZip();
  const usedNames = new Set<string>();
  for (const file of files) {
    zip.file(uniqueZipName(usedNames, file.filename), file.content);
  }

  const buffer = zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
  const filename = `batch-export-${format}-${formatDateForFilename(new Date())}.zip`;
  const filePath = join(outputDir, `${batchId}.zip`);
  await writeFile(filePath, buffer);
  const fileStat = await stat(filePath);

  return {
    filename,
    filePath,
    contentType: "application/zip" as const,
    sizeBytes: fileStat.size,
    exportedFiles: files.length,
    createdAt: nowIso(),
  };
}

function uniqueZipName(usedNames: Set<string>, filename: string) {
  const safeName = basename(filename).replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_") || "export.md";
  if (!usedNames.has(safeName)) {
    usedNames.add(safeName);
    return safeName;
  }

  const dotIndex = safeName.lastIndexOf(".");
  const base = dotIndex > 0 ? safeName.slice(0, dotIndex) : safeName;
  const extension = dotIndex > 0 ? safeName.slice(dotIndex) : "";
  let index = 2;
  while (usedNames.has(`${base}-${index}${extension}`)) {
    index += 1;
  }
  const nextName = `${base}-${index}${extension}`;
  usedNames.add(nextName);
  return nextName;
}

function formatDateForFilename(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

async function runWithConcurrency<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  const queue = [...items];
  const workers = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item === undefined) {
        return;
      }
      await worker(item);
    }
  });
  await Promise.all(workers);
}

export const __batchJobTestInternals = {
  buildRetryPayload,
  formatDateForFilename,
  listPayloadItems,
  parsePayload,
  requirePayloadItems,
  runWithConcurrency,
  uniqueZipName,
  writeBatchExportZip,
};
