-- transcript_revision_batches 是兼容迁移创建的表。
-- error_code / error_category / http_status 在 applyCompatMigrations() 里补齐，
-- 避免全新数据库还没建兼容表时 Drizzle 迁移先 ALTER TABLE 导致失败。
SELECT 1;
