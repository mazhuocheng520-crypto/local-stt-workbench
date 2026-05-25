CREATE TABLE IF NOT EXISTS `dictionaries` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`scope` text NOT NULL,
	`project_id` text,
	`description` text,
	`enabled` integer DEFAULT true NOT NULL,
	`priority` integer DEFAULT 100 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `dictionaries_name_unique` ON `dictionaries` (`name`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `dict_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`dict_id` text NOT NULL,
	`pattern` text NOT NULL,
	`replacement` text NOT NULL,
	`match_type` text NOT NULL,
	`case_sensitive` integer DEFAULT true NOT NULL,
	`priority` integer DEFAULT 100 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`dict_id`) REFERENCES `dictionaries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `dict_entries_dict_pattern_match_unique` ON `dict_entries` (`dict_id`,`pattern`,`match_type`);
