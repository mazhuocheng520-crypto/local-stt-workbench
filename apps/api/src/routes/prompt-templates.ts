import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { upsertPromptTemplateRequestSchema } from "@local-stt/shared";
import { createAuditLog } from "../services/audit.js";
import {
  createPromptTemplate,
  deletePromptTemplate,
  duplicatePromptTemplate,
  listPromptTemplates,
  updatePromptTemplate,
} from "../services/prompt-templates.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

export async function registerPromptTemplateRoutes(app: FastifyInstance) {
  app.get("/api/prompt-templates", async () => listPromptTemplates());

  app.post("/api/prompt-templates", async (request, reply) => {
    const body = upsertPromptTemplateRequestSchema.parse(request.body);
    const template = createPromptTemplate(body);
    createAuditLog({
      action: "create",
      entityType: "prompt_template",
      entityId: template.id,
      entityName: template.name,
      changes: { name: template.name },
    });
    return reply.code(201).send(template);
  });

  app.put("/api/prompt-templates/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = upsertPromptTemplateRequestSchema.parse(request.body);
    const template = updatePromptTemplate(params.id, body);
    createAuditLog({
      action: "update",
      entityType: "prompt_template",
      entityId: template.id,
      entityName: template.name,
      changes: { name: template.name },
    });
    return template;
  });

  app.post("/api/prompt-templates/:id/duplicate", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const template = duplicatePromptTemplate(params.id);
    createAuditLog({
      action: "create",
      entityType: "prompt_template",
      entityId: template.id,
      entityName: template.name,
      changes: { duplicatedFrom: params.id },
    });
    return reply.code(201).send(template);
  });

  app.delete("/api/prompt-templates/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    deletePromptTemplate(params.id);
    createAuditLog({
      action: "delete",
      entityType: "prompt_template",
      entityId: params.id,
      changes: { deleted: true },
    });
    return reply.code(204).send();
  });
}
