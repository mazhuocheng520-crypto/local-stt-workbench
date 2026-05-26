-- Phase 2 migration: workbench audio timeline, chapters, and speaker display.
-- Data rules:
-- 1. Existing media_files receive nullable chapters_json/speaker_segments_json. Old media keeps working with empty chapter UI.
-- 2. Existing transcript_segments receive nullable speaker_id. Old segments display as "单说话人" until a new ASR result provides speaker data.
-- 3. No transcript text, project, dictionary, or memory data is rewritten in this migration.

ALTER TABLE `media_files` ADD `chapters_json` text;--> statement-breakpoint
ALTER TABLE `media_files` ADD `speaker_segments_json` text;--> statement-breakpoint
ALTER TABLE `transcript_segments` ADD `speaker_id` text;
