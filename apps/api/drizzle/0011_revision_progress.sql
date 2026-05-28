-- transcript_revisions 是兼容迁移创建的表。
-- 进度字段在 applyCompatMigrations() 中补齐，避免新库还没建表时 Drizzle 迁移失败。
SELECT 1;
