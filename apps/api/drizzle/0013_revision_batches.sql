-- transcript_revisions 是兼容迁移创建的表。
-- partial_failure_count 和 transcript_revision_batches 在 applyCompatMigrations() 里补齐，
-- 避免全新数据库还没建兼容表时 Drizzle 迁移先 ALTER TABLE 导致失败。
SELECT 1;
