import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createAuditLog } from "../services/audit.js";
import { createMediaFromUrlImport, detectImportUrlPlatform } from "../services/url-import.js";

const importUrlBodySchema = z.object({
  projectId: z.string().uuid(),
  url: z.string().trim().min(1),
  overwrite: z.boolean().optional(),
  autoTranscribe: z.boolean().optional(),
  transport: z.enum(["standard", "flash"]).optional(),
});

const detectUrlQuerySchema = z.object({
  url: z.string().trim().min(1),
});

export async function registerMediaImportRoutes(app: FastifyInstance) {
  app.get("/api/media/import-url/detect", async (request) => {
    const query = detectUrlQuerySchema.parse(request.query);
    return { platform: detectImportUrlPlatform(query.url) };
  });

  app.post("/api/media/import-url", async (request, reply) => {
    const body = importUrlBodySchema.parse(request.body);
    const media = createMediaFromUrlImport(body, request.log);
    createAuditLog({
      action: "import",
      entityType: "media",
      entityId: media.id,
      entityName: media.originalName,
      changes: {
        projectId: media.projectId,
        sourceUrl: media.sourceUrl,
        platform: media.importPlatform,
        overwrite: Boolean(body.overwrite),
        autoTranscribe: body.autoTranscribe ?? true,
      },
    });
    return reply.code(201).send(media);
  });
}
