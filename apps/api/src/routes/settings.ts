import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createAuditLog } from "../services/audit.js";
import { buildLlmCredentialsForProfile } from "../services/llm-profiles.js";
import { resolveLlmProvider } from "../services/llm-providers/registry.js";
import { volcengineProvider } from "../services/providers.js";
import {
  buildTranscriptCredentials,
  readEffectiveSettings,
  readPublicSettings,
  saveSettings,
} from "../services/settings.js";

const settingsBodySchema = z.object({
  settings: z.record(z.string()),
});

export async function registerSettingsRoutes(app: FastifyInstance) {
  app.get("/api/settings", async () => {
    return { settings: readPublicSettings() };
  });

  app.put("/api/settings", async (request) => {
    const body = settingsBodySchema.parse(request.body);
    const updatedKeys = Object.keys(body.settings);

    createAuditLog({
      action: "settings_update",
      entityType: "settings",
      entityId: "global",
      changes: { updatedKeys },
    });

    saveSettings(body.settings);
    return { settings: readPublicSettings() };
  });

  app.post("/api/settings/test-asr", async () => {
    const result = await volcengineProvider.testConnection(buildTranscriptCredentials(readEffectiveSettings()));
    return result;
  });

  app.post("/api/settings/test-tos", async () => {
    const result = await volcengineProvider.testTos(buildTranscriptCredentials(readEffectiveSettings()));
    return result;
  });

  app.post("/api/settings/test-llm", async () => {
    const active = buildLlmCredentialsForProfile();
    const result = await resolveLlmProvider(active.kind).testConnection(active.creds);
    return result;
  });
}
