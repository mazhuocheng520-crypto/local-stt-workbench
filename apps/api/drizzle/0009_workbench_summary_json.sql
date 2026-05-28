-- media_files 是兼容迁移维护的表。
-- summary_json 在 applyCompatMigrations() 中补齐，避免已有本地库重复 ALTER COLUMN。
SELECT 1;
