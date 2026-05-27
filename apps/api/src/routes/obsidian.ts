import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createAuditLog } from "../services/audit.js";
import { getObsidianConfig, saveObsidianConfig, syncAllJobsToObsidian, syncJobToObsidian } from "../services/obsidian.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const configBodySchema = z.object({
  vaultPath: z.string().optional(),
  subfolder: z.string().optional(),
  autoSyncEnabled: z.boolean().optional(),
  syncOptions: z
    .object({
      includeOriginal: z.boolean().optional(),
      includeAiDraft: z.boolean().optional(),
      includeSummary: z.boolean().optional(),
      includeHighlights: z.boolean().optional(),
      appendDailyNote: z.boolean().optional(),
    })
    .optional(),
});

const syncBodySchema = z.object({
  jobId: z.string().uuid(),
});

export async function registerObsidianRoutes(app: FastifyInstance) {
  app.get("/api/obsidian/config", async () => getObsidianConfig());

  app.put("/api/obsidian/config", async (request) => {
    const body = configBodySchema.parse(request.body ?? {});
    const config = saveObsidianConfig(body);
    createAuditLog({
      action: "settings_update",
      entityType: "obsidian_config",
      entityId: config.id,
      changes: { vaultPath: config.vaultPath, subfolder: config.subfolder, autoSyncEnabled: config.autoSyncEnabled },
    });
    return config;
  });

  app.post("/api/obsidian/sync-all", async () => syncAllJobsToObsidian());

  app.post("/api/obsidian/sync", async (request) => {
    const body = syncBodySchema.parse(request.body ?? {});
    const result = syncJobToObsidian(body.jobId);
    createAuditLog({
      action: "export",
      entityType: "obsidian_config",
      entityId: "singleton",
      changes: { jobId: body.jobId, path: result.path },
    });
    return result;
  });

  app.post("/api/jobs/:id/obsidian-sync", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const result = syncJobToObsidian(params.id);
    createAuditLog({
      action: "export",
      entityType: "obsidian_config",
      entityId: "singleton",
      changes: { jobId: params.id, path: result.path },
    });
    return result;
  });
}
