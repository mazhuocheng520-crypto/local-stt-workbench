import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { badRequest } from "../http/errors.js";
import { createAuditLog } from "../services/audit.js";
import {
  bulkUpsertEntries,
  createDictionary,
  createEntry,
  deleteDictionary,
  deleteEntry,
  dryRunEntries,
  exportEntriesCsv,
  getDictionary,
  getEntry,
  listProjectDictionaryAssociations,
  listDictionaries,
  listEntries,
  parseEntriesCsv,
  setProjectDictionaryAssociations,
  updateDictionary,
  updateEntry,
} from "../services/dictionaries.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const listDictionariesQuerySchema = z.object({
  scope: z.enum(["global", "project"]).optional(),
  kind: z.enum(["common", "professional"]).optional(),
  projectId: z.string().uuid().optional(),
});

const projectDictionaryBodySchema = z.object({
  dictionaryIds: z.array(z.string().uuid()).default([]),
});

const listEntriesQuerySchema = z.object({
  q: z.string().optional(),
  page: z.coerce.number().int().positive().optional(),
  size: z.coerce.number().int().positive().optional(),
});

const conflictQuerySchema = z.object({
  onConflict: z.enum(["overwrite", "skip"]).optional().default("skip"),
  dryRun: z
    .enum(["true", "false"])
    .optional()
    .default("false")
    .transform((value) => value === "true"),
});

export async function registerDictionaryRoutes(app: FastifyInstance) {
  app.get("/api/dictionaries", async (request) => {
    const query = listDictionariesQuerySchema.parse(request.query);
    return listDictionaries(query);
  });

  app.get("/api/projects/:id/dictionaries", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return listProjectDictionaryAssociations(params.id);
  });

  app.put("/api/projects/:id/dictionaries", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const body = projectDictionaryBodySchema.parse(request.body);
    const result = setProjectDictionaryAssociations(params.id, body.dictionaryIds);
    createAuditLog({
      action: "update",
      entityType: "dictionary",
      entityId: params.id,
      changes: { projectId: params.id, dictionaryIds: body.dictionaryIds },
    });
    return result;
  });

  app.post("/api/dictionaries", async (request, reply) => {
    const dictionary = createDictionary(request.body as never);

    createAuditLog({
      action: "create",
      entityType: "dictionary",
      entityId: dictionary.id,
      entityName: dictionary.name,
      changes: { name: dictionary.name, scope: dictionary.scope, projectId: dictionary.projectId },
    });

    return reply.code(201).send(dictionary);
  });

  app.get("/api/dictionaries/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return getDictionary(params.id);
  });

  app.patch("/api/dictionaries/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const dictionary = updateDictionary(params.id, request.body as never);

    createAuditLog({
      action: "update",
      entityType: "dictionary",
      entityId: dictionary.id,
      entityName: dictionary.name,
      changes: request.body as Record<string, unknown>,
    });

    return dictionary;
  });

  app.delete("/api/dictionaries/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const dictionary = getDictionary(params.id);

    createAuditLog({
      action: "delete",
      entityType: "dictionary",
      entityId: dictionary.id,
      entityName: dictionary.name,
      changes: { deleted: { name: dictionary.name, scope: dictionary.scope } },
    });

    deleteDictionary(params.id);
    return reply.code(204).send();
  });

  app.get("/api/dictionaries/:id/entries", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const query = listEntriesQuerySchema.parse(request.query);
    return listEntries(params.id, query);
  });

  app.post("/api/dictionaries/:id/entries", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const entry = createEntry(params.id, request.body as never);

    createAuditLog({
      action: "create",
      entityType: "dict_entry",
      entityId: entry.id,
      entityName: `${entry.pattern} → ${entry.replacement}`,
      changes: { pattern: entry.pattern, replacement: entry.replacement },
    });

    return reply.code(201).send(entry);
  });

  app.post("/api/dictionaries/:id/entries/bulk", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const query = conflictQuerySchema.parse(request.query);
    const body = z.object({ entries: z.array(z.record(z.unknown())) }).parse(request.body);
    if (query.dryRun) {
      return dryRunEntries(params.id, body.entries as never);
    }
    const result = bulkUpsertEntries(params.id, body.entries as never, query.onConflict);
    createAuditLog({
      action: "import",
      entityType: "dictionary",
      entityId: params.id,
      changes: { ...result, mode: query.onConflict },
    });
    return result;
  });

  app.get("/api/dictionaries/:id/export", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);
    const query = z.object({ format: z.literal("csv").optional().default("csv") }).parse(request.query);
    if (query.format !== "csv") {
      throw badRequest("仅支持 CSV 导出");
    }

    const result = exportEntriesCsv(params.id);
    return reply
      .type("text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`)
      .send(result.content);
  });

  app.post("/api/dictionaries/:id/import", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const query = conflictQuerySchema.parse(request.query);
    const file = await request.file();
    if (!file) {
      throw badRequest("请选择 CSV 文件");
    }

    const buffer = await file.toBuffer();
    const entries = parseEntriesCsv(buffer.toString("utf8"));
    if (query.dryRun) {
      return dryRunEntries(params.id, entries);
    }
    const result = bulkUpsertEntries(params.id, entries, query.onConflict);
    createAuditLog({
      action: "import",
      entityType: "dictionary",
      entityId: params.id,
      changes: { ...result, filename: file.filename, mode: query.onConflict },
    });
    return result;
  });

  app.patch("/api/entries/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    const entry = updateEntry(params.id, request.body as never);

    createAuditLog({
      action: "update",
      entityType: "dict_entry",
      entityId: entry.id,
      entityName: `${entry.pattern} → ${entry.replacement}`,
      changes: request.body as Record<string, unknown>,
    });

    return entry;
  });

  app.delete("/api/entries/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);

    const entry = getEntry(params.id);

    createAuditLog({
      action: "delete",
      entityType: "dict_entry",
      entityId: params.id,
      entityName: entry ? `${entry.pattern} → ${entry.replacement}` : undefined,
      changes: { deleted: entry ? { pattern: entry.pattern, replacement: entry.replacement } : {} },
    });

    deleteEntry(params.id);
    return reply.code(204).send();
  });
}
