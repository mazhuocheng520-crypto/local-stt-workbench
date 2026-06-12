import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createAuditLog } from "../services/audit.js";
import {
  addErrorCorrectionToDictionary,
  ignoreErrorCorrection,
  listErrorCorrections,
} from "../services/error-corrections.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const listQuerySchema = z.object({
  status: z.enum(["pending", "ignored", "added"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function registerErrorCorrectionRoutes(app: FastifyInstance) {
  app.get("/api/error-corrections", async (request) => {
    const query = listQuerySchema.parse(request.query);
    return listErrorCorrections(query);
  });

  app.post("/api/error-corrections/:id/ignore", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const correction = ignoreErrorCorrection(params.id);

    createAuditLog({
      action: "update",
      entityType: "error_correction",
      entityId: correction.id,
      entityName: correction.editedText,
      changes: { status: "ignored" },
    });

    return correction;
  });

  app.post("/api/error-corrections/:id/add-to-dictionary", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const result = addErrorCorrectionToDictionary(params.id, request.body);

    createAuditLog({
      action: "update",
      entityType: "error_correction",
      entityId: result.correction.id,
      entityName: result.correction.editedText,
      changes: { status: "added", dictionaryId: result.dictionary.id },
    });

    return result.correction;
  });
}
