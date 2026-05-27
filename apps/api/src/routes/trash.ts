import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createAuditLog } from "../services/audit.js";
import {
  listTrash,
  permanentlyDeleteMedia,
  permanentlyDeleteProject,
  restoreMedia,
  restoreProject,
} from "../services/trash.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

export async function registerTrashRoutes(app: FastifyInstance) {
  app.get("/api/trash", async () => listTrash());

  app.post("/api/trash/projects/:id/restore", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const project = restoreProject(params.id);
    createAuditLog({
      action: "update",
      entityType: "project",
      entityId: project.id,
      entityName: project.name,
      changes: { restored: true },
    });
    return { restored: true, id: project.id };
  });

  app.delete("/api/trash/projects/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const project = await permanentlyDeleteProject(params.id);
    createAuditLog({
      action: "delete",
      entityType: "project",
      entityId: project.id,
      entityName: project.name,
      changes: { permanentlyDeleted: true },
    });
    return reply.code(204).send();
  });

  app.post("/api/trash/media/:id/restore", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const media = restoreMedia(params.id);
    createAuditLog({
      action: "update",
      entityType: "media",
      entityId: media.id,
      entityName: media.originalName,
      changes: { restored: true },
    });
    return { restored: true, id: media.id };
  });

  app.delete("/api/trash/media/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const media = await permanentlyDeleteMedia(params.id);
    createAuditLog({
      action: "delete",
      entityType: "media",
      entityId: media.id,
      entityName: media.originalName,
      changes: { permanentlyDeleted: true },
    });
    return reply.code(204).send();
  });
}
