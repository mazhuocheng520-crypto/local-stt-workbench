import Database from "better-sqlite3";
import { join, resolve } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = process.env.DATA_DIR?.trim() ? resolve(process.env.DATA_DIR) : join(rootDir, "data");
const databasePath = join(dataDir, "app.db");

const db = new Database(databasePath);
db.pragma("foreign_keys = ON");

try {
  db.transaction(() => {
    db.prepare(`
      DELETE FROM project_reference_associations
      WHERE reference_id IN (SELECT id FROM dictionaries WHERE kind = 'professional')
         OR reference_id IN (SELECT id FROM project_assets)
         OR reference_id IN (
           SELECT project_id FROM project_terms WHERE asset_id IS NULL
         )
    `).run();

    db.prepare(`
      DELETE FROM reference_material_terms
      WHERE reference_id IN (SELECT id FROM dictionaries WHERE kind = 'professional')
         OR reference_id IN (SELECT id FROM project_assets)
         OR reference_id IN (
           SELECT project_id FROM project_terms WHERE asset_id IS NULL
         )
    `).run();

    db.prepare(`
      DELETE FROM reference_material_files
      WHERE reference_id IN (SELECT id FROM project_assets)
    `).run();

    db.prepare(`
      DELETE FROM reference_materials
      WHERE id IN (SELECT id FROM dictionaries WHERE kind = 'professional')
         OR id IN (SELECT id FROM project_assets)
         OR id IN (
           SELECT project_id FROM project_terms WHERE asset_id IS NULL
         )
    `).run();
  })();

  console.log("v2-A 回滚完成：已移除由旧专业词典、旧项目参考资料和旧项目术语迁移出的参考资料。");
  console.log("旧 dictionaries / project_assets / project_terms 原始数据未删除。");
} finally {
  db.close();
}
