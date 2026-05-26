import { randomUUID } from "node:crypto";
import { and, count, desc, eq, inArray, like, ne } from "drizzle-orm";
import { createDictEntryRequestSchema, createDictionaryRequestSchema } from "@local-stt/shared";
import { db } from "../db/client.js";
import {
  dictEntries,
  dictionaries,
  projectDictionaryAssociations,
  projects,
  type DictEntryRow,
} from "../db/schema.js";
import { badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";

type DictionaryInput = {
  name: string;
  scope: "global" | "project";
  kind?: "common" | "professional";
  projectId?: string | null;
  description?: string | null;
  enabled?: boolean;
  priority?: number;
};

type EntryInput = {
  pattern: string;
  replacement: string;
  matchType?: "exact" | "contains";
  caseSensitive?: boolean;
  priority?: number;
  enabled?: boolean;
  note?: string | null;
};
type NormalizedEntryInput = Required<Pick<EntryInput, "pattern" | "replacement" | "matchType" | "caseSensitive" | "priority" | "enabled">> &
  Pick<EntryInput, "note">;

type ConflictMode = "skip" | "overwrite";
const maxWordLength = 10;
const punctuationOrSymbolPattern = /[\p{P}\p{S}]/u;

export const defaultGlobalDictionaryName = "通用词汇";

export function ensureDefaultGlobalDictionary() {
  const fixedGlobal = db
    .select()
    .from(dictionaries)
    .where(and(eq(dictionaries.scope, "global"), eq(dictionaries.name, defaultGlobalDictionaryName)))
    .get();
  if (fixedGlobal) {
    return fixedGlobal;
  }

  const timestamp = nowIso();
  const row = {
    id: randomUUID(),
    name: defaultGlobalDictionaryName,
    scope: "global" as const,
    kind: "common" as const,
    projectId: null,
    description: "所有项目默认参考的固定词库",
    enabled: true,
    priority: 100,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  db.insert(dictionaries).values(row).run();
  return row;
}

export function listDictionaries(filters: { scope?: "global" | "project"; kind?: "common" | "professional"; projectId?: string } = {}) {
  const conditions = [];
  if (filters.scope) {
    conditions.push(eq(dictionaries.scope, filters.scope));
  }
  if (filters.kind) {
    conditions.push(eq(dictionaries.kind, filters.kind));
  }
  if (filters.projectId) {
    conditions.push(eq(dictionaries.projectId, filters.projectId));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const rows = whereClause
    ? db.select().from(dictionaries).where(whereClause).orderBy(desc(dictionaries.createdAt)).all()
    : db.select().from(dictionaries).orderBy(desc(dictionaries.createdAt)).all();

  const counts = db
    .select({ dictId: dictEntries.dictId, total: count() })
    .from(dictEntries)
    .groupBy(dictEntries.dictId)
    .all();
  const countMap = new Map(counts.map((item) => [item.dictId, item.total]));

  return rows.map((row) => ({
    ...row,
    entryCount: countMap.get(row.id) ?? 0,
  }));
}

export function getDictionary(id: string) {
  const row = db.select().from(dictionaries).where(eq(dictionaries.id, id)).get();
  if (!row) {
    throw notFound("词库不存在");
  }

  return {
    ...row,
    entryCount: countEntries(id),
  };
}

export function createDictionary(input: DictionaryInput) {
  const body = createDictionaryRequestSchema.parse(input);
  ensureProjectScopeIsValid(body.scope, body.projectId ?? null);
  ensureDictionaryNameAvailable(body.name);
  const kind = body.kind ?? (body.scope === "project" ? "professional" : "common");

  const timestamp = nowIso();
  const row = {
    id: randomUUID(),
    name: body.name,
    scope: body.scope,
    kind,
    projectId: body.scope === "project" ? body.projectId ?? null : null,
    description: body.description ?? null,
    enabled: body.enabled ?? true,
    priority: body.priority ?? 100,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  db.insert(dictionaries).values(row).run();
  return getDictionary(row.id);
}

export function updateDictionary(id: string, input: Partial<DictionaryInput>) {
  const existing = getDictionary(id);
  const nextScope = input.scope ?? existing.scope;
  const nextProjectId = input.projectId === undefined ? existing.projectId : input.projectId;
  ensureProjectScopeIsValid(nextScope, nextProjectId ?? null);

  if (input.name && input.name !== existing.name) {
    ensureDictionaryNameAvailable(input.name, id);
  }

  db.update(dictionaries)
    .set({
      name: input.name ?? existing.name,
      scope: nextScope,
      kind: input.kind ?? existing.kind,
      projectId: nextScope === "project" ? nextProjectId ?? null : null,
      description: input.description === undefined ? existing.description : input.description,
      enabled: input.enabled ?? existing.enabled,
      priority: input.priority ?? existing.priority,
      updatedAt: nowIso(),
    })
    .where(eq(dictionaries.id, id))
    .run();

  return getDictionary(id);
}

export function deleteDictionary(id: string) {
  const dictionary = getDictionary(id);
  if (dictionary.scope === "global" && dictionary.name === defaultGlobalDictionaryName) {
    throw badRequest("通用词汇是系统固定词库，不能删除");
  }
  db.delete(dictionaries).where(eq(dictionaries.id, id)).run();
}

export function listProjectDictionaryAssociations(projectId: string) {
  ensureProjectExists(projectId);
  const rows = db
    .select({
      id: dictionaries.id,
      name: dictionaries.name,
      scope: dictionaries.scope,
      kind: dictionaries.kind,
      projectId: dictionaries.projectId,
      description: dictionaries.description,
      enabled: dictionaries.enabled,
      priority: dictionaries.priority,
      createdAt: dictionaries.createdAt,
      updatedAt: dictionaries.updatedAt,
      associatedAt: projectDictionaryAssociations.createdAt,
    })
    .from(projectDictionaryAssociations)
    .innerJoin(dictionaries, eq(projectDictionaryAssociations.dictionaryId, dictionaries.id))
    .where(eq(projectDictionaryAssociations.projectId, projectId))
    .orderBy(desc(projectDictionaryAssociations.createdAt))
    .all();

  const counts = db
    .select({ dictId: dictEntries.dictId, total: count() })
    .from(dictEntries)
    .groupBy(dictEntries.dictId)
    .all();
  const countMap = new Map(counts.map((item) => [item.dictId, item.total]));

  return rows.map((row) => ({
    ...row,
    entryCount: countMap.get(row.id) ?? 0,
  }));
}

export function setProjectDictionaryAssociations(projectId: string, dictionaryIds: string[]) {
  ensureProjectExists(projectId);
  const uniqueIds = Array.from(new Set(dictionaryIds));
  if (uniqueIds.length > 0) {
    const dictionariesFound = db
      .select()
      .from(dictionaries)
      .where(and(inArray(dictionaries.id, uniqueIds), eq(dictionaries.kind, "professional")))
      .all();
    if (dictionariesFound.length !== uniqueIds.length) {
      throw badRequest("只能关联已存在的专业词典");
    }
  }

  const timestamp = nowIso();
  db.transaction((tx) => {
    tx.delete(projectDictionaryAssociations)
      .where(eq(projectDictionaryAssociations.projectId, projectId))
      .run();
    if (uniqueIds.length > 0) {
      tx.insert(projectDictionaryAssociations)
        .values(uniqueIds.map((dictionaryId) => ({ projectId, dictionaryId, createdAt: timestamp })))
        .run();
    }
  });

  return listProjectDictionaryAssociations(projectId);
}

export function listProjectAssociatedDictionaryIds(projectId: string) {
  return db
    .select({ dictionaryId: projectDictionaryAssociations.dictionaryId })
    .from(projectDictionaryAssociations)
    .where(eq(projectDictionaryAssociations.projectId, projectId))
    .all()
    .map((row) => row.dictionaryId);
}

export function listEntries(
  dictId: string,
  options: { q?: string; page?: number; size?: number } = {}
): { items: DictEntryRow[]; total: number; page: number; size: number } {
  getDictionary(dictId);
  const page = Math.max(options.page ?? 1, 1);
  const size = Math.min(Math.max(options.size ?? 20, 1), 5000);
  const q = options.q?.trim();
  const conditions = q
    ? and(eq(dictEntries.dictId, dictId), like(dictEntries.pattern, `%${escapeLike(q)}%`))
    : eq(dictEntries.dictId, dictId);

  const total = db.select({ total: count() }).from(dictEntries).where(conditions).get()?.total ?? 0;
  const items = db
    .select()
    .from(dictEntries)
    .where(conditions)
    .orderBy(desc(dictEntries.priority), dictEntries.pattern)
    .limit(size)
    .offset((page - 1) * size)
    .all();

  return { items, total, page, size };
}

export function createEntry(dictId: string, input: EntryInput) {
  getDictionary(dictId);
  const body = normalizeProfessionalWordEntry(createDictEntryRequestSchema.parse(input));
  const timestamp = nowIso();
  const row = {
    id: randomUUID(),
    dictId,
    pattern: body.pattern,
    replacement: body.replacement,
    matchType: body.matchType,
    caseSensitive: body.caseSensitive ?? true,
    priority: body.priority ?? 100,
    enabled: body.enabled ?? true,
    note: body.note ?? null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  try {
    db.insert(dictEntries).values(row).run();
  } catch {
    throw badRequest("同一词库内专业词不能重复");
  }

  return getEntry(row.id);
}

export function updateEntry(id: string, input: Partial<EntryInput>) {
  const existing = getEntry(id);
  const body = normalizeProfessionalWordEntry(
    createDictEntryRequestSchema.parse({
      pattern: input.pattern ?? existing.pattern,
      replacement: input.replacement ?? input.pattern ?? existing.replacement,
      matchType: input.matchType ?? existing.matchType,
      caseSensitive: input.caseSensitive ?? existing.caseSensitive,
      priority: input.priority ?? existing.priority,
      enabled: input.enabled ?? existing.enabled,
      note: input.note === undefined ? existing.note : input.note,
    })
  );

  try {
    db.update(dictEntries)
      .set({
        pattern: body.pattern,
        replacement: body.replacement,
        matchType: body.matchType,
        caseSensitive: body.caseSensitive ?? true,
        priority: body.priority ?? 100,
        enabled: body.enabled ?? true,
        note: body.note ?? null,
        updatedAt: nowIso(),
      })
      .where(eq(dictEntries.id, id))
      .run();
  } catch {
    throw badRequest("同一词库内专业词不能重复");
  }

  return getEntry(id);
}

export function deleteEntry(id: string) {
  getEntry(id);
  db.delete(dictEntries).where(eq(dictEntries.id, id)).run();
}

export function bulkUpsertEntries(dictId: string, entries: EntryInput[], mode: ConflictMode) {
  getDictionary(dictId);
  const result = { created: 0, updated: 0, skipped: 0 };

  for (const rawEntry of entries) {
    const body = normalizeProfessionalWordEntry(createDictEntryRequestSchema.parse(rawEntry));
    const existing = findEntry(dictId, body.pattern, body.matchType);

    if (existing && mode === "skip") {
      result.skipped += 1;
      continue;
    }

    if (existing) {
      updateEntry(existing.id, body);
      result.updated += 1;
      continue;
    }

    createEntry(dictId, body);
    result.created += 1;
  }

  return result;
}

export function dryRunEntries(dictId: string, entries: EntryInput[]) {
  getDictionary(dictId);
  const seen = new Set<string>();
  const conflicts: Array<{
    pattern: string;
    replacement: string;
    existingReplacement: string;
    source: "database" | "file";
  }> = [];

  for (const rawEntry of entries) {
    const body = normalizeProfessionalWordEntry(createDictEntryRequestSchema.parse(rawEntry));
    const key = `${body.matchType}:${body.pattern}`;
    if (seen.has(key)) {
      conflicts.push({
        pattern: body.pattern,
        replacement: body.replacement,
        existingReplacement: body.replacement,
        source: "file",
      });
      continue;
    }
    seen.add(key);

    const existing = findEntry(dictId, body.pattern, body.matchType);
    if (existing) {
      conflicts.push({
        pattern: body.pattern,
        replacement: body.replacement,
        existingReplacement: existing.replacement,
        source: "database",
      });
    }
  }

  return {
    total: entries.length,
    conflictCount: conflicts.length,
    conflicts,
  };
}

export function exportEntriesCsv(dictId: string) {
  const dictionary = getDictionary(dictId);
  const rows = db
    .select()
    .from(dictEntries)
    .where(eq(dictEntries.dictId, dictId))
    .orderBy(desc(dictEntries.priority), dictEntries.pattern)
    .all();

  const lines = ["专业词", ...rows.map((row) => escapeCsvCell(row.pattern))];

  return {
    content: `\uFEFF${lines.join("\r\n")}`,
    filename: `${sanitizeDownloadName(dictionary.name)}.csv`,
  };
}

export function parseEntriesCsv(content: string): EntryInput[] {
  const clean = content.replace(/^\uFEFF/, "");
  const rows = parseCsvRows(clean);
  const [header, ...records] = rows;
  const headerKey = header?.map((cell) => cell.trim()).join(",");
  const singleColumn = headerKey === "专业词" || headerKey === "word" || headerKey === "pattern";
  const legacyChinese = headerKey === "错词,正确词";
  const legacyEnglish = headerKey === "pattern,replacement";
  const fullEnglish = headerKey === "pattern,replacement,matchType,priority,enabled,note";

  if (!header || (!singleColumn && !legacyChinese && !legacyEnglish && !fullEnglish)) {
    throw badRequest("CSV 表头必须是“专业词”“word”或“pattern”");
  }

  return records
    .filter((row) => row.some((cell) => cell.trim().length > 0))
    .map((row) => {
      if (fullEnglish) {
        return normalizeProfessionalWordEntry({
          pattern: row[0]?.trim() ?? "",
          replacement: row[0]?.trim() ?? "",
          matchType: (row[2]?.trim() || "exact") as "exact" | "contains",
          priority: Number.parseInt(row[3] || "100", 10),
          enabled: parseBooleanCell(row[4]),
          note: row[5]?.trim() || null,
        });
      }

      const word = row[0]?.trim() ?? "";
      return normalizeProfessionalWordEntry(toProfessionalWordEntry(word));
    });
}

export function toProfessionalWordEntry(word: string, enabled = true): EntryInput {
  const normalized = word.trim();
  return {
    pattern: normalized,
    replacement: normalized,
    matchType: "exact",
    caseSensitive: true,
    priority: 100,
    enabled,
    note: null,
  };
}

export function getEntry(id: string) {
  const row = db.select().from(dictEntries).where(eq(dictEntries.id, id)).get();
  if (!row) {
    throw notFound("词库条目不存在");
  }
  return row;
}

function findEntry(dictId: string, pattern: string, matchType: "exact" | "contains") {
  return db
    .select()
    .from(dictEntries)
    .where(and(eq(dictEntries.dictId, dictId), eq(dictEntries.pattern, pattern), eq(dictEntries.matchType, matchType)))
    .get();
}

function normalizeProfessionalWordEntry(input: EntryInput): NormalizedEntryInput {
  const word = input.pattern.trim();
  validateProfessionalWord(word);
  return {
    pattern: word,
    replacement: word,
    matchType: "exact",
    caseSensitive: true,
    priority: 100,
    enabled: input.enabled ?? true,
    note: null,
  };
}

function validateProfessionalWord(word: string) {
  const length = Array.from(word).length;
  if (length < 1 || length > maxWordLength) {
    throw badRequest(`专业词“${word}”长度必须是 1-10 个字`);
  }
  if (punctuationOrSymbolPattern.test(word)) {
    throw badRequest(`专业词“${word}”不能包含标点或符号，只允许文字、数字、英文字母和空格`);
  }
}

function ensureProjectScopeIsValid(scope: "global" | "project", projectId: string | null) {
  if (scope === "global") {
    return;
  }
  if (!projectId) {
    throw badRequest("项目词库必须选择项目");
  }
  const project = db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get();
  if (!project) {
    throw badRequest("项目不存在，无法创建项目词库");
  }
}

function ensureProjectExists(projectId: string) {
  const project = db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get();
  if (!project) {
    throw badRequest("项目不存在，无法关联专业词典");
  }
}

function ensureDictionaryNameAvailable(name: string, exceptId?: string) {
  const condition = exceptId ? and(eq(dictionaries.name, name), ne(dictionaries.id, exceptId)) : eq(dictionaries.name, name);
  const existing = db.select({ id: dictionaries.id }).from(dictionaries).where(condition).get();
  if (existing) {
    throw badRequest("词库名称已存在");
  }
}

function countEntries(dictId: string) {
  return db.select({ total: count() }).from(dictEntries).where(eq(dictEntries.dictId, dictId)).get()?.total ?? 0;
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function escapeCsvCell(value: string) {
  if (!/[",\r\n]/.test(value)) {
    return value;
  }
  return `"${value.replace(/"/g, '""')}"`;
}

function parseCsvRows(content: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    const next = content[index + 1];

    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  row.push(cell.replace(/\r$/, ""));
  if (row.some((value) => value.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function parseBooleanCell(value: string | undefined) {
  const normalized = (value ?? "true").trim().toLowerCase();
  return !["false", "0", "no", "n", "否"].includes(normalized);
}

function sanitizeDownloadName(value: string) {
  return value.replace(/[\\/:*?"<>|]+/g, "_").trim() || "dictionary";
}
