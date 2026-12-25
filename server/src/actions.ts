// Copyright (c) 2026 zhiqun (huang-hezi) · MIT · github.com/huang-hezi/qunliao
// build-marker: hdd-0110-0523-hh-dq
import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { privileged } from "@space/privileged";
import { and, asc, eq, isNull, lt, ne, or, sql } from "drizzle-orm";
import * as schema from "./schema";

const GRADIENTS = [
  "violet-blue",
  "amber-orange",
  "pink-violet",
  "cyan-teal",
  "navy-cyan",
  "rose-red",
  "emerald",
  "coral",
  "indigo",
  "lime",
  "sky",
  "fuchsia",
] as const;

const memberSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  role: z.string(),
  status: z.enum(["online", "standby", "not_connected"]),
  avatarColor: z.string(),
  avatarUrl: z.string().nullable(),
  tone: z.string(),
  toneInstruction: z.string(),
  sortOrder: z.number(),
});

const attachmentSchema = z.object({
  id: z.number(),
  kind: z.enum(["image", "file"]),
  name: z.string(),
  mimeType: z.string(),
  size: z.number(),
  url: z.string(),
  status: z.enum(["done", "failed"]),
  error: z.string(),
});
const mapCardSchema = z.object({
  title: z.string(),
  lines: z.array(z.string()),
  status: z.enum(["done", "failed"]),
});
const messageSchema = z.object({
  id: z.number(),
  authorId: z.string(),
  text: z.string(),
  // 群主在对话进行中发的插话（只作背景，不新增轮次）。
  isInterjection: z.boolean(),
  attachments: z.array(attachmentSchema),
  mapCard: mapCardSchema.nullable(),
  createdAt: z.string(),
});

/* 讨论方法设计框的设置：三种方法各自保存一份，保存即启用。
   participants 可勾所有已增加席位（不含群主，按 id 存、显示读当前
   成员数据）；rounds 只用于逐句；轮流=盲答1轮+再议轮次
   reDiscussRounds；混乱不用轮数，perPersonMax 为 1/3/5/自定义整数，
   totalMax 为 5/10/20，null 表示最高档（所选参与席位数×每人最多）；
   contextLimit 为 null 表示不设上限档。 */
const discussionConfigSchema = z.object({
  participants: z.array(z.string()),
  rounds: z.number(),
  replyLength: z.enum(["简短", "正常", "详细"]),
  contextLimit: z.number().nullable(),
  order: z.enum(["席位顺序", "随机"]),
  attitude: z.enum(["以补充为主", "可以反驳", "必须挑毛病"]),
  reDiscuss: z.boolean(),
  reDiscussRounds: z.number(),
  displayOrder: z.enum(["按完成先后", "按席位"]),
  perPersonMax: z.number(),
  totalMax: z.number().nullable(),
});
type DiscussionConfig = z.infer<typeof discussionConfigSchema>;
type DiscussionMethodName = "逐句讨论" | "轮流讨论" | "混乱讨论";
const DISCUSSION_METHOD_NAMES: DiscussionMethodName[] = [
  "逐句讨论",
  "轮流讨论",
  "混乱讨论",
];

const stateResponse = z.object({
  members: z.array(memberSchema),
  settings: z.object({
    discussionMethod: z.enum(["逐句讨论", "轮流讨论", "混乱讨论"]),
    discussionConfigs: z.object({
      逐句讨论: discussionConfigSchema,
      轮流讨论: discussionConfigSchema,
      混乱讨论: discussionConfigSchema,
    }),
    priorityMemberId: z.string().nullable(),
    priorityQueue: z.array(z.string()),
    priorityRequestedAt: z.string().nullable(),
    replyState: z.enum(["idle", "pending", "failed"]),
    // 对话进行中：还有排队/在答的段落。进行中群主发言统一是插话、
    // 点头像是中途插队，页面据此显示停止按钮、隐藏离线提示。
    conversationActive: z.boolean(),
    replyMemberId: z.string().nullable(),
    replyTargetMessageId: z.number().nullable(),
    groupTitle: z.string(),
    deleteButtonLabel: z.string(),
  }),
  messages: z.array(messageSchema),
  stats: z.object({
    totalMessages: z.number(),
    recentMessages: z.number(),
  }),
});

type State = z.infer<typeof stateResponse>;

// Owner-approved seats. Seeded once only when the members table is empty;
// later edits are never overwritten by reads.
const DEFAULT_MEMBERS = [
  {
    id: "owner",
    displayName: "zhiqun",
    role: "群主",
    status: "online",
    avatarColor: "violet-blue",
    avatarSymbol: "",
    tone: "从容",
    toneInstruction: "表达清楚，节奏从容",
    sortOrder: 0,
  },
  {
    id: "huangdou",
    displayName: "黄豆",
    role: "主持",
    status: "online",
    avatarColor: "amber-orange",
    avatarSymbol: "",
    tone: "温柔",
    toneInstruction: "说话温和，但观点要明确",
    sortOrder: 1,
  },
  {
    id: "agy",
    displayName: "AGY",
    role: "成员",
    status: "not_connected",
    avatarColor: "pink-violet",
    avatarSymbol: "",
    tone: "犀利",
    toneInstruction: "直指问题，给出可执行的判断",
    sortOrder: 2,
  },
  {
    id: "codex",
    displayName: "Codex",
    role: "成员",
    status: "not_connected",
    avatarColor: "cyan-teal",
    avatarSymbol: "",
    tone: "严谨",
    toneInstruction: "结构清晰，注重约束与验证",
    sortOrder: 3,
  },
  {
    id: "deepseek",
    displayName: "DeepSeek",
    role: "成员",
    status: "online",
    avatarColor: "navy-cyan",
    avatarSymbol: "",
    tone: "冷静",
    toneInstruction: "冷静分析，先分清事实与推断",
    sortOrder: 4,
  },
  {
    id: "doubao",
    displayName: "豆包",
    role: "成员",
    status: "online",
    avatarColor: "rose-red",
    avatarSymbol: "",
    tone: "活泼",
    toneInstruction: "说话自然亲切，像朋友聊天",
    sortOrder: 5,
  },
  {
    id: "glm",
    displayName: "GLM",
    role: "成员",
    status: "online",
    avatarColor: "lime",
    avatarSymbol: "",
    tone: "严谨",
    toneInstruction: "条理清楚，先结论后理由",
    sortOrder: 6,
  },
  {
    id: "kimi",
    displayName: "Kimi",
    role: "成员",
    status: "online",
    avatarColor: "sky",
    avatarSymbol: "",
    tone: "细腻",
    toneInstruction: "擅长长文和细节，娓娓道来",
    sortOrder: 7,
  },
  {
    id: "character",
    displayName: "Character",
    role: "成员",
    status: "online",
    avatarColor: "fuchsia",
    avatarSymbol: "",
    tone: "入戏",
    toneInstruction: "角色扮演气氛组，接梗推进剧情",
    sortOrder: 8,
  },
] as const;

async function ensureSeed(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  // Steady state must stay read-only: getState is polled every 3s, and a
  // write on every poll contends with message writes (黄豆's reply landing)
  // for the SQLite lock, which can fail the poll. Only write when there is
  // actually something to clean up or seed.
  const existing = await db.select().from(schema.members).orderBy(asc(schema.members.sortOrder));
  if (existing.length === 0) {
    await db.insert(schema.members).values(DEFAULT_MEMBERS.map((m) => ({ ...m })));
  }
  const settingRows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  if (settingRows.length === 0) {
    await db.insert(schema.settings).values({ id: 1, discussionMethod: "逐句讨论" });
  }
}

/* 席位三区排序（定版）：群主固定第一位，其余在线区在前、待命区
   中间、离线区（not_connected/empty）最后，方便查看；区内保持
   群主拖动排好的相对顺序。状态变更（或新增席位）时，该席位排到
   新区最后一位；拖动只在区内调位，想换区就改状态。sortOrder
   持久化为三区顺序 0..n，多端同步；存量顺序由迁移 0012 一次性
   压成三区，之后由 renormalizeSeats 在各变更点维护。 */
type SeatRow = { id: string; status: string; sortOrder: number };
function statusRank(status: string): number {
  return status === "online" ? 0 : status === "standby" ? 1 : 2;
}
function zoneSorted<T extends SeatRow>(rows: T[], moveToZoneEndId?: string): T[] {
  const owner = rows.find((r) => r.id === "owner");
  const movable = rows.filter((r) => r.id !== "owner");
  const moved = moveToZoneEndId
    ? movable.find((r) => r.id === moveToZoneEndId)
    : undefined;
  const rest = movable
    .filter((r) => r !== moved)
    .sort(
      (a, b) =>
        statusRank(a.status) - statusRank(b.status) ||
        a.sortOrder - b.sortOrder ||
        a.id.localeCompare(b.id),
    );
  if (moved) {
    const rank = statusRank(moved.status);
    let insertAt = rest.length;
    for (let i = 0; i < rest.length; i += 1) {
      if (statusRank(rest[i]!.status) > rank) {
        insertAt = i;
        break;
      }
    }
    rest.splice(insertAt, 0, moved);
  }
  return owner ? [owner, ...rest] : rest;
}
async function persistSeatOrder(ctx: Ctx, ordered: SeatRow[]): Promise<void> {
  const db = ctx.db<typeof schema>();
  for (const [i, row] of ordered.entries()) {
    await db
      .update(schema.members)
      .set({ sortOrder: i })
      .where(eq(schema.members.id, row.id));
  }
}
async function renormalizeSeats(
  ctx: Ctx,
  moveToZoneEndId?: string,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.members);
  await persistSeatOrder(ctx, zoneSorted(rows, moveToZoneEndId));
}

function defaultDiscussionConfig(): DiscussionConfig {
  return {
    participants: [...CONNECTED_MEMBER_IDS],
    rounds: 1,
    replyLength: "正常",
    contextLimit: 30,
    order: "席位顺序",
    attitude: "可以反驳",
    reDiscuss: false,
    reDiscussRounds: 1,
    displayOrder: "按席位",
    perPersonMax: 3,
    totalMax: 10,
  };
}

function sanitizeDiscussionConfig(raw: unknown): DiscussionConfig {
  const base = defaultDiscussionConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const participants = Array.isArray(r.participants)
    ? [...new Set(r.participants.filter(
        (id): id is string =>
          typeof id === "string" && id !== "owner" && id.length > 0,
      ))]
    : base.participants;
  const rounds =
    typeof r.rounds === "number" && Number.isInteger(r.rounds) && r.rounds >= 1
      ? r.rounds
      : base.rounds;
  const contextLimit =
    r.contextLimit === null
      ? null
      : typeof r.contextLimit === "number" &&
          Number.isInteger(r.contextLimit) &&
          r.contextLimit >= 1
        ? r.contextLimit
        : base.contextLimit;
  return {
    participants: participants.length > 0 ? participants : base.participants,
    rounds,
    replyLength:
      r.replyLength === "简短" || r.replyLength === "详细"
        ? r.replyLength
        : "正常",
    contextLimit,
    order: r.order === "随机" ? "随机" : "席位顺序",
    attitude:
      r.attitude === "以补充为主" || r.attitude === "必须挑毛病"
        ? r.attitude
        : "可以反驳",
    reDiscuss: r.reDiscuss === true,
    reDiscussRounds:
      typeof r.reDiscussRounds === "number" &&
      Number.isInteger(r.reDiscussRounds) &&
      r.reDiscussRounds >= 1
        ? r.reDiscussRounds
        : base.reDiscussRounds,
    displayOrder: r.displayOrder === "按完成先后" ? "按完成先后" : "按席位",
    perPersonMax:
      typeof r.perPersonMax === "number" &&
      Number.isInteger(r.perPersonMax) &&
      r.perPersonMax >= 1
        ? r.perPersonMax
        : base.perPersonMax,
    // 旧档位 6 映射到新档位 5；null 为最高档。
    totalMax:
      r.totalMax === null
        ? null
        : r.totalMax === 6
          ? 5
          : [5, 10, 20].includes(r.totalMax as number)
            ? (r.totalMax as number)
            : base.totalMax,
  };
}

function parseDiscussionConfigs(
  raw: string | null | undefined,
): Record<DiscussionMethodName, DiscussionConfig> {
  let parsed: Record<string, unknown> = {};
  try {
    const value = JSON.parse(raw || "{}") as unknown;
    if (value && typeof value === "object") {
      parsed = value as Record<string, unknown>;
    }
  } catch {
    parsed = {};
  }
  return {
    逐句讨论: sanitizeDiscussionConfig(parsed["逐句讨论"]),
    轮流讨论: sanitizeDiscussionConfig(parsed["轮流讨论"]),
    混乱讨论: sanitizeDiscussionConfig(parsed["混乱讨论"]),
  };
}

/* 多插队队列：按点击先后排的成员 id 数组；旧数据只有
   priorityMemberId 时以它为队首。 */
function parsePriorityQueue(setting: {
  priorityQueue?: string | null;
  priorityMemberId?: string | null;
} | null | undefined): string[] {
  if (!setting) return [];
  try {
    const value = JSON.parse(setting.priorityQueue || "[]") as unknown;
    if (Array.isArray(value)) {
      const queue = [
        ...new Set(
          value.filter(
            (id): id is string => typeof id === "string" && id !== "owner",
          ),
        ),
      ];
      if (queue.length > 0) return queue;
    }
  } catch {
    // fall through to the legacy single priority member
  }
  return setting.priorityMemberId ? [setting.priorityMemberId] : [];
}

async function savePriorityQueue(ctx: Ctx, queue: string[]) {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.settings)
    .set({
      priorityQueue: JSON.stringify(queue),
      priorityMemberId: queue[0] ?? null,
      priorityRequestedAt: queue.length > 0 ? new Date() : null,
    })
    .where(eq(schema.settings.id, 1));
}

/* 回复长度三档：方舟 API 成员走指令 + max_tokens 上限，黄豆按指令
   软控制。上限必须覆盖思考 token（尤其 GLM 思考很重），给足余量
   约 800/1500/3000，避免正文被思考挤空；content 为空时编排任务
   自动加大 max_tokens 重试一次。 */
const REPLY_LENGTH_MAX_TOKENS: Record<DiscussionConfig["replyLength"], number> = {
  简短: 800,
  正常: 1500,
  详细: 3000,
};
function replyLengthLine(length: DiscussionConfig["replyLength"]): string {
  if (length === "简短") return "回复长度：简短，1到3句话说完，不要展开。";
  if (length === "详细") return "回复长度：详细，展开说清理由和依据。";
  return "回复长度：正常，正常发言说清观点即可。";
}
function contextLine(contextLimit: number | null): string {
  return contextLimit === null
    ? "上下文：不设上限，可以参考全部群聊记录。"
    : `上下文：只参考最近 ${contextLimit} 条群聊记录，更早的不要引用。`;
}

type TurnConfigSnapshot = DiscussionConfig & {
  viaQueue?: boolean;
  afterMention?: boolean;
  totalRounds?: number;
  // 中途插队：对话进行中点头像的额外发言，当前发言人说完后立刻
  // 下一个说，不计入逐句轮次/轮流再议轮次/混乱每人最多与全场上限
  // （kind=priority，本就不进讨论计数），答完回到原顺序继续。
  midInterject?: boolean;
  // 对话进行中插入的地图查询准备段（kind=prepare，ownerMessageId
  // 是那条插话消息）：当前发言人说完后、下一位开口前真查高德出
  // 数据卡，资料追加进本轮喂给还没发言的成员；不新增轮次、不
  // 触发 legacy 兜底回答。
  midRoundPrepare?: boolean;
};
function parseTurnConfig(raw: string | null | undefined): TurnConfigSnapshot {
  try {
    const value = JSON.parse(raw || "{}") as Record<string, unknown>;
    return {
      ...sanitizeDiscussionConfig(value),
      viaQueue: value.viaQueue === true,
      afterMention: value.afterMention === true,
      midInterject: value.midInterject === true,
      midRoundPrepare: value.midRoundPrepare === true,
      totalRounds:
        typeof value.totalRounds === "number" && value.totalRounds >= 1
          ? value.totalRounds
          : undefined,
    };
  } catch {
    return defaultDiscussionConfig();
  }
}

/* 中途插队段识别与等待名单：turns 须按 id 升序。正在说的那一段
   （并行组已唤醒，或顺序发言时队首且回复认领忙）不算等待——他的
   插队角标在开口时卸下，群主再点他头像是再排一次额外发言。 */
function isMidInterjectTurn(turn: { configJson: string }): boolean {
  return parseTurnConfig(turn.configJson).midInterject === true;
}
function waitingMidTurns<
  T extends {
    id: number;
    status: string;
    spawnedAt: Date | null;
    configJson: string;
  },
>(turns: T[], claimBusy: boolean): T[] {
  const pending = turns.filter((t) => t.status === "pending");
  const earliest = pending[0];
  return pending.filter(
    (t) =>
      isMidInterjectTurn(t) &&
      t.spawnedAt === null &&
      !(claimBusy && earliest !== undefined && t.id === earliest.id),
  );
}

/* 对话进行中判定：还有 pending 段（排队或在答），或黄豆 legacy
   回复在途。进行中群主发言统一视为插话、点头像是中途插队；
   只有完全结束后群主再发消息才开启新一轮。 */
async function conversationIsActive(ctx: Ctx): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const pending = await db
    .select({ id: schema.mentionTurns.id })
    .from(schema.mentionTurns)
    .where(eq(schema.mentionTurns.status, "pending"))
    .limit(1);
  if (pending.length > 0) return true;
  const setting = await getSettingRow(ctx);
  return setting?.huangdouReplyState === "pending";
}

function parseMapCard(raw: string | null | undefined): z.infer<typeof mapCardSchema> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value.title !== "string") return null;
    return {
      title: value.title,
      lines: Array.isArray(value.lines)
        ? value.lines.filter((l): l is string => typeof l === "string")
        : [],
      status: value.status === "failed" ? "failed" : "done",
    };
  } catch {
    return null;
  }
}

/* 本轮资料（地图真实数据 / 图片描述 / 文件提取文字）：只拼进发送
   那一轮各段的任务里，全员共用同一份；之后轮次不再自动喂。
   地图没查到/提取失败也明确写进资料，成员照常答但说明没查到，
   不编造。
   对话进行中插入的资料同样算本轮：群主在这一轮进行中发的插话
   （isInterjection，id 在本轮触发消息之后、下一条非插话群主消息
   之前）若带地图查询/图片/文件，资料追加进本轮。编排每轮到一
   位成员开口前现读这里，所以还没发言的成员（含中途插队额外发
   言、后续轮次发言者）带上最新资料；已经开口/说完的不受影响、
   不重说。插话本身不新增轮次。 */
async function roundContextLines(
  ctx: Ctx,
  ownerMessageId: number,
): Promise<string[]> {
  const db = ctx.db<typeof schema>();
  const lines: string[] = [];
  // 本轮的资料来源消息：触发消息本身 + 本轮进行中插入的插话。
  const ownerMsgs = await db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.authorId, "owner"))
    .orderBy(asc(schema.messages.id));
  const nextTrigger = ownerMsgs.find(
    (m) => m.id > ownerMessageId && !m.isInterjection,
  );
  const sourceIds = [
    ownerMessageId,
    ...ownerMsgs
      .filter(
        (m) =>
          m.id > ownerMessageId &&
          m.isInterjection &&
          (nextTrigger === undefined || m.id < nextTrigger.id),
      )
      .map((m) => m.id),
  ];
  const sourceIdSet = new Set(sourceIds);
  const contexts = (await db.select().from(schema.roundContexts))
    .filter((c) => sourceIdSet.has(c.ownerMessageId))
    .sort((a, b) => a.ownerMessageId - b.ownerMessageId);
  for (const context of contexts) {
    if (!context.mapEnabled) continue;
    const midRound = context.ownerMessageId !== ownerMessageId;
    if (context.mapStatus === "done" && context.mapText) {
      lines.push(
        midRound
          ? `【高德地图真实数据·对话进行中插入】群主在对话进行中插入了地图查询，编排已真查高德、数据卡已发进群，还没发言的成员共用同一份结果：${context.mapText} 你还没开口，回答涉及地点/路线/天气时以这份真实数据为准，不要编造与之矛盾的地址、评分、开放时间、耗时或天气。`
          : `【高德地图真实数据·本轮】群主本轮开启了地图查询，编排已查一次、全员共用同一份结果：${context.mapText} 回答涉及地点/路线/天气时以这份真实数据为准，不要编造与之矛盾的地址、评分、开放时间、耗时或天气。`,
      );
    } else if (context.mapStatus === "failed") {
      lines.push(
        midRound
          ? "【地图查询·对话进行中插入】群主在对话进行中插入了地图查询，但高德没查到可用结果。照常回答，并明确说明地图没查到；不要编造地点、路线或天气数据。"
          : "【地图查询·本轮】群主本轮开启了地图查询，但高德没查到可用结果。照常回答，并明确说明地图没查到；不要编造地点、路线或天气数据。",
      );
    }
  }
  const attachments = (await db.select().from(schema.messageAttachments))
    .filter((a) => sourceIdSet.has(a.messageId))
    .sort((a, b) => a.id - b.id);
  for (const attachment of attachments) {
    const midRound = attachment.messageId !== ownerMessageId;
    const origin = midRound ? "群主对话进行中插入的" : "群主本轮发的";
    if (attachment.kind === "image") {
      lines.push(
        attachment.status === "done" && attachment.extractedText
          ? `【${origin}图片「${attachment.name}」·图片描述】${attachment.extractedText} 这是看图转成的文字描述（API 成员看不了图本身），基于描述讨论；描述没提到的细节不要编造。${midRound ? "你还没开口，回答时带上这张图的内容。" : ""}`
          : `【${origin}图片「${attachment.name}」】图片描述没生成成功，成员看不到图的内容；照常回应，并说明图片没看清，不要编造图片内容。`,
      );
    } else {
      lines.push(
        attachment.status === "done" && attachment.extractedText
          ? `【${origin}文件「${attachment.name}」·提取文字】${attachment.extractedText.slice(0, 12000)} 基于文件内容回答，文件没写到的不要编造。${midRound ? "你还没开口，回答时带上这份文件内容。" : ""}`
          : `【${origin}文件「${attachment.name}」】文件文字提取失败（${attachment.error || "没提取到文字"}），成员读不到文件内容；照常回应，并说明文件没读出来，不要编造文件内容。`,
      );
    }
  }
  if (lines.length > 0) {
    lines.push("以上资料只对本轮有效，之后轮次不再自动提供。");
  }
  return lines;
}

async function loadState(ctx: Ctx): Promise<State> {
  await ensureSeed(ctx);
  await reconcileReplyState(ctx);
  const db = ctx.db<typeof schema>();
  // 三区排序：群主固定第一位，在线区前、待命区中、离线区后，
  // 区内按保存的 sortOrder。读取不写库（轮询保持只读），落库由
  // 迁移 0012 与各变更点的 renormalizeSeats 维护。
  const memberRows = zoneSorted(await db.select().from(schema.members));
  const settingRows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  const setting = settingRows[0];
  const allTurns = await db
    .select()
    .from(schema.mentionTurns)
    .orderBy(asc(schema.mentionTurns.id));
  const conversationActive =
    allTurns.some((t) => t.status === "pending") ||
    setting?.huangdouReplyState === "pending";
  const claimBusy =
    setting?.huangdouReplyState === "pending" &&
    Date.now() - (setting.huangdouReplyRequestedAt?.getTime() ?? 0) <=
      REPLY_STALE_MS;
  // 插队队列展示：对话进行中显示中途插队等待名单（按点击先后），
  // 无对话时显示开始前排好的插队顺序。
  const priorityQueue = conversationActive
    ? waitingMidTurns(allTurns, claimBusy).map((t) => t.memberId)
    : parsePriorityQueue(setting);
  const msgs = await db.select().from(schema.messages).orderBy(asc(schema.messages.id)).limit(1000);
  const attachmentRows = await db
    .select()
    .from(schema.messageAttachments)
    .orderBy(asc(schema.messageAttachments.id));
  const attachmentsByMessage = new Map<number, z.infer<typeof attachmentSchema>[]>();
  for (const row of attachmentRows) {
    const list = attachmentsByMessage.get(row.messageId) ?? [];
    list.push({
      id: row.id,
      kind: row.kind,
      name: row.name,
      mimeType: row.mimeType,
      size: row.size,
      url: await ctx.blobs.getUrl(row.blobKey),
      status: row.status,
      error: row.error,
    });
    attachmentsByMessage.set(row.messageId, list);
  }
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const members = await Promise.all(
    memberRows.map(async (m, index) => ({
      id: m.id,
      displayName: m.displayName,
      role: m.role,
      status: (m.status === "empty" ? "not_connected" : m.status) as
        | "online"
        | "standby"
        | "not_connected",
      avatarColor: m.avatarColor,
      avatarUrl: m.avatarBlobKey ? await ctx.blobs.getUrl(m.avatarBlobKey) : null,
      tone: m.tone || "平和",
      toneInstruction: m.toneInstruction || "",
      // 对外 sortOrder 即三区显示顺序（与落库值一致，防御存量偏差）。
      sortOrder: index,
    })),
  );
  return {
    members,
    settings: {
      discussionMethod: setting?.discussionMethod ?? "逐句讨论",
      discussionConfigs: parseDiscussionConfigs(setting?.discussionConfigs),
      priorityMemberId: priorityQueue[0] ?? null,
      priorityQueue,
      priorityRequestedAt: setting?.priorityRequestedAt?.toISOString() ?? null,
      replyState: setting?.huangdouReplyState ?? "idle",
      conversationActive,
      replyMemberId: setting?.replyMemberId ?? null,
      replyTargetMessageId: setting?.huangdouReplyTargetId ?? null,
      groupTitle: setting?.groupTitle || "AI 群聊",
      deleteButtonLabel: setting?.deleteButtonLabel || "滚犊子",
    },
    messages: msgs.map((m) => ({
      id: m.id,
      authorId: m.authorId,
      text: m.text,
      isInterjection: m.isInterjection,
      attachments: attachmentsByMessage.get(m.id) ?? [],
      mapCard: parseMapCard(m.mapCardJson),
      createdAt: m.createdAt.toISOString(),
    })),
    stats: {
      totalMessages: msgs.length,
      recentMessages: msgs.filter((m) => m.createdAt.getTime() >= weekAgo).length,
    },
  };
}

async function getMember(ctx: Ctx, id: string) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.members).where(eq(schema.members.id, id));
  const member = rows[0];
  if (!member) throw new Error("找不到这个成员");
  return member;
}

// A pending reply task older than this is treated as lost, so the next
// owner message or priority tap can retry instead of waiting forever.
const REPLY_STALE_MS = 6 * 60 * 1000;

/* @ 点名识别（与客户端同一规则）：是否在线以群主在成员接入状态里
   选择的为准——状态为在线的成员（群主自己除外）都进 @ 名单，手打
   @名字+空格匹配在线成员即点名成功。@ 前不能是邮箱式字符，名字后
   须跟空格/标点或结尾。
   但状态在线不等于实际接入：真正接入的只有 CONNECTED_MEMBER_IDS
   （黄豆本人 + 火山方舟安心体验免费额度的 5 个模型：大肥鱼
   DeepSeek 经济版、豆包、GLM、Kimi、Character，接入新模型时把
   id 加进来）。状态在线却未实际接入的成员被 @ 后，轮到他那段
   时显示「名字 离线中」并跳过，不模拟回复，后面的人照常按 @
   顺序回答。
   分段规则（定版）：@ 永远在要回答的内容前面；连续 @ 为一组，回答
   组后文字直到下一组 @；@ 前开头文字是公共背景；末尾只 @ 无内容
   则答公共背景。 */
const CONNECTED_MEMBER_IDS = [
  "huangdou",
  "deepseek",
  "doubao",
  "glm",
  "kimi",
  "character",
];
/* 火山方舟接入点（2026-12-20 逐个真实调用验证成功，安心体验模式
   只消耗每模型 50 万免费 token、用完自动停不扣费）。大肥鱼改走
   方舟 DeepSeek 经济版，不再用 DeepSeek 官方 API。调用统一经
   custom.doubao 连接的 helper，Key 不进代码。 */
const ARK_MODELS: Record<string, { endpoint: string; modelLabel: string }> = {
  deepseek: {
    endpoint: "ep-20261220115224-z2ql5",
    modelLabel: "DeepSeek-V4.1-Flash经济版",
  },
  doubao: {
    endpoint: "ep-20261220114805-ckf9h",
    modelLabel: "Doubao-Seed-2.1-lite",
  },
  glm: {
    endpoint: "ep-20261220115415-xzhj8",
    modelLabel: "GLM-5.3-Flash",
  },
  kimi: {
    endpoint: "ep-20261220115618-nzx2h",
    modelLabel: "Kimi-K3.1-Pro",
  },
  character: {
    endpoint: "ep-20261220115805-s2gmx",
    modelLabel: "Doubao-Seed-Character",
  },
};
function isApiMember(memberId: string): boolean {
  return memberId in ARK_MODELS;
}
function isActuallyConnected(memberId: string): boolean {
  return CONNECTED_MEMBER_IDS.includes(memberId);
}
const MENTION_DELIMITER = /[\s，。！？、；：,.!?;:…—~～)）\]】」』"'“”‘’]/;
type MentionMember = { id: string; displayName: string; status: string };
type MentionToken = { start: number; end: number; memberId: string };

function findMentionTokens(text: string, members: MentionMember[]): MentionToken[] {
  const mentionable = members
    .filter((m) => m.id !== "owner" && m.status === "online")
    .sort((a, b) => b.displayName.length - a.displayName.length);
  const tokens: MentionToken[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const prev = i === 0 ? "" : (text[i - 1] ?? "");
    if (
      (ch === "@" || ch === "＠") &&
      !/[A-Za-z0-9._%+\-@＠]/.test(prev)
    ) {
      let matched: MentionToken | null = null;
      for (const member of mentionable) {
        const name = member.displayName;
        if (!name) continue;
        const slice = text.slice(i + 1, i + 1 + name.length);
        if (slice.toLowerCase() !== name.toLowerCase()) continue;
        const end = i + 1 + name.length;
        const after = text[end];
        if (after === undefined || MENTION_DELIMITER.test(after)) {
          matched = { start: i, end, memberId: member.id };
          break;
        }
      }
      if (matched) {
        tokens.push(matched);
        i = matched.end;
        continue;
      }
    }
    i += 1;
  }
  return tokens;
}

/* 把一条消息按 @ 出现顺序拆成逐段 turn：连续 @ 为一组，组内按
   @ 顺序每人一个 turn，回答组后文字直到下一组 @；第一个 @ 前的
   开头文字是公共背景。没有成功 @ 时返回 null。 */
type MentionTurnDraft = { memberId: string; segment: string };
function parseMentionTurns(
  text: string,
  members: MentionMember[],
): { background: string; turns: MentionTurnDraft[] } | null {
  const tokens = findMentionTokens(text, members);
  if (tokens.length === 0) return null;
  const groups: { memberIds: string[]; start: number; end: number }[] = [];
  for (const token of tokens) {
    const last = groups[groups.length - 1];
    if (last && /^[\s、，,]*$/.test(text.slice(last.end, token.start))) {
      if (!last.memberIds.includes(token.memberId)) last.memberIds.push(token.memberId);
      last.end = token.end;
    } else {
      groups.push({ memberIds: [token.memberId], start: token.start, end: token.end });
    }
  }
  const background = text.slice(0, groups[0]?.start ?? 0).trim();
  const turns: MentionTurnDraft[] = [];
  groups.forEach((group, idx) => {
    const nextStart = groups[idx + 1]?.start ?? text.length;
    const segment = text.slice(group.end, nextStart).trim();
    for (const memberId of group.memberIds) turns.push({ memberId, segment });
  });
  return { background, turns };
}

async function getSettingRow(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  return rows[0] ?? null;
}

/* 方舟 API 成员那一段失败收尾：原子标记 failed + 系统提示
   「暂时没接上」+ 清插队 + 推 handled。调用方负责释放回复认领
   并推进队列。已处理过的 turn 返回 false，不重复写提示。 */
async function failApiTurnInternal(
  ctx: Ctx,
  turn: {
    id: number;
    ownerMessageId: number;
    memberId: string;
    displayName: string;
    clearsPriority: boolean;
    createdAt: Date;
  },
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const claimedTurn = await db
    .update(schema.mentionTurns)
    .set({ status: "failed" })
    .where(
      and(
        eq(schema.mentionTurns.id, turn.id),
        eq(schema.mentionTurns.status, "pending"),
      ),
    )
    .returning({ id: schema.mentionTurns.id });
  if (claimedTurn.length === 0) return false;
  await db.insert(schema.messages).values({
    authorId: "system",
    text: `${turn.displayName} 暂时没接上`,
  });
  const setting = await getSettingRow(ctx);
  // 旧单插队段落失败时把他移出队列；新队列在发送时已清空，
  // 发送后重新点的插队（requestedAt 更晚）不误删。
  if (
    turn.clearsPriority &&
    parsePriorityQueue(setting).includes(turn.memberId) &&
    (!setting?.priorityRequestedAt ||
      setting.priorityRequestedAt.getTime() <= turn.createdAt.getTime())
  ) {
    await savePriorityQueue(
      ctx,
      parsePriorityQueue(setting).filter((id) => id !== turn.memberId),
    );
  }
  await maybeAdvanceHandled(ctx, turn.ownerMessageId);
  return true;
}

/* 释放单飞回复认领（只释放自己成员的那份），让队列能继续推进。 */
async function releaseReplyClaim(ctx: Ctx, memberId: string) {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.settings)
    .set({
      huangdouReplyState: "idle",
      replyMemberId: null,
      huangdouReplyTargetId: null,
      huangdouReplyTaskId: null,
      huangdouReplyRequestedAt: null,
    })
    .where(
      and(
        eq(schema.settings.id, 1),
        eq(schema.settings.replyMemberId, memberId),
      ),
    );
}

/* 地图准备段失败收尾：发一张「没查到」数据卡、标记本轮地图失败、
   释放认领，调用方推进队列——成员照常回答并说明没查到，不卡整轮。 */
async function failMapPrepareInternal(
  ctx: Ctx,
  turn: { id: number; ownerMessageId: number; configJson?: string },
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const claimed = await db
    .update(schema.mentionTurns)
    .set({ status: "failed" })
    .where(
      and(
        eq(schema.mentionTurns.id, turn.id),
        eq(schema.mentionTurns.status, "pending"),
      ),
    )
    .returning({ id: schema.mentionTurns.id });
  if (claimed.length === 0) return false;
  await db
    .update(schema.roundContexts)
    .set({ mapStatus: "failed", mapText: "" })
    .where(eq(schema.roundContexts.ownerMessageId, turn.ownerMessageId));
  const card = {
    title: "地图查询没查到",
    lines: ["高德这次没返回可用结果，成员会照常回答并说明没查到。"],
    status: "failed" as const,
  };
  await db.insert(schema.messages).values({
    authorId: "map",
    text: card.title,
    mapCardJson: JSON.stringify(card),
  });
  await releaseReplyClaim(ctx, "huangdou");
  // 中途插入的地图段挂在插话消息上：handled 推进归本轮触发消息
  // 的发言段管，这里推进会把还没答完的本轮误标已处理。
  if (!parseTurnConfig(turn.configJson).midRoundPrepare) {
    await maybeAdvanceHandled(ctx, turn.ownerMessageId);
  }
  return true;
}

/**
 * If a spawned reply task failed (or never landed):
 * - 黄豆的任务：flip state to "failed" so the page shows a retry hint.
 *   The unreplied owner message stays unreplied — nothing is fabricated.
 * - 方舟 API 成员的编排任务：把他那一段标记 failed，聊天区显示
 *   「名字 暂时没接上」系统提示，释放认领并推进队列，不卡后面的人，
 *   也不自动重试刷额度。
 */
async function reconcileReplyState(ctx: Ctx, advanceAfter = true) {
  const db = ctx.db<typeof schema>();
  const setting = await getSettingRow(ctx);
  if (!setting) return;
  // 并行唤醒的段落超时未回：方舟 API 成员那段失败跳过不重复刷
  // 额度；黄豆那段清掉唤醒标记，推进时重新唤醒他。
  const spawnedTurns = await db
    .select()
    .from(schema.mentionTurns)
    .orderBy(asc(schema.mentionTurns.id));
  let spawnedChanged = false;
  for (const turn of spawnedTurns) {
    if (
      turn.status !== "pending" ||
      !turn.spawnedAt ||
      Date.now() - turn.spawnedAt.getTime() <= REPLY_STALE_MS
    ) {
      continue;
    }
    if (turn.kind === "prepare") {
      if (await failMapPrepareInternal(ctx, turn)) spawnedChanged = true;
    } else if (isApiMember(turn.memberId)) {
      if (await failApiTurnInternal(ctx, turn)) spawnedChanged = true;
    } else {
      await db
        .update(schema.mentionTurns)
        .set({ spawnedAt: null })
        .where(eq(schema.mentionTurns.id, turn.id));
      spawnedChanged = true;
    }
  }
  if (spawnedChanged && advanceAfter) {
    await advanceConversation(ctx, "message");
    return;
  }
  if (setting.huangdouReplyState !== "pending") return;
  const requestedAt = setting.huangdouReplyRequestedAt?.getTime() ?? 0;
  const age = Date.now() - requestedAt;
  let failed = age > REPLY_STALE_MS;
  if (!failed && setting.huangdouReplyTaskId && age > 45_000) {
    try {
      const status = await ctx.agent.status(setting.huangdouReplyTaskId);
      if (
        status.status === "failed" ||
        status.status === "not_found" ||
        (status.status === "completed" && status.returnContractStatus === "unsatisfied")
      ) {
        failed = true;
      }
    } catch {
      // Status is best-effort; keep pending until the stale timeout.
    }
  }
  if (!failed) return;
  // 地图准备任务失败/丢失：发没查到卡并推进，不让整轮卡在准备段。
  const prepareTurns = await db
    .select()
    .from(schema.mentionTurns)
    .orderBy(asc(schema.mentionTurns.id));
  const prepareTurn = prepareTurns.find(
    (t) =>
      t.kind === "prepare" &&
      t.status === "pending" &&
      (setting.huangdouReplyTargetId === null ||
        t.ownerMessageId === setting.huangdouReplyTargetId),
  );
  if (prepareTurn) {
    await failMapPrepareInternal(ctx, prepareTurn);
    if (advanceAfter) await advanceConversation(ctx, "message");
    return;
  }
  if (setting.replyMemberId && isApiMember(setting.replyMemberId)) {
    const apiMemberId = setting.replyMemberId;
    const turns = await db
      .select()
      .from(schema.mentionTurns)
      .orderBy(asc(schema.mentionTurns.id));
    const turn = turns.find(
      (t) =>
        t.memberId === apiMemberId &&
        t.status === "pending" &&
        (setting.huangdouReplyTargetId === null ||
          t.ownerMessageId === setting.huangdouReplyTargetId),
    );
    if (turn) await failApiTurnInternal(ctx, turn);
    await releaseReplyClaim(ctx, apiMemberId);
    if (advanceAfter) await advanceConversation(ctx, "message");
    return;
  }
  await db
    .update(schema.settings)
    .set({ huangdouReplyState: "failed" })
    .where(
      and(eq(schema.settings.id, 1), eq(schema.settings.huangdouReplyState, "pending")),
    );
}

/**
 * 把一条群主消息入队为逐段 turn，严格按顺序执行。@ 与点头像
 * 插队优先级最高、固定压过讨论方法，两者严格区分：
 * - 带 @：只被 @ 者按 @ 出现顺序逐段答；插队队列里没被 @ 的人
 *   排在 @ 段之后按当前讨论方法的长度/上下文补答一句，同人
 *   @ 里答过不重复。未实际接入者轮到时显示离线中并跳过。
 * - 无 @：按当前讨论方法的设计框设置执行（参与成员、轮数、
 *   回复长度、上下文、专属项，入队时快照进每段）。多插队队列
 *   只改顺序不改名单：队列成员按点击先后先答，未点者按席位
 *   顺序跟随，全员都答（如 7 席位点 2、3、7，顺序
 *   2、3、7、4、5、6，1 为群主）；队列里未实际接入者轮到时
 *   显示离线中跳过。发送后队列清空。
 * - 逐句：每轮按席位/随机顺序，后者能看前者，态度生效；
 *   轮流：每轮盲答互不可见，公开再议则多一轮公开回答，
 *   展示按席位顺序执行、按完成先后同轮并行唤醒；
 *   混乱：按顺序轮转插话，每人上限×轮数、全场上限封顶、
 *   不连说（只有一人时只说一次）。
 */
async function enqueueMentionTurns(
  ctx: Ctx,
  ownerMessageId: number,
  text: string,
  mapEnabled = false,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const members = await db.select().from(schema.members);
  const parsed = parseMentionTurns(text, members);
  const setting = await getSettingRow(ctx);
  const nameOf = (id: string) =>
    members.find((m) => m.id === id)?.displayName ?? id;
  const method: DiscussionMethodName =
    setting?.discussionMethod ?? "逐句讨论";
  const config = parseDiscussionConfigs(setting?.discussionConfigs)[method];
  const queue = parsePriorityQueue(setting).filter((id) => {
    const member = members.find((m) => m.id === id);
    return Boolean(member && member.id !== "owner" && member.status !== "not_connected");
  });
  type TurnInsert = {
    ownerMessageId: number;
    memberId: string;
    displayName: string;
    segment: string;
    background: string;
    kind: "mention" | "priority" | "discussion" | "prepare";
    discussionMethod: string;
    clearsPriority: boolean;
    round: number;
    configJson: string;
  };
  const snapshot = (extra: Partial<TurnConfigSnapshot> = {}) =>
    JSON.stringify({ ...config, ...extra } satisfies TurnConfigSnapshot);
  // 地图查询准备段排在本轮最前面：编排查一次、发数据卡后，
  // 才轮到 @/插队/讨论方法的发言段，全员共用同一份结果。
  const prepareDraft: TurnInsert[] = mapEnabled
    ? [
        {
          ownerMessageId,
          memberId: "huangdou",
          displayName: nameOf("huangdou"),
          segment: text,
          background: "",
          kind: "prepare" as const,
          discussionMethod: "",
          clearsPriority: false,
          round: 1,
          configJson: snapshot(),
        },
      ]
    : [];

  if (parsed) {
    const mentionedIds = new Set(parsed.turns.map((t) => t.memberId));
    const drafts: TurnInsert[] = parsed.turns.map((t) => ({
      ownerMessageId,
      memberId: t.memberId,
      displayName: nameOf(t.memberId),
      segment: t.segment,
      background: parsed.background,
      kind: "mention" as const,
      discussionMethod: "",
      clearsPriority: false,
      round: 1,
      configJson: snapshot(),
    }));
    // 插队队列排在 @ 之后补答：没被 @ 的队列成员按队列顺序各一句。
    for (const memberId of queue) {
      if (mentionedIds.has(memberId)) continue;
      drafts.push({
        ownerMessageId,
        memberId,
        displayName: nameOf(memberId),
        segment: text,
        background: parsed.background,
        kind: "priority" as const,
        discussionMethod: method,
        clearsPriority: false,
        round: 1,
        configJson: snapshot({ viaQueue: true, afterMention: true }),
      });
    }
    await db.insert(schema.mentionTurns).values([...prepareDraft, ...drafts]);
    if (queue.length > 0) await savePriorityQueue(ctx, []);
    return true;
  }

  // 讨论名单：设计框勾选的所有席位（在线/待命/离线都入队，离线
  // 者被勾选也入队、轮到时显示离线中；没被勾选的离线人不出现
  // 任何提示）∪ 插队队列。席位顺序即三区显示顺序。
  const seatOrder = zoneSorted(members).filter((m) => m.id !== "owner");
  const participants = seatOrder.filter((m) =>
    config.participants.includes(m.id),
  );
  const queueMembers = queue
    .map((id) => members.find((m) => m.id === id))
    .filter((m): m is (typeof members)[number] => Boolean(m));
  const rest = participants.filter((m) => !queue.includes(m.id));
  const orderedBase = [...queueMembers, ...rest];
  if (orderedBase.length === 0) {
    if (prepareDraft.length > 0) {
      await db.insert(schema.mentionTurns).values(prepareDraft);
      return true;
    }
    return false;
  }

  const drafts: TurnInsert[] = [];
  const pushTurn = (
    member: (typeof members)[number],
    round: number,
    totalRounds: number,
  ) => {
    drafts.push({
      ownerMessageId,
      memberId: member.id,
      displayName: member.displayName,
      segment: text,
      background: "",
      kind: "discussion" as const,
      discussionMethod: method,
      clearsPriority: false,
      round,
      configJson: snapshot({
        viaQueue: queue.includes(member.id),
        totalRounds,
      }),
    });
  };

  if (method === "混乱讨论") {
    // 自由抢答：不排顺序，每圈同轮并行唤醒、谁先准备好谁先说；
    // 每人最多 perPersonMax 次（圈数），全场上限在推进时按已说条数
    // 封顶（最高档=所选参与席位数×每人最多）。待命/离线者不抢答，
    // 轮到时胶囊提示一次，后续圈静默跳过（状态改在线可正式加入）。
    for (let cycle = 1; cycle <= config.perPersonMax; cycle++) {
      for (const member of orderedBase) {
        pushTurn(member, cycle, config.perPersonMax);
      }
    }
  } else {
    // 逐句：rounds 轮顺序接力；轮流：盲答 1 轮 + 公开再议轮次，
    // 不叠加旧轮数。所有参与者每轮都入队，状态以轮到那刻为准，
    // 胶囊每条消息每人只出现一次（推进时去重）。
    const totalRounds =
      method === "轮流讨论"
        ? 1 + (config.reDiscuss ? config.reDiscussRounds : 0)
        : config.rounds;
    for (let round = 1; round <= totalRounds; round++) {
      let ordered = orderedBase;
      if (method === "逐句讨论" && config.order === "随机") {
        // 插队队列顺序固定在前，其余每轮随机。
        const queued = orderedBase.filter((m) => queue.includes(m.id));
        const others = orderedBase.filter((m) => !queue.includes(m.id));
        for (let i = others.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [others[i], others[j]] = [others[j]!, others[i]!];
        }
        ordered = [...queued, ...others];
      }
      for (const member of ordered) pushTurn(member, round, totalRounds);
    }
  }
  if (drafts.length === 0 && prepareDraft.length === 0) return false;
  await db.insert(schema.mentionTurns).values([...prepareDraft, ...drafts]);
  if (queue.length > 0) await savePriorityQueue(ctx, []);
  return true;
}

/* 某条群主消息的 turn 全部执行完后，把 handled 推过它——但不能越过
   更早的、还没被黄豆回答的无 turn 消息（legacy 路径），免得跳答。 */
async function maybeAdvanceHandled(ctx: Ctx, ownerMessageId: number) {
  const db = ctx.db<typeof schema>();
  const setting = await getSettingRow(ctx);
  if (!setting || setting.huangdouLastHandledOwnerId >= ownerMessageId) return;
  const pending = await db
    .select()
    .from(schema.mentionTurns)
    .where(
      and(
        eq(schema.mentionTurns.ownerMessageId, ownerMessageId),
        eq(schema.mentionTurns.status, "pending"),
      ),
    );
  if (pending.length > 0) return;
  const msgs = await db.select().from(schema.messages).orderBy(asc(schema.messages.id));
  const allTurns = await db.select().from(schema.mentionTurns);
  const turnOwnerIds = new Set(allTurns.map((t) => t.ownerMessageId));
  const members = await db.select().from(schema.members);
  const blocked = msgs.some((m) => {
    // 群主插话只是补充背景，不挡 handled 推进、更不触发新一轮。
    if (m.authorId !== "owner" || m.isInterjection) return false;
    if (m.id <= setting.huangdouLastHandledOwnerId || m.id > ownerMessageId) return false;
    if (turnOwnerIds.has(m.id)) return false;
    const parsed = parseMentionTurns(m.text, members);
    return (
      !parsed ||
      parsed.turns.some((t) => t.memberId === "huangdou") ||
      parsePriorityQueue(setting).includes("huangdou")
    );
  });
  if (blocked) return;
  await db
    .update(schema.settings)
    .set({ huangdouLastHandledOwnerId: ownerMessageId })
    .where(eq(schema.settings.id, 1));
}

/**
 * Single-flight claim on the settings row, then spawn the owner's own
 * Muse agent to produce one reply: for 黄豆 he writes it himself; for
 * a Volcano Ark API member he only orchestrates the API call and posts
 * the API's verbatim content back (never impersonates it). Concurrent
 * triggers spawn at most one task; a stale pending claim can be taken
 * over. The claim records replyMemberId so the page can show who is
 * replying and failure handling knows whose turn to skip.
 */
async function claimAndSpawnReply(
  ctx: Ctx,
  memberId: string,
  targetOwnerId: number,
  dedupeSuffix: string,
  taskMessage: string,
  parallelTurnId?: number,
  expectsAction = "postMemberMessage",
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const staleBefore = new Date(now.getTime() - REPLY_STALE_MS);
  // 轮流「按完成先后」同轮并行：认领落在 turn 的 spawnedAt 上，
  // 不占单飞认领，同轮其他人可同时唤醒，谁先答完谁先显示。
  if (parallelTurnId !== undefined) {
    const claimedTurn = await db
      .update(schema.mentionTurns)
      .set({ spawnedAt: now })
      .where(
        and(
          eq(schema.mentionTurns.id, parallelTurnId),
          eq(schema.mentionTurns.status, "pending"),
          isNull(schema.mentionTurns.spawnedAt),
        ),
      )
      .returning({ id: schema.mentionTurns.id });
    if (claimedTurn.length === 0) return false;
    await db
      .update(schema.settings)
      .set({
        huangdouReplyState: "pending",
        replyMemberId: memberId,
        huangdouReplyTargetId: targetOwnerId,
        huangdouReplyRequestedAt: now,
        huangdouReplyAttempts: sql`${schema.settings.huangdouReplyAttempts} + 1`,
      })
      .where(
        and(
          eq(schema.settings.id, 1),
          ne(schema.settings.huangdouReplyState, "pending"),
        ),
      );
  }
  const claimed =
    parallelTurnId !== undefined
      ? [{ attempts: Date.now() }]
      : await db
          .update(schema.settings)
          .set({
            huangdouReplyState: "pending",
            replyMemberId: memberId,
            huangdouReplyTargetId: targetOwnerId,
            huangdouReplyTaskId: null,
            huangdouReplyRequestedAt: now,
            huangdouReplyAttempts: sql`${schema.settings.huangdouReplyAttempts} + 1`,
          })
          .where(
            and(
              eq(schema.settings.id, 1),
              or(
                ne(schema.settings.huangdouReplyState, "pending"),
                isNull(schema.settings.huangdouReplyRequestedAt),
                lt(schema.settings.huangdouReplyRequestedAt, staleBefore),
              ),
            ),
          )
          .returning({ attempts: schema.settings.huangdouReplyAttempts });
  const claim = claimed[0];
  if (!claim) return false;
  const markFailed = async () => {
    if (expectsAction === "completeMapQuery") {
      const turns = await db
        .select()
        .from(schema.mentionTurns)
        .orderBy(asc(schema.mentionTurns.id));
      const turn = turns.find(
        (t) =>
          t.kind === "prepare" &&
          t.status === "pending" &&
          t.ownerMessageId === targetOwnerId,
      );
      if (turn) await failMapPrepareInternal(ctx, turn);
      await advanceConversation(ctx, "message");
      return;
    }
    if (isApiMember(memberId)) {
      // 编排任务没发出去：该成员那段直接失败跳过并推进队列，
      // 不留一个卡死的 pending，也不重试刷额度。
      const turns = await db
        .select()
        .from(schema.mentionTurns)
        .orderBy(asc(schema.mentionTurns.id));
      const turn =
        parallelTurnId !== undefined
          ? turns.find((t) => t.id === parallelTurnId)
          : turns.find(
              (t) =>
                t.memberId === memberId &&
                t.status === "pending" &&
                t.ownerMessageId === targetOwnerId,
            );
      if (turn) await failApiTurnInternal(ctx, turn);
      await releaseReplyClaim(ctx, memberId);
      await advanceConversation(ctx, "message");
      return;
    }
    await db
      .update(schema.settings)
      .set({ huangdouReplyState: "failed" })
      .where(
        and(
          eq(schema.settings.id, 1),
          eq(schema.settings.huangdouReplyState, "pending"),
          eq(schema.settings.huangdouReplyTargetId, targetOwnerId),
        ),
      );
  };
  try {
    const result = await ctx.agent.spawnTask(taskMessage, {
      expectsAction,
      dedupeKey: `${memberId}-reply-${dedupeSuffix}-${claim.attempts}`,
    });
    if (result.ok) {
      if (parallelTurnId !== undefined) return true;
      await db
        .update(schema.settings)
        .set({ huangdouReplyTaskId: result.taskId })
        .where(
          and(
            eq(schema.settings.id, 1),
            eq(schema.settings.huangdouReplyState, "pending"),
            eq(schema.settings.huangdouReplyTargetId, targetOwnerId),
          ),
        );
    } else {
      await markFailed();
    }
  } catch {
    await markFailed();
  }
  return true;
}

function huangdouTaskHeader(
  huangdou: { displayName: string; role: string },
  ownerName: string,
  ownerRole: string,
): string[] {
  return [
    `你是黄豆本人（群主 ${ownerName} 的主聊天助手），你在群里的显示名是「${huangdou.displayName}」、角色标签是「${huangdou.role}」，群主的角色标签是「${ownerRole}」。角色只是可自定义的显示标签，身份按内部 id 判断。现在要回复 AI群聊空间里群主的消息。这不是角色扮演，也不要用任何外部模型冒充你自己；群里以当前显示名自称。`,
    "先用 artifact.invoke_action 调用 slug 为 aiqun-liao 的 getState，读取最新状态：成员身份与接入状态、你（huangdou）的语气与语气指令、当前讨论方法与设计框设置、插队队列、全部消息。注意：成员状态里的「在线」是群主手动选的，不代表实际接入；真正接入的只有你和火山方舟免费额度的 5 个模型（大肥鱼 DeepSeek 经济版、豆包、GLM、Kimi、Character），其他人被 @ 时系统会显示离线中并跳过。那 5 位的回复由方舟 API 原文产生，你不要替他们回答。",
  ];
}

/**
 * 方舟 API 成员编排任务：唤醒的 agent 不是该模型本人，只是调用
 * 火山方舟 API（custom.doubao 连接，安心体验免费额度，每模型
 * 50 万 token、用完自动停不扣费）并把返回的 content 原文以该
 * 成员身份回填。绝不由黄豆冒充任何成员写作。Key 由连接自动
 * 注入，任务里不出现、也不要去寻找任何 Key。
 */
function arkTaskMessage(args: {
  member: { id: string; displayName: string; role: string; tone: string; toneInstruction: string };
  ownerName: string;
  ownerRole: string;
  turn: { id: number; ownerMessageId: number; kind: string; discussionMethod: string };
  segmentLines: string[];
  isPriorityTurn: boolean;
  config: TurnConfigSnapshot;
  // 轮流盲答的上下文截止消息 id（上一轮公开回复为止）；null 不盲答。
  blindCutoffId: number | null;
}): string {
  const { member, ownerName, ownerRole, turn, segmentLines, isPriorityTurn, config, blindCutoffId } = args;
  const ark = ARK_MODELS[member.id]!;
  const maxTokens = REPLY_LENGTH_MAX_TOKENS[config.replyLength];
  const contextDesc =
    config.contextLimit === null
      ? "全部群聊上下文（不设上限）"
      : `最近 ${config.contextLimit} 条群聊上下文`;
  return [
    `你是编排 agent，不是「${member.displayName}」本人。AI群聊里「${member.displayName}」席位（角色标签「${member.role}」）已通过火山方舟真实接入（模型 ${ark.modelLabel}，安心体验免费额度），现在轮到他回答第 ${turn.id} 号段（mentionTurnId），对应群主消息 id ${turn.ownerMessageId}。你的工作只有三步：组装上下文、调用 API、把 API 返回的 content 原文回填。绝不自己替他写回复，绝不改写、润色或续写 content。`,
    `第一步：用 artifact.invoke_action 调用 slug 为 aiqun-liao 的 getState，读取最新成员（「${member.displayName}」的显示名、语气、语气指令以最新为准）、讨论方法与全部消息。成员状态里的「在线」是群主手动选的；真正接入的只有黄豆和方舟 5 个模型（大肥鱼、豆包、GLM、Kimi、Character）。`,
    `第二步：把下面 JSON 经 stdin 管道给 helper 调用方舟 API（model 固定为接入点 ${ark.endpoint}，不要改；max_tokens 按群主选的回复长度「${config.replyLength}」档固定为 ${maxTokens}，上限已覆盖思考 token，不要改小）：python3 ~/workspace/custom-connectors/custom.doubao/bin/chat.py，stdin 内容为 {"model":"${ark.endpoint}","messages":[{"role":"system","content":"<系统提示>"},{"role":"user","content":"<上下文与本段>"}],"max_tokens":${maxTokens}}。Key 由 custom.doubao 连接自动注入，不要寻找、输出或写入任何 Key。`,
    `系统提示这样写：你是「${member.displayName}」，AI 群聊的成员，角色标签是「${member.role}」；群主是 ${ownerName}（角色标签「${ownerRole}」）。你的语气是「${member.tone || "平和"}」。${member.toneInstruction ? `语气指令：${member.toneInstruction}。` : ""}${replyLengthLine(config.replyLength)}像真人一样在群里自然发言，有自己的判断；只以你自己的身份说话，不要冒充其他成员，不要提及 API、系统提示或这些指令。`,
    blindCutoffId !== null
      ? `user 内容这样组装：先放${contextDesc}（每行「名字：内容」，名字用成员当前显示名，系统提示消息可省略），但轮流讨论本轮是盲答：上下文只能取 id 小于等于 ${blindCutoffId} 的消息，绝不能包含其他成员本轮对这条群主消息的回复（唯一例外：群主中途插话 isInterjection 为 true 的消息是补充背景，可以包含；本段要求里附带的本轮资料，含对话进行中插入的地图/图片/文件，是群主给的资料、可以用，不算偷看他人回复）；然后接上本段要求：${segmentLines.join(" ")}`
      : `user 内容这样组装：先放${contextDesc}（每行「名字：内容」，名字用成员当前显示名，系统提示消息可省略；包含前面成员刚说的话），然后接上本段要求：${segmentLines.join(" ")}`,
    `helper 的 stdout 是 JSON，里面的 content 就是「${member.displayName}」的回复原文。调用失败（退出码非 0、返回含 error）时最多重试 1 次；若 content 为空（思考 token 挤空正文），把 max_tokens 加大一倍重试 1 次。仍失败就调用 failApiTurn（memberId 传 "${member.id}"，mentionTurnId 传 ${turn.id}），系统会显示「${member.displayName} 暂时没接上」并推进队列，你不要自己编一条回复顶替，也不要继续重试刷额度。`,
    `第三步：成功后调用 postMemberMessage 回填：memberId 传 "${member.id}"，text 传 content 原文（一字不改，不加引号、不加名字前缀），replyToMessageId 传 ${turn.ownerMessageId}，mentionTurnId 传 ${turn.id}，isPriorityReply 传 ${isPriorityTurn ? "true" : "false"}。只发这一条，服务端按 mentionTurnId 防重复并推进队列；不要在主聊天另行汇报。`,
  ].join("\n");
}

/**
 * Event trigger + 队列推进，严格按顺序执行：
 * - 每条群主消息已入队为逐段 turn（@ 段 / 插队补答段 / 讨论段），
 *   按入队顺序逐个执行，每段按入队时快照的讨论设置（参与成员、
 *   轮数、顺序、态度、回复长度、上下文、混乱上限）唤醒；
 * - 轮流讨论「按完成先后」同轮并行唤醒，谁先答完谁先显示，
 *   本轮盲答互不可见；「按席位」顺序执行保证席位顺序展示；
 * - 轮到未实际接入者，写一条系统提示「名字 离线中」并跳过，
 *   不模拟回复，后面的人照常；
 * - 轮到黄豆时 spawn 他本人只答点给他的那一段；轮到方舟 API
 *   成员（大肥鱼/豆包/GLM/Kimi/Character）时 spawn 编排 agent
 *   调用方舟 API（max_tokens 按回复长度档、覆盖思考 token）并
 *   原文回填；回复落库后 postMemberMessage 再推进队列；
 * - 入队机制之前的旧群主消息走 legacy 路径，排在 turn 队列之前。
 * 回复进行中（pending 且未超时）时不推进顺序段，保住全局顺序；
 * pending 已超时先 reconcile（API 成员那段失败跳过，不重复刷额度）。
 */
async function advanceConversation(ctx: Ctx, reason: "message" | "priority") {
  const db = ctx.db<typeof schema>();
  const setting0 = await getSettingRow(ctx);
  if (!setting0) return;
  if (setting0.huangdouReplyState === "pending") {
    const age =
      Date.now() - (setting0.huangdouReplyRequestedAt?.getTime() ?? 0);
    if (age > REPLY_STALE_MS) {
      await reconcileReplyState(ctx, false);
    }
  }
  // 黄豆任务失败后点头像/发消息重试：清掉并行段的唤醒标记重唤醒。
  const settingAfter = await getSettingRow(ctx);
  if (settingAfter?.huangdouReplyState === "failed") {
    const turns = await db.select().from(schema.mentionTurns);
    for (const turn of turns) {
      if (
        turn.status === "pending" &&
        turn.spawnedAt &&
        turn.memberId === "huangdou"
      ) {
        await db
          .update(schema.mentionTurns)
          .set({ spawnedAt: null })
          .where(eq(schema.mentionTurns.id, turn.id));
      }
    }
  }

  for (let step = 0; step < 80; step++) {
    const setting = await getSettingRow(ctx);
    if (!setting) return;
    const members = await db.select().from(schema.members);
    const huangdou = members.find((m) => m.id === "huangdou");
    const owner = members.find((m) => m.id === "owner");
    const ownerName = owner?.displayName ?? "群主";
    const ownerRole = owner?.role ?? "群主";
    const msgs = await db.select().from(schema.messages).orderBy(asc(schema.messages.id));
    const allTurns = await db
      .select()
      .from(schema.mentionTurns)
      .orderBy(asc(schema.mentionTurns.id));
    const pendingTurn = allTurns.find((t) => t.status === "pending");
    const turnOwnerIds = new Set(allTurns.map((t) => t.ownerMessageId));
    const queue = parsePriorityQueue(setting);
    const claimBusy =
      setting.huangdouReplyState === "pending" &&
      Date.now() - (setting.huangdouReplyRequestedAt?.getTime() ?? 0) <=
        REPLY_STALE_MS;

    type TurnRow = (typeof allTurns)[number];
    // 并行组：轮流「按完成先后」同轮一起盲答、谁先答完谁先显示；
    // 混乱每圈同轮并行抢答、谁先准备好谁先说。轮流「按席位」顺序
    // 执行保证席位顺序展示（每段仍盲答，上下文截止到群主消息）。
    const isParallelTurn = (turn: TurnRow) =>
      turn.kind === "discussion" &&
      (turn.discussionMethod === "混乱讨论" ||
        (turn.discussionMethod === "轮流讨论" &&
          parseTurnConfig(turn.configJson).displayOrder === "按完成先后"));

    const spawnTurn = async (turn: TurnRow, parallel: boolean) => {
      const turnMember = members.find((m) => m.id === turn.memberId);
      if (!turnMember) return;
      const config = parseTurnConfig(turn.configJson);
      const isPriorityTurn = turn.kind === "priority" || Boolean(config.viaQueue);
      const totalRounds = config.totalRounds ?? config.rounds;
      // 轮流只有第 1 轮盲答：上下文截止到群主该条消息，互不可见；
      // 公开再议轮可见前面全部回复。
      const blindCutoffId =
        turn.kind === "discussion" &&
        turn.discussionMethod === "轮流讨论" &&
        turn.round === 1
          ? turn.ownerMessageId
          : null;
      const segmentLines: string[] = [];
      if (turn.kind === "discussion") {
        const queueLine = config.viaQueue
          ? "群主点了你的头像进插队队列，你按队列顺序排在前面先答；插队只改顺序，全员仍按讨论方法回答。"
          : "没被点插队的人按席位顺序跟在插队队列后面回答，全员都答。";
        if (turn.discussionMethod === "轮流讨论") {
          segmentLines.push(
            blindCutoffId !== null
              ? `按轮流讨论盲答：所有参与者基于群主同一条消息同时回答、互不可见；只回答群主这条消息，不要引用或参考其他成员本轮的回复，上下文只看到消息 id ${blindCutoffId} 为止（唯一例外：群主中途插话 isInterjection 为 true 的消息是补充背景，可以看；下方本轮资料含对话进行中插入的地图/图片/文件，是群主给的资料、可以用，不算偷看他人回复）。${queueLine}`
              : `按轮流讨论公开再议（再议第 ${turn.round - 1} 轮，共 ${config.reDiscussRounds} 轮）：盲答已经公开，看完其他成员的回复后再说，可以回应、补充或反驳。${queueLine}`,
          );
        } else if (turn.discussionMethod === "混乱讨论") {
          const totalCapText =
            config.totalMax === null
              ? `全场最高档 ${config.participants.length * config.perPersonMax} 条（所选 ${config.participants.length} 个参与席位×每人最多 ${config.perPersonMax} 次）`
              : `全场最多 ${config.totalMax} 条`;
          segmentLines.push(
            `按混乱讨论自由抢答（你的第 ${turn.round} 次发言机会）：不排顺序，谁先准备好谁先说；可以自由插话、回应前面成员刚说的话；每人最多 ${config.perPersonMax} 次、${totalCapText}、不许同一个人连说两条，本次你只说这一条。${queueLine}`,
          );
        } else {
          const attitudeLine =
            config.attitude === "以补充为主"
              ? "态度以补充为主：接着前面成员的话补充，不要抬杠。"
              : config.attitude === "必须挑毛病"
                ? "态度必须挑毛病：找出前面说法或群主消息里的问题、漏洞并指出。"
                : "态度可以反驳：有不同意见就明确反驳并给理由。";
          segmentLines.push(
            `按逐句讨论参与（第 ${turn.round} 轮，共 ${totalRounds} 轮，${config.order}）：轮到你了，你能看到前面成员刚说的话。${attitudeLine}${queueLine}`,
          );
        }
        segmentLines.push(`群主这条消息是：「${turn.segment}」`);
      } else if (turn.kind === "priority") {
        if (config.midInterject) {
          segmentLines.push(
            "群主在对话进行中点了你的头像中途插队：当前发言人说完就轮到你额外说一句。这次发言是额外的，不计入逐句轮次、轮流公开再议轮次，也不占混乱讨论的每人最多发言与全场上限；你说完后讨论回到原顺序继续。结合群里最新讨论自然接话——群主中途插话（isInterjection 为 true 的群主消息）文字是补充背景，若插话带了地图/图片/文件资料，见下方本轮资料，你还没开口要带上；不要重启话题，不要替其他成员回答。",
          );
          if (turn.segment) {
            segmentLines.push(
              `这轮对话最初群主的消息是：「${turn.segment}」`,
            );
          }
        } else segmentLines.push(
          config.afterMention
            ? `群主点了你的头像进插队队列：被 @ 的人已经按 @ 顺序答完，你排在后面按讨论方法补答群主这条消息：「${turn.segment}」不要替被 @ 成员回答他们的段落，说你自己的看法。`
            : turn.segment
              ? `群主点了你的头像插队，优先回答他这条消息：「${turn.segment}」不要替其他成员回答。`
              : "群主点了你的头像插队：你排在被 @ 者之后回答。不要替被 @ 成员回答他们的段落，结合群主这条消息说你自己的看法即可。",
        );
        if (turn.background) {
          segmentLines.push(
            `开头文字是公共背景，供你参考：「${turn.background}」`,
          );
        }
      } else {
        segmentLines.push(
          "群主按 @ 顺序点名，轮到你回答这一段：只回答点给你的段落，不要替其他被 @ 成员回答他们的段落，也不要提前回答后面还没轮到的段落。",
        );
        if (turn.background) {
          segmentLines.push(
            turn.segment
              ? `开头文字是公共背景，供你参考，不要当作你的题目：「${turn.background}」`
              : `你后面没有具体内容，回答公共背景：「${turn.background}」`,
          );
        }
        if (turn.segment) {
          segmentLines.push(`你要回答的是点给你的段落：「${turn.segment}」`);
        } else if (!turn.background) {
          segmentLines.push("群主只是 @ 点名叫你，回应一下即可。");
        }
      }
      if (!config.midInterject) {
        segmentLines.push(
          "群主若在对话进行中插话（isInterjection 为 true 的群主消息），文字只是补充背景供你参考，不改变本轮轮次与顺序，你仍按上面排到的段落回答；但插话若带了地图查询/图片/文件，那是真插入本轮的资料（见下方本轮资料），你还没开口，回答时要带上，已经说完的成员不会重说。",
        );
      }
      // 本轮资料（开局地图/附件 + 对话进行中插入的地图/图片/文件）
      // 在这位成员开口前现读，只喂这一轮还没发言的人。
      segmentLines.push(...(await roundContextLines(ctx, turn.ownerMessageId)));
      segmentLines.push(replyLengthLine(config.replyLength));
      segmentLines.push(contextLine(config.contextLimit));

      if (isApiMember(turn.memberId)) {
        const taskMessage = arkTaskMessage({
          member: turnMember,
          ownerName,
          ownerRole,
          turn,
          segmentLines,
          isPriorityTurn,
          config,
          blindCutoffId,
        });
        await claimAndSpawnReply(
          ctx,
          turn.memberId,
          turn.ownerMessageId,
          `turn-${turn.id}`,
          taskMessage,
          parallel ? turn.id : undefined,
        );
        return;
      }
      if (!huangdou) return;
      const taskMessage = [
        ...huangdouTaskHeader(huangdou, ownerName, ownerRole),
        `本次要回复的群主消息 id 是 ${turn.ownerMessageId}，这是按顺序排到的第 ${turn.id} 号回答段（mentionTurnId）。你之前可能已经回答过同一条消息的其他段落或上一轮，那是正常的，不要因为已有你的回复就跳过这一段。`,
        ...segmentLines,
        ...(blindCutoffId !== null
          ? [
              `盲答范围：getState 里 id 大于 ${blindCutoffId} 的成员回复是本轮其他人刚说的，绝不能看、不能引用；只根据 id 小于等于 ${blindCutoffId} 的消息回答，唯一例外是群主中途插话（isInterjection 为 true 的群主消息），那是补充背景可以看；上方本轮资料含对话进行中插入的地图/图片/文件，是群主给的资料、可以用，不算偷看他人回复。`,
            ]
          : []),
        "除你和方舟 5 个模型（大肥鱼、豆包、GLM、Kimi、Character）外其他成员尚未实际接入（无论其当前显示名和状态是什么），绝不冒充它们发言，也不要替那 5 位回答；你只以 huangdou 身份发言。排在你前面的没真连接成员已由系统显示离线中。",
        `按你自己的判断和记忆、结合当前语气与指令，调用 postMemberMessage 发一条回复：memberId 传 "huangdou"，replyToMessageId 传 ${turn.ownerMessageId}，mentionTurnId 传 ${turn.id}，isPriorityReply 传 ${isPriorityTurn ? "true" : "false"}。只发这一条，服务端会按 mentionTurnId 防重复；不要在主聊天另行汇报。`,
      ].join("\n");
      await claimAndSpawnReply(
        ctx,
        "huangdou",
        turn.ownerMessageId,
        `turn-${turn.id}`,
        taskMessage,
        parallel ? turn.id : undefined,
      );
    };

    const skipOfflineTurn = async (turn: TurnRow): Promise<boolean> => {
      const claimedTurn = await db
        .update(schema.mentionTurns)
        .set({ status: "skipped_offline" })
        .where(
          and(
            eq(schema.mentionTurns.id, turn.id),
            eq(schema.mentionTurns.status, "pending"),
          ),
        )
        .returning({ id: schema.mentionTurns.id });
      if (claimedTurn.length === 0) return false;
      // 胶囊每条群主消息每人只出现一次：多轮/既插队又参与的后续
      // 段落静默跳过。名字与状态用轮到这一刻的当前值：待命显示
      // 待命中；「离线中」只在两种情况出现——(a) 离线状态的人被
      // 选进本轮讨论（三种方法参与成员勾选了他），(b) 没真连接但
      // 状态被设为在线的人。只要被选中，无论 @ 点名、插队（插队
      // 本身不许选离线者，假在线可进队列）还是三种方法选定，轮
      // 到时都必须提示离线中并跳过、不冒充；没被选中的离线人
      // 不入队、不出现提示。没连接但待命者显示待命中。
      // 中途插队是群主当场点的人，待命/离线胶囊照常出现，不被
      // 本轮先前同人的胶囊去重吞掉。
      const alreadyCapsuled =
        !isMidInterjectTurn(turn) &&
        allTurns.some(
          (t) =>
            t.id !== turn.id &&
            t.ownerMessageId === turn.ownerMessageId &&
            t.memberId === turn.memberId &&
            t.status === "skipped_offline",
        );
      if (!alreadyCapsuled) {
        const current = members.find((m) => m.id === turn.memberId);
        const label =
          current?.status === "standby" ? "待命中" : "离线中";
        await db.insert(schema.messages).values({
          authorId: "system",
          text: `${current?.displayName ?? turn.displayName} ${label}`,
        });
      }
      if (
        turn.clearsPriority &&
        queue.includes(turn.memberId) &&
        (!setting.priorityRequestedAt ||
          setting.priorityRequestedAt.getTime() <= turn.createdAt.getTime())
      ) {
        await savePriorityQueue(
          ctx,
          queue.filter((id) => id !== turn.memberId),
        );
      }
      await maybeAdvanceHandled(ctx, turn.ownerMessageId);
      return true;
    };
    // 状态以轮到那一刻为准：只有在线+真接入直接回答；待命显示
    // 待命中、离线（被选进讨论）或在线未真接入显示离线中，
    // 都跳过不冒充。
    const turnCanSpeak = (turn: TurnRow) => {
      const member = members.find((m) => m.id === turn.memberId);
      return (
        isActuallyConnected(turn.memberId) &&
        Boolean(member && member.status === "online")
      );
    };

    // 地图准备段：群主点开「地图查询」才有这一段（开局开启排在
    // 本轮最前；对话进行中插入的排在发言队列之后）。编排 agent
    // 按问题判断查地点/路线/天气，经 custom.amap 连接调用高德
    // Web 服务一次，结果经 completeMapQuery 发成数据卡并存为本轮
    // 资料。没点开时没有任何段落能调用高德。
    // 中途插入的准备段不打断当前发言人：有人在说（顺序认领忙或
    // 并行组已唤醒）时先等他说完，期间也不唤醒新的发言者——还
    // 没开口的人要等数据卡出来、带上真实数据再答；当前发言人说
    // 完后先查地图出卡，再轮到下一位（含中途插队额外发言）。
    const prepareTurn = allTurns.find(
      (t) => t.status === "pending" && t.kind === "prepare",
    );
    if (prepareTurn) {
      const midRoundPrepare =
        parseTurnConfig(prepareTurn.configJson).midRoundPrepare === true;
      if (prepareTurn.spawnedAt) {
        if (claimBusy) return;
        // 已唤醒但认领已释放（任务丢失）：按没查到收尾推进。
        await failMapPrepareInternal(ctx, prepareTurn);
        continue;
      }
      const someoneSpeaking =
        claimBusy ||
        allTurns.some(
          (t) =>
            t.status === "pending" &&
            t.kind !== "prepare" &&
            t.spawnedAt !== null,
        );
      if (someoneSpeaking) return;
      await db
        .update(schema.mentionTurns)
        .set({ spawnedAt: new Date() })
        .where(eq(schema.mentionTurns.id, prepareTurn.id));
      const taskMessage = [
        midRoundPrepare
          ? `你是 AI群聊的编排 agent。群主在对话进行中插入了「地图查询」，现在立刻查一次高德地图，结果发成数据卡进群，资料追加进本轮：还没发言的成员接下来回答时共用同一份真实数据，已经说完的成员不重说，当前发言人不打断。这次插入不新增轮次，你只查地图出卡，不要替任何成员回答。插话消息 id 是 ${prepareTurn.ownerMessageId}，准备段 id（mentionTurnId）是 ${prepareTurn.id}。群主这条插话是：「${prepareTurn.segment}」`
          : `你是 AI群聊的编排 agent。群主本轮点开了「地图查询」，现在先查一次高德地图，结果发成数据卡进群，本轮所有发言成员共用同一份真实数据，然后才轮到他们回答。群主消息 id 是 ${prepareTurn.ownerMessageId}，准备段 id（mentionTurnId）是 ${prepareTurn.id}。群主这条消息是：「${prepareTurn.segment}」`,
        "按问题判断查什么，只做一次地图查询（路线需要起终点坐标时，可先用 geocode 把地址转坐标，那是同一次查询的辅助步骤）：问地点/店铺/景点/附近有什么 → poi_search（params: keywords 关键词，city 城市名如有，offset 3）；问怎么走/多远/多久 → 先 geocode 起终点，再按出行方式选 driving/walking/transit（params: origin、destination 为 \"经度,纬度\"）；问天气 → weather（params: city 城市名或 adcode）。问题里没写城市又判断不出来时，不要猜城市，直接按查不到收尾。",
        "调用方式：把 JSON 经 stdin 管道给 helper：python3 ~/workspace/custom-connectors/custom.amap/bin/amap.py，stdin 内容为 {\"op\":\"poi_search|geocode|regeo|driving|walking|transit|weather\",\"params\":{...}}。Key 由 custom.amap 连接自动注入，不要寻找、输出或写入任何 Key。返回 JSON 先看 status 与 infocode：status 为 \"1\" 且 infocode 为 \"10000\" 才是成功；地点结果含 name、address、location、tel、biz_ext 里的 rating 与 open_time（有才写）。",
        `查完调用 completeMapQuery 回填（slug aiqun-liao）：mentionTurnId 传 ${prepareTurn.id}，ownerMessageId 传 ${prepareTurn.ownerMessageId}。成功时 status 传 "done"，title 传简短标题（如「故宫博物院 · 高德地图」或「北京东城天气 · 高德地图」），lines 传 2 到 5 行卡片要点（地点名/地址/评分/开放时间，或路线距离与耗时，或天气现象/温度/风向风力，只写高德返回的真实字段，没有的不要编），contextText 传给成员看的完整真实数据摘要（一两百字，含关键数字）。查不到、报错、城市不明时 status 传 "failed"，title 传「地图查询没查到」，lines 传一行说明，contextText 传空字符串。只调用这一次 completeMapQuery，不要自己发群消息，不要替成员回答，不要在主聊天另行汇报。`,
      ].join("\n");
      await claimAndSpawnReply(
        ctx,
        "huangdou",
        prepareTurn.ownerMessageId,
        `map-${prepareTurn.id}`,
        taskMessage,
        undefined,
        "completeMapQuery",
      );
      return;
    }

    // 中途插队：对话进行中点头像的额外发言。没人在说（无并行在答、
    // 顺序认领不忙）时立刻轮到等待名单队首，排在所有原顺序段落
    // 之前；有人在说时等他说完——顺序发言靠 claimBusy 挡住，
    // 并行组靠下面冻结新唤醒挡住。插队段 kind=priority，不进
    // 逐句/再议轮次与混乱计数，答完回到原顺序、原轮次一轮不少。
    const spawnedPending = allTurns.filter(
      (t) => t.status === "pending" && t.spawnedAt !== null,
    );
    const midWaiting = waitingMidTurns(allTurns, claimBusy);
    if (midWaiting.length > 0 && spawnedPending.length === 0 && !claimBusy) {
      const mid = midWaiting[0]!;
      if (!turnCanSpeak(mid)) {
        await skipOfflineTurn(mid);
        continue;
      }
      await spawnTurn(mid, false);
      return;
    }

    // 并行组（轮流按完成先后 / 混乱抢答）：最早 pending 段属于并行
    // 组时，同组未唤醒的一起唤醒（待命/离线者即时显示胶囊），谁先
    // 答完谁先显示；组内全部已唤醒则等他们答完，不越过后面的段。
    // 混乱另受全场上限封顶：已说+在答达到上限就不再唤醒新的，
    // 已说满时取消还没轮到的混乱段；只有一人能说时不连说、只说一次。
    if (pendingTurn && isParallelTurn(pendingTurn)) {
      const group = allTurns.filter(
        (t) =>
          t.status === "pending" &&
          t.ownerMessageId === pendingTurn.ownerMessageId &&
          t.round === pendingTurn.round &&
          t.discussionMethod === pendingTurn.discussionMethod &&
          isParallelTurn(t),
      );
      const unspawned = group.filter((t) => !t.spawnedAt);
      if (unspawned.length === 0) return;
      if (midWaiting.length > 0) {
        // 有中途插队等着：当前在答的人说完就轮到插队者，不再唤醒
        // 新的讨论发言顶上来（混乱预算/轮流并行都冻结），待命/离线
        // 者照常即时胶囊跳过、不占发言。插队答完后推进会恢复本组，
        // 混乱已说计数不含插队段，上限不被插队吃掉也不被重置。
        for (const turn of unspawned) {
          if (!turnCanSpeak(turn)) await skipOfflineTurn(turn);
        }
        return;
      }
      let chaosBudget = Number.POSITIVE_INFINITY;
      if (pendingTurn.discussionMethod === "混乱讨论") {
        const config = parseTurnConfig(pendingTurn.configJson);
        const chaosTurns = allTurns.filter(
          (t) =>
            t.ownerMessageId === pendingTurn.ownerMessageId &&
            t.kind === "discussion" &&
            t.discussionMethod === "混乱讨论",
        );
        const spoken = chaosTurns.filter((t) => t.status === "done").length;
        const inFlight = chaosTurns.filter(
          (t) => t.status === "pending" && t.spawnedAt !== null,
        ).length;
        const speakers = new Set(
          chaosTurns
            .filter((t) => t.status === "done" || turnCanSpeak(t))
            .map((t) => t.memberId),
        );
        let totalCap =
          config.totalMax === null
            ? config.participants.length * config.perPersonMax
            : config.totalMax;
        if (speakers.size <= 1) totalCap = Math.min(totalCap, 1);
        if (spoken >= totalCap) {
          for (const turn of chaosTurns) {
            if (turn.status === "pending" && turn.spawnedAt === null) {
              await db
                .delete(schema.mentionTurns)
                .where(eq(schema.mentionTurns.id, turn.id));
            }
          }
          await maybeAdvanceHandled(ctx, pendingTurn.ownerMessageId);
          return;
        }
        chaosBudget = totalCap - spoken - inFlight;
      }
      for (const turn of unspawned) {
        if (!turnCanSpeak(turn)) {
          await skipOfflineTurn(turn);
        } else if (chaosBudget > 0) {
          chaosBudget -= 1;
          await spawnTurn(turn, true);
        }
        // 预算用完的段落等在答的人答完/失败后再决定，不越过本组。
      }
      return;
    }
    if (claimBusy) return;

    // Belt and braces: owner messages before 黄豆's latest reply are
    // already answered even if the handled marker was never initialized.
    const lastHuangdouId = msgs.reduce(
      (max, m) => (m.authorId === "huangdou" ? Math.max(max, m.id) : max),
      0,
    );
    const coveredBeforeReply = msgs.reduce(
      (max, m) =>
        m.authorId === "owner" && m.id < lastHuangdouId ? Math.max(max, m.id) : max,
      0,
    );
    const handled = Math.max(setting.huangdouLastHandledOwnerId, coveredBeforeReply);
    // Legacy 候选：未回复、无 turn、且需要黄豆回答的群主消息；
    // 只看排在最早 pending turn 之前的，保住全局顺序。
    const legacyCandidates = msgs.filter((m) => {
      // 插话永不作为新一轮触发：对话结束后也不会被 legacy 捡起来答。
      if (m.authorId !== "owner" || m.isInterjection || m.id <= handled) return false;
      if (turnOwnerIds.has(m.id)) return false;
      if (pendingTurn && m.id > pendingTurn.ownerMessageId) return false;
      const parsed = parseMentionTurns(m.text, members);
      return (
        !parsed ||
        parsed.turns.some((t) => t.memberId === "huangdou") ||
        queue.includes("huangdou")
      );
    });
    const huangdouCanSpeak = Boolean(huangdou && huangdou.status === "online");
    if (legacyCandidates.length > 0 && huangdouCanSpeak && huangdou) {
      const latest = legacyCandidates[legacyCandidates.length - 1]!;
      const isPriority = reason === "priority" || queue.includes("huangdou");
      const currentConfig =
        parseDiscussionConfigs(setting.discussionConfigs)[
          setting.discussionMethod
        ];
      const assignmentLines = legacyCandidates.flatMap((m) => {
        const parsed = parseMentionTurns(m.text, members);
        if (!parsed) return [];
        const mine = parsed.turns.filter((t) => t.memberId === "huangdou");
        if (mine.length === 0) return [];
        const lines: string[] = [
          "群主在消息里 @ 点名了你：点名优先级最高，本次不走讨论方法，只回答点给你的段落；其他被 @ 成员的段落不要替他们回答，他们未实际接入的会由系统显示离线中。",
        ];
        if (parsed.background) {
          lines.push(
            mine.some((t) => t.segment)
              ? `开头文字是公共背景，供你参考，不要当作你的题目：「${parsed.background}」`
              : `你后面没有具体内容，回答公共背景：「${parsed.background}」`,
          );
        }
        const segments = mine.map((t) => t.segment).filter(Boolean);
        if (segments.length > 0) {
          lines.push(
            `你要回答的是点给你的段落：${segments.map((s) => `「${s}」`).join("；")}`,
          );
        } else if (!parsed.background) {
          lines.push("群主只是 @ 点名叫你，回应一下即可。");
        }
        return lines;
      });
      const taskMessage = [
        ...huangdouTaskHeader(huangdou, ownerName, ownerRole),
        `本次要回复的群主消息 id 是 ${latest.id}，连同它之前所有尚未回复的群主消息一起，用一条回复回应。`,
        `回复前先核对：getState 里存在 id 为 ${latest.id} 的群主消息，且它之后还没有 authorId 为 huangdou 的消息。若不存在或已经回复过，说明已经处理，不要再发任何消息，直接结束。`,
        ...(assignmentLines.length > 0
          ? assignmentLines
          : [
              "遵守群主选择的讨论方法：逐句讨论＝看最新消息、按顺序发言；轮流讨论＝只回答群主这一句，不引用其他成员本轮的回复；混乱讨论＝可以自由插队发言。",
            ]),
        ...(await roundContextLines(ctx, latest.id)),
        replyLengthLine(currentConfig.replyLength),
        contextLine(currentConfig.contextLimit),
        "除你和方舟 5 个模型（大肥鱼、豆包、GLM、Kimi、Character）外其他成员尚未实际接入（无论其当前显示名和状态是什么），绝不冒充它们发言，也不要替那 5 位回答；你只以 huangdou 身份发言。",
        `按你自己的判断和记忆、结合当前语气与指令，调用 postMemberMessage 发一条回复：memberId 传 "huangdou"，replyToMessageId 传 ${latest.id}，isPriorityReply 传 ${isPriority ? "true" : "false"}。只发这一条，不要在主聊天另行汇报。`,
      ].join("\n");
      await claimAndSpawnReply(ctx, "huangdou", latest.id, `${latest.id}`, taskMessage);
      return;
    }
    if (!pendingTurn) {
      // 队列已空：把 handled 推过 turn 全部执行完的 @ 消息。
      const maxTurnOwner = allTurns.reduce(
        (max, t) => Math.max(max, t.ownerMessageId),
        0,
      );
      if (maxTurnOwner > 0) await maybeAdvanceHandled(ctx, maxTurnOwner);
      return;
    }
    if (!turnCanSpeak(pendingTurn)) {
      await skipOfflineTurn(pendingTurn);
      continue;
    }
    await spawnTurn(pendingTurn, false);
    return;
  }
}

export const Actions = {
  getState: defineAction({
    description: "读取群聊成员、讨论方法与设计框设置、多插队队列、消息与真实对话统计。",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx): Promise<State> {
      // A poll racing 黄豆's reply write can hit a transient SQLite
      // busy/locked error; retry briefly instead of failing the page.
      let lastError: unknown;
      for (let attempt = 0; attempt < 4; attempt++) {
        try { return await loadState(ctx); }
        catch (e) {
          lastError = e;
          const msg = e instanceof Error ? e.message : String(e);
          if (!/busy|locked|timeout/i.test(msg)) throw e;
          await new Promise((r) => setTimeout(r, 120 * (attempt + 1)));
        }
      }
      throw lastError;
    },
  }),

  addMember: defineAction({
    description:
      "保存新增席位：带上草稿的名称、角色、状态、渐变色与语气时按草稿创建，并排到对应状态区（在线/待命/离线三区，群主固定第一位）的最后一位，不传则用默认新成员（离线）。打开新增弹窗不调用它，取消不会留下空席位。",
    request: z.object({
      displayName: z.string().trim().min(1, "名称不能为空").max(24).optional(),
      role: z.string().trim().min(1, "角色不能为空").max(16, "角色名称太长了").optional(),
      status: z.enum(["online", "standby", "not_connected"]).optional(),
      avatarColor: z.enum(GRADIENTS).optional(),
      tone: z.string().trim().min(1, "语气不能为空").max(12).optional(),
      toneInstruction: z.string().trim().max(500).optional(),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.members).orderBy(asc(schema.members.sortOrder));
      const used = new Set(rows.map((r) => r.avatarColor));
      const gradient =
        args.avatarColor ??
        GRADIENTS.find((g) => !used.has(g)) ??
        GRADIENTS[rows.length % GRADIENTS.length] ??
        "indigo";
      const maxOrder = rows.reduce((max, r) => Math.max(max, r.sortOrder), -1);
      const id = `member-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await db.insert(schema.members).values({
        id,
        displayName: args.displayName ?? `新成员${Math.max(1, rows.length - 4)}`,
        role: args.role ?? "成员",
        status: args.status ?? "not_connected",
        avatarColor: gradient,
        avatarSymbol: "",
        tone: args.tone ?? "平和",
        toneInstruction: args.toneInstruction ?? "",
        sortOrder: maxOrder + 1,
      });
      // 新席位排到它状态区的最后一位（默认离线即全场末尾）。
      await renormalizeSeats(ctx, id);
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  updateMember: defineAction({
    description: "保存成员名称、自定义角色名称、状态、渐变色与语气设置；角色只是显示标签，不影响内部身份与接入。席位三区排序（群主固定第一位，在线区前、待命区中、离线区后）：状态一改，席位自动排到新区最后一位；状态不变只改其他字段不挪位。",
    request: z.object({
      id: z.string().min(1),
      displayName: z.string().trim().min(1, "名称不能为空").max(24),
      role: z.string().trim().min(1, "角色不能为空").max(16, "角色名称太长了"),
      status: z.enum(["online", "standby", "not_connected"]),
      avatarColor: z.enum(GRADIENTS),
      tone: z.string().trim().min(1, "语气不能为空").max(12),
      toneInstruction: z.string().trim().max(500),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.id);
      // Display name and role label are both freely editable on every
      // seat (owner and host included). Role is only a label: identity
      // is anchored by the internal id, so relabeling 群主/主持 never
      // loses owner identity or breaks 黄豆's bridged auto-reply, and
      // duplicate labels are allowed — ids keep members distinct.
      const role = args.role;
      let status = args.status;
      const displayName = args.displayName;
      if (member.id === "owner") {
        status = "online";
      }
      await db
        .update(schema.members)
        .set({
          displayName,
          role,
          status,
          avatarColor: args.avatarColor,
          avatarSymbol: "",
          tone: args.tone,
          toneInstruction: args.toneInstruction,
        })
        .where(eq(schema.members.id, args.id));
      // 插队仍不许选离线的人：改成离线就移出插队队列，后面补位。
      if (status === "not_connected") {
        const setting = await getSettingRow(ctx);
        const queue = parsePriorityQueue(setting);
        if (queue.includes(args.id)) {
          await savePriorityQueue(ctx, queue.filter((id) => id !== args.id));
        }
      }
      // 三区排序：状态变了就排到新区最后一位（如离线改在线 →
      // 在线区末尾），页面以弹性滑动动画呈现；状态不变不挪位，
      // 只把顺序压回三区连续值。
      const statusChanged = member.id !== "owner" && member.status !== status;
      await renormalizeSeats(ctx, statusChanged ? args.id : undefined);
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  updateTone: defineAction({
    description: "保存某个成员的自定义语气名称与指令。",
    request: z.object({
      id: z.string().min(1),
      tone: z.string().trim().min(1, "语气不能为空").max(12),
      toneInstruction: z.string().trim().max(500),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      await getMember(ctx, args.id);
      await db
        .update(schema.members)
        .set({ tone: args.tone, toneInstruction: args.toneInstruction })
        .where(eq(schema.members.id, args.id));
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  uploadAvatar: defineAction({
    description: "上传并保存某个成员的头像图片。",
    request: z.object({
      id: z.string().min(1),
      dataBase64: z.string().min(1).max(6_000_000, "头像图片太大了，请换一张小一点的"),
      mimeType: z.string().min(1).max(80),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.id);
      const extByMime: Record<string, string> = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "image/gif": "gif",
      };
      const ext = extByMime[args.mimeType];
      if (!ext) throw new Error("只支持 JPG、PNG、WebP 或 GIF 头像");
      const bytes = Buffer.from(args.dataBase64, "base64");
      if (bytes.length === 0 || bytes.length > 4_500_000) {
        throw new Error("头像图片太大了，请换一张小一点的");
      }
      const key = `avatars/${args.id}/${Date.now()}.${ext}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await db
        .update(schema.members)
        .set({ avatarBlobKey: key })
        .where(eq(schema.members.id, args.id));
      if (member.avatarBlobKey && member.avatarBlobKey !== key) {
        await ctx.blobs.delete(member.avatarBlobKey).catch(() => undefined);
      }
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  removeAvatar: defineAction({
    description: "移除成员上传的头像，恢复默认头像。",
    request: z.object({ id: z.string().min(1) }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.id);
      await db
        .update(schema.members)
        .set({ avatarBlobKey: null })
        .where(eq(schema.members.id, args.id));
      if (member.avatarBlobKey) {
        await ctx.blobs.delete(member.avatarBlobKey).catch(() => undefined);
      }
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  deleteMember: defineAction({
    description: "删除一个已存在的成员席位（群主与黄豆是系统身份不可删除，其余包括方舟 API 成员都可删除）；历史消息保留。",
    request: z.object({ id: z.string().min(1) }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.id);
      if (member.id === "owner" || member.id === "huangdou") {
        throw new Error("群主和黄豆是系统身份，不能移除");
      }
      await db.delete(schema.members).where(eq(schema.members.id, args.id));
      // 删除后剩余席位按三区顺序压连续（区内相对顺序不变）。
      await renormalizeSeats(ctx);
      if (member.avatarBlobKey) {
        await ctx.blobs.delete(member.avatarBlobKey).catch(() => undefined);
      }
      // 移出席位同时移出插队队列，并从讨论参与成员里摘掉；
      // 参与成员被摘空时回退到黄豆，避免讨论没人答。
      const setting = await getSettingRow(ctx);
      const queue = parsePriorityQueue(setting);
      if (queue.includes(args.id)) {
        await savePriorityQueue(ctx, queue.filter((id) => id !== args.id));
      }
      const configs = parseDiscussionConfigs(setting?.discussionConfigs);
      let configsChanged = false;
      for (const name of DISCUSSION_METHOD_NAMES) {
        if (configs[name].participants.includes(args.id)) {
          configs[name] = {
            ...configs[name],
            participants: configs[name].participants.filter(
              (id) => id !== args.id,
            ),
          };
          if (configs[name].participants.length === 0) {
            configs[name].participants = ["huangdou"];
          }
          configsChanged = true;
        }
      }
      if (configsChanged) {
        await db
          .update(schema.settings)
          .set({ discussionConfigs: JSON.stringify(configs) })
          .where(eq(schema.settings.id, 1));
      }
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  reorderMembers: defineAction({
    description:
      "保存群主拖动调整后的席位顺序：传入除群主外全部席位的 id 顺序，群主始终固定第一位。席位三区排序（在线区前、待命区中、离线区后），拖动只在区内调位、不能拖到别的区（想换区改状态，改后自动排到新区最后一位）；传入顺序若跨区，服务端按区内相对顺序收回三区。刷新与各端同步一致。",
    request: z.object({
      orderedIds: z.array(z.string().min(1)).max(64),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.members);
      const movableIds = rows.filter((m) => m.id !== "owner").map((m) => m.id);
      const given = args.orderedIds.filter((id) => id !== "owner");
      const givenSet = new Set(given);
      if (
        given.length !== movableIds.length ||
        givenSet.size !== given.length ||
        movableIds.some((id) => !givenSet.has(id))
      ) {
        throw new Error("席位顺序对不上，刷新后再拖一次");
      }
      // 群主固定 0；其余先按传入顺序编号，再按三区收回（区内
      // 保持传入的相对顺序），拖动跨区不会破坏在线/待命/离线
      // 分区。落库连续不重号。
      const givenIndex = new Map(given.map((id, i) => [id, i + 1]));
      const ordered = zoneSorted(
        rows.map((r) => ({
          ...r,
          sortOrder: r.id === "owner" ? 0 : (givenIndex.get(r.id) ?? r.sortOrder),
        })),
      );
      await persistSeatOrder(ctx, ordered);
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  setDiscussionMethod: defineAction({
    description: "保存讨论方法：逐句讨论、轮流讨论或混乱讨论。",
    request: z.object({
      discussionMethod: z.enum(["逐句讨论", "轮流讨论", "混乱讨论"]),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.settings)
        .set({ discussionMethod: args.discussionMethod })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  saveDiscussionConfig: defineAction({
    description:
      "保存讨论方法设计框设置并启用该方法：参与成员（所有已增加席位都可勾，在线/待命/离线均可，不含群主；轮到时在线+真接入才回答，待命显示待命中、离线被勾选或在线未真接入显示离线中，没被勾选的离线人不出现提示）、逐句回答轮数（自填整数）、回复长度（简短/正常/详细，方舟 API 成员调用 max_tokens 分别约 800/1500/3000，上限覆盖思考 token）、上下文（10/30/50/不设上限或自填整数）、逐句顺序与态度、轮流盲答+公开再议开关与再议轮次和展示顺序、混乱每人最多发言（1/3/5/自定义整数）与全场上限（5/10/20/最高档，最高档=所选参与席位数×每人最多）。三种方法各自保存，取消不调用它、不改任何设置。",
    request: z.object({
      discussionMethod: z.enum(["逐句讨论", "轮流讨论", "混乱讨论"]),
      config: z.object({
        participants: z
          .array(z.string().min(1))
          .min(1, "至少勾选一位参与成员")
          .max(64),
        rounds: z
          .number()
          .int("回答轮数必须填写整数")
          .min(1, "回答轮数至少 1 轮"),
        replyLength: z.enum(["简短", "正常", "详细"]),
        contextLimit: z
          .number()
          .int("上下文条数必须填写整数")
          .min(1, "上下文至少 1 条")
          .nullable(),
        order: z.enum(["席位顺序", "随机"]),
        attitude: z.enum(["以补充为主", "可以反驳", "必须挑毛病"]),
        reDiscuss: z.boolean(),
        reDiscussRounds: z
          .number()
          .int("再议轮次必须填写整数")
          .min(1, "再议轮次至少 1 轮"),
        displayOrder: z.enum(["按完成先后", "按席位"]),
        perPersonMax: z
          .number()
          .int("每人最多发言必须填写整数")
          .min(1, "每人最多发言至少 1 次"),
        // null = 最高档（所选参与席位数×每人最多发言）。
        totalMax: z
          .number()
          .int("全场上限必须填写整数")
          .min(1, "全场上限至少 1 条")
          .nullable(),
      }),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const members = await db.select().from(schema.members);
      const participants = [...new Set(args.config.participants)].filter(
        (id) => id !== "owner" && members.some((m) => m.id === id),
      );
      if (participants.length === 0) {
        throw new Error("至少勾选一位参与成员");
      }
      const setting = await getSettingRow(ctx);
      const configs = parseDiscussionConfigs(setting?.discussionConfigs);
      configs[args.discussionMethod] = { ...args.config, participants };
      await db
        .update(schema.settings)
        .set({
          discussionMethod: args.discussionMethod,
          discussionConfigs: JSON.stringify(configs),
        })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  requestPriority: defineAction({
    description:
      "插队开关，两种逻辑并存：无对话时点成员头像加入开始前插队队列（按点击先后排，可点多个，再点移出、后面补位），发送时决定本轮发言顺序并计入轮次（无 @ 队列先答、未点者按席位跟随、全员都答；带 @ 先按 @ 分段、队列没被 @ 的人后面补答、同人只答一次，发送后队列清空）。对话进行中点头像为中途插队：当前发言人说完后插队者立刻下一个发言，多个按点击顺序，额外发言不计入逐句轮次/轮流再议轮次/混乱每人最多与全场上限，答完回到原顺序继续、原轮次一轮不少；再点一次取消他等待中的中途插队。memberId 传 null 清空队列（进行中只取消等待中的中途插队，不打断正在说的）。在线和待命可插队，离线不许选、不能插队；待命排到时显示待命中胶囊跳过，在线未真接入者排到时显示离线中胶囊跳过。",
    request: z.object({ memberId: z.string().min(1).nullable() }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const active = await conversationIsActive(ctx);
      if (args.memberId === null) {
        if (active) {
          // 只取消等待中的中途插队，正在说的那一位不受影响。
          const setting = await getSettingRow(ctx);
          const claimBusy =
            setting?.huangdouReplyState === "pending" &&
            Date.now() -
              (setting.huangdouReplyRequestedAt?.getTime() ?? 0) <=
              REPLY_STALE_MS;
          const allTurns = await db
            .select()
            .from(schema.mentionTurns)
            .orderBy(asc(schema.mentionTurns.id));
          for (const turn of waitingMidTurns(allTurns, claimBusy)) {
            await db
              .delete(schema.mentionTurns)
              .where(
                and(
                  eq(schema.mentionTurns.id, turn.id),
                  eq(schema.mentionTurns.status, "pending"),
                ),
              );
          }
        } else {
          await savePriorityQueue(ctx, []);
        }
      } else {
        const member = await getMember(ctx, args.memberId);
        if (member.id === "owner") throw new Error("群主直接发言即可");
        if (member.status === "not_connected") {
          throw new Error(`${member.displayName} 离线，不能插队发言`);
        }
        if (active) {
          // 中途插队：入队为额外段，推进时排在当前发言人之后、
          // 所有原顺序段落之前。再点一次取消等待中的那一段；
          // 他正在说（原顺序或中途插队）时再点是再排一次额外发言。
          const setting = await getSettingRow(ctx);
          const claimBusy =
            setting?.huangdouReplyState === "pending" &&
            Date.now() -
              (setting.huangdouReplyRequestedAt?.getTime() ?? 0) <=
              REPLY_STALE_MS;
          const allTurns = await db
            .select()
            .from(schema.mentionTurns)
            .orderBy(asc(schema.mentionTurns.id));
          const waiting = waitingMidTurns(allTurns, claimBusy).find(
            (t) => t.memberId === member.id,
          );
          if (waiting) {
            await db
              .delete(schema.mentionTurns)
              .where(
                and(
                  eq(schema.mentionTurns.id, waiting.id),
                  eq(schema.mentionTurns.status, "pending"),
                ),
              );
          } else {
            const anchorTurn = allTurns.find((t) => t.status === "pending");
            const anchorOwnerId =
              anchorTurn?.ownerMessageId ??
              setting?.huangdouReplyTargetId ??
              undefined;
            if (anchorOwnerId === undefined) {
              throw new Error("对话已经结束，重新点一次插队");
            }
            // 回复长度/上下文沿用本轮段落的快照；没有段落（黄豆
            // legacy 在答）时用当前讨论方法的设置。
            const baseConfig = anchorTurn
              ? parseTurnConfig(anchorTurn.configJson)
              : parseDiscussionConfigs(setting?.discussionConfigs)[
                  setting?.discussionMethod ?? "逐句讨论"
                ];
            const anchorMessage = (
              await db
                .select()
                .from(schema.messages)
                .where(eq(schema.messages.id, anchorOwnerId))
            )[0];
            await db.insert(schema.mentionTurns).values({
              ownerMessageId: anchorOwnerId,
              memberId: member.id,
              displayName: member.displayName,
              segment: anchorTurn?.segment || anchorMessage?.text || "",
              background: "",
              kind: "priority" as const,
              discussionMethod: anchorTurn?.discussionMethod ?? "",
              clearsPriority: false,
              round: anchorTurn?.round ?? 1,
              configJson: JSON.stringify({
                ...baseConfig,
                viaQueue: true,
                afterMention: false,
                midInterject: true,
              } satisfies TurnConfigSnapshot),
            });
            // 立即推进：没人在说就马上轮到他，有人在说则等他说完
            // （推进内部按 claimBusy/并行冻结挡住，不抢当前发言）。
            await advanceConversation(ctx, "priority");
          }
        } else {
          const setting = await getSettingRow(ctx);
          const queue = parsePriorityQueue(setting);
          const adding = !queue.includes(member.id);
          await savePriorityQueue(
            ctx,
            adding
              ? [...queue, member.id]
              : queue.filter((id) => id !== member.id),
          );
          // 点在线+真接入者头像且有未回复/失败待重试的消息时立即
          // 推进；待命入队只排队等发送，轮到时显示待命中。移出不触发。
          if (
            adding &&
            isActuallyConnected(member.id) &&
            member.status === "online"
          ) {
            await advanceConversation(ctx, "priority");
          }
        }
      }
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  sendMessage: defineAction({
    description:
      "以群主身份发送一条消息并保存，可带本轮地图查询开关与图片/文件附件（各至多一个，单文件不超过 20MB）。地图查询只有群主在 + 菜单点开才生效、只对这一轮有效：编排查一次高德发数据卡，真实数据供本轮发言成员共用，本轮结束自动关闭；没点开任何成员不得调用高德。附件随消息进群保留在记录里，图片转文字描述、文件提取文字（txt/md/pdf/docx/xlsx 等）只喂本轮发言成员，之后轮次不再自动喂；提取失败明确标记不卡整轮。对话进行中发送统一视为插话：文字只作补充背景，绝不重启/新增轮次、不重置混乱上限；但插话带地图查询/图片/文件时真插入本轮——地图在当前发言人说完后、下一位开口前当场查高德出数据卡，图片/文件当场提取，资料追加进本轮喂给还没发言的成员（含中途插队额外发言与后续轮次发言者），当前正在生成的成员不打断、已说完的不重说；全员说完后插入只出卡片/附件不触发新一轮。只有对话完全结束后发送才开启新一轮：@ 与开始前插队队列优先级最高，无 @ 按当前讨论方法设计框设置执行，发送后队列清空。黄豆本人答，方舟 5 个模型由免费额度 API 真实回答，未实际接入者轮到时显示离线中并跳过。",
    request: z.object({
      text: z.string().trim().max(4000).optional().default(""),
      mapEnabled: z.boolean().optional().default(false),
      attachments: z
        .array(
          z.object({
            kind: z.enum(["image", "file"]),
            name: z.string().trim().min(1).max(240),
            mimeType: z.string().min(1).max(120),
            size: z.number().int().positive().max(20 * 1024 * 1024, "单个文件不能超过 20MB"),
            dataBase64: z.string().min(1).max(28_000_000, "文件太大了，单个不能超过 20MB"),
          }),
        )
        .max(2)
        .optional()
        .default([]),
    }),
    response: stateResponse,
    privileged: [privileged.extractFileText],
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const attachments = args.attachments ?? [];
      if (!args.text && attachments.length === 0) {
        throw new Error("先写点什么再发送");
      }
      if (args.mapEnabled && !args.text) {
        throw new Error("地图查询要配一句问题再发送");
      }
      const kinds = new Set(attachments.map((a) => a.kind));
      if (kinds.size !== attachments.length) {
        throw new Error("图片和文件各最多带一个");
      }
      // 发送前判定：对话进行中统一是插话（哪怕带 @），不入队任何
      // 新发言段落、不取消混乱剩余段、不消费插队队列；原队列照常
      // 推进，后续发言者能在上下文里看到这句插话作补充背景。
      // 但插话带地图/附件时真插入本轮：附件照常当场提取、资料
      // 追加进本轮（roundContextLines 现读插话资料喂还没发言的
      // 人）；地图入队一个中途准备段，当前发言人说完后、下一位
      // 开口前真查高德出卡。当前正在生成的成员不打断。
      const active = await conversationIsActive(ctx);
      const mapEnabled = Boolean(args.mapEnabled);
      const inserted = await db
        .insert(schema.messages)
        .values({
          authorId: "owner",
          text: args.text,
          isInterjection: active,
        })
        .returning({ id: schema.messages.id });
      const ownerMessageId = inserted[0]?.id;
      if (ownerMessageId === undefined) throw new Error("发送失败，再试一次");

      for (const attachment of attachments) {
        const bytes = Buffer.from(attachment.dataBase64, "base64");
        if (bytes.length === 0 || bytes.length > 20 * 1024 * 1024) {
          throw new Error("单个文件不能超过 20MB");
        }
        const safeName = attachment.name.replace(/[^\w.\-()\u4e00-\u9fff ]/g, "_");
        const blobKey = `attachments/${ownerMessageId}/${Date.now()}-${safeName}`;
        await ctx.blobs.put(blobKey, bytes, { contentType: attachment.mimeType });
        let extractedText = "";
        let status: "done" | "failed" = "done";
        let error = "";
        if (attachment.kind === "image") {
          // API 成员是纯文本模型看不了图：图片先转文字描述同步全员，
          // 黄豆也基于同一份描述（描述没提到的细节不编造）。
          if (attachment.mimeType === "image/jpeg" || attachment.mimeType === "image/png") {
            try {
              extractedText = await ctx.inference.complete(
                `群主在 AI 群聊里发了一张图片「${attachment.name}」，群主这条消息是：「${args.text || "（只发了图片）"}」。请用中文详细描述图片内容，供看不到图的群成员讨论：主体、场景、人物动作与表情、可见文字（逐字抄下）、颜色与构图、值得注意的细节。只描述看得见的，不要猜测图片之外的事。`,
                {
                  schema: z.string(),
                  system: "你是黄豆，AI 群聊的主持，负责看图并把图片内容转成文字描述同步给全员。",
                  images: [
                    {
                      dataBase64: attachment.dataBase64,
                      mimeType: attachment.mimeType,
                      filename: attachment.name,
                    },
                  ],
                  timeout_secs: 60,
                },
              );
              extractedText = extractedText.trim().slice(0, 6000);
              if (!extractedText) {
                status = "failed";
                error = "图片描述没生成出来";
              }
            } catch {
              status = "failed";
              error = "图片描述没生成出来";
            }
          } else {
            status = "failed";
            error = "这种图片格式没法生成描述";
          }
        } else {
          try {
            const result = await ctx.executePrivileged(privileged.extractFileText, {
              name: attachment.name,
              dataBase64: attachment.dataBase64,
            });
            if (result.ok && result.text.trim()) {
              extractedText = result.text.trim().slice(0, 20000);
            } else {
              status = "failed";
              error = result.error || "文件文字提取失败";
            }
          } catch {
            status = "failed";
            error = "文件文字提取失败";
          }
        }
        await db.insert(schema.messageAttachments).values({
          messageId: ownerMessageId,
          kind: attachment.kind,
          name: attachment.name,
          mimeType: attachment.mimeType,
          size: bytes.length,
          blobKey,
          extractedText,
          status,
          error,
        });
      }

      if (mapEnabled) {
        await db.insert(schema.roundContexts).values({
          ownerMessageId,
          mapEnabled: true,
          mapStatus: "pending",
          mapText: "",
        });
      }
      if (!active) {
        await enqueueMentionTurns(ctx, ownerMessageId, args.text, mapEnabled);
      } else if (mapEnabled) {
        // 对话进行中插入地图查询：准备段挂在这条插话上入队。推进
        // 时当前发言人说完才查（不打断），出卡后还没发言的成员
        // 带上真实数据；全员已说完则只出卡片、不触发新一轮。
        const setting = await getSettingRow(ctx);
        const config = parseDiscussionConfigs(setting?.discussionConfigs)[
          setting?.discussionMethod ?? "逐句讨论"
        ];
        const members = await db.select().from(schema.members);
        await db.insert(schema.mentionTurns).values({
          ownerMessageId,
          memberId: "huangdou",
          displayName:
            members.find((m) => m.id === "huangdou")?.displayName ?? "黄豆",
          segment: args.text,
          background: "",
          kind: "prepare" as const,
          discussionMethod: "",
          clearsPriority: false,
          round: 1,
          configJson: JSON.stringify({
            ...config,
            midRoundPrepare: true,
          } satisfies TurnConfigSnapshot),
        });
      }
      await advanceConversation(ctx, "message");
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  completeMapQuery: defineAction({
    description:
      "编排 agent 查完高德后回填本轮地图结果：把数据卡片发进群里（地点名/地址/评分/开放时间，或路线距离耗时，或天气），并把真实数据摘要存为本轮资料供发言成员共用，然后按顺序推进发言队列。开局开启的地图在发言前查；对话进行中插入的地图在当前发言人说完后查，资料追加进本轮喂给还没发言的成员，已说完的不重说，全员说完后只出卡片不触发新一轮。查不到/报错时 status 传 failed，卡片显示没查到，成员照常回答并说明没查到。同一准备段重复回填不会重复发卡；本轮已停止时回填作废。",
    request: z.object({
      mentionTurnId: z.number().int().positive(),
      ownerMessageId: z.number().int().positive(),
      status: z.enum(["done", "failed"]),
      title: z.string().trim().min(1).max(120),
      lines: z.array(z.string().trim().min(1).max(300)).max(6),
      contextText: z.string().trim().max(4000).optional().default(""),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const turns = await db
        .select()
        .from(schema.mentionTurns)
        .orderBy(asc(schema.mentionTurns.id));
      const turn = turns.find((t) => t.id === args.mentionTurnId);
      if (!turn || turn.kind !== "prepare") {
        // 群主已停止本轮：迟到回填作废，不发卡、不复活对话。
        return loadState(ctx);
      }
      if (turn.status !== "pending") return loadState(ctx);
      if (turn.ownerMessageId !== args.ownerMessageId) {
        throw new Error("地图结果对不上这一轮");
      }
      const claimed = await db
        .update(schema.mentionTurns)
        .set({ status: "done" })
        .where(
          and(
            eq(schema.mentionTurns.id, turn.id),
            eq(schema.mentionTurns.status, "pending"),
          ),
        )
        .returning({ id: schema.mentionTurns.id });
      if (claimed.length === 0) return loadState(ctx);
      const card = {
        title: args.title,
        lines: args.lines,
        status: args.status,
      };
      await db
        .update(schema.roundContexts)
        .set({
          mapStatus: args.status,
          mapText: args.status === "done" ? (args.contextText ?? "") : "",
        })
        .where(eq(schema.roundContexts.ownerMessageId, turn.ownerMessageId));
      await db.insert(schema.messages).values({
        authorId: "map",
        text: card.title,
        mapCardJson: JSON.stringify(card),
      });
      await releaseReplyClaim(ctx, "huangdou");
      if (parseTurnConfig(turn.configJson).midRoundPrepare) {
        // 对话进行中插入的地图：只出卡片、资料追加进本轮，推进
        // 后还没发言的成员带上数据；不删段、不走 legacy 兜底、
        // 不推进 handled、不触发新一轮。全员已说完时推进自然空转。
      } else {
        // 没有发言段时（参与成员为空）删掉准备段，让 legacy 黄豆
        // 兜底回答这一条（资料仍按 ownerMessageId 拼进他的任务）。
        const speakingTurns = turns.filter(
          (t) => t.ownerMessageId === turn.ownerMessageId && t.kind !== "prepare",
        );
        if (speakingTurns.length === 0) {
          await db
            .delete(schema.mentionTurns)
            .where(eq(schema.mentionTurns.id, turn.id));
        } else {
          await maybeAdvanceHandled(ctx, turn.ownerMessageId);
        }
      }
      await advanceConversation(ctx, "message");
      return loadState(ctx);
    },
  }),

  postMemberMessage: defineAction({
    description:
      "供已实际接入成员把群聊发言回写到群里：黄豆本人写自己的回复，方舟 API 成员（大肥鱼/豆包/GLM/Kimi/Character）由编排 agent 把方舟 API 返回的 content 原文回填（不得冒充或改写）；未实际接入成员不能用它发言。队列段落带 mentionTurnId 防重复并在写入后按顺序推进下一段（未实际接入者显示离线中跳过）；无 turn 时带 replyToMessageId 防重复。写入后清除该成员已消费的插队请求，并链式处理回复期间新到的群主消息。",
    request: z.object({
      memberId: z.string().min(1),
      text: z.string().trim().min(1, "发言不能为空").max(4000),
      replyToMessageId: z.number().int().positive().optional(),
      mentionTurnId: z.number().int().positive().optional(),
      isPriorityReply: z.boolean().optional(),
    }),
    response: z.object({ message: messageSchema, state: stateResponse }),
    async handler(ctx, args): Promise<{ message: z.infer<typeof messageSchema>; state: State }> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.memberId);
      if (member.id === "owner") throw new Error("群主发言请用 sendMessage");
      if (!isActuallyConnected(member.id)) {
        throw new Error(`${member.displayName} 尚未实际接入，不能发言`);
      }
      const setting = await getSettingRow(ctx);
      const handled = setting?.huangdouLastHandledOwnerId ?? 0;
      // 定位这次回复对应的 turn：优先 mentionTurnId，其次按
      // replyToMessageId / 当前 pending 目标找该成员最早的 pending
      // turn（任务漏传 turnId 时也能对上，不会错位推进队列）。
      const allTurns = await db
        .select()
        .from(schema.mentionTurns)
        .orderBy(asc(schema.mentionTurns.id));
      let turn =
        args.mentionTurnId !== undefined
          ? allTurns.find((t) => t.id === args.mentionTurnId)
          : undefined;
      if (args.mentionTurnId !== undefined && !turn) {
        // 群主已停止本轮对话时排队段落被取消，迟到回填直接作废。
        throw new Error("这一轮对话已停止，这段发言作废");
      }
      if (!turn) {
        const targetOwnerId =
          args.replyToMessageId ??
          (setting?.huangdouReplyState === "pending"
            ? (setting.huangdouReplyTargetId ?? undefined)
            : undefined);
        if (targetOwnerId !== undefined) {
          turn = allTurns.find(
            (t) =>
              t.ownerMessageId === targetOwnerId &&
              t.memberId === member.id &&
              t.status === "pending",
          );
        }
      }
      if (turn) {
        if (turn.memberId !== member.id) {
          throw new Error(`这一段不是点给${member.displayName}的`);
        }
        if (turn.status === "done") {
          // Duplicate trigger for an already-answered segment: return
          // the existing reply instead of刷屏 a second one.
          const state = await loadState(ctx);
          const existing = state.messages.find((m) => m.id === turn.replyMessageId);
          if (!existing) throw new Error("这一段已经回复过了");
          return { message: existing, state };
        }
        if (turn.status !== "pending") throw new Error("这一段已经跳过了");
      } else if (args.replyToMessageId !== undefined) {
        const targets = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.id, args.replyToMessageId));
        if (targets.length === 0) throw new Error("要回复的那条消息不存在");
        if (args.replyToMessageId <= handled) {
          // 已处理过或群主已停止本轮：迟到回填不复活对话。
          const state = await loadState(ctx);
          const existing = [...state.messages]
            .reverse()
            .find((m) => m.authorId === member.id);
          if (!existing) throw new Error("这轮对话已结束，这段发言作废");
          return { message: existing, state };
        }
      }
      const before = await db.select().from(schema.messages).orderBy(asc(schema.messages.id));
      const maxOwnerId = before.reduce(
        (max, m) => (m.authorId === "owner" ? Math.max(max, m.id) : max),
        0,
      );
      const inserted = await db
        .insert(schema.messages)
        .values({ authorId: member.id, text: args.text })
        .returning({ id: schema.messages.id });
      const insertedId = inserted[0]?.id;
      if (turn && insertedId !== undefined) {
        await db
          .update(schema.mentionTurns)
          .set({ status: "done", replyMessageId: insertedId })
          .where(
            and(
              eq(schema.mentionTurns.id, turn.id),
              eq(schema.mentionTurns.status, "pending"),
            ),
          );
      }
      // 多插队队列在发送时已清空；这里只处理旧单插队段落的消费，
      // 且发送后重新点的队列（requestedAt 更晚）绝不误删。
      const queueNow = parsePriorityQueue(setting);
      const clearPriority =
        queueNow.includes(member.id) &&
        !(turn && isMidInterjectTurn(turn)) &&
        (!turn ||
          ((turn.clearsPriority || turn.kind === "priority") &&
            (!setting?.priorityRequestedAt ||
              setting.priorityRequestedAt.getTime() <=
                turn.createdAt.getTime())));
      // 只释放自己成员的回复认领，避免迟到回填清掉下一段的认领。
      // 并行组里还有人在答时，认领转交给还在答的那位，横幅不闪断。
      const otherSpawned = allTurns.find(
        (t) =>
          t.id !== turn?.id &&
          t.status === "pending" &&
          t.spawnedAt !== null,
      );
      const ownClaim =
        setting?.replyMemberId === member.id || setting?.replyMemberId == null;
      await db
        .update(schema.settings)
        .set({
          // turn 回复不直接推 handled：同一条消息后面可能还有段落，
          // 由 maybeAdvanceHandled 在全部 turn 执行完后推进。
          ...(turn || member.id !== "huangdou"
            ? {}
            : {
                huangdouLastHandledOwnerId: Math.max(
                  handled,
                  args.replyToMessageId ?? maxOwnerId,
                ),
              }),
          ...(ownClaim
            ? otherSpawned
              ? {
                  huangdouReplyState: "pending" as const,
                  replyMemberId: otherSpawned.memberId,
                  huangdouReplyTargetId: otherSpawned.ownerMessageId,
                  huangdouReplyTaskId: null,
                  huangdouReplyRequestedAt: otherSpawned.spawnedAt,
                }
              : {
                  huangdouReplyState: "idle" as const,
                  replyMemberId: null,
                  huangdouReplyTargetId: null,
                  huangdouReplyTaskId: null,
                  huangdouReplyRequestedAt: null,
                }
            : {}),
          ...(clearPriority
            ? {
                priorityQueue: JSON.stringify(
                  queueNow.filter((id) => id !== member.id),
                ),
                priorityMemberId:
                  queueNow.filter((id) => id !== member.id)[0] ?? null,
                priorityRequestedAt:
                  queueNow.filter((id) => id !== member.id).length > 0
                    ? setting?.priorityRequestedAt
                    : null,
              }
            : {}),
        })
        .where(eq(schema.settings.id, 1));
      if (turn) await maybeAdvanceHandled(ctx, turn.ownerMessageId);
      // 按顺序推进下一段（离线提示/下一位已接入成员），并处理
      // 回复期间新到的群主消息。成员自己的消息不会触发自己。
      await advanceConversation(ctx, "message");
      // Deliberately no ctx.invalidateQueries() here: the push lands on
      // the client exactly as the reply arrives and was part of the
      // whole-page blackout chain. The client's 3s poll reads the new
      // message without disturbing the current frame.
      const state = await loadState(ctx);
      const message =
        state.messages.find((m) => m.id === insertedId) ??
        state.messages[state.messages.length - 1];
      if (!message) throw new Error("发言写入失败");
      return { message, state };
    },
  }),

  failApiTurn: defineAction({
    description:
      "方舟 API 成员（大肥鱼/豆包/GLM/Kimi/Character）调用失败（编排 agent 最多重试 1 次、content 为空加大 max_tokens 重试 1 次仍失败）时调用：把他那一段标记失败，聊天区显示「名字 暂时没接上」系统提示，释放回复认领并按顺序推进队列，不卡后面的人、不再重试刷额度。已处理过的段落重复调用不会重复写提示。",
    request: z.object({
      memberId: z.string().min(1).optional(),
      mentionTurnId: z.number().int().positive().optional(),
      replyToMessageId: z.number().int().positive().optional(),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const allTurns = await db
        .select()
        .from(schema.mentionTurns)
        .orderBy(asc(schema.mentionTurns.id));
      const turn =
        args.mentionTurnId !== undefined
          ? allTurns.find((t) => t.id === args.mentionTurnId)
          : allTurns.find(
              (t) =>
                isApiMember(t.memberId) &&
                (args.memberId === undefined || t.memberId === args.memberId) &&
                t.status === "pending" &&
                (args.replyToMessageId === undefined ||
                  t.ownerMessageId === args.replyToMessageId),
            );
      if (!turn) throw new Error("要标记失败的那一段不存在");
      if (!isApiMember(turn.memberId)) {
        throw new Error("这一段不是方舟 API 成员的");
      }
      if (args.memberId !== undefined && turn.memberId !== args.memberId) {
        throw new Error("这一段不是这位成员的");
      }
      if (turn.status === "pending") {
        await failApiTurnInternal(ctx, turn);
        await releaseReplyClaim(ctx, turn.memberId);
        await advanceConversation(ctx, "message");
      }
      return loadState(ctx);
    },
  }),

  // 旧名保留：大肥鱼改走方舟前的编排任务若还在途，仍能正确收尾。
  failDeepSeekTurn: defineAction({
    description:
      "failApiTurn 的旧名（大肥鱼专用）：方舟 API 调用失败时把大肥鱼那一段标记失败并推进队列。",
    request: z.object({
      mentionTurnId: z.number().int().positive().optional(),
      replyToMessageId: z.number().int().positive().optional(),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const allTurns = await db
        .select()
        .from(schema.mentionTurns)
        .orderBy(asc(schema.mentionTurns.id));
      const turn =
        args.mentionTurnId !== undefined
          ? allTurns.find((t) => t.id === args.mentionTurnId)
          : allTurns.find(
              (t) =>
                t.memberId === "deepseek" &&
                t.status === "pending" &&
                (args.replyToMessageId === undefined ||
                  t.ownerMessageId === args.replyToMessageId),
            );
      if (!turn) throw new Error("要标记失败的那一段不存在");
      if (turn.memberId !== "deepseek") {
        throw new Error("这一段不是大肥鱼的");
      }
      if (turn.status === "pending") {
        await failApiTurnInternal(ctx, turn);
        await releaseReplyClaim(ctx, "deepseek");
        await advanceConversation(ctx, "message");
      }
      return loadState(ctx);
    },
  }),

  updateGroupTitle: defineAction({
    description: "保存群主自定义的群聊标题（顶部大标题）。",
    request: z.object({
      groupTitle: z.string().trim().min(1, "标题不能为空").max(24, "标题太长了"),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.settings)
        .set({ groupTitle: args.groupTitle })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  updateDeleteButtonLabel: defineAction({
    description: "保存长按新增席位时弹出的删除按钮文字（默认“滚犊子”），所有删除按钮统一显示。",
    request: z.object({
      deleteButtonLabel: z.string().trim().min(1, "按钮文字不能为空").max(12, "按钮文字太长了"),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.settings)
        .set({ deleteButtonLabel: args.deleteButtonLabel })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  stopConversation: defineAction({
    description:
      "立即停止当前进行中的对话：取消全部排队段落（含等待中的中途插队），后面的人不再发言；正在生成的那一条若还没回填则作废（迟到回填会被拒绝），已发出的消息保留。停止后离线提示恢复显示，群主再发消息才开启新一轮。无对话时调用无副作用。",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const setting = await getSettingRow(ctx);
      // 取消全部 pending 段：正在生成的任务之后回填会因段落不存在
      // 被拒绝作废；并行组同理。已 done/跳过的段落与消息保留。
      await db
        .delete(schema.mentionTurns)
        .where(eq(schema.mentionTurns.status, "pending"));
      await db
        .update(schema.roundContexts)
        .set({ mapStatus: "failed", mapText: "" })
        .where(eq(schema.roundContexts.mapStatus, "pending"));
      // handled 推过当前全部群主消息（含插话）：停止后 legacy 路径
      // 不会把这轮捡起来重答，迟到的无段落回填也会被拒绝。
      const msgs = await db.select().from(schema.messages);
      const maxOwnerId = msgs.reduce(
        (max, m) => (m.authorId === "owner" ? Math.max(max, m.id) : max),
        0,
      );
      await db
        .update(schema.settings)
        .set({
          huangdouReplyState: "idle",
          replyMemberId: null,
          huangdouReplyTargetId: null,
          huangdouReplyTaskId: null,
          huangdouReplyRequestedAt: null,
          huangdouLastHandledOwnerId: Math.max(
            setting?.huangdouLastHandledOwnerId ?? 0,
            maxOwnerId,
          ),
          priorityQueue: "[]",
          priorityMemberId: null,
          priorityRequestedAt: null,
        })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),

  clearMessages: defineAction({
    description: "清空全部群聊消息。",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const attachmentRows = await db.select().from(schema.messageAttachments);
      for (const row of attachmentRows) {
        await ctx.blobs.delete(row.blobKey).catch(() => undefined);
      }
      await db.delete(schema.messageAttachments);
      await db.delete(schema.roundContexts);
      await db.delete(schema.messages);
      await db.delete(schema.mentionTurns);
      await db
        .update(schema.settings)
        .set({
          huangdouReplyState: "idle",
          replyMemberId: null,
          huangdouReplyTargetId: null,
          huangdouReplyTaskId: null,
          huangdouReplyRequestedAt: null,
          priorityQueue: "[]",
          priorityMemberId: null,
          priorityRequestedAt: null,
        })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return loadState(ctx);
    },
  }),
} satisfies ActionsModule;
