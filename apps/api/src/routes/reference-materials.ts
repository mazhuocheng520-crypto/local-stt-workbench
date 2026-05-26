import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createAuditLog } from "../services/audit.js";
import {
  createReferenceMaterial,
  getReferenceMaterial,
  listProjectReferenceAssociations,
  listReferenceMaterials,
  setProjectReferenceAssociations,
} from "../services/reference-materials.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const listQuerySchema = z.object({
  q: z.string().optional(),
});

const projectReferenceBodySchema = z.object({
  referenceIds: z.array(z.string().uuid()).default([]),
});

export async function registerReferenceMaterialRoutes(app: FastifyInstance) {
  app.get("/api/reference-materials", async (request) => {
    const query = listQuerySchema.parse(request.query);
    return listReferenceMaterials(query);
  });

  app.post("/api/reference-materials", async (request, reply) => {
    const reference = createReferenceMaterial(request.body);
    createAuditLog({
      action: "create",
      entityType: "reference_material",
      entityId: reference.id,
      entityName: reference.name,
      changes: { name: reference.name, description: reference.description },
    });
    return reply.code(201).send(reference);
  });

  app.get("/api/reference-materials/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return getReferenceMaterial(params.id);
  });

  app.get("/api/projects/:id/references", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return listProjectReferenceAssociations(params.id);
  });

  app.put("/api/projects/:id/references", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = projectReferenceBodySchema.parse(request.body);
    const result = setProjectReferenceAssociations(params.id, body.referenceIds);
    createAuditLog({
      action: "update",
      entityType: "reference_material",
      entityId: params.id,
      changes: { projectId: params.id, referenceIds: body.referenceIds },
    });
    return result;
  });
}
