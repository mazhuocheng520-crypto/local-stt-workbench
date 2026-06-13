CREATE INDEX IF NOT EXISTS `projects_deleted_created_idx` ON `projects` (`deleted_at`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `projects_deleted_updated_idx` ON `projects` (`deleted_at`,`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `media_files_project_deleted_created_idx` ON `media_files` (`project_id`,`deleted_at`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `media_files_project_deleted_updated_idx` ON `media_files` (`project_id`,`deleted_at`,`updated_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `media_files_project_source_url_idx` ON `media_files` (`project_id`,`source_url`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `transcript_segments_job_idx_idx` ON `transcript_segments` (`transcript_job_id`,`idx`);
