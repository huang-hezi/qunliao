ALTER TABLE message_attachments ADD COLUMN author_id text;
--> statement-breakpoint
ALTER TABLE message_attachments ADD COLUMN message_created_at integer;
--> statement-breakpoint
UPDATE message_attachments
SET author_id = (SELECT author_id FROM messages WHERE messages.id = message_attachments.message_id),
    message_created_at = (SELECT created_at FROM messages WHERE messages.id = message_attachments.message_id)
WHERE EXISTS (SELECT 1 FROM messages WHERE messages.id = message_attachments.message_id);
