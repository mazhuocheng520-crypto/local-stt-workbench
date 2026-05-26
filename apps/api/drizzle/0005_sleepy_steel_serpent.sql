-- Phase 4 migration: URL import source tracking.
-- Data rules:
-- 1. Existing local uploads keep source_url = NULL.
-- 2. New URL imports store the normalized original URL for duplicate detection.
-- 3. No existing media, transcript jobs, or converted audio paths are modified.

ALTER TABLE `media_files` ADD `source_url` text;
