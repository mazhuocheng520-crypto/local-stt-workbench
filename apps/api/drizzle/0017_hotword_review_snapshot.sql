ALTER TABLE `project_terms` ADD `confidence` real DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `project_terms` ADD `review_status` text DEFAULT 'confirmed' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_terms` ADD `evidence_json` text;--> statement-breakpoint
ALTER TABLE `reference_material_terms` ADD `confidence` real DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `reference_material_terms` ADD `review_status` text DEFAULT 'confirmed' NOT NULL;--> statement-breakpoint
ALTER TABLE `reference_material_terms` ADD `evidence_json` text;--> statement-breakpoint
ALTER TABLE `transcript_jobs` ADD `hotword_snapshot_json` text;
