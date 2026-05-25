import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  createTranscriptJob,
  exportTranscriptJob,
  batchReplaceTranscriptTerm,
  getFrequentTerms,
  getJob,
  getJobSegments,
  updateTranscriptSegment,
} from "../services/transcription.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const transcribeBodySchema = z
  .object({
    transport: z.enum(["standard", "flash"]).optional(),
    dictionaryIds: z.array(z.string().uuid()).optional(),
    includeProjectTerms: z.boolean().optional(),
  })
  .optional();

const segmentsQuerySchema = z.object({
  cursor: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

const updateSegmentBodySchema = z.object({
  editedText: z.string().nullable(),
});

const frequentTermsQuerySchema = z.object({
  threshold: z.coerce.number().int().min(1).max(100).optional(),
});

const batchReplaceBodySchema = z.object({
  from: z.string().min(1),
  to: z.string(),
});

const exportBodySchema = z.object({
  format: z.enum(["md", "txt"]),
});

export async function registerTranscriptionRoutes(app: FastifyInstance) {
  app.post("/api/media/:id/transcribe", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = transcribeBodySchema.parse(request.body);
    const job = await createTranscriptJob(params.id, body?.transport ?? "standard", {
      dictionaryIds: body?.dictionaryIds,
      includeProjectTerms: body?.includeProjectTerms,
    });
    return reply.code(201).send(job);
  });

  app.get("/api/jobs/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return getJob(params.id);
  });

  app.get("/api/jobs/:id/segments", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const query = segmentsQuerySchema.parse(request.query);
    return getJobSegments(params.id, query);
  });

  app.get("/api/jobs/:id/frequent-terms", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const query = frequentTermsQuerySchema.parse(request.query);
    return getFrequentTerms(params.id, query.threshold ?? 5);
  });

  app.post("/api/jobs/:id/segments/batch-replace", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = batchReplaceBodySchema.parse(request.body);
    return batchReplaceTranscriptTerm(params.id, body.from, body.to);
  });

  app.patch("/api/segments/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = updateSegmentBodySchema.parse(request.body);
    return updateTranscriptSegment(params.id, body.editedText);
  });

  app.post("/api/jobs/:id/export", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = exportBodySchema.parse(request.body);
    const result = exportTranscriptJob(params.id, body.format);
    return reply
      .type(result.contentType)
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`)
      .send(result.content);
  });
}
