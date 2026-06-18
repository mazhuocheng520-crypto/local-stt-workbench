import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getReferenceMaterialFilesDir } from "../config/paths.js";
import { createAuditLog } from "../services/audit.js";
import {
  addReferenceMaterialFile,
  createReferenceMaterial,
  getReferenceMaterial,
  listProjectReferenceAssociations,
  listReferenceMaterials,
  setProjectReferenceAssociations,
  updateReferenceMaterialTerm,
} from "../services/reference-materials.js";
import { assertSupportedProjectAsset, projectAssetMaxBytes } from "../services/project-assets.js";
import { assertUploadMagicBytes } from "../services/upload-validation.js";
import { badRequest } from "../http/errors.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const listQuerySchema = z.object({
  q: z.string().optional(),
});

const projectReferenceBodySchema = z.object({
  referenceIds: z.array(z.string().uuid()).default([]),
});

const updateReferenceTermBodySchema = z.object({
  enabled: z.boolean().optional(),
  term: z.string().optional(),
  reviewStatus: z.enum(["confirmed", "suggested", "rejected"]).optional(),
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

  app.post("/api/reference-materials/:id/files", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    getReferenceMaterial(params.id);
    const uploadedFile = await request.file();
    if (!uploadedFile) {
      throw badRequest("请选择要上传的参考资料文件");
    }

    const originalName = basename(uploadedFile.filename || "reference-file");
    assertSupportedProjectAsset(originalName, uploadedFile.mimetype);

    await mkdir(getReferenceMaterialFilesDir(params.id), { recursive: true });
    const fileId = randomUUID();
    const originalPath = join(getReferenceMaterialFilesDir(params.id), buildSafeFileName(fileId, originalName));
    try {
      await pipeline(uploadedFile.file, createWriteStream(originalPath));
      if (uploadedFile.file.truncated) {
        throw badRequest("参考资料不能超过 50MB");
      }

      const fileStat = await stat(originalPath);
      if (fileStat.size > projectAssetMaxBytes) {
        throw badRequest("参考资料不能超过 50MB");
      }

      await assertUploadMagicBytes(originalPath, originalName, uploadedFile.mimetype, "asset");

      const reference = await addReferenceMaterialFile({
        referenceId: params.id,
        originalName,
        originalPath,
        mimeType: uploadedFile.mimetype,
        sizeBytes: fileStat.size,
      });
      createAuditLog({
        action: "upload",
        entityType: "reference_material",
        entityId: params.id,
        entityName: reference.name,
        changes: { filename: originalName, fileCount: reference.fileCount, termCount: reference.termCount },
      });
      return reply.code(201).send(reference);
    } catch (error) {
      await rm(originalPath, { force: true });
      throw error;
    }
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

  app.patch("/api/reference-material-terms/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = updateReferenceTermBodySchema.parse(request.body);
    const term = updateReferenceMaterialTerm(params.id, body);
    createAuditLog({
      action: "update",
      entityType: "reference_material",
      entityId: term.id,
      entityName: term.term,
      changes: body,
    });
    return term;
  });
}

function buildSafeFileName(id: string, originalName: string) {
  const extension = extname(originalName);
  const nameWithoutExtension = originalName.slice(0, originalName.length - extension.length);
  const safeBase = nameWithoutExtension.replace(/[^\w.-]+/g, "_").slice(0, 80) || "reference";
  return `${id}-${safeBase}${extension}`;
}
