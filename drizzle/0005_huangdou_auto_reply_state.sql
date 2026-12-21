ALTER TABLE settings ADD COLUMN huangdou_reply_state text DEFAULT 'idle' NOT NULL;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN huangdou_reply_target_id integer;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN huangdou_reply_task_id text;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN huangdou_reply_requested_at integer;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN huangdou_reply_attempts integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN huangdou_last_handled_owner_id integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE settings SET huangdou_last_handled_owner_id = COALESCE((SELECT MAX(id) FROM messages WHERE author_id = 'owner' AND id < COALESCE((SELECT MAX(id) FROM messages WHERE author_id = 'huangdou'), 0)), 0);
