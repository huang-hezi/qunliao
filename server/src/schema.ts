// schema rev 0110: group-scoped tables, see DATA-PLAN.
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const members = sqliteTable("members", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  // Free-text display label (群主/主持/成员 by default, user-customizable).
  // Identity is anchored by id, never by this label.
  role: text("role").notNull(),
  status: text("status", { enum: ["online", "standby", "not_connected", "empty"] }).notNull(),
  avatarColor: text("avatar_color").notNull(),
  avatarSymbol: text("avatar_symbol").notNull().default(""),
  avatarBlobKey: text("avatar_blob_key"),
  tone: text("tone").notNull().default("平和"),
  toneInstruction: text("tone_instruction").notNull().default(""),
  sortOrder: integer("sort_order").notNull(),
});

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  roundRobin: integer("round_robin").notNull().default(0),
  level: text("level", { enum: ["宽松", "温和", "中等", "严格"] }).notNull().default("温和"),
  discussionMethod: text("discussion_method", {
    enum: ["逐句讨论", "轮流讨论", "混乱讨论"],
  })
    .notNull()
    .default("逐句讨论"),
  priorityMemberId: text("priority_member_id"),
  priorityRequestedAt: integer("priority_requested_at", { mode: "timestamp_ms" }),
  // 多插队队列：JSON 数组，按群主点击头像的先后排；priorityMemberId
  // 保留为队首镜像，兼容旧读取。发送一条消息后队列清空。
  priorityQueue: text("priority_queue").notNull().default("[]"),
  // 三种讨论方法各自的设计框设置（JSON，键为方法名）：参与成员、
  // 轮数、回复长度、上下文、各自专属项；保存即启用该方法。
  discussionConfigs: text("discussion_configs").notNull().default("{}"),
  // 黄豆自动回复的防重复状态：idle / pending（任务已触发）/ failed（待重试）。
  huangdouReplyState: text("huangdou_reply_state", {
    enum: ["idle", "pending", "failed"],
  })
    .notNull()
    .default("idle"),
  huangdouReplyTargetId: integer("huangdou_reply_target_id"),
  huangdouReplyTaskId: text("huangdou_reply_task_id"),
  huangdouReplyRequestedAt: integer("huangdou_reply_requested_at", {
    mode: "timestamp_ms",
  }),
  huangdouReplyAttempts: integer("huangdou_reply_attempts").notNull().default(0),
  // 当前回复任务在为谁发言（huangdou 本人 / deepseek API 编排），
  // 与上面的 reply 状态列共用同一套单飞认领；空表示没有进行中的回复。
  replyMemberId: text("reply_member_id"),
  // 黄豆已回复到的最后一条群主消息 id；大于它的群主消息即未回复。
  huangdouLastHandledOwnerId: integer("huangdou_last_handled_owner_id")
    .notNull()
    .default(0),
  // 群主自定义的群聊标题（顶部大标题），默认 AI 群聊。
  groupTitle: text("group_title").notNull().default("AI 群聊"),
  // 长按新增席位时弹出的删除按钮文字，群主可自定义，默认“滚犊子”。
  deleteButtonLabel: text("delete_button_label").notNull().default("滚犊子"),
});

/* @ 点名回答队列：一条群主消息按 @ 出现顺序拆成逐段 turn，
   严格按 id 顺序执行。状态在线但未实际接入的成员轮到时写一条
   系统提示「名字 离线中」并跳过（status=skipped_offline），
   黄豆的 turn 等他本人回复后才继续后面的 turn。 */
export const mentionTurns = sqliteTable("mention_turns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ownerMessageId: integer("owner_message_id").notNull(),
  memberId: text("member_id").notNull(),
  // 发送时的显示名快照：之后改名/删席位，离线提示仍显示当时被 @ 的名字。
  displayName: text("display_name").notNull(),
  segment: text("segment").notNull().default(""),
  background: text("background").notNull().default(""),
  kind: text("kind", { enum: ["mention", "priority", "discussion", "prepare"] }).notNull().default("mention"),
  // kind=discussion 时发送那一刻的讨论方法（逐句/轮流/混乱），
  // 执行时按它决定看不看前面成员的话；其余 kind 为空串。
  discussionMethod: text("discussion_method").notNull().default(""),
  clearsPriority: integer("clears_priority", { mode: "boolean" }).notNull().default(false),
  // 第几轮（讨论方法多轮/公开再议时区分盲答范围）；@ 段恒为 1。
  round: integer("round").notNull().default(1),
  // 入队那一刻的讨论设置快照（JSON）：回复长度、上下文、态度、混乱
  // 上限、是否经插队队列/@ 后补答等，执行时按快照走，改设置不影响
  // 已排队的段落。
  configJson: text("config_json").notNull().default("{}"),
  // 轮流讨论「按完成先后」时同轮并行唤醒的认领时间；空表示未唤醒。
  spawnedAt: integer("spawned_at", { mode: "timestamp_ms" }),
  // failed = DeepSeek API 调用失败已显示「暂时没接上」并跳过，不卡队列。
  status: text("status", { enum: ["pending", "done", "skipped_offline", "failed"] })
    .notNull()
    .default("pending"),
  replyMessageId: integer("reply_message_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  authorId: text("author_id").notNull(),
  text: text("text").notNull(),
  // 群主在对话进行中发的插话：只作补充背景，不重启/新增任何轮次，
  // 也不作为新一轮的触发消息（legacy 路径排除）。
  isInterjection: integer("is_interjection", { mode: "boolean" })
    .notNull()
    .default(false),
  // 高德数据卡片（authorId=map 的消息）：JSON {title, lines, status}。
  mapCardJson: text("map_card_json"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/* 群主消息的图片/文件附件：原件存 blobs 随消息保留在聊天记录里；
   extractedText 是图片描述或文件提取文字，只在发送那一轮喂给
   发言成员，之后轮次不再自动喂（getState 不返回提取文字）。 */
export const messageAttachments = sqliteTable("message_attachments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  messageId: integer("message_id").notNull(),
  kind: text("kind", { enum: ["image", "file"] }).notNull(),
  name: text("name").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  blobKey: text("blob_key").notNull(),
  extractedText: text("extracted_text").notNull().default(""),
  status: text("status", { enum: ["done", "failed"] }).notNull().default("done"),
  error: text("error").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/* 一轮对话的地图查询状态：群主点开「地图查询」才有记录，只对
   发送的那一轮有效；编排查一次、全员共用 mapText，数据卡片
   另作为 map 消息发进群里。没点开时任何成员不得调用高德。 */
export const roundContexts = sqliteTable("round_contexts", {
  ownerMessageId: integer("owner_message_id").primaryKey(),
  mapEnabled: integer("map_enabled", { mode: "boolean" }).notNull().default(false),
  mapStatus: text("map_status", { enum: ["none", "pending", "done", "failed"] })
    .notNull()
    .default("none"),
  mapText: text("map_text").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
