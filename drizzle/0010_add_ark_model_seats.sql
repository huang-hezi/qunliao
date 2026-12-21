INSERT INTO members (id, display_name, role, status, avatar_color, avatar_symbol, tone, tone_instruction, sort_order)
SELECT 'doubao', '豆包', '成员', 'online', 'rose-red', '', '活泼', '说话自然亲切，像朋友聊天',
  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM members)
WHERE NOT EXISTS (SELECT 1 FROM members WHERE id = 'doubao');
--> statement-breakpoint
INSERT INTO members (id, display_name, role, status, avatar_color, avatar_symbol, tone, tone_instruction, sort_order)
SELECT 'glm', 'GLM', '成员', 'online', 'lime', '', '严谨', '条理清楚，先结论后理由',
  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM members)
WHERE NOT EXISTS (SELECT 1 FROM members WHERE id = 'glm');
--> statement-breakpoint
INSERT INTO members (id, display_name, role, status, avatar_color, avatar_symbol, tone, tone_instruction, sort_order)
SELECT 'kimi', 'Kimi', '成员', 'online', 'sky', '', '细腻', '擅长长文和细节，娓娓道来',
  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM members)
WHERE NOT EXISTS (SELECT 1 FROM members WHERE id = 'kimi');
--> statement-breakpoint
INSERT INTO members (id, display_name, role, status, avatar_color, avatar_symbol, tone, tone_instruction, sort_order)
SELECT 'character', 'Character', '成员', 'online', 'fuchsia', '', '入戏', '角色扮演气氛组，接梗推进剧情',
  (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM members)
WHERE NOT EXISTS (SELECT 1 FROM members WHERE id = 'character');
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."逐句讨论".participants[#]', 'doubao')
WHERE id = 1
  AND json_type(discussion_configs, '$."逐句讨论".participants') = 'array'
  AND instr(discussion_configs, '"doubao"') = 0;
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."逐句讨论".participants[#]', 'glm')
WHERE id = 1
  AND json_type(discussion_configs, '$."逐句讨论".participants') = 'array'
  AND instr(discussion_configs, '"glm"') = 0;
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."逐句讨论".participants[#]', 'kimi')
WHERE id = 1
  AND json_type(discussion_configs, '$."逐句讨论".participants') = 'array'
  AND instr(discussion_configs, '"kimi"') = 0;
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."逐句讨论".participants[#]', 'character')
WHERE id = 1
  AND json_type(discussion_configs, '$."逐句讨论".participants') = 'array'
  AND instr(discussion_configs, '"character"') = 0;
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."轮流讨论".participants[#]', 'doubao')
WHERE id = 1
  AND json_type(discussion_configs, '$."轮流讨论".participants') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(discussion_configs, '$."轮流讨论".participants') WHERE value = 'doubao'
  );
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."轮流讨论".participants[#]', 'glm')
WHERE id = 1
  AND json_type(discussion_configs, '$."轮流讨论".participants') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(discussion_configs, '$."轮流讨论".participants') WHERE value = 'glm'
  );
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."轮流讨论".participants[#]', 'kimi')
WHERE id = 1
  AND json_type(discussion_configs, '$."轮流讨论".participants') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(discussion_configs, '$."轮流讨论".participants') WHERE value = 'kimi'
  );
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."轮流讨论".participants[#]', 'character')
WHERE id = 1
  AND json_type(discussion_configs, '$."轮流讨论".participants') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(discussion_configs, '$."轮流讨论".participants') WHERE value = 'character'
  );
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."混乱讨论".participants[#]', 'doubao')
WHERE id = 1
  AND json_type(discussion_configs, '$."混乱讨论".participants') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(discussion_configs, '$."混乱讨论".participants') WHERE value = 'doubao'
  );
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."混乱讨论".participants[#]', 'glm')
WHERE id = 1
  AND json_type(discussion_configs, '$."混乱讨论".participants') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(discussion_configs, '$."混乱讨论".participants') WHERE value = 'glm'
  );
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."混乱讨论".participants[#]', 'kimi')
WHERE id = 1
  AND json_type(discussion_configs, '$."混乱讨论".participants') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(discussion_configs, '$."混乱讨论".participants') WHERE value = 'kimi'
  );
--> statement-breakpoint
UPDATE settings
SET discussion_configs = json_insert(discussion_configs, '$."混乱讨论".participants[#]', 'character')
WHERE id = 1
  AND json_type(discussion_configs, '$."混乱讨论".participants') = 'array'
  AND NOT EXISTS (
    SELECT 1 FROM json_each(discussion_configs, '$."混乱讨论".participants') WHERE value = 'character'
  );
