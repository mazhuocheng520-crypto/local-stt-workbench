import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  applyRevision,
  acceptHallucinationSegment,
  cancelRevision,
  createFullRevision,
  createSegmentRevision,
  estimateJobRevision,
  getRevision,
  listRevisions,
  regenerateHallucinationSegment,
  rejectHallucinationSegment,
  retryFailedRevisionBatches,
  updateRevisionDiff,
} from "../services/revisions.js";
import { createAuditLog } from "../services/audit.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const diffUpdateSchema = z.object({
  items: z.array(
    z.object({
      segmentId: z.string().uuid(),
      accepted: z.boolean().nullable(),
    })
  ),
});

const hallucinationActionSchema = z.object({
  segmentId: z.string().uuid(),
});

const revisionModeSchema = z.object({
  mode: z
    .enum([
      "verbatim",
      "polished",
      "fluent",
      "summary",
      "doubts",
      "sentence",
      "smooth",
      "suspicious",
      "transcribe_verbatim",
      "polish_fluent",
      "summary_outline",
      "mark_doubts",
    ])
    .optional(),
  templateId: z.string().uuid().optional(),
  profileId: z.string().uuid().optional().nullable(),
  dictionaryIds: z.array(z.string().uuid()).optional(),
  referenceIds: z.array(z.string().uuid()).optional(),
});

export async function registerRevisionRoutes(app: FastifyInstance) {
  app.post("/api/jobs/:id/revisions/estimate", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = revisionModeSchema.parse(request.body ?? {});
    return estimateJobRevision(params.id, body.mode, body.profileId, {
      dictionaryIds: body.dictionaryIds,
      referenceIds: body.referenceIds,
    });
  });

  app.post("/api/jobs/:id/revisions/full", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = revisionModeSchema.parse(request.body ?? {});
    const revision = createFullRevision(params.id, body.mode, body.templateId, body.profileId, app.log, {
      dictionaryIds: body.dictionaryIds,
      referenceIds: body.referenceIds,
    });
    createAuditLog({
      action: "create",
      entityType: "revision",
      entityId: revision.id,
      changes: { jobId: params.id, scope: revision.scope, mode: revision.mode, status: revision.status },
    });
    return reply.code(201).send(revision);
  });

  app.post("/api/segments/:id/revisions", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = revisionModeSchema.parse(request.body ?? {});
    const revision = createSegmentRevision(params.id, body.mode, body.profileId, app.log);
    createAuditLog({
      action: "create",
      entityType: "revision",
      entityId: revision.id,
      changes: { segmentId: params.id, scope: revision.scope, mode: revision.mode, status: revision.status },
    });
    return reply.code(201).send(revision);
  });

  app.get("/api/jobs/:id/revisions", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return listRevisions(params.id);
  });

  app.get("/api/revisions/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return getRevision(params.id);
  });

  app.get("/api/revisions/:id/events", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    let eventId = 0;
    const send = (event: string, data: unknown) => {
      if (reply.raw.writableEnded) {
        return;
      }
      reply.raw.write(`id: ${eventId++}\n`);
      reply.raw.write(`event: ${event}\n`);
      reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    const close = () => {
      clearInterval(heartbeat);
      clearInterval(poller);
      if (!reply.raw.writableEnded) {
        reply.raw.end();
      }
    };

    const pushRevision = () => {
      try {
        const revision = getRevision(params.id);
        send("revision", revision);
        if (
          revision.status === "succeeded" ||
          revision.status === "partial_failure" ||
          revision.status === "failed" ||
          revision.status === "cancelled"
        ) {
          send("done", revision);
          close();
        }
      } catch (error) {
        send("error", { message: error instanceof Error ? error.message : "读取 AI 整理进度失败" });
        close();
      }
    };

    const heartbeat = setInterval(() => {
      if (!reply.raw.writableEnded) {
        reply.raw.write(": ping\n\n");
      }
    }, 15_000);
    heartbeat.unref?.();
    const poller = setInterval(pushRevision, 1_000);
    poller.unref?.();
    request.raw.on("close", close);
    pushRevision();
  });

  app.post("/api/revisions/:id/cancel", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const revision = cancelRevision(params.id);
    createAuditLog({
      action: "update",
      entityType: "revision",
      entityId: revision.id,
      changes: { status: revision.status },
    });
    return revision;
  });

  app.post("/api/revisions/:id/retry-failed-batches", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const revision = retryFailedRevisionBatches(params.id, app.log);
    createAuditLog({
      action: "update",
      entityType: "revision",
      entityId: revision.id,
      changes: { status: revision.status, retryFailedBatches: true },
    });
    return revision;
  });

  app.patch("/api/revisions/:id/diff", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = diffUpdateSchema.parse(request.body);
    const revision = updateRevisionDiff(params.id, body.items);
    createAuditLog({
      action: "update",
      entityType: "revision",
      entityId: revision.id,
      changes: { diffItems: body.items.length },
    });
    return revision;
  });

  app.post("/api/revisions/:id/apply", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const result = applyRevision(params.id);
    createAuditLog({
      action: "update",
      entityType: "revision",
      entityId: params.id,
      changes: { applied: result.applied },
    });
    return result;
  });

  app.post("/api/revisions/:id/hallucinations/accept", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = hallucinationActionSchema.parse(request.body);
    const revision = acceptHallucinationSegment(params.id, body.segmentId);
    createAuditLog({
      action: "update",
      entityType: "revision",
      entityId: params.id,
      changes: { hallucinationAction: "accept", segmentId: body.segmentId },
    });
    return revision;
  });

  app.post("/api/revisions/:id/hallucinations/reject", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = hallucinationActionSchema.parse(request.body);
    const revision = rejectHallucinationSegment(params.id, body.segmentId);
    createAuditLog({
      action: "update",
      entityType: "revision",
      entityId: params.id,
      changes: { hallucinationAction: "reject", segmentId: body.segmentId },
    });
    return revision;
  });

  app.post("/api/revisions/:id/hallucinations/regenerate", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = hallucinationActionSchema.parse(request.body);
    const revision = await regenerateHallucinationSegment(params.id, body.segmentId);
    createAuditLog({
      action: "update",
      entityType: "revision",
      entityId: params.id,
      changes: { hallucinationAction: "regenerate", segmentId: body.segmentId },
    });
    return revision;
  });
}
