ALTER TABLE `transcript_revisions` ADD `partial_failure_count` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
CREATE TABLE `transcript_revision_batches` (
  `id` text PRIMARY KEY NOT NULL,
  `revision_id` text NOT NULL REFERENCES `transcript_revisions`(`id`) ON DELETE CASCADE,
  `batch_index` integer NOT NULL,
  `segment_start_id` text NOT NULL,
  `segment_end_id` text NOT NULL,
  `status` text DEFAULT 'pending' NOT NULL,
  `result_diff_json` text,
  `partial_content` text,
  `tokens_used` integer,
  `prompt_tokens` integer,
  `completion_tokens` integer,
  `started_at` text,
  `finished_at` text,
  `error_message` text,
  `retry_count` integer DEFAULT 0 NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_revision_batches_unique` ON `transcript_revision_batches` (`revision_id`, `batch_index`);
--> statement-breakpoint
CREATE INDEX `idx_revision_batches_status` ON `transcript_revision_batches` (`status`);
--> statement-breakpoint
CREATE INDEX `idx_revision_batches_revision` ON `transcript_revision_batches` (`revision_id`);
