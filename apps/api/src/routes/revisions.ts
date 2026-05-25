import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  applyRevision,
  createFullRevision,
  createSegmentRevision,
  estimateJobRevision,
  getRevision,
  listRevisions,
  updateRevisionDiff,
} from "../services/revisions.js";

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

const revisionModeSchema = z.object({
  mode: z
    .enum([
      "verbatim",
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
});

export async function registerRevisionRoutes(app: FastifyInstance) {
  app.post("/api/jobs/:id/revisions/estimate", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = revisionModeSchema.parse(request.body ?? {});
    return estimateJobRevision(params.id, body.mode);
  });

  app.post("/api/jobs/:id/revisions/full", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = revisionModeSchema.parse(request.body ?? {});
    return reply.code(201).send(createFullRevision(params.id, body.mode));
  });

  app.post("/api/segments/:id/revisions", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = revisionModeSchema.parse(request.body ?? {});
    return reply.code(201).send(createSegmentRevision(params.id, body.mode));
  });

  app.get("/api/jobs/:id/revisions", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return listRevisions(params.id);
  });

  app.get("/api/revisions/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return getRevision(params.id);
  });

  app.patch("/api/revisions/:id/diff", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = diffUpdateSchema.parse(request.body);
    return updateRevisionDiff(params.id, body.items);
  });

  app.post("/api/revisions/:id/apply", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return applyRevision(params.id);
  });
}
