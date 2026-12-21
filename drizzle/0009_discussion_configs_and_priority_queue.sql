ALTER TABLE settings ADD COLUMN priority_queue text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN discussion_configs text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
UPDATE settings SET priority_queue = CASE WHEN priority_member_id IS NOT NULL THEN '["' || priority_member_id || '"]' ELSE '[]' END;
--> statement-breakpoint
ALTER TABLE mention_turns ADD COLUMN round integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE mention_turns ADD COLUMN config_json text DEFAULT '{}' NOT NULL;
--> statement-breakpoint
ALTER TABLE mention_turns ADD COLUMN spawned_at integer;
