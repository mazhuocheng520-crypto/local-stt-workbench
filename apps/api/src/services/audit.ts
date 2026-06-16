import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { auditLogs } from "../db/schema.js";
import { nowIso } from "../utils/time.js";

export type AuditAction =
  | "create"
  | "update"
  | "delete"
  | "upload"
  | "transcribe"
  | "export"
  | "import"
  | "settings_update";

export type EntityType =
  | "project"
  | "media"
  | "transcript"
  | "revision"
  | "dictionary"
  | "dict_entry"
  | "error_correction"
  | "project_asset"
  | "project_term"
  | "reference_material"
  | "backup"
  | "batch_job"
  | "obsidian_config"
  | "prompt_template"
  | "personal_memory"
  | "llm_profile"
  | "settings";

export interface AuditLogOptions {
  action: AuditAction;
  entityType: EntityType;
  entityId: string;
  entityName?: string;
  changes?: Record<string, unknown>;
}

export async function createAuditLog(options: AuditLogOptions) {
  const log = {
    id: randomUUID(),
    userId: "local",
    action: options.action,
    entityType: options.entityType,
    entityId: options.entityId,
    entityName: options.entityName ?? null,
    changes: options.changes ? JSON.stringify(options.changes) : null,
    ip: null,
    createdAt: nowIso(),
  };
  db.insert(auditLogs).values(log).run();
}

export async function getRecentLogs(limit = 50) {
  return db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit)
    .all();
}

export async function getLogsForEntity(entityType: EntityType, entityId: string, limit = 20) {
  return db
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.entityType, entityType), eq(auditLogs.entityId, entityId)))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit)
    .all();
}
