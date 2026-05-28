-- transcript_revisions 是兼容迁移创建的表。
-- 旧 mode 值映射在 applyCompatMigrations() 中执行，避免新库还没建表时 Drizzle 迁移失败。
SELECT 1;
