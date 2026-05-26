import type { FastifyInstance } from "fastify";
import { upsertPersonalMemoryRequestSchema } from "@local-stt/shared";
import { createAuditLog } from "../services/audit.js";
import { getPersonalMemory, savePersonalMemory } from "../services/personal-memory.js";

export async function registerPersonalMemoryRoutes(app: FastifyInstance) {
  app.get("/api/personal-memory", async () => {
    return getPersonalMemory();
  });

  app.put("/api/personal-memory", async (request) => {
    const body = upsertPersonalMemoryRequestSchema.parse(request.body);
    const memory = savePersonalMemory(body.content, {
      identity: body.identity,
      terminology: body.terminology,
      styleGuide: body.styleGuide,
    });
    createAuditLog({
      action: "update",
      entityType: "personal_memory",
      entityId: memory.id,
      entityName: "个人记忆",
      changes: { length: memory.content.length },
    });
    return memory;
  });
}
