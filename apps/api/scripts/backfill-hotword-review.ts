import Database from "better-sqlite3";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  scoreHotwordCandidate,
  type HotwordCandidateMethod,
  type HotwordReviewStatus,
} from "../src/services/term-extraction.js";

type ProjectTermLegacyRow = {
  id: string;
  projectId: string;
  assetId: string | null;
  term: string;
  frequency: number;
  source: "extracted" | "manual";
  assetText: string | null;
};

type ReferenceTermLegacyRow = {
  id: string;
  referenceId: string;
  term: string;
  source: "ai" | "manual";
};

type BackfillRow = {
  table: "project_terms" | "reference_material_terms";
  id: string;
  groupKey: string;
  term: string;
  source: string;
  manual: boolean;
  frequency: number;
  text: string;
};

type BackfillDecision = {
  row: BackfillRow;
  reviewStatus: HotwordReviewStatus;
  confidence: number;
  evidenceJson: string;
};

const dryRun = process.argv.includes("--dry-run");
const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../../..");
const dataDir = process.env.DATA_DIR?.trim() ? resolve(process.env.DATA_DIR) : join(repoRoot, "data");
const databasePath = join(dataDir, "app.db");

const db = new Database(databasePath);

try {
  assertColumnExists("project_terms", "evidence_json");
  assertColumnExists("reference_material_terms", "evidence_json");

  const rows = [...loadProjectTermRows(), ...loadReferenceTermRows()];
  const decisions = decideBackfill(rows);
  const report = buildReport(decisions);

  if (!dryRun) {
    applyBackfill(decisions);
  }

  printReport(report, dryRun);
} finally {
  db.close();
}

function loadProjectTermRows(): BackfillRow[] {
  const rows = db
    .prepare(
      `
      SELECT
        pt.id,
        pt.project_id AS projectId,
        pt.asset_id AS assetId,
        pt.term,
        pt.frequency,
        pt.source,
        pa.extracted_text AS assetText
      FROM project_terms pt
      LEFT JOIN project_assets pa ON pa.id = pt.asset_id
      WHERE pt.evidence_json IS NULL OR trim(pt.evidence_json) = ''
      `
    )
    .all() as ProjectTermLegacyRow[];

  const projectText = new Map<string, string>();
  const missingProjectIds = Array.from(
    new Set(rows.filter((row) => !row.assetId && row.source !== "manual").map((row) => row.projectId))
  );
  for (const projectId of missingProjectIds) {
    const textRows = db
      .prepare("SELECT extracted_text AS text FROM project_assets WHERE project_id = ? AND extracted_text IS NOT NULL")
      .all(projectId) as Array<{ text: string | null }>;
    projectText.set(projectId, normalizeSearchText(textRows.map((row) => row.text ?? "").join("\n")));
  }

  return rows.map((row) => ({
    table: "project_terms" as const,
    id: row.id,
    groupKey: row.assetId ? `project_asset:${row.assetId}` : `project:${row.projectId}`,
    term: row.term,
    source: row.source,
    manual: row.source === "manual",
    frequency: Math.max(1, row.frequency ?? 1),
    text: normalizeSearchText(row.assetText ?? projectText.get(row.projectId) ?? ""),
  }));
}

function loadReferenceTermRows(): BackfillRow[] {
  const rows = db
    .prepare(
      `
      SELECT
        rt.id,
        rt.reference_id AS referenceId,
        rt.term,
        rt.source
      FROM reference_material_terms rt
      WHERE rt.evidence_json IS NULL OR trim(rt.evidence_json) = ''
      `
    )
    .all() as ReferenceTermLegacyRow[];

  const referenceTexts = new Map<string, string>();
  for (const referenceId of new Set(rows.map((row) => row.referenceId))) {
    const textRows = db
      .prepare("SELECT extracted_text AS text FROM reference_material_files WHERE reference_id = ? AND extracted_text IS NOT NULL")
      .all(referenceId) as Array<{ text: string | null }>;
    referenceTexts.set(referenceId, normalizeSearchText(textRows.map((row) => row.text ?? "").join("\n")));
  }

  return rows.map((row) => {
    const text = referenceTexts.get(row.referenceId) ?? "";
    return {
      table: "reference_material_terms" as const,
      id: row.id,
      groupKey: `reference:${row.referenceId}`,
      term: row.term,
      source: row.source,
      manual: row.source === "manual",
      frequency: countOccurrences(text, row.term),
      text,
    };
  });
}

function decideBackfill(rows: BackfillRow[]) {
  const groupedRows = groupBy(rows, (row) => row.groupKey);
  const decisions: BackfillDecision[] = [];
  const backfilledAt = new Date().toISOString();

  for (const groupRows of groupedRows.values()) {
    const ngramRows = groupRows.filter((row) => !row.manual);
    const spansById = new Map(ngramRows.map((row) => [row.id, findOccurrences(row.text, row.term)]));
    const longerSpansById = new Map(
      ngramRows.map((row) => [
        row.id,
        ngramRows
          .filter((candidate) => candidate.id !== row.id && candidate.term.length > row.term.length && candidate.term.includes(row.term))
          .flatMap((candidate) => findOccurrences(candidate.text, candidate.term).map((span) => ({ ...span, term: candidate.term }))),
      ])
    );

    for (const row of groupRows) {
      if (row.manual) {
        decisions.push(createDecision(row, "confirmed", 1, ["manual"], backfilledAt));
        continue;
      }

      const occurrences = spansById.get(row.id) ?? [];
      const coveredBy = longerSpansById.get(row.id) ?? [];
      if (occurrences.length > 0 && allCoveredByLongerTerm(occurrences, coveredBy)) {
        decisions.push(createDecision(row, "rejected", 0, ["ngram"], backfilledAt, {
          rejectedReason: "substring_covered_by_longer_term",
          coveredBy: Array.from(new Set(coveredBy.map((span) => span.term))).slice(0, 10),
        }));
        continue;
      }

      decisions.push(createDecision(row, "suggested", scoreHotwordCandidate(["ngram"], row.frequency), ["ngram"], backfilledAt));
    }
  }

  return decisions;
}

function createDecision(
  row: BackfillRow,
  reviewStatus: HotwordReviewStatus,
  confidence: number,
  methods: HotwordCandidateMethod[],
  backfilledAt: string,
  extra: Record<string, unknown> = {}
): BackfillDecision {
  return {
    row,
    reviewStatus,
    confidence,
    evidenceJson: JSON.stringify({
      methods,
      frequency: row.frequency,
      backfill: {
        version: 1,
        at: backfilledAt,
        source: row.source,
        ...extra,
      },
    }),
  };
}

function applyBackfill(decisions: BackfillDecision[]) {
  const updateProjectTerm = db.prepare(
    "UPDATE project_terms SET confidence = ?, review_status = ?, evidence_json = ?, updated_at = ? WHERE id = ?"
  );
  const updateReferenceTerm = db.prepare(
    "UPDATE reference_material_terms SET confidence = ?, review_status = ?, evidence_json = ? WHERE id = ?"
  );
  const updatedAt = new Date().toISOString();

  db.transaction(() => {
    for (const decision of decisions) {
      if (decision.row.table === "project_terms") {
        updateProjectTerm.run(decision.confidence, decision.reviewStatus, decision.evidenceJson, updatedAt, decision.row.id);
      } else {
        updateReferenceTerm.run(decision.confidence, decision.reviewStatus, decision.evidenceJson, decision.row.id);
      }
    }
  })();
}

function buildReport(decisions: BackfillDecision[]) {
  const statusCounts = countBy(decisions, (decision) => decision.reviewStatus);
  const tableCounts = countBy(decisions, (decision) => decision.row.table);
  const confidenceValues = decisions.map((decision) => decision.confidence).sort((a, b) => a - b);
  return {
    total: decisions.length,
    tableCounts,
    statusCounts,
    quantiles: {
      min: quantile(confidenceValues, 0),
      p25: quantile(confidenceValues, 0.25),
      p50: quantile(confidenceValues, 0.5),
      p75: quantile(confidenceValues, 0.75),
      p90: quantile(confidenceValues, 0.9),
      max: quantile(confidenceValues, 1),
    },
  };
}

function printReport(report: ReturnType<typeof buildReport>, isDryRun: boolean) {
  console.log(isDryRun ? "热词审核回填 dry-run 结果" : "热词审核回填完成");
  console.log(`总共回填 ${report.total} 条`);
  console.log(
    `表分布：project_terms ${report.tableCounts.project_terms ?? 0}，reference_material_terms ${
      report.tableCounts.reference_material_terms ?? 0
    }`
  );
  console.log(
    `状态分布：已确认 ${report.statusCounts.confirmed ?? 0}，待确认 ${report.statusCounts.suggested ?? 0}，已拒绝 ${
      report.statusCounts.rejected ?? 0
    }`
  );
  console.log(
    `confidence 分位数：min ${formatNumber(report.quantiles.min)} / p25 ${formatNumber(report.quantiles.p25)} / p50 ${formatNumber(
      report.quantiles.p50
    )} / p75 ${formatNumber(report.quantiles.p75)} / p90 ${formatNumber(report.quantiles.p90)} / max ${formatNumber(
      report.quantiles.max
    )}`
  );
}

function assertColumnExists(tableName: string, columnName: string) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === columnName)) {
    throw new Error(`缺少 ${tableName}.${columnName}，请先运行 0017_hotword_review_snapshot 迁移`);
  }
}

function normalizeSearchText(text: string) {
  return (text.match(/[\p{Script=Han}A-Za-z0-9]+/gu) ?? []).join("\n");
}

function findOccurrences(text: string, term: string) {
  const spans: Array<{ start: number; end: number }> = [];
  if (!text || !term) {
    return spans;
  }
  let start = text.indexOf(term);
  while (start >= 0) {
    spans.push({ start, end: start + term.length });
    start = text.indexOf(term, start + 1);
  }
  return spans;
}

function countOccurrences(text: string, term: string) {
  return Math.max(1, findOccurrences(text, term).length);
}

function allCoveredByLongerTerm(
  occurrences: Array<{ start: number; end: number }>,
  longerOccurrences: Array<{ start: number; end: number }>
) {
  return occurrences.every((occurrence) =>
    longerOccurrences.some((longer) => longer.start <= occurrence.start && longer.end >= occurrence.end)
  );
}

function groupBy<T, K>(items: T[], getKey: (item: T) => K) {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const key = getKey(item);
    const group = map.get(key) ?? [];
    group.push(item);
    map.set(key, group);
  }
  return map;
}

function countBy<T, K extends string>(items: T[], getKey: (item: T) => K) {
  return items.reduce(
    (result, item) => {
      const key = getKey(item);
      result[key] = (result[key] ?? 0) + 1;
      return result;
    },
    {} as Record<K, number>
  );
}

function quantile(values: number[], percentile: number) {
  if (values.length === 0) {
    return 0;
  }
  const index = Math.min(values.length - 1, Math.max(0, Math.round((values.length - 1) * percentile)));
  return values[index] ?? 0;
}

function formatNumber(value: number) {
  return value.toFixed(2);
}
