-- Phase 3 migration: reference-material AI fields and custom prompt templates.
-- Data rules:
-- 1. Existing project_assets keep extracted_text and receive nullable ai_summary/recommended_keywords_json.
--    Old assets can be re-extracted to populate the new AI summary and keyword fields.
-- 2. prompt_templates starts empty at migration time; app startup seeds two built-in templates with stable IDs.
-- 3. Built-in templates are editable but service code prevents deletion.

CREATE TABLE `prompt_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`content` text NOT NULL,
	`is_built_in` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `project_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`original_name` text NOT NULL,
	`original_path` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`extracted_text` text,
	`status` text NOT NULL,
	`error_message` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `project_assets_project_id_idx` ON `project_assets` (`project_id`);
--> statement-breakpoint
ALTER TABLE `project_assets` ADD `ai_summary` text;--> statement-breakpoint
ALTER TABLE `project_assets` ADD `recommended_keywords_json` text;
