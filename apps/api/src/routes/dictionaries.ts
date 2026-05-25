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
  listDictionaries,
  listEntries,
  parseEntriesCsv,
  updateDictionary,
  updateEntry,
} from "../services/dictionaries.js";

const idParamsSchema = z.object({
  id: z.string().uuid(),
});

const listDictionariesQuerySchema = z.object({
  scope: z.enum(["global", "project"]).optional(),
  projectId: z.string().uuid().optional(),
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
    return updateDictionary(params.id, request.body as never);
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
    return bulkUpsertEntries(params.id, body.entries as never, query.onConflict);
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
    return bulkUpsertEntries(params.id, entries, query.onConflict);
  });

  app.patch("/api/entries/:id", async (request) => {
    const params = idParamsSchema.parse(request.params);
    return updateEntry(params.id, request.body as never);
  });

  app.delete("/api/entries/:id", async (request, reply) => {
    const params = idParamsSchema.parse(request.params);

    const entries = listEntries(params.id, {}).data;
    const entry = entries.find((e) => e.id === params.id);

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
