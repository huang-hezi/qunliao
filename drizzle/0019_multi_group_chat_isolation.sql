CREATE TABLE app_state (
  id INTEGER PRIMARY KEY,
  active_group_id INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
INSERT INTO app_state (id, active_group_id) VALUES (1, 1);
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN group_remark TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN group_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE mention_turns ADD COLUMN group_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE message_attachments ADD COLUMN group_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE round_contexts ADD COLUMN group_id INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
CREATE TABLE members_new (
  group_id INTEGER NOT NULL DEFAULT 1,
  id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  status TEXT NOT NULL,
  avatar_color TEXT NOT NULL,
  avatar_symbol TEXT NOT NULL DEFAULT '',
  avatar_blob_key TEXT,
  avatar_display_blob_key TEXT,
  tone TEXT NOT NULL DEFAULT '平和',
  tone_instruction TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (group_id, id)
);
--> statement-breakpoint
INSERT INTO members_new (group_id, id, display_name, role, status, avatar_color, avatar_symbol, avatar_blob_key, avatar_display_blob_key, tone, tone_instruction, sort_order)
SELECT 1, id, display_name, role, status, avatar_color, avatar_symbol, avatar_blob_key, avatar_display_blob_key, tone, tone_instruction, sort_order FROM members;
--> statement-breakpoint
DROP TABLE members;
--> statement-breakpoint
ALTER TABLE members_new RENAME TO members;
--> statement-breakpoint
CREATE INDEX messages_group_idx ON messages (group_id, id);
--> statement-breakpoint
CREATE INDEX mention_turns_group_idx ON mention_turns (group_id, status, id);
--> statement-breakpoint
CREATE INDEX message_attachments_group_idx ON message_attachments (group_id, kind);
