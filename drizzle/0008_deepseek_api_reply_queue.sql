ALTER TABLE settings ADD reply_member_id text;
--> statement-breakpoint
ALTER TABLE mention_turns ADD discussion_method text DEFAULT '' NOT NULL;
