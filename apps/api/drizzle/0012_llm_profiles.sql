CREATE TABLE `llm_profiles` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `provider_kind` text NOT NULL,
  `creds_json` text NOT NULL,
  `is_default` integer DEFAULT 0 NOT NULL,
  `notes` text,
  `last_tested_at` text,
  `last_test_ok` integer,
  `last_test_message` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `llm_profiles_default_unique` ON `llm_profiles` (`is_default`) WHERE `is_default` = 1;
