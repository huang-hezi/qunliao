CREATE TABLE mention_turns (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  owner_message_id integer NOT NULL,
  member_id text NOT NULL,
  display_name text NOT NULL,
  segment text NOT NULL DEFAULT '',
  background text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'mention',
  clears_priority integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending',
  reply_message_id integer,
  created_at integer NOT NULL
);
