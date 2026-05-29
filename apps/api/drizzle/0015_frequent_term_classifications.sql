CREATE TABLE IF NOT EXISTS `frequent_term_classifications` (
  `job_id` text NOT NULL REFERENCES `transcript_jobs`(`id`) ON DELETE CASCADE,
  `term` text NOT NULL,
  `source_hash` text NOT NULL,
  `category` text NOT NULL,
  `reason` text,
  `model` text NOT NULL,
  `classified_at` text NOT NULL
);

--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `frequent_term_classifications_unique`
  ON `frequent_term_classifications` (`job_id`, `term`, `model`, `source_hash`);

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `frequent_term_classifications_job_id_idx`
  ON `frequent_term_classifications` (`job_id`);
