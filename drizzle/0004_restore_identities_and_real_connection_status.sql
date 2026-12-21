UPDATE members SET display_name = 'zhiqun', role = '群主', status = 'online' WHERE id = 'owner';
--> statement-breakpoint
UPDATE members SET display_name = '黄豆', role = '主持', status = 'online' WHERE id = 'huangdou';
--> statement-breakpoint
UPDATE members SET status = 'not_connected' WHERE id IN ('agy', 'codex', 'deepseek');
