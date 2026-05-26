-- Phase 1 migration: workspace and workbench redesign foundation.
-- Data rules:
-- 1. Existing dictionaries default to kind='common'. Old project dictionaries remain intact; projects can now associate
--    professional dictionaries through project_dictionary_associations.
-- 2. Existing personal_memories.content is preserved. On first read, service code copies the original content into
--    legacy_backup and maps old 7 sections into the new 3 sections:
--    who + business -> identity; products + customers -> terminology; style + protected + free -> style_guide.
-- 3. error_corrections keeps its schema; the 5000-row cap and low-priority overwrite rule are enforced in service code.

CREATE TABLE IF NOT EXISTS `personal_memories` (
	`id` text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `dictionaries` ADD `kind` text DEFAULT 'common' NOT NULL;
--> statement-breakpoint
ALTER TABLE `personal_memories` ADD `identity` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `personal_memories` ADD `terminology` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `personal_memories` ADD `style_guide` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `personal_memories` ADD `legacy_backup` text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `project_dictionary_associations` (
	`project_id` text NOT NULL,
	`dictionary_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`dictionary_id`) REFERENCES `dictionaries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `project_dictionary_associations_unique` ON `project_dictionary_associations` (`project_id`,`dictionary_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `project_dictionary_associations_project_id_idx` ON `project_dictionary_associations` (`project_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `project_dictionary_associations_dictionary_id_idx` ON `project_dictionary_associations` (`dictionary_id`);
