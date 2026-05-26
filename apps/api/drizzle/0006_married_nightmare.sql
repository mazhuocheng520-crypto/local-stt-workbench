-- v2-A migration: merge professional dictionaries and project assets into centralized reference materials.
-- Data rules:
-- 1. Old dictionaries.kind='professional' become reference_materials with the same id.
-- 2. Old professional dict entries become reference_material_terms(source='manual').
-- 3. Old project_dictionary_associations pointing to professional dictionaries become project_reference_associations.
-- 4. Old project_assets are preserved and mirrored into reference_material_files, then associated to their project.
-- 5. Old project_terms are mirrored into reference_material_terms, while the original project_terms remain intact.

CREATE TABLE IF NOT EXISTS `reference_materials` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `reference_material_files` (
	`id` text PRIMARY KEY NOT NULL,
	`reference_id` text NOT NULL,
	`type` text NOT NULL,
	`file_path` text,
	`original_name` text NOT NULL,
	`extracted_text` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`reference_id`) REFERENCES `reference_materials`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reference_material_files_reference_id_idx` ON `reference_material_files` (`reference_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `reference_material_terms` (
	`id` text PRIMARY KEY NOT NULL,
	`reference_id` text NOT NULL,
	`term` text NOT NULL,
	`source` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`reference_id`) REFERENCES `reference_materials`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `reference_material_terms_reference_term_unique` ON `reference_material_terms` (`reference_id`,`term`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reference_material_terms_reference_id_idx` ON `reference_material_terms` (`reference_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `project_reference_associations` (
	`project_id` text NOT NULL,
	`reference_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reference_id`) REFERENCES `reference_materials`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `project_reference_associations_unique` ON `project_reference_associations` (`project_id`,`reference_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `project_reference_associations_project_id_idx` ON `project_reference_associations` (`project_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `project_reference_associations_reference_id_idx` ON `project_reference_associations` (`reference_id`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `project_terms` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`asset_id` text,
	`term` text NOT NULL,
	`frequency` integer DEFAULT 1 NOT NULL,
	`source` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`asset_id`) REFERENCES `project_assets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `project_terms_project_term_unique` ON `project_terms` (`project_id`,`term`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `project_terms_project_id_idx` ON `project_terms` (`project_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `project_terms_asset_id_idx` ON `project_terms` (`asset_id`);--> statement-breakpoint
INSERT OR IGNORE INTO `reference_materials` (`id`, `name`, `description`, `created_at`, `updated_at`)
SELECT `id`, `name`, `description`, `created_at`, `updated_at`
FROM `dictionaries`
WHERE `kind` = 'professional';
--> statement-breakpoint
INSERT OR IGNORE INTO `reference_material_terms` (`id`, `reference_id`, `term`, `source`, `enabled`, `created_at`)
SELECT `dict_entries`.`id`, `dictionaries`.`id`, `dict_entries`.`pattern`, 'manual', `dict_entries`.`enabled`, `dict_entries`.`created_at`
FROM `dict_entries`
INNER JOIN `dictionaries` ON `dict_entries`.`dict_id` = `dictionaries`.`id`
WHERE `dictionaries`.`kind` = 'professional';
--> statement-breakpoint
INSERT OR IGNORE INTO `project_reference_associations` (`project_id`, `reference_id`, `created_at`)
SELECT `project_dictionary_associations`.`project_id`, `project_dictionary_associations`.`dictionary_id`, `project_dictionary_associations`.`created_at`
FROM `project_dictionary_associations`
INNER JOIN `dictionaries` ON `project_dictionary_associations`.`dictionary_id` = `dictionaries`.`id`
WHERE `dictionaries`.`kind` = 'professional';
--> statement-breakpoint
INSERT OR IGNORE INTO `reference_materials` (`id`, `name`, `description`, `created_at`, `updated_at`)
SELECT
  `id`,
  `original_name`,
  '从旧项目参考资料迁移：' || `original_name`,
  `created_at`,
  `updated_at`
FROM `project_assets`;
--> statement-breakpoint
INSERT OR IGNORE INTO `reference_material_files` (`id`, `reference_id`, `type`, `file_path`, `original_name`, `extracted_text`, `created_at`)
SELECT
  `id`,
  `id`,
  CASE
    WHEN `mime_type` LIKE 'image/%' THEN 'image'
    WHEN `mime_type` LIKE 'text/%' OR lower(`original_name`) LIKE '%.txt' OR lower(`original_name`) LIKE '%.md' OR lower(`original_name`) LIKE '%.markdown' THEN 'text'
    ELSE 'document'
  END,
  `original_path`,
  `original_name`,
  `extracted_text`,
  `created_at`
FROM `project_assets`;
--> statement-breakpoint
INSERT OR IGNORE INTO `project_reference_associations` (`project_id`, `reference_id`, `created_at`)
SELECT `project_id`, `id`, `created_at`
FROM `project_assets`;
--> statement-breakpoint
INSERT OR IGNORE INTO `reference_material_terms` (`id`, `reference_id`, `term`, `source`, `enabled`, `created_at`)
SELECT
  `id`,
  `asset_id`,
  `term`,
  CASE WHEN `source` = 'manual' THEN 'manual' ELSE 'ai' END,
  `enabled`,
  `created_at`
FROM `project_terms`
WHERE `asset_id` IS NOT NULL;
--> statement-breakpoint
INSERT OR IGNORE INTO `reference_materials` (`id`, `name`, `description`, `created_at`, `updated_at`)
SELECT
  `projects`.`id`,
  `projects`.`name` || ' 项目术语',
  '从旧项目手工术语迁移',
  min(`project_terms`.`created_at`),
  max(`project_terms`.`updated_at`)
FROM `project_terms`
INNER JOIN `projects` ON `project_terms`.`project_id` = `projects`.`id`
WHERE `project_terms`.`asset_id` IS NULL
GROUP BY `projects`.`id`;
--> statement-breakpoint
INSERT OR IGNORE INTO `project_reference_associations` (`project_id`, `reference_id`, `created_at`)
SELECT `project_id`, `project_id`, min(`created_at`)
FROM `project_terms`
WHERE `asset_id` IS NULL
GROUP BY `project_id`;
--> statement-breakpoint
INSERT OR IGNORE INTO `reference_material_terms` (`id`, `reference_id`, `term`, `source`, `enabled`, `created_at`)
SELECT
  `id`,
  `project_id`,
  `term`,
  CASE WHEN `source` = 'manual' THEN 'manual' ELSE 'ai' END,
  `enabled`,
  `created_at`
FROM `project_terms`
WHERE `asset_id` IS NULL;
