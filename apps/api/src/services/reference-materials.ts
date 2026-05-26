import { randomUUID } from "node:crypto";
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
    terms: listReferenceTerms(row.id, 80),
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
    .where(and(eq(projectReferenceAssociations.projectId, projectId), eq(referenceMaterialTerms.enabled, true)))
    .orderBy(desc(referenceMaterialTerms.createdAt))
    .all();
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
  return typeof limit === "number" ? query.limit(limit).all() : query.all();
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

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}
