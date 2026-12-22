ALTER TABLE message_attachments ADD COLUMN thumb_blob_key text;
--> statement-breakpoint
ALTER TABLE message_attachments ADD COLUMN width integer;
--> statement-breakpoint
ALTER TABLE message_attachments ADD COLUMN height integer;
