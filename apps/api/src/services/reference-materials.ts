import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { and, count, desc, eq, inArray, like } from "drizzle-orm";
import { createReferenceMaterialRequestSchema } from "@local-stt/shared";
import { db } from "../db/client.js";
import {
  projects,
  projectReferenceAssociations,
  referenceMaterialFiles,
  referenceMaterials,
  referenceMaterialTerms,
} from "../db/schema.js";
import { badRequest, notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";
import {
  assertSupportedProjectAsset,
  extractTextFromFile,
  isValidProjectTerm,
  normalizeExtractedText,
  normalizeProjectTerm,
  projectAssetMaxBytes,
} from "./project-assets.js";
import { buildHotwordCandidates, extractNgramTermStats, type HotwordCandidate, type HotwordReviewStatus } from "./term-extraction.js";

const maxReferenceTerms = 200;

export function listReferenceMaterials(query: { q?: string } = {}) {
  const q = query.q?.trim();
  const rows = q
    ? db
        .select()
        .from(referenceMaterials)
        .where(like(referenceMaterials.name, `%${escapeLike(q)}%`))
        .orderBy(desc(referenceMaterials.updatedAt), desc(referenceMaterials.createdAt))
        .all()
    : db
        .select()
        .from(referenceMaterials)
        .orderBy(desc(referenceMaterials.updatedAt), desc(referenceMaterials.createdAt))
        .all();

  const fileCounts = db
    .select({ referenceId: referenceMaterialFiles.referenceId, total: count() })
    .from(referenceMaterialFiles)
    .groupBy(referenceMaterialFiles.referenceId)
    .all();
  const termCounts = db
    .select({ referenceId: referenceMaterialTerms.referenceId, total: count() })
    .from(referenceMaterialTerms)
    .groupBy(referenceMaterialTerms.referenceId)
    .all();
  const associationCounts = db
    .select({ referenceId: projectReferenceAssociations.referenceId, total: count() })
    .from(projectReferenceAssociations)
    .groupBy(projectReferenceAssociations.referenceId)
    .all();

  const fileCountMap = new Map(fileCounts.map((item) => [item.referenceId, item.total]));
  const termCountMap = new Map(termCounts.map((item) => [item.referenceId, item.total]));
  const associationCountMap = new Map(associationCounts.map((item) => [item.referenceId, item.total]));

  return rows.map((row) => ({
    ...row,
    fileCount: fileCountMap.get(row.id) ?? 0,
    termCount: termCountMap.get(row.id) ?? 0,
    associatedProjectCount: associationCountMap.get(row.id) ?? 0,
    associatedProjects: listAssociatedProjects(row.id),
    files: listReferenceFiles(row.id, 6),
    terms: listReferenceTerms(row.id, 80),
  }));
}

export function getReferenceMaterial(id: string) {
  const row = db.select().from(referenceMaterials).where(eq(referenceMaterials.id, id)).get();
  if (!row) {
    throw notFound("参考资料不存在");
  }
  return {
    ...row,
    fileCount: countReferenceFiles(id),
    termCount: countReferenceTerms(id),
    associatedProjectCount: countReferenceProjects(id),
    associatedProjects: listAssociatedProjects(id),
    files: listReferenceFiles(id),
    terms: listReferenceTerms(id),
  };
}

export function createReferenceMaterial(input: unknown) {
  const body = createReferenceMaterialRequestSchema.parse(input);
  const timestamp = nowIso();
  const row = {
    id: randomUUID(),
    name: body.name,
    description: body.description ?? null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  db.insert(referenceMaterials).values(row).run();
  return getReferenceMaterial(row.id);
}

export async function addReferenceMaterialFile(input: {
  referenceId: string;
  originalName: string;
  originalPath: string;
  mimeType: string;
  sizeBytes: number;
}) {
  ensureReferenceExists(input.referenceId);
  assertSupportedProjectAsset(input.originalName, input.mimeType);
  if (input.sizeBytes > projectAssetMaxBytes) {
    throw badRequest("参考资料不能超过 50MB");
  }

  const fileType = referenceFileType(input.originalName, input.mimeType);
  const extractedText = fileType === "image" ? "" : normalizeExtractedText(await extractTextFromFile(input.originalPath, input.mimeType));
  const terms =
    fileType === "image"
      ? []
      : buildHotwordCandidates({
          ngramTerms: extractNgramTermStats(extractedText, {
            sizes: [2, 3, 4, 5],
            minCount: 2,
            maxItems: maxReferenceTerms,
            filterMostlyNonChinese: true,
          }),
          maxItems: maxReferenceTerms,
        })
          .map((candidate) => ({ ...candidate, term: normalizeProjectTerm(candidate.term) }))
          .filter((candidate) => candidate.term && isValidProjectTerm(candidate.term))
          .slice(0, maxReferenceTerms);

  const timestamp = nowIso();
  db.transaction((tx) => {
    tx.insert(referenceMaterialFiles)
      .values({
        id: randomUUID(),
        referenceId: input.referenceId,
        type: fileType,
        filePath: input.originalPath,
        originalName: input.originalName,
        extractedText: extractedText || null,
        createdAt: timestamp,
      })
      .run();

    for (const candidate of terms) {
      upsertReferenceTerm(tx, input.referenceId, candidate, timestamp);
    }

    tx.update(referenceMaterials)
      .set({ updatedAt: timestamp })
      .where(eq(referenceMaterials.id, input.referenceId))
      .run();
  });

  return getReferenceMaterial(input.referenceId);
}

export function listProjectReferenceAssociations(projectId: string) {
  ensureProjectExists(projectId);
  const rows = db
    .select({
      id: referenceMaterials.id,
      name: referenceMaterials.name,
      description: referenceMaterials.description,
      createdAt: referenceMaterials.createdAt,
      updatedAt: referenceMaterials.updatedAt,
      associatedAt: projectReferenceAssociations.createdAt,
    })
    .from(projectReferenceAssociations)
    .innerJoin(referenceMaterials, eq(projectReferenceAssociations.referenceId, referenceMaterials.id))
    .where(eq(projectReferenceAssociations.projectId, projectId))
    .orderBy(desc(projectReferenceAssociations.createdAt))
    .all();

  return rows.map((row) => ({
    ...row,
    fileCount: countReferenceFiles(row.id),
    termCount: countReferenceTerms(row.id),
    associatedProjectCount: countReferenceProjects(row.id),
    associatedProjects: listAssociatedProjects(row.id),
    files: listReferenceFiles(row.id, 6),
    terms: listReferenceTerms(row.id),
  }));
}

export function setProjectReferenceAssociations(projectId: string, referenceIds: string[]) {
  ensureProjectExists(projectId);
  const uniqueIds = Array.from(new Set(referenceIds));
  if (uniqueIds.length > 0) {
    const found = db
      .select({ id: referenceMaterials.id })
      .from(referenceMaterials)
      .where(inArray(referenceMaterials.id, uniqueIds))
      .all();
    if (found.length !== uniqueIds.length) {
      throw badRequest("只能关联已存在的参考资料");
    }
  }

  const timestamp = nowIso();
  db.transaction((tx) => {
    tx.delete(projectReferenceAssociations)
      .where(eq(projectReferenceAssociations.projectId, projectId))
      .run();
    if (uniqueIds.length > 0) {
      tx.insert(projectReferenceAssociations)
        .values(uniqueIds.map((referenceId) => ({ projectId, referenceId, createdAt: timestamp })))
        .run();
    }
  });

  return listProjectReferenceAssociations(projectId);
}

export function collectProjectReferenceHotwords(projectId: string) {
  return db
    .select({ word: referenceMaterialTerms.term, createdAt: referenceMaterialTerms.createdAt })
    .from(projectReferenceAssociations)
    .innerJoin(referenceMaterialTerms, eq(projectReferenceAssociations.referenceId, referenceMaterialTerms.referenceId))
    .where(
      and(
        eq(projectReferenceAssociations.projectId, projectId),
        eq(referenceMaterialTerms.enabled, true),
        eq(referenceMaterialTerms.reviewStatus, "confirmed")
      )
    )
    .orderBy(desc(referenceMaterialTerms.createdAt))
    .all();
}

export function collectReferenceHotwordsByIds(referenceIds: string[]) {
  const uniqueIds = Array.from(new Set(referenceIds));
  if (uniqueIds.length === 0) {
    return [];
  }

  return db
    .select({ word: referenceMaterialTerms.term, createdAt: referenceMaterialTerms.createdAt })
    .from(referenceMaterialTerms)
    .where(
      and(
        inArray(referenceMaterialTerms.referenceId, uniqueIds),
        eq(referenceMaterialTerms.enabled, true),
        eq(referenceMaterialTerms.reviewStatus, "confirmed")
      )
    )
    .orderBy(desc(referenceMaterialTerms.createdAt))
    .all();
}

export function updateReferenceMaterialTerm(termId: string, input: { enabled?: boolean; term?: string; reviewStatus?: HotwordReviewStatus }) {
  const row = db.select().from(referenceMaterialTerms).where(eq(referenceMaterialTerms.id, termId)).get();
  if (!row) {
    throw notFound("参考资料术语不存在");
  }
  const update: Partial<typeof referenceMaterialTerms.$inferInsert> = {};
  if (typeof input.enabled === "boolean") {
    update.enabled = input.enabled;
  }
  if (input.reviewStatus) {
    update.reviewStatus = input.reviewStatus;
    if (input.reviewStatus === "confirmed") {
      update.confidence = Math.max(row.confidence ?? 0, 0.9);
    }
  }
  if (typeof input.term === "string") {
    const nextTerm = normalizeProjectTerm(input.term);
    if (!isValidProjectTerm(nextTerm)) {
      throw badRequest("参考资料术语只能填写 1-10 个字符，不能包含标点符号");
    }
    update.term = nextTerm;
  }
  db.update(referenceMaterialTerms).set(update).where(eq(referenceMaterialTerms.id, row.id)).run();
  return serializeReferenceTerm(db.select().from(referenceMaterialTerms).where(eq(referenceMaterialTerms.id, row.id)).get()!);
}

function listAssociatedProjects(referenceId: string) {
  return db
    .select({ id: projects.id, name: projects.name })
    .from(projectReferenceAssociations)
    .innerJoin(projects, eq(projectReferenceAssociations.projectId, projects.id))
    .where(eq(projectReferenceAssociations.referenceId, referenceId))
    .orderBy(projects.name)
    .all();
}

function listReferenceFiles(referenceId: string, limit?: number) {
  const query = db
    .select()
    .from(referenceMaterialFiles)
    .where(eq(referenceMaterialFiles.referenceId, referenceId))
    .orderBy(desc(referenceMaterialFiles.createdAt));
  return typeof limit === "number" ? query.limit(limit).all() : query.all();
}

function listReferenceTerms(referenceId: string, limit?: number) {
  const query = db
    .select()
    .from(referenceMaterialTerms)
    .where(eq(referenceMaterialTerms.referenceId, referenceId))
    .orderBy(desc(referenceMaterialTerms.enabled), desc(referenceMaterialTerms.createdAt));
  const rows = typeof limit === "number" ? query.limit(limit).all() : query.all();
  return rows.map(serializeReferenceTerm);
}

function countReferenceFiles(referenceId: string) {
  return (
    db.select({ total: count() }).from(referenceMaterialFiles).where(eq(referenceMaterialFiles.referenceId, referenceId)).get()
      ?.total ?? 0
  );
}

function countReferenceTerms(referenceId: string) {
  return (
    db.select({ total: count() }).from(referenceMaterialTerms).where(eq(referenceMaterialTerms.referenceId, referenceId)).get()
      ?.total ?? 0
  );
}

function countReferenceProjects(referenceId: string) {
  return (
    db
      .select({ total: count() })
      .from(projectReferenceAssociations)
      .where(eq(projectReferenceAssociations.referenceId, referenceId))
      .get()?.total ?? 0
  );
}

function ensureProjectExists(projectId: string) {
  const project = db.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get();
  if (!project) {
    throw badRequest("项目不存在，无法关联参考资料");
  }
}

function ensureReferenceExists(referenceId: string) {
  const reference = db.select({ id: referenceMaterials.id }).from(referenceMaterials).where(eq(referenceMaterials.id, referenceId)).get();
  if (!reference) {
    throw badRequest("参考资料不存在，无法上传文件");
  }
}

function upsertReferenceTerm(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  referenceId: string,
  candidate: HotwordCandidate,
  timestamp: string
) {
  const term = candidate.term;
  const existing = tx
    .select()
    .from(referenceMaterialTerms)
    .where(and(eq(referenceMaterialTerms.referenceId, referenceId), eq(referenceMaterialTerms.term, term)))
    .get();
  if (existing) {
    tx.update(referenceMaterialTerms)
      .set({
        enabled: true,
        confidence: Math.max(existing.confidence ?? 0, candidate.confidence),
        reviewStatus: mergeReviewStatus(existing.source, existing.reviewStatus, candidate.reviewStatus),
        evidenceJson: mergeEvidenceJson(existing.evidenceJson, candidate.evidence),
      })
      .where(eq(referenceMaterialTerms.id, existing.id))
      .run();
    return;
  }

  tx.insert(referenceMaterialTerms)
    .values({
      id: randomUUID(),
      referenceId,
      term,
      source: "ai",
      enabled: true,
      confidence: candidate.confidence,
      reviewStatus: candidate.reviewStatus,
      evidenceJson: JSON.stringify(candidate.evidence),
      createdAt: timestamp,
    })
    .run();
}

function serializeReferenceTerm<T extends { evidenceJson?: string | null }>(term: T) {
  const { evidenceJson, ...rest } = term;
  return {
    ...rest,
    evidence: parseEvidence(evidenceJson ?? null),
  };
}

function parseEvidence(value: string | null) {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function mergeEvidenceJson(existingJson: string | null, incoming: HotwordCandidate["evidence"]) {
  const existing = parseEvidence(existingJson);
  const existingMethods = Array.isArray(existing?.methods) ? existing.methods.filter((item): item is string => typeof item === "string") : [];
  const methods = Array.from(new Set([...existingMethods, ...incoming.methods]));
  return JSON.stringify({
    ...existing,
    ...incoming,
    methods,
    frequency: Math.max(Number(existing?.frequency ?? 0), incoming.frequency ?? 0),
  });
}

function mergeReviewStatus(
  existingSource: "ai" | "manual",
  existingStatus: HotwordReviewStatus,
  incomingStatus: HotwordReviewStatus
) {
  if (existingSource === "manual" || existingStatus === "confirmed" || incomingStatus === "confirmed") {
    return "confirmed";
  }
  if (existingStatus === "rejected") {
    return "rejected";
  }
  return "suggested";
}

function referenceFileType(fileName: string, mimeType: string) {
  const extension = extname(fileName).toLowerCase();
  if (mimeType.startsWith("image/")) {
    return "image" as const;
  }
  if (mimeType.startsWith("text/") || extension === ".txt" || extension === ".md" || extension === ".markdown") {
    return "text" as const;
  }
  return "document" as const;
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}
