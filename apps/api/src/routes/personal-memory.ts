import type { FastifyInstance } from "fastify";
import { upsertPersonalMemoryRequestSchema } from "@local-stt/shared";
import { getPersonalMemory, savePersonalMemory } from "../services/personal-memory.js";

export async function registerPersonalMemoryRoutes(app: FastifyInstance) {
  app.get("/api/personal-memory", async () => {
    return getPersonalMemory();
  });

  app.put("/api/personal-memory", async (request) => {
    const body = upsertPersonalMemoryRequestSchema.parse(request.body);
    return savePersonalMemory(body.content);
  });
}
