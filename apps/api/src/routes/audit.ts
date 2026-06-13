import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import { auditLogs, type AuditLogRow } from "../db/schema.js";

const auditActionSchema = z.enum(["create", "update", "delete", "upload", "transcribe", "export", "import", "settings_update"]);
const auditEntityTypeSchema = z.enum([
  "project",
  "media",
  "transcript",
  "revision",
  "dictionary",
  "dict_entry",
  "error_correction",
  "project_asset",
  "project_term",
  "reference_material",
  "batch_job",
  "obsidian_config",
  "llm_profile",
  "prompt_template",
  "personal_memory",
  "settings",
]);

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  action: z.optional(auditActionSchema),
  entityType: z.optional(auditEntityTypeSchema),
  from: z.optional(z.string().min(1)),
  to: z.optional(z.string().min(1)),
});

type AuditListQuery = z.infer<typeof listQuerySchema>;
type AuditParseLogger = { warn: (value: unknown, message?: string) => void };
const maxAuditExportRows = 5000;

export async function registerAuditRoutes(app: FastifyInstance) {
  app.get("/api/audit-logs", async (request) => {
    const query = listQuerySchema.parse(request.query);
    const conditions = buildAuditConditions(query);
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const logs = whereClause
      ? db.select().from(auditLogs).where(whereClause).orderBy(desc(auditLogs.createdAt)).limit(query.limit).offset(query.offset).all()
      : db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(query.limit).offset(query.offset).all();

    const total =
      whereClause
        ? db.select({ total: count() }).from(auditLogs).where(whereClause).get()?.total ?? 0
        : db.select({ total: count() }).from(auditLogs).get()?.total ?? 0;

    return {
      logs: logs.map((log) => serializeAuditLog(log, request.log)),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  });

  app.get("/api/audit-logs/export", async (request, reply) => {
    const query = listQuerySchema.omit({ limit: true, offset: true }).parse(request.query);
    const conditions = buildAuditConditions(query);
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const logs = whereClause
      ? db.select().from(auditLogs).where(whereClause).orderBy(desc(auditLogs.createdAt)).limit(maxAuditExportRows).all()
      : db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(maxAuditExportRows).all();

    const csv = buildAuditCsv(logs);
    const filename = `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${filename}"`)
      .header("X-Export-Row-Limit", String(maxAuditExportRows))
      .send(`\uFEFF${csv}`);
  });

  app.get("/api/audit-logs/stats", async () => {
    const total = Number(db.select({ total: count() }).from(auditLogs).get()?.total ?? 0);
    const byActionRows = db.select({ key: auditLogs.action, total: count() }).from(auditLogs).groupBy(auditLogs.action).all();
    const byEntityTypeRows = db
      .select({ key: auditLogs.entityType, total: count() })
      .from(auditLogs)
      .groupBy(auditLogs.entityType)
      .all();
    const recent = db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(10).all();

    return {
      total,
      byAction: rowsToCountMap(byActionRows),
      byEntityType: rowsToCountMap(byEntityTypeRows),
      recent: recent.map((log) => ({
        id: log.id,
        action: log.action,
        entityType: log.entityType,
        entityName: log.entityName,
        createdAt: log.createdAt,
      })),
    };
  });
}

function buildAuditConditions(query: Partial<AuditListQuery>) {
  const conditions: SQL[] = [];
  if (query.action) {
    conditions.push(eq(auditLogs.action, query.action));
  }
  if (query.entityType) {
    conditions.push(eq(auditLogs.entityType, query.entityType));
  }
  if (query.from) {
    conditions.push(gte(auditLogs.createdAt, normalizeDateBoundary(query.from, false)));
  }
  if (query.to) {
    conditions.push(lte(auditLogs.createdAt, normalizeDateBoundary(query.to, true)));
  }
  return conditions;
}

function normalizeDateBoundary(input: string, endOfDay: boolean) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    return `${input}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`;
  }
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new z.ZodError([{ code: z.ZodIssueCode.custom, message: "时间筛选格式不正确", path: [] }]);
  }
  return date.toISOString();
}

function serializeAuditLog(log: AuditLogRow, logger: AuditParseLogger) {
  return {
    ...log,
    changes: parseAuditLogChanges(log, logger),
  };
}

function parseAuditLogChanges(log: AuditLogRow, logger: AuditParseLogger) {
  if (!log.changes) {
    return null;
  }
  try {
    return JSON.parse(log.changes);
  } catch (error) {
    logger.warn({ id: log.id, error }, "审计日志变更内容解析失败");
    return null;
  }
}

function buildAuditCsv(logs: AuditLogRow[]) {
  const headers = ["时间", "动作", "实体类型", "实体名称", "实体 ID", "变更内容"];
  const rows = logs.map((log) => [
    log.createdAt,
    log.action,
    log.entityType,
    log.entityName ?? "",
    log.entityId,
    log.changes ?? "",
  ]);
  return [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}

function rowsToCountMap<T extends string>(rows: Array<{ key: T | null; total: number }>) {
  const result: Record<string, number> = {};
  for (const row of rows) {
    if (row.key) {
      result[row.key] = Number(row.total);
    }
  }
  return result;
}

function escapeCsvCell(value: string) {
  const safeValue = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replaceAll("\"", "\"\"")}"`;
}
