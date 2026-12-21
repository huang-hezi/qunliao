ALTER TABLE members ADD COLUMN avatar_blob_key TEXT;
--> statement-breakpoint
ALTER TABLE members ADD COLUMN tone TEXT NOT NULL DEFAULT '平和';
--> statement-breakpoint
ALTER TABLE members ADD COLUMN tone_instruction TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN discussion_method TEXT NOT NULL DEFAULT '逐句讨论';
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN priority_member_id TEXT;
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN priority_requested_at INTEGER;
--> statement-breakpoint
DELETE FROM members WHERE role = '空席位' OR status = 'empty';
--> statement-breakpoint
UPDATE members SET avatar_color = 'violet-blue', tone = '从容', tone_instruction = '表达清楚，节奏从容' WHERE id = 'owner';
--> statement-breakpoint
UPDATE members SET avatar_color = 'amber-orange', tone = '温柔', tone_instruction = '说话温和，但观点要明确' WHERE id = 'huangdou';
--> statement-breakpoint
UPDATE members SET avatar_color = 'pink-violet', tone = '犀利', tone_instruction = '直指问题，给出可执行的判断' WHERE id = 'agy';
--> statement-breakpoint
UPDATE members SET avatar_color = 'cyan-teal', tone = '严谨', tone_instruction = '结构清晰，注重约束与验证' WHERE id = 'codex';
--> statement-breakpoint
UPDATE members SET avatar_color = 'navy-cyan', tone = '冷静', tone_instruction = '冷静分析，先分清事实与推断' WHERE id = 'deepseek';
--> statement-breakpoint
UPDATE members SET status = 'online' WHERE id IN ('huangdou', 'agy', 'codex') AND status = 'not_connected';
--> statement-breakpoint
UPDATE members SET avatar_symbol = '';
--> statement-breakpoint
UPDATE settings SET discussion_method = '逐句讨论';
