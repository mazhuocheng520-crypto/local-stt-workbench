import { existsSync } from "node:fs";
import Database from "better-sqlite3";
import { databasePath } from "../src/config/paths.js";

type FailureRow = {
  id: string;
  revisionId: string;
  batchIndex: number;
  errorMessage: string | null;
  errorCategory?: string | null;
  errorCode?: string | null;
  httpStatus?: number | null;
};

type FailureGroup = {
  pattern: string;
  count: number;
  sample: FailureRow;
};

if (!existsSync(databasePath)) {
  console.error(`未找到数据库：${databasePath}`);
  process.exit(1);
}

const sqlite = new Database(databasePath, { readonly: true, fileMustExist: true });

try {
  const columns = new Set(
    sqlite
      .prepare("PRAGMA table_info(transcript_revision_batches)")
      .all()
      .map((column) => (column as { name: string }).name)
  );

  if (!columns.has("status") || !columns.has("error_message")) {
    console.error("transcript_revision_batches 表缺少 status 或 error_message 字段，无法诊断。");
    process.exit(1);
  }

  const rows = sqlite
    .prepare(
      [
        "SELECT",
        "id,",
        "revision_id AS revisionId,",
        "batch_index AS batchIndex,",
        "error_message AS errorMessage,",
        columns.has("error_category") ? "error_category AS errorCategory," : "NULL AS errorCategory,",
        columns.has("error_code") ? "error_code AS errorCode," : "NULL AS errorCode,",
        columns.has("http_status") ? "http_status AS httpStatus" : "NULL AS httpStatus",
        "FROM transcript_revision_batches",
        "WHERE status = 'failed'",
        "ORDER BY finished_at DESC, batch_index ASC",
      ].join("\n")
    )
    .all() as FailureRow[];

  const groups = groupFailures(rows);

  console.log("AI 整理失败 batch 诊断");
  console.log(`数据库：${databasePath}`);
  console.log(`失败 batch 总数：${rows.length}`);
  console.log("");
  console.log("Top 10 失败原因：");

  if (groups.length === 0) {
    console.log("（暂无 failed batch）");
  }

  for (const [index, group] of groups.slice(0, 10).entries()) {
    const sample = group.sample;
    const structured = [
      sample.errorCategory ? `category=${sample.errorCategory}` : null,
      sample.errorCode ? `code=${sample.errorCode}` : null,
      sample.httpStatus ? `http=${sample.httpStatus}` : null,
    ].filter(Boolean).join(" ");
    console.log(`${index + 1}. ${group.pattern} | ${group.count} 次${structured ? ` | ${structured}` : ""}`);
    console.log(`   样例 revision=${sample.revisionId} batch=${sample.batchIndex} id=${sample.id}`);
    console.log(`   ${normalizeMessage(sample.errorMessage) || "（空错误信息）"}`);
  }
} finally {
  sqlite.close();
}

function groupFailures(rows: FailureRow[]) {
  const grouped = new Map<string, FailureGroup>();
  for (const row of rows) {
    const pattern = normalizeMessage(row.errorMessage).slice(0, 30) || "（空错误信息）";
    const existing = grouped.get(pattern);
    if (existing) {
      existing.count += 1;
    } else {
      grouped.set(pattern, { pattern, count: 1, sample: row });
    }
  }

  return [...grouped.values()].sort((left, right) => right.count - left.count || left.pattern.localeCompare(right.pattern));
}

function normalizeMessage(value: string | null) {
  return (value ?? "").replace(/\s+/g, " ").trim();
}
