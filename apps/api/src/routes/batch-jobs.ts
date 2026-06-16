import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { cancelBatchJob, createBatchJob, getBatchExportDownload, listBatchJobs, retryBatchJob } from "../services/batch-jobs.js";
import { createAuditLog } from "../services/audit.js";
import { notFound } from "../http/errors.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const createBatchJobSchema = z.object({
  type: z.enum(["upload", "transcribe", "export", "delete"]),
  mediaIds: z.array(z.string().uuid()).optional(),
  jobIds: z.array(z.string().uuid()).optional(),
  format: z.enum(["md", "txt", "srt", "vtt"]).optional(),
  transport: z.enum(["standard", "flash"]).optional(),
  dictionaryIds: z.array(z.string().uuid()).optional(),
  includeProjectTerms: z.boolean().optional(),
});

export async function registerBatchJobRoutes(app: FastifyInstance) {
  app.get("/api/batch-jobs", async () => listBatchJobs());

  app.post("/api/batch-jobs", async (request, reply) => {
    const body = createBatchJobSchema.parse(request.body);
    const job = createBatchJob(body.type, {
      mediaIds: body.mediaIds,
      jobIds: body.jobIds,
      format: body.format,
      transport: body.transport,
      dictionaryIds: body.dictionaryIds,
      includeProjectTerms: body.includeProjectTerms,
    });
    createAuditLog({
      action: "create",
      entityType: "batch_job",
      entityId: job.id,
      changes: { type: job.type, total: job.total },
    });
    return reply.code(201).send(job);
  });

  app.post("/api/batch-jobs/:id/cancel", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const job = cancelBatchJob(params.id);
    createAuditLog({
      action: "update",
      entityType: "batch_job",
      entityId: job.id,
      changes: { status: job.status },
    });
    return job;
  });

  app.post("/api/batch-jobs/:id/retry", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const job = retryBatchJob(params.id);
    createAuditLog({
      action: "create",
      entityType: "batch_job",
      entityId: job.id,
      changes: { retryOf: params.id, type: job.type, total: job.total },
    });
    return reply.code(201).send(job);
  });

  app.get("/api/batch-jobs/:id/download", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const result = getBatchExportDownload(params.id);
    try {
      await stat(result.filePath);
    } catch {
      throw notFound("批量导出文件不存在，请重新导出");
    }
    createAuditLog({
      action: "export",
      entityType: "batch_job",
      entityId: params.id,
      changes: { filename: result.filename, exportedFiles: result.exportedFiles },
    });
    return reply
      .type(result.contentType)
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`)
      .send(createReadStream(result.filePath));
  });
}
