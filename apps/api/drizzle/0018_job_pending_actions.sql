CREATE TABLE `job_pending_actions` (
  `id` text PRIMARY KEY NOT NULL,
  `job_id` text NOT NULL,
  `action` text NOT NULL,
  `source` text NOT NULL,
  `term` text NOT NULL,
  `segment_id` text NOT NULL,
  `dictionary_id` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`job_id`) REFERENCES `transcript_jobs`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`segment_id`) REFERENCES `transcript_segments`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`dictionary_id`) REFERENCES `dictionaries`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_pending_actions_unique` ON `job_pending_actions` (`job_id`,`source`,`term`,`segment_id`);
--> statement-breakpoint
CREATE INDEX `job_pending_actions_job_id_idx` ON `job_pending_actions` (`job_id`);
--> statement-breakpoint
CREATE INDEX `job_pending_actions_segment_id_idx` ON `job_pending_actions` (`segment_id`);
