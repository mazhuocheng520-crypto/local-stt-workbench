import { randomUUID } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/client.js";
import { batchJobs, mediaFiles } from "../db/schema.js";
import { notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import { createTranscriptJob, exportTranscriptJob } from "./transcription.js";

type BatchType = "upload" | "transcribe" | "export" | "delete";
type BatchStatus = "pending" | "running" | "succeeded" | "failed" | "cancelled";

type BatchPayload = {
  mediaIds?: string[];
  jobIds?: string[];
  format?: "md" | "txt" | "srt" | "vtt";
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
  const items = listPayloadItems(type, payload);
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
  return createBatchJob(job.type, parsePayload(job.payloadJson));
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

  await runWithConcurrency(items, concurrencyByType[job.type], async (itemId) => {
    if (getBatchJob(id).status === "cancelled") {
      return;
    }
    try {
      if (job.type === "transcribe") {
        await createTranscriptJob(itemId, "standard");
      } else if (job.type === "export") {
        exportTranscriptJob(itemId, payload.format ?? "md");
      } else if (job.type === "delete") {
        db.delete(mediaFiles).where(inArray(mediaFiles.id, [itemId])).run();
      }
      done += 1;
    } catch {
      failed += 1;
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
