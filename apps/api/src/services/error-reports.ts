import { randomUUID } from "node:crypto";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../db/client.js";
import { errorReports } from "../db/schema.js";
import { nowIso } from "../utils/time.js";

export type ErrorReportInput = {
  source: "web" | "api";
  message: string;
  stack?: string | null;
  context?: unknown;
  userAction?: string | null;
};

const maxErrorReports = 100;

export function createErrorReport(input: ErrorReportInput) {
  const row = {
    id: randomUUID(),
    occurredAt: nowIso(),
    source: input.source,
    message: input.message.slice(0, 2000),
    stack: input.stack?.slice(0, 8000) ?? null,
    contextJson: safeStringify(input.context),
    userAction: input.userAction?.slice(0, 500) ?? null,
  };

  db.insert(errorReports).values(row).run();
  trimOldErrorReports(maxErrorReports);
  return serializeErrorReport(row);
}

export function listErrorReports(limit = 20) {
  return db
    .select()
    .from(errorReports)
    .orderBy(desc(errorReports.occurredAt))
    .limit(Math.min(Math.max(limit, 1), 100))
    .all()
    .map(serializeErrorReport);
}

export function clearErrorReports() {
  db.delete(errorReports).run();
  return { deleted: true };
}

function trimOldErrorReports(maxRows: number) {
  const total = db.select({ count: sql<number>`count(*)` }).from(errorReports).get()?.count ?? 0;
  const extra = Number(total) - maxRows;
  if (extra <= 0) {
    return;
  }

  const oldRows = db
    .select({ id: errorReports.id })
    .from(errorReports)
    .orderBy(asc(errorReports.occurredAt))
    .limit(extra)
    .all();

  for (const row of oldRows) {
    db.delete(errorReports).where(eq(errorReports.id, row.id)).run();
  }
}

function serializeErrorReport(row: typeof errorReports.$inferSelect) {
  return {
    id: row.id,
    occurredAt: row.occurredAt,
    source: row.source,
    message: row.message,
    stack: row.stack,
    context: parseContext(row.contextJson),
    userAction: row.userAction,
  };
}

function safeStringify(value: unknown) {
  if (value === undefined || value === null) {
    return null;
  }
  try {
    return JSON.stringify(value).slice(0, 8000);
  } catch {
    return JSON.stringify({ serializationError: true });
  }
}

function parseContext(value: string | null) {
  if (!value) {
    return null;
  }
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}
