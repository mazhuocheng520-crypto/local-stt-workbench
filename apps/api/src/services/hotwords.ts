import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { HotwordPreviewResponse, HotwordSnapshot, HotwordSource } from "@local-stt/shared";
import { db } from "../db/client.js";
import {
  dictEntries,
  dictionaries,
  projectReferenceAssociations,
  projectTerms,
  projects,
  referenceMaterialTerms,
  referenceMaterials,
} from "../db/schema.js";
import { notFound } from "../http/errors.js";
import { nowIso } from "../utils/time.js";

export const maxAsrHotwordCount = 5000;
export const maxAsrHotwordLength = 10;

const hotwordPunctuationPattern = /[\p{P}\p{S}]/u;

type CandidateRow = {
  word: string;
  source: HotwordSource;
  sourceLabel: string;
  enabled: boolean;
  reviewStatus: "confirmed" | "suggested" | "rejected";
  confidence: number;
  createdAt: string | null;
};

const sourceLabels: Record<HotwordSource, string> = {
  common_dictionary: "通用词汇",
  selected_dictionary: "本次选择词典",
  reference_material: "关联参考资料",
  project_term: "项目术语",
};

export function buildProjectHotwordPreview(
  projectId: string,
  options: { dictionaryIds?: string[]; includeProjectTerms?: boolean } = {}
): HotwordPreviewResponse {
  assertProjectExists(projectId);
  const generatedAt = nowIso();
  const rows = [
    ...collectSelectedDictionaryRows(options.dictionaryIds ?? []),
    ...collectReferenceMaterialRows(projectId),
    ...(options.includeProjectTerms === false ? [] : collectProjectTermRows(projectId)),
    ...collectCommonDictionaryRows(),
  ];
  const { snapshot, groups } = buildHotwordSnapshotFromRows(projectId, generatedAt, rows);
  return {
    projectId,
    generatedAt,
    snapshot,
    groups,
  };
}

export function collectProjectHotwordsForAsr(
  projectId: string,
  options: { dictionaryIds?: string[]; includeProjectTerms?: boolean } = {}
) {
  return buildProjectHotwordPreview(projectId, options).snapshot.items.map((item) => item.word);
}

export function parseHotwordSnapshot(value: string | null): HotwordSnapshot | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as HotwordSnapshot;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function buildHotwordSnapshotFromRows(projectId: string, generatedAt: string, rows: CandidateRow[]) {
  const groups = createEmptyGroups();
  const includedRows: CandidateRow[] = [];
  for (const row of rows) {
    const group = groups.get(row.source)!;
    group.totalCount += 1;
    if (!row.enabled) {
      group.disabledCount += 1;
      continue;
    }
    if (row.reviewStatus === "rejected") {
      group.rejectedCount += 1;
      continue;
    }
    if (row.reviewStatus === "suggested") {
      group.suggestedCount += 1;
      continue;
    }
    if (!isValidAsrHotword(row.word)) {
      group.filteredCount += 1;
      continue;
    }
    includedRows.push(row);
  }

  const uniqueRows: CandidateRow[] = [];
  const seen = new Set<string>();
  for (const row of includedRows) {
    const word = row.word.trim();
    if (seen.has(word)) {
      continue;
    }
    seen.add(word);
    uniqueRows.push({ ...row, word });
    groups.get(row.source)!.includedCount += 1;
  }

  const clippedCount = Math.max(0, uniqueRows.length - maxAsrHotwordCount);
  const items = uniqueRows.slice(0, maxAsrHotwordCount).map((row) => ({
    word: row.word,
    source: row.source,
    sourceLabel: row.sourceLabel,
    reviewStatus: row.reviewStatus,
    confidence: row.confidence,
    createdAt: row.createdAt,
  }));

  const snapshot: HotwordSnapshot = {
    version: 1,
    generatedAt,
    includedCount: items.length,
    filteredCount: Array.from(groups.values()).reduce((sum, group) => sum + group.filteredCount, 0),
    clippedCount,
    items,
  };

  return {
    projectId,
    snapshot,
    groups: Array.from(groups.values()),
  };
}

function collectCommonDictionaryRows(): CandidateRow[] {
  return db
    .select({
      word: dictEntries.pattern,
      sourceLabel: dictionaries.name,
      createdAt: dictEntries.createdAt,
    })
    .from(dictEntries)
    .innerJoin(dictionaries, eq(dictEntries.dictId, dictionaries.id))
    .where(
      and(
        eq(dictionaries.scope, "global"),
        eq(dictionaries.kind, "common"),
        eq(dictionaries.enabled, true),
        eq(dictEntries.enabled, true)
      )
    )
    .orderBy(desc(dictEntries.createdAt))
    .all()
    .map((row) => ({
      word: row.word,
      source: "common_dictionary" as const,
      sourceLabel: row.sourceLabel || sourceLabels.common_dictionary,
      enabled: true,
      reviewStatus: "confirmed" as const,
      confidence: 1,
      createdAt: row.createdAt,
    }));
}

function collectSelectedDictionaryRows(dictionaryIds: string[]): CandidateRow[] {
  const uniqueIds = Array.from(new Set(dictionaryIds));
  if (uniqueIds.length === 0) {
    return [];
  }
  return db
    .select({
      word: dictEntries.pattern,
      sourceLabel: dictionaries.name,
      createdAt: dictEntries.createdAt,
    })
    .from(dictEntries)
    .innerJoin(dictionaries, eq(dictEntries.dictId, dictionaries.id))
    .where(and(inArray(dictionaries.id, uniqueIds), eq(dictionaries.enabled, true), eq(dictEntries.enabled, true)))
    .orderBy(desc(dictEntries.createdAt))
    .all()
    .map((row) => ({
      word: row.word,
      source: "selected_dictionary" as const,
      sourceLabel: row.sourceLabel || sourceLabels.selected_dictionary,
      enabled: true,
      reviewStatus: "confirmed" as const,
      confidence: 1,
      createdAt: row.createdAt,
    }));
}

function collectReferenceMaterialRows(projectId: string): CandidateRow[] {
  return db
    .select({
      word: referenceMaterialTerms.term,
      sourceLabel: referenceMaterials.name,
      enabled: referenceMaterialTerms.enabled,
      reviewStatus: referenceMaterialTerms.reviewStatus,
      confidence: referenceMaterialTerms.confidence,
      createdAt: referenceMaterialTerms.createdAt,
    })
    .from(projectReferenceAssociations)
    .innerJoin(referenceMaterialTerms, eq(projectReferenceAssociations.referenceId, referenceMaterialTerms.referenceId))
    .innerJoin(referenceMaterials, eq(referenceMaterialTerms.referenceId, referenceMaterials.id))
    .where(eq(projectReferenceAssociations.projectId, projectId))
    .orderBy(desc(referenceMaterialTerms.createdAt))
    .all()
    .map((row) => ({
      word: row.word,
      source: "reference_material" as const,
      sourceLabel: row.sourceLabel || sourceLabels.reference_material,
      enabled: row.enabled,
      reviewStatus: row.reviewStatus,
      confidence: row.confidence,
      createdAt: row.createdAt,
    }));
}

function collectProjectTermRows(projectId: string): CandidateRow[] {
  return db
    .select({
      word: projectTerms.term,
      enabled: projectTerms.enabled,
      reviewStatus: projectTerms.reviewStatus,
      confidence: projectTerms.confidence,
      createdAt: projectTerms.createdAt,
    })
    .from(projectTerms)
    .where(eq(projectTerms.projectId, projectId))
    .orderBy(desc(projectTerms.createdAt))
    .all()
    .map((row) => ({
      word: row.word,
      source: "project_term" as const,
      sourceLabel: sourceLabels.project_term,
      enabled: row.enabled,
      reviewStatus: row.reviewStatus,
      confidence: row.confidence,
      createdAt: row.createdAt,
    }));
}

function createEmptyGroups() {
  return new Map(
    (Object.keys(sourceLabels) as HotwordSource[]).map((source) => [
      source,
      {
        source,
        label: sourceLabels[source],
        includedCount: 0,
        suggestedCount: 0,
        rejectedCount: 0,
        disabledCount: 0,
        filteredCount: 0,
        totalCount: 0,
      },
    ])
  );
}

function assertProjectExists(projectId: string) {
  const project = db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), isNull(projects.deletedAt)))
    .get();
  if (!project) {
    throw notFound("项目不存在");
  }
}

function isValidAsrHotword(word: string) {
  const length = Array.from(word.trim()).length;
  return length > 0 && length <= maxAsrHotwordLength && !hotwordPunctuationPattern.test(word);
}
