import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { badRequest } from "../http/errors.js";
import { createAuditLog } from "../services/audit.js";
import { buildLlmCredentialsForProfile } from "../services/llm-profiles.js";
import { resolveLlmProvider } from "../services/llm-providers/registry.js";
import { volcengineProvider } from "../services/providers.js";
import {
  buildTranscriptCredentials,
  readEffectiveSettings,
  readPublicSettings,
  saveSettings,
  settingDefinitions,
} from "../services/settings.js";

const settingsBodySchema = z.object({
  settings: z.record(z.string()),
});
const settingKeys = new Set(settingDefinitions.map((definition) => definition.key));
const legacySettingAliases: Record<string, string> = {
  activeTranscriptProvider: "provider.active",
};
const supportedTranscriptProviders = new Set(["volcengine"]);

export async function registerSettingsRoutes(app: FastifyInstance) {
  app.get("/api/settings", async () => {
    return { settings: readPublicSettings() };
  });

  app.put("/api/settings", async (request) => {
    const body = settingsBodySchema.parse(request.body);
    const settings = normalizeSettingsPatch(body.settings);
    const updatedKeys = Object.keys(settings);

    createAuditLog({
      action: "settings_update",
      entityType: "settings",
      entityId: "global",
      changes: { updatedKeys },
    });

    saveSettings(settings);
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

function normalizeSettingsPatch(input: Record<string, string>) {
  const settings = { ...input };

  for (const [legacyKey, settingKey] of Object.entries(legacySettingAliases)) {
    if (Object.hasOwn(settings, legacyKey)) {
      settings[settingKey] ??= settings[legacyKey];
      delete settings[legacyKey];
    }
  }

  const unsupportedKeys = Object.keys(settings).filter((key) => !settingKeys.has(key));
  if (unsupportedKeys.length > 0) {
    throw badRequest(`不支持的设置项：${unsupportedKeys.join(", ")}`);
  }

  const activeProvider = settings["provider.active"];
  if (activeProvider && !supportedTranscriptProviders.has(activeProvider)) {
    throw badRequest("当前版本仅支持豆包语音识别，请使用 provider.active=volcengine");
  }

  return settings;
}
