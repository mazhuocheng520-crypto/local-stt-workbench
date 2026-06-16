import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  confirmPendingTermsToDictionary,
  createTranscriptJob,
  exportTranscriptHighlights,
  exportTranscriptJob,
  batchReplaceTranscriptTerm,
  getFrequentTerms,
  getJob,
  getJobSegments,
  getMarkedSegments,
  listPendingReviewActions,
  recordPendingReviewAction,
  updateTranscriptSegmentMark,
  updateTranscriptSegment,
} from "../services/transcription.js";
import { createAuditLog } from "../services/audit.js";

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

const markSegmentBodySchema = z.object({
  isMarked: z.boolean().optional(),
  reviewerNote: z.string().nullable().optional(),
});

const frequentTermsQuerySchema = z.object({
  threshold: z.coerce.number().int().min(1).max(100).optional(),
  aiFilter: z
    .preprocess((value) => {
      if (value === "false") {
        return false;
      }
      if (value === "true") {
        return true;
      }
      return value;
    }, z.boolean())
    .optional()
    .default(false),
});

const batchReplaceBodySchema = z.object({
  from: z.string().min(1),
  to: z.string(),
});

const exportBodySchema = z.object({
  format: z.enum(["md", "txt", "srt", "vtt"]),
  options: z
    .object({
      includeSummary: z.boolean().optional(),
      includeAiDraft: z.boolean().optional(),
      includeOriginalSegments: z.boolean().optional(),
      includeHighlights: z.boolean().optional(),
      highlightsOnly: z.boolean().optional(),
      includeSpeakerLabels: z.boolean().optional(),
      includeTimestamps: z.boolean().optional(),
    })
    .optional(),
});

const pendingActionBodySchema = z.object({
  action: z.enum(["add_to_dictionary", "ignore", "jump"]),
  term: z.string().trim().max(500).optional(),
  segmentId: z.string().uuid().optional(),
  dictionaryId: z.string().uuid().optional(),
  source: z.enum(["frequent_term", "doubt"]).optional(),
});

const confirmPendingTermItemSchema = z.object({
  term: z.string().trim().min(1).max(500),
  dictionaryTerm: z.string().trim().min(1).max(500).optional(),
  replacement: z
    .object({
      from: z.string().trim().min(1).max(500),
      to: z.string().trim().min(1).max(500),
    })
    .optional(),
  segmentId: z.string().uuid(),
  dictionaryId: z.string().uuid(),
  source: z.enum(["frequent_term", "doubt"]),
});

const confirmPendingTermsBodySchema = z.object({
  items: z.array(confirmPendingTermItemSchema).min(1).max(200),
});

export async function registerTranscriptionRoutes(app: FastifyInstance) {
  app.post("/api/media/:id/transcribe", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = transcribeBodySchema.parse(request.body);
    const job = await createTranscriptJob(params.id, body?.transport ?? "standard", {
      dictionaryIds: body?.dictionaryIds,
      includeProjectTerms: body?.includeProjectTerms,
      logger: request.log,
    });
    createAuditLog({
      action: "transcribe",
      entityType: "transcript",
      entityId: job.id,
      entityName: job.mediaName,
      changes: { mediaFileId: job.mediaFileId, transport: job.transport, status: job.status },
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
    return getFrequentTerms(params.id, { threshold: query.threshold ?? 8, aiFilter: query.aiFilter });
  });

  app.post("/api/jobs/:id/segments/batch-replace", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = batchReplaceBodySchema.parse(request.body);
    const result = batchReplaceTranscriptTerm(params.id, body.from, body.to);
    createAuditLog({
      action: "update",
      entityType: "transcript",
      entityId: params.id,
      changes: { from: body.from, to: body.to, updatedCount: result.updatedCount },
    });
    return result;
  });

  app.patch("/api/segments/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = updateSegmentBodySchema.parse(request.body);
    const segment = updateTranscriptSegment(params.id, body.editedText);
    createAuditLog({
      action: "update",
      entityType: "transcript",
      entityId: params.id,
      changes: { edited: body.editedText !== null, editedTextLength: body.editedText?.length ?? 0 },
    });
    return segment;
  });

  app.patch("/api/segments/:id/mark", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = markSegmentBodySchema.parse(request.body ?? {});
    const segment = updateTranscriptSegmentMark(params.id, body);
    createAuditLog({
      action: "update",
      entityType: "transcript",
      entityId: params.id,
      changes: { isMarked: body.isMarked, reviewerNote: body.reviewerNote },
    });
    return segment;
  });

  app.get("/api/jobs/:id/highlights", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return getMarkedSegments(params.id);
  });

  app.post("/api/jobs/:id/highlights/export", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const result = exportTranscriptHighlights(params.id);
    createAuditLog({
      action: "export",
      entityType: "transcript",
      entityId: params.id,
      changes: { format: "md", highlightsOnly: true, filename: result.filename },
    });
    return reply
      .type(result.contentType)
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`)
      .send(result.content);
  });

  app.post("/api/jobs/:id/export", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = exportBodySchema.parse(request.body);
    const result = exportTranscriptJob(params.id, body.format, body.options);
    createAuditLog({
      action: "export",
      entityType: "transcript",
      entityId: params.id,
      changes: { format: body.format, options: body.options, filename: result.filename },
    });
    return reply
      .type(result.contentType)
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`)
      .send(result.content);
  });

  app.get("/api/jobs/:id/pending-actions", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return { items: listPendingReviewActions(params.id) };
  });

  app.post("/api/jobs/:id/pending-actions", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = pendingActionBodySchema.parse(request.body);
    const result = recordPendingReviewAction(params.id, body);
    createAuditLog({
      action: "update",
      entityType: "transcript",
      entityId: params.id,
      changes: {
        pendingAction: body.action,
        source: body.source,
        term: body.term,
        segmentId: body.segmentId,
        dictionaryId: body.dictionaryId,
      },
    });
    return reply.send({ ok: true, item: result });
  });

  app.post("/api/jobs/:id/pending-actions/confirm-to-dictionary", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = confirmPendingTermsBodySchema.parse(request.body);
    const result = confirmPendingTermsToDictionary(params.id, body.items);
    createAuditLog({
      action: "import",
      entityType: "transcript",
      entityId: params.id,
      changes: {
        pendingAction: "add_to_dictionary",
        total: result.items.length,
        created: result.created,
        skipped: result.skipped,
        dictionaryIds: Array.from(new Set(result.items.map((item) => item.dictionaryId))),
      },
    });
    return result;
  });
}
