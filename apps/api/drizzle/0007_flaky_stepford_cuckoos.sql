CREATE TABLE IF NOT EXISTS `batch_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`total` integer NOT NULL,
	`done` integer DEFAULT 0 NOT NULL,
	`failed` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `obsidian_config` (
	`id` text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	`vault_path` text DEFAULT '' NOT NULL,
	`subfolder` text DEFAULT '听课记/' NOT NULL,
	`auto_sync_enabled` integer DEFAULT 0 NOT NULL,
	`sync_options_json` text DEFAULT '{}' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
