CREATE TABLE IF NOT EXISTS `oauth_credentials` (
  `provider` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `access_token` text NOT NULL,
  `refresh_token` text,
  `id_token` text,
  `expires_at` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
