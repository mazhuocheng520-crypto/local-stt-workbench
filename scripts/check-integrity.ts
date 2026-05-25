import Database from "better-sqlite3";
import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATA_DIR?.trim() ? resolve(process.env.DATA_DIR) : join(rootDir, "data");
const databasePath = join(dataDir, "app.db");

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

async function main() {
  if (!(await exists(databasePath))) {
    console.error(`数据库不存在：${databasePath}`);
    process.exit(1);
  }

  const db = new Database(databasePath, { readonly: true, fileMustExist: true });

  try {
    const integrity = String(db.prepare("PRAGMA integrity_check").pluck().get());
    const foreignKeyRows = db.prepare("PRAGMA foreign_key_check").all();
    const tableCount = Number(
      db.prepare("select count(*) from sqlite_master where type = 'table' and name not like 'sqlite_%'").pluck().get()
    );

    console.log(
      JSON.stringify(
        { ok: integrity === "ok" && foreignKeyRows.length === 0, integrity, foreignKeyIssues: foreignKeyRows.length, tableCount },
        null,
        2
      )
    );

    if (integrity !== "ok" || foreignKeyRows.length > 0) {
      process.exit(1);
    }
  } finally {
    db.close();
  }
}

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}
