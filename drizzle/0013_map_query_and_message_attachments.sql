ALTER TABLE messages ADD COLUMN map_card_json TEXT;
--> statement-breakpoint
CREATE TABLE message_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  blob_key TEXT NOT NULL,
  extracted_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'done',
  error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX message_attachments_message_idx ON message_attachments (message_id);
--> statement-breakpoint
CREATE TABLE round_contexts (
  owner_message_id INTEGER PRIMARY KEY,
  map_enabled INTEGER NOT NULL DEFAULT 0,
  map_status TEXT NOT NULL DEFAULT 'none',
  map_text TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
