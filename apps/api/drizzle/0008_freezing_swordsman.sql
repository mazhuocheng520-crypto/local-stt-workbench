ALTER TABLE `media_files` ADD `deleted_at` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `deleted_at` text;--> statement-breakpoint
ALTER TABLE `transcript_jobs` ADD `progress_percent` integer;--> statement-breakpoint
ALTER TABLE `transcript_jobs` ADD `progress_message` text;--> statement-breakpoint
ALTER TABLE `transcript_jobs` ADD `deleted_at` text;