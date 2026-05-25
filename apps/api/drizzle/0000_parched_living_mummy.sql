CREATE TABLE `media_files` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`original_name` text NOT NULL,
	`original_path` text NOT NULL,
	`audio_path` text,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`duration_sec` real,
	`status` text NOT NULL,
	`error_message` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transcript_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`media_file_id` text NOT NULL,
	`provider` text NOT NULL,
	`provider_task_id` text,
	`status` text NOT NULL,
	`error_message` text,
	`started_at` text,
	`finished_at` text,
	`raw_result_json` text,
	FOREIGN KEY (`media_file_id`) REFERENCES `media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `transcript_segments` (
	`id` text PRIMARY KEY NOT NULL,
	`transcript_job_id` text NOT NULL,
	`idx` integer NOT NULL,
	`start_ms` integer NOT NULL,
	`end_ms` integer NOT NULL,
	`original_text` text NOT NULL,
	`edited_text` text,
	`edited` integer DEFAULT false NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`transcript_job_id`) REFERENCES `transcript_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
