ALTER TABLE transcript_revision_batches ADD COLUMN error_code text;
--> statement-breakpoint
ALTER TABLE transcript_revision_batches ADD COLUMN error_category text;
--> statement-breakpoint
ALTER TABLE transcript_revision_batches ADD COLUMN http_status integer;
