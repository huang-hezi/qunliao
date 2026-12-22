ALTER TABLE message_attachments ADD COLUMN original_blob_key text;
--> statement-breakpoint
ALTER TABLE message_attachments ADD COLUMN original_name text;
--> statement-breakpoint
ALTER TABLE message_attachments ADD COLUMN original_mime_type text;
--> statement-breakpoint
ALTER TABLE message_attachments ADD COLUMN original_size integer;
