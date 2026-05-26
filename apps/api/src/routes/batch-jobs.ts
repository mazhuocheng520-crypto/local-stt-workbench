import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { cancelBatchJob, createBatchJob, listBatchJobs, retryBatchJob } from "../services/batch-jobs.js";
import { createAuditLog } from "../services/audit.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const createBatchJobSchema = z.object({
  type: z.enum(["upload", "transcribe", "export", "delete"]),
  mediaIds: z.array(z.string().uuid()).optional(),
  jobIds: z.array(z.string().uuid()).optional(),
  format: z.enum(["md", "txt", "srt", "vtt"]).optional(),
});

export async function registerBatchJobRoutes(app: FastifyInstance) {
  app.get("/api/batch-jobs", async () => listBatchJobs());

  app.post("/api/batch-jobs", async (request, reply) => {
    const body = createBatchJobSchema.parse(request.body);
    const job = createBatchJob(body.type, {
      mediaIds: body.mediaIds,
      jobIds: body.jobIds,
      format: body.format,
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
}
