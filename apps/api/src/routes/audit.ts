import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../db/client.js";
import { auditLogs } from "../db/schema.js";

const listQuerySchema = z.object({
  limit: z.coerce.number().min(1).max(200).default(50),
  offset: z.coerce.number().min(0).default(0),
  entityType: z.optional(z.enum(["project", "media", "transcript", "dictionary", "dict_entry", "settings"])),
});

export async function registerAuditRoutes(app: FastifyInstance) {
  app.get("/api/audit-logs", async (request) => {
    const query = listQuerySchema.parse(request.query);

    let baseQuery = db.select().from(auditLogs);

    if (query.entityType) {
      const { eq } = await import("drizzle-orm");
      baseQuery = baseQuery.where(eq(auditLogs.entityType, query.entityType)) as typeof baseQuery;
    }

    const { desc } = await import("drizzle-orm");

    const logs = baseQuery
      .orderBy(desc(auditLogs.createdAt))
      .limit(query.limit)
      .offset(query.offset)
      .all();

    const total = db.select({ count: auditLogs.id }).from(auditLogs).all().length;

    return {
      logs: logs.map((log) => ({
        ...log,
        changes: log.changes ? JSON.parse(log.changes) : null,
      })),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  });

  app.get("/api/audit-logs/stats", async () => {
    const logs = db.select().from(auditLogs).all();

    const stats = {
      total: logs.length,
      byAction: {} as Record<string, number>,
      byEntityType: {} as Record<string, number>,
      recent: logs.slice(0, 10).map((log) => ({
        id: log.id,
        action: log.action,
        entityType: log.entityType,
        entityName: log.entityName,
        createdAt: log.createdAt,
      })),
    };

    for (const log of logs) {
      stats.byAction[log.action] = (stats.byAction[log.action] || 0) + 1;
      stats.byEntityType[log.entityType] = (stats.byEntityType[log.entityType] || 0) + 1;
    }

    return stats;
  });
}
