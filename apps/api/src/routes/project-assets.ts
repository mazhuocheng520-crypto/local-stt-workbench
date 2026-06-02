import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getProjectAssetsDir } from "../config/paths.js";
import { badRequest } from "../http/errors.js";
import { createAuditLog } from "../services/audit.js";
import {
  assertProjectExists,
  assertSupportedProjectAsset,
  bulkProjectTermsToDictionary,
  createProjectAsset,
  createProjectTerms,
  deleteProjectAsset,
  deleteProjectTerm,
  extractProjectAsset,
  getAssetDetail,
  getProjectTerm,
  listProjectAssets,
  listProjectTerms,
  projectAssetMaxBytes,
  reextractProjectAsset,
  updateProjectTerm,
} from "../services/project-assets.js";
import { buildProjectHotwordPreview } from "../services/hotwords.js";
import { assertUploadMagicBytes } from "../services/upload-validation.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const listTermsQuerySchema = z.object({
  enabled: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === "true")),
  source: z.enum(["extracted", "manual"]).optional(),
  q: z.string().optional(),
  page: z.coerce.number().int().positive().optional(),
  size: z.coerce.number().int().positive().max(5000).optional(),
});

const createTermsBodySchema = z.object({
  term: z.string().optional(),
  terms: z.array(z.string()).optional(),
});

const updateTermBodySchema = z.object({
  enabled: z.boolean().optional(),
  term: z.string().optional(),
  reviewStatus: z.enum(["confirmed", "suggested", "rejected"]).optional(),
});

const bulkToDictBodySchema = z.object({
  termIds: z.array(z.string().uuid()).min(1),
  targetDictId: z.string().uuid(),
});

const hotwordPreviewQuerySchema = z.object({
  dictionaryIds: z
    .preprocess((value) => {
      if (Array.isArray(value)) {
        return value;
      }
      if (typeof value === "string" && value.trim()) {
        return value.split(",");
      }
      return [];
    }, z.array(z.string().uuid()))
    .optional()
    .default([]),
  includeProjectTerms: z
    .preprocess((value) => {
      if (value === "false") {
        return false;
      }
      if (value === "true") {
        return true;
      }
      return value;
    }, z.boolean())
    .optional()
    .default(true),
});

export async function registerProjectAssetRoutes(app: FastifyInstance) {
  app.post("/api/projects/:id/assets", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    assertProjectExists(params.id);
    const uploadedFile = await request.file();
    if (!uploadedFile) {
      throw badRequest("请选择要上传的参考资料");
    }

    const originalName = basename(uploadedFile.filename || "reference-file");
    assertSupportedProjectAsset(originalName, uploadedFile.mimetype);

    await mkdir(getProjectAssetsDir(params.id), { recursive: true });
    const fileId = randomUUID();
    const originalPath = join(getProjectAssetsDir(params.id), buildSafeFileName(fileId, originalName));
    await pipeline(uploadedFile.file, createWriteStream(originalPath));

    if (uploadedFile.file.truncated) {
      await rm(originalPath, { force: true });
      throw badRequest("参考资料不能超过 50MB");
    }

    try {
      await assertUploadMagicBytes(originalPath, originalName, uploadedFile.mimetype, "asset");
    } catch (error) {
      await rm(originalPath, { force: true });
      throw error;
    }

    const fileStat = await stat(originalPath);
    if (fileStat.size > projectAssetMaxBytes) {
      await rm(originalPath, { force: true });
      throw badRequest("参考资料不能超过 50MB");
    }

    const asset = createProjectAsset({
      projectId: params.id,
      originalName,
      originalPath,
      mimeType: uploadedFile.mimetype,
      sizeBytes: fileStat.size,
    });
    const result = await extractProjectAsset(asset.id);
    createAuditLog({
      action: "upload",
      entityType: "project_asset",
      entityId: result.id,
      entityName: result.originalName,
      changes: { projectId: params.id, sizeBytes: result.sizeBytes, status: result.status },
    });
    return reply.code(201).send(result);
  });

  app.get("/api/projects/:id/assets", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return listProjectAssets(params.id);
  });

  app.get("/api/assets/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return getAssetDetail(params.id);
  });

  app.delete("/api/assets/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const asset = getAssetDetail(params.id);
    await deleteProjectAsset(params.id);
    createAuditLog({
      action: "delete",
      entityType: "project_asset",
      entityId: asset.id,
      entityName: asset.originalName,
      changes: { deleted: { projectId: asset.projectId, sizeBytes: asset.sizeBytes } },
    });
    return reply.code(204).send();
  });

  app.post("/api/assets/:id/reextract", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const asset = await reextractProjectAsset(params.id);
    createAuditLog({
      action: "update",
      entityType: "project_asset",
      entityId: asset.id,
      entityName: asset.originalName,
      changes: { reextract: true, termCount: asset.termCount },
    });
    return asset;
  });

  app.get("/api/projects/:id/terms", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const query = listTermsQuerySchema.parse(request.query);
    return listProjectTerms(params.id, query);
  });

  app.get("/api/projects/:id/hotwords/preview", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const query = hotwordPreviewQuerySchema.parse(request.query);
    return buildProjectHotwordPreview(params.id, query);
  });

  app.post("/api/projects/:id/terms", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const body = createTermsBodySchema.parse(request.body);
    const result = createProjectTerms(params.id, body);
    createAuditLog({
      action: "create",
      entityType: "project_term",
      entityId: params.id,
      changes: { projectId: params.id, terms: body.terms ?? (body.term ? [body.term] : []) },
    });
    return reply.code(201).send(result);
  });

  app.patch("/api/terms/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = updateTermBodySchema.parse(request.body);
    const term = updateProjectTerm(params.id, body);
    createAuditLog({
      action: "update",
      entityType: "project_term",
      entityId: term.id,
      entityName: term.term,
      changes: body,
    });
    return term;
  });

  app.delete("/api/terms/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const term = getProjectTerm(params.id);
    deleteProjectTerm(params.id);
    createAuditLog({
      action: "delete",
      entityType: "project_term",
      entityId: term.id,
      entityName: term.term,
      changes: { deleted: { projectId: term.projectId, term: term.term } },
    });
    return reply.code(204).send();
  });

  app.post("/api/projects/:id/terms/bulk-to-dict", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = bulkToDictBodySchema.parse(request.body);
    const result = bulkProjectTermsToDictionary(params.id, body.termIds, body.targetDictId);
    createAuditLog({
      action: "import",
      entityType: "project_term",
      entityId: params.id,
      changes: { ...result, targetDictId: body.targetDictId },
    });
    return result;
  });
}

function buildSafeFileName(id: string, originalName: string) {
  const extension = extname(originalName);
  const nameWithoutExtension = originalName.slice(0, originalName.length - extension.length);
  const safeBase = nameWithoutExtension.replace(/[^\w.-]+/g, "_").slice(0, 80) || "asset";
  return `${id}-${safeBase}${extension}`;
}
