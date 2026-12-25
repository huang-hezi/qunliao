// schema rev 0110: group-scoped tables, see DATA-PLAN.
import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/* 多群聊独立空间：每个群聊一行 settings（id 即群聊 id），
   成员/消息/段落/附件/轮次资料全部带 group_id 隔离，互不串联。
   现有数据完整保留为第一个群聊（group_id=1，迁移 0019）。
   成员 id 是席位/模型接入标识，只在群聊内唯一（复合主键），
   同一模型席位可在多个群聊各有一份独立设置。 */
export const appState = sqliteTable("app_state", {
  id: integer("id").primaryKey(),
  // 当前打开的群聊（切换群聊改这里，另一端轮询同步切换）。
  activeGroupId: integer("active_group_id").notNull().default(1),
});

export const members = sqliteTable(
  "members",
  {
    groupId: integer("group_id").notNull().default(1),
    id: text("id").notNull(),
    displayName: text("display_name").notNull(),
  // Free-text display label (群主/主持/成员 by default, user-customizable).
  // Identity is anchored by id, never by this label.
    role: text("role").notNull(),
    status: text("status", { enum: ["online", "standby", "not_connected", "empty"] }).notNull(),
    avatarColor: text("avatar_color").notNull(),
    avatarSymbol: text("avatar_symbol").notNull().default(""),
    avatarBlobKey: text("avatar_blob_key"),
  // 256px 显示版头像（性能瘦身）：页面只加载它，avatarBlobKey 原图
  // 保留可回退；为空时回退原图（旧头像由 optimizeAvatars 补生成）。
    avatarDisplayBlobKey: text("avatar_display_blob_key"),
    tone: text("tone").notNull().default("平和"),
    toneInstruction: text("tone_instruction").notNull().default(""),
    sortOrder: integer("sort_order").notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.id] })],
);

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
  // 群聊备注（新建时填、设置里改）：同步顶部群名下面那行，
  // 为空时顶部显示群主角色+名字（旧样子）。
  groupRemark: text("group_remark").notNull().default(""),
  // 群聊头像（总设置群聊名称卡上传，同步顶部左边）：原图 +
  // 256px 显示版，页面只加载显示版；为空时顶部显示默认星标。
  groupAvatarBlobKey: text("group_avatar_blob_key"),
  groupAvatarDisplayBlobKey: text("group_avatar_display_blob_key"),
  // 长按新增席位时弹出的删除按钮文字，群主可自定义，默认“滚犊子”。
  deleteButtonLabel: text("delete_button_label").notNull().default("滚犊子"),
  // 顶部记录删除附件/空消息时递增：另一端轮询发现版本变化就
  // 重置消息窗口，删掉的内容同步消失（增量轮询本身只带新增）。
  recordsVersion: integer("records_version").notNull().default(0),
});

/* @ 点名回答队列：一条群主消息按 @ 出现顺序拆成逐段 turn，
   严格按 id 顺序执行。状态在线但未实际接入的成员轮到时写一条
   系统提示「名字 离线中」并跳过（status=skipped_offline），
   黄豆的 turn 等他本人回复后才继续后面的 turn。 */
export const mentionTurns = sqliteTable("mention_turns", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  groupId: integer("group_id").notNull().default(1),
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
  groupId: integer("group_id").notNull().default(1),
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
  groupId: integer("group_id").notNull().default(1),
  messageId: integer("message_id").notNull(),
  kind: text("kind", { enum: ["image", "file"] }).notNull(),
  name: text("name").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  blobKey: text("blob_key").notNull(),
  // 图片三版：thumbBlobKey 压缩图（最长边 480px，聊天框/记录
  // 网格秒显）；blobKey 大图版（最长边 1600px，点开放大看）；
  // originalBlobKey 真原图（未压缩原始文件，下载给它）。旧图片
  // 无真原图时下载回退大图版。width/height 是原图尺寸，聊天框
  // 按比例预留位置，加载中不破图、不跳版。
  // 删除定版：对话框删消息只删压缩图+大图版，blobKey 改指
  // originalBlobKey（只剩真原图源文件留在记录，sourceOnly），
  // 记录打开时再生两版缓存回来；文件 blobKey 即源文件。
  // 只有顶部记录删附件才三版+源文件全删。
  thumbBlobKey: text("thumb_blob_key"),
  originalBlobKey: text("original_blob_key"),
  originalName: text("original_name"),
  originalMimeType: text("original_mime_type"),
  originalSize: integer("original_size"),
  width: integer("width"),
  height: integer("height"),
  // 发送者与所在消息时间的快照：群聊设置「清空对话」只删对话、
  // 图片/文件保留在顶部记录，消息删掉后记录页靠这份快照显示
  // 发送者与时间分组；为空时回退所在消息（旧数据迁移已回填）。
  authorId: text("author_id"),
  messageCreatedAt: integer("message_created_at", { mode: "timestamp_ms" }),
  extractedText: text("extracted_text").notNull().default(""),
  // pending = 已落库显示、描述/提取还在后台生成，成员回答等它就绪。
  status: text("status", { enum: ["pending", "done", "failed"] })
    .notNull()
    .default("done"),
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
  groupId: integer("group_id").notNull().default(1),
  mapEnabled: integer("map_enabled", { mode: "boolean" }).notNull().default(false),
  mapStatus: text("map_status", { enum: ["none", "pending", "done", "failed"] })
    .notNull()
    .default("none"),
  mapText: text("map_text").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
