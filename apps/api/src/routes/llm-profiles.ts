import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createAuditLog } from "../services/audit.js";
import {
  createLlmProfile,
  deleteLlmProfile,
  getLlmProfile,
  listLlmProfiles,
  setDefaultLlmProfile,
  testLlmProfile,
  testLlmProfileDraft,
  updateLlmProfile,
} from "../services/llm-profiles.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const providerKindSchema = z.enum(["volcengine", "deepseek", "kimi", "openai", "codex-oauth", "custom"]);

const createProfileSchema = z.object({
  name: z.string().min(1).max(80),
  providerKind: providerKindSchema,
  apiKey: z.string().optional().nullable(),
  endpoint: z.string().optional().nullable(),
  model: z.string().optional().nullable(),
  thinkingEnabled: z.boolean().optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  isDefault: z.boolean().optional(),
});

const updateProfileSchema = createProfileSchema.partial();

export async function registerLlmProfileRoutes(app: FastifyInstance) {
  app.get("/api/llm-profiles", async () => listLlmProfiles());

  app.post("/api/llm-profiles/test", async (request) => {
    const body = createProfileSchema.parse(request.body ?? {});
    return testLlmProfileDraft(body);
  });

  app.get("/api/llm-profiles/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return getLlmProfile(params.id);
  });

  app.post("/api/llm-profiles", async (request, reply) => {
    const body = createProfileSchema.parse(request.body ?? {});
    const profile = createLlmProfile(body);
    createAuditLog({
      action: "create",
      entityType: "llm_profile",
      entityId: profile.id,
      entityName: profile.name,
      changes: { providerKind: profile.providerKind, isDefault: profile.isDefault },
    });
    return reply.code(201).send(profile);
  });

  app.patch("/api/llm-profiles/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = updateProfileSchema.parse(request.body ?? {});
    const profile = updateLlmProfile(params.id, body);
    createAuditLog({
      action: "update",
      entityType: "llm_profile",
      entityId: profile.id,
      entityName: profile.name,
      changes: { providerKind: profile.providerKind, isDefault: profile.isDefault },
    });
    return profile;
  });

  app.delete("/api/llm-profiles/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const profile = getLlmProfile(params.id);
    deleteLlmProfile(params.id);
    createAuditLog({
      action: "delete",
      entityType: "llm_profile",
      entityId: params.id,
      entityName: profile.name,
      changes: { deleted: true },
    });
    return reply.code(204).send();
  });

  app.post("/api/llm-profiles/:id/set-default", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const profile = setDefaultLlmProfile(params.id);
    createAuditLog({
      action: "update",
      entityType: "llm_profile",
      entityId: profile.id,
      entityName: profile.name,
      changes: { isDefault: true },
    });
    return profile;
  });

  app.post("/api/llm-profiles/:id/test", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const result = await testLlmProfile(params.id);
    createAuditLog({
      action: "update",
      entityType: "llm_profile",
      entityId: params.id,
      entityName: result.profile.name,
      changes: { testOk: result.ok },
    });
    return result;
  });
}
