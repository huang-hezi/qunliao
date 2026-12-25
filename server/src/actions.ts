// Copyright (c) 2026 zhiqun (huang-hezi) · MIT · github.com/huang-hezi/qunliao
// build-marker: hdd-0110-0523-hh-dq
import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { privileged } from "@space/privileged";
import { and, asc, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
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
  // 是否已有 256px 显示版（无自定义头像也为 true）；false 时客户端
  // 打开页面自动生成显示版回存，原图保留。
  avatarOptimized: z.boolean(),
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
  // 显示版小图地址（聊天框/记录网格先加载它）；旧图片还没补生成
  // 时为 null，客户端回退原图并自动补生成。width/height 预留比例。
  thumbUrl: z.string().nullable(),
  // 真原图下载地址/原文件名/原大小；旧图片无真原图为 null，
  // 下载回退大图版 url/name，不报错。
  originalUrl: z.string().nullable(),
  // 对话框删除消息后只剩真原图源文件（压缩图+大图版已删，
  // url 暂时就是真原图）：顶部记录打开时从真原图再生压缩图/
  // 大图版并缓存，之后恢复三版。旧图无真原图时大图版即源
  // 文件保留，sourceOnly 为 false、只缺压缩图。
  sourceOnly: z.boolean(),
  originalName: z.string().nullable(),
  originalSize: z.number().nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  status: z.enum(["pending", "done", "failed"]),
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
    groupId: z.number(),
    groupTitle: z.string(),
    groupRemark: z.string(),
    // 群聊头像显示版地址；没上传过为 null，顶部显示默认星标。
    groupAvatarUrl: z.string().nullable(),
    deleteButtonLabel: z.string(),
  }),
  messages: z.array(messageSchema),
  stats: z.object({
    totalMessages: z.number(),
    recentMessages: z.number(),
    // 每位作者的对话条数（群聊设置「清空对话」按成员勾选标条数用；
    // 含系统/地图/已移除成员等非席位作者）。
    authorCounts: z.array(
      z.object({ authorId: z.string(), count: z.number() }),
    ),
  }),
  // 增量同步游标：客户端轮询只带回变化（消息 sinceId、成员/设置
  // 版本），无变化时极小包；messages 是最新约 100 条窗口，
  // hasOlder 表示还能上滑加载更早的。
  sync: z.object({
    membersVersion: z.string(),
    settingsVersion: z.string(),
    latestMessageId: z.number(),
    oldestMessageId: z.number(),
    totalMessages: z.number(),
    hasOlder: z.boolean(),
    // 顶部记录删除版本：变化时轮询 reset 消息窗口，另一端同步消失。
    recordsVersion: z.number(),
  }),
});

const pollResponse = z.object({
  members: z.array(memberSchema).nullable(),
  settings: stateResponse.shape.settings.nullable(),
  messages: z.array(messageSchema),
  stats: stateResponse.shape.stats,
  sync: stateResponse.shape.sync,
  // 本地游标与服务端对不上（清空/换库）时为 true，messages 是
  // 最新窗口，客户端整体替换而不是追加。
  reset: z.boolean(),
});
type PollState = z.infer<typeof pollResponse>;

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

/* 多群聊独立空间：settings.id 即群聊 id，成员/消息/段落/附件/
   轮次资料全部带 groupId 隔离。页面动作作用于当前打开的群聊
   （app_state.activeGroupId，切换改这里、另一端轮询同步）；
   编排回填按段落/消息自带的 groupId 落回原群聊，哪怕群主
   中途切走也不串。现有数据完整保留为第一个群聊（id=1）。 */
async function activeGroupId(ctx: Ctx): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.appState)
    .where(eq(schema.appState.id, 1));
  return rows[0]?.activeGroupId ?? 1;
}
async function resolveGroupId(ctx: Ctx, groupId?: number): Promise<number> {
  return groupId ?? (await activeGroupId(ctx));
}

async function ensureSeed(ctx: Ctx, groupId?: number) {
  const db = ctx.db<typeof schema>();
  // Steady state must stay read-only: getState is polled every 3s, and a
  // write on every poll contends with message writes (黄豆's reply landing)
  // for the SQLite lock, which can fail the poll. Only write when there is
  // actually something to clean up or seed.
  const stateRows = await db
    .select()
    .from(schema.appState)
    .where(eq(schema.appState.id, 1));
  if (stateRows.length === 0) {
    await db.insert(schema.appState).values({ id: 1, activeGroupId: 1 });
  }
  const gid = await resolveGroupId(ctx, groupId);
  const existing = await db
    .select()
    .from(schema.members)
    .where(eq(schema.members.groupId, gid))
    .orderBy(asc(schema.members.sortOrder));
  if (existing.length === 0) {
    if (gid === 1) {
      await db
        .insert(schema.members)
        .values(DEFAULT_MEMBERS.map((m) => ({ ...m, groupId: 1 })));
    } else {
      // 新群聊成员由 createGroup 一次写好；这里只是兜底群主席位。
      await db.insert(schema.members).values({
        groupId: gid,
        id: "owner",
        displayName: "zhiqun",
        role: "群主",
        status: "online",
        avatarColor: "violet-blue",
        avatarSymbol: "",
        tone: "平和",
        toneInstruction: "",
        sortOrder: 0,
      });
    }
  }
  const settingRows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.id, gid));
  if (settingRows.length === 0) {
    await db
      .insert(schema.settings)
      .values({ id: gid, discussionMethod: "逐句讨论" });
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
async function persistSeatOrder(
  ctx: Ctx,
  ordered: SeatRow[],
  groupId?: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  for (const [i, row] of ordered.entries()) {
    await db
      .update(schema.members)
      .set({ sortOrder: i })
      .where(
        and(eq(schema.members.groupId, gid), eq(schema.members.id, row.id)),
      );
  }
}
async function renormalizeSeats(
  ctx: Ctx,
  moveToZoneEndId?: string,
  groupId?: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const rows = await db
    .select()
    .from(schema.members)
    .where(eq(schema.members.groupId, gid));
  await persistSeatOrder(ctx, zoneSorted(rows, moveToZoneEndId), gid);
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
    // 明确存了空名单（新群聊没带席位）就保持空，不自动塞回默认
    // 名单串到别的群聊；没存过才用默认参与者。
    participants: Array.isArray(r.participants)
      ? participants
      : base.participants,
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

async function savePriorityQueue(
  ctx: Ctx,
  queue: string[],
  groupId?: number,
) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  await db
    .update(schema.settings)
    .set({
      priorityQueue: JSON.stringify(queue),
      priorityMemberId: queue[0] ?? null,
      priorityRequestedAt: queue.length > 0 ? new Date() : null,
    })
    .where(eq(schema.settings.id, gid));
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
async function conversationIsActive(
  ctx: Ctx,
  groupId?: number,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const pending = await db
    .select({ id: schema.mentionTurns.id })
    .from(schema.mentionTurns)
    .where(
      and(
        eq(schema.mentionTurns.groupId, gid),
        eq(schema.mentionTurns.status, "pending"),
      ),
    )
    .limit(1);
  if (pending.length > 0) return true;
  const setting = await getSettingRow(ctx, gid);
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
  // 资料只读触发消息所在群聊的，别的群聊插话/附件不串进来。
  const triggerRows = await db
    .select({ groupId: schema.messages.groupId })
    .from(schema.messages)
    .where(eq(schema.messages.id, ownerMessageId))
    .limit(1);
  const gid = triggerRows[0]?.groupId ?? (await activeGroupId(ctx));
  // 本轮的资料来源消息：触发消息本身 + 本轮进行中插入的插话。
  const ownerMsgs = await db
    .select()
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.groupId, gid),
        eq(schema.messages.authorId, "owner"),
        gt(schema.messages.id, ownerMessageId - 1),
      ),
    )
    .orderBy(asc(schema.messages.id))
    .limit(500);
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
  const contexts = (
    await db
      .select()
      .from(schema.roundContexts)
      .where(inArray(schema.roundContexts.ownerMessageId, sourceIds))
  ).sort((a, b) => a.ownerMessageId - b.ownerMessageId);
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
  const attachments = (
    await db
      .select()
      .from(schema.messageAttachments)
      .where(inArray(schema.messageAttachments.messageId, sourceIds))
  ).sort((a, b) => a.id - b.id);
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

const MESSAGE_PAGE_SIZE = 100;

function versionHash(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

type MessageRow = typeof schema.messages.$inferSelect;
type AttachmentRow = typeof schema.messageAttachments.$inferSelect;

/* 删除逻辑定版（2026-12-22 群主确认）：
   - 对话框删除消息（单条/多选）只删对话记录：图片删压缩图+
     大图版，真原图源文件保留云端、仍在顶部记录可看可下载
     （所在消息没了，不能定位）；文件删对话对应记录，文件
     源文件同样保留记录。旧图片无真原图时以现有大图版为源
     文件保留（只删压缩图，记录打开时补生成）。
   - 群聊设置清空对话同理不动源文件（附件整行保留在记录）。
   - 只有顶部记录里删除附件才真正删源文件：三版+源文件
     全删、聊天同步消失。
   sourceOnly 的存法：blobKey 改指真原图 key、thumb 清空，
   不加列不迁移；记录再生后 blobKey 指回新大图版。 */
function isSourceOnly(row: {
  kind: string;
  blobKey: string;
  originalBlobKey: string | null;
}): boolean {
  return (
    row.kind === "image" &&
    row.originalBlobKey !== null &&
    row.blobKey === row.originalBlobKey
  );
}

/* 对话框删消息时把附件收成只剩源文件：先补发送者/时间快照
   并改行（记录页靠快照显示分组），再删压缩图/大图版 blob；
   反过来中间一瞬间记录会读到指向已删 blob 的行。提取文字/
   图片描述是对话资料，一并清掉，不随源文件留在记录里。 */
async function stripAttachmentsToSource(
  ctx: Ctx,
  rows: AttachmentRow[],
  parentById: Map<number, MessageRow>,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  for (const row of rows) {
    const parent = parentById.get(row.messageId);
    const derivedKeys: string[] = [];
    if (row.kind === "image") {
      if (row.thumbBlobKey) derivedKeys.push(row.thumbBlobKey);
      if (row.originalBlobKey && row.blobKey !== row.originalBlobKey) {
        derivedKeys.push(row.blobKey);
      }
    }
    await db
      .update(schema.messageAttachments)
      .set({
        authorId: row.authorId ?? parent?.authorId ?? null,
        messageCreatedAt: row.messageCreatedAt ?? parent?.createdAt ?? null,
        extractedText: "",
        ...(row.kind === "image"
          ? {
              thumbBlobKey: null,
              blobKey: row.originalBlobKey ?? row.blobKey,
            }
          : {}),
      })
      .where(eq(schema.messageAttachments.id, row.id));
    for (const key of [...new Set(derivedKeys)]) {
      await ctx.blobs.delete(key).catch(() => undefined);
    }
  }
}

async function mapMessages(
  ctx: Ctx,
  rows: MessageRow[],
): Promise<z.infer<typeof messageSchema>[]> {
  if (rows.length === 0) return [];
  const db = ctx.db<typeof schema>();
  const attachmentRows = await db
    .select()
    .from(schema.messageAttachments)
    .where(
      inArray(
        schema.messageAttachments.messageId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(schema.messageAttachments.id));
  const byMessage = new Map<number, z.infer<typeof attachmentSchema>[]>();
  for (const row of attachmentRows) {
    const list = byMessage.get(row.messageId) ?? [];
    list.push({
      id: row.id,
      kind: row.kind,
      name: row.name,
      mimeType: row.mimeType,
      size: row.size,
      url: await ctx.blobs.getUrl(row.blobKey),
      thumbUrl: row.thumbBlobKey
        ? await ctx.blobs.getUrl(row.thumbBlobKey)
        : null,
      originalUrl: row.originalBlobKey
        ? await ctx.blobs.getUrl(row.originalBlobKey)
        : null,
      sourceOnly: isSourceOnly(row),
      originalName: row.originalName,
      originalSize: row.originalSize,
      width: row.width,
      height: row.height,
      status: row.status,
      error: row.error,
    });
    byMessage.set(row.messageId, list);
  }
  return rows.map((m) => ({
    id: m.id,
    authorId: m.authorId,
    text: m.text,
    isInterjection: m.isInterjection,
    attachments: byMessage.get(m.id) ?? [],
    mapCard: parseMapCard(m.mapCardJson),
    createdAt: m.createdAt.toISOString(),
  }));
}

async function messageStats(ctx: Ctx, groupId?: number) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const totalRows = await db
    .select({ n: sql<number>`count(*)` })
    .from(schema.messages)
    .where(eq(schema.messages.groupId, gid));
  const recentRows = await db
    .select({ n: sql<number>`count(*)` })
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.groupId, gid),
        sql`${schema.messages.createdAt} >= ${weekAgo}`,
      ),
    );
  const authorRows = await db
    .select({
      authorId: schema.messages.authorId,
      n: sql<number>`count(*)`,
    })
    .from(schema.messages)
    .where(eq(schema.messages.groupId, gid))
    .groupBy(schema.messages.authorId);
  return {
    totalMessages: Number(totalRows[0]?.n ?? 0),
    recentMessages: Number(recentRows[0]?.n ?? 0),
    authorCounts: authorRows.map((r) => ({
      authorId: r.authorId,
      count: Number(r.n),
    })),
  };
}

async function loadMembersAndSettings(ctx: Ctx, groupId?: number) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  // 三区排序：群主固定第一位，在线区前、待命区中、离线区后，
  // 区内按保存的 sortOrder。读取不写库（轮询保持只读），落库由
  // 迁移 0012 与各变更点的 renormalizeSeats 维护。
  const memberRows = zoneSorted(
    await db
      .select()
      .from(schema.members)
      .where(eq(schema.members.groupId, gid)),
  );
  const setting = await getSettingRow(ctx, gid);
  const pendingTurns = await db
    .select()
    .from(schema.mentionTurns)
    .where(
      and(
        eq(schema.mentionTurns.groupId, gid),
        eq(schema.mentionTurns.status, "pending"),
      ),
    )
    .orderBy(asc(schema.mentionTurns.id));
  const conversationActive =
    pendingTurns.length > 0 || setting?.huangdouReplyState === "pending";
  const claimBusy =
    setting?.huangdouReplyState === "pending" &&
    Date.now() - (setting.huangdouReplyRequestedAt?.getTime() ?? 0) <=
      REPLY_STALE_MS;
  // 插队队列展示：对话进行中显示中途插队等待名单（按点击先后），
  // 无对话时显示开始前排好的插队顺序。
  const priorityQueue = conversationActive
    ? waitingMidTurns(pendingTurns, claimBusy).map((t) => t.memberId)
    : parsePriorityQueue(setting);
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
      // 页面只加载 256px 显示版；没有显示版（旧头像未优化）回退原图。
      avatarUrl:
        m.avatarDisplayBlobKey || m.avatarBlobKey
          ? await ctx.blobs.getUrl(
              (m.avatarDisplayBlobKey ?? m.avatarBlobKey) as string,
            )
          : null,
      avatarOptimized: !m.avatarBlobKey || Boolean(m.avatarDisplayBlobKey),
      tone: m.tone || "平和",
      toneInstruction: m.toneInstruction || "",
      // 对外 sortOrder 即三区显示顺序（与落库值一致，防御存量偏差）。
      sortOrder: index,
    })),
  );
  const settings: State["settings"] = {
    discussionMethod: setting?.discussionMethod ?? "逐句讨论",
    discussionConfigs: parseDiscussionConfigs(setting?.discussionConfigs),
    priorityMemberId: priorityQueue[0] ?? null,
    priorityQueue,
    priorityRequestedAt: setting?.priorityRequestedAt?.toISOString() ?? null,
    replyState: setting?.huangdouReplyState ?? "idle",
    conversationActive,
    replyMemberId: setting?.replyMemberId ?? null,
    replyTargetMessageId: setting?.huangdouReplyTargetId ?? null,
    groupId: gid,
    groupTitle: setting?.groupTitle || "AI 群聊",
    groupRemark: setting?.groupRemark ?? "",
    groupAvatarUrl:
      setting?.groupAvatarDisplayBlobKey || setting?.groupAvatarBlobKey
        ? await ctx.blobs.getUrl(
            (setting.groupAvatarDisplayBlobKey ??
              setting.groupAvatarBlobKey) as string,
          )
        : null,
    deleteButtonLabel: setting?.deleteButtonLabel || "滚犊子",
  };
  return { members, settings };
}

/* 队列空转推进：并行组（轮流按完成先后/混乱）全员离线跳过后，
   下一轮段落没人回填触发推进，靠轮询补推；有人在答（认领忙或
   并行已唤醒）时绝不插手，顺序/插队/插话语义不变。 */
async function maybeAdvanceIdle(
  ctx: Ctx,
  groupId?: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const setting = await getSettingRow(ctx, gid);
  if (!setting || setting.huangdouReplyState === "pending") return;
  const pending = await db
    .select()
    .from(schema.mentionTurns)
    .where(
      and(
        eq(schema.mentionTurns.groupId, gid),
        eq(schema.mentionTurns.status, "pending"),
      ),
    )
    .orderBy(asc(schema.mentionTurns.id))
    .limit(50);
  if (pending.length === 0) return;
  if (pending.some((t) => t.spawnedAt !== null)) return;
  await advanceConversation(ctx, "message", gid);
}

/* 切走的群聊对话不中断：轮询顺带推进其他群聊空转的队列
   （有人在答的群聊不插手），各群聊按自己的设置/成员推进。 */
async function advanceOtherGroupsIdle(
  ctx: Ctx,
  exceptGroupId: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ groupId: schema.mentionTurns.groupId })
    .from(schema.mentionTurns)
    .where(eq(schema.mentionTurns.status, "pending"))
    .groupBy(schema.mentionTurns.groupId);
  for (const row of rows) {
    if (row.groupId === exceptGroupId) continue;
    try {
      await reconcileReplyState(ctx, true, row.groupId);
      await maybeAdvanceIdle(ctx, row.groupId);
    } catch {
      // 单个群聊推进失败不拖垮当前群聊的读取。
    }
  }
}

async function loadState(ctx: Ctx, groupId?: number): Promise<State> {
  const gid = await resolveGroupId(ctx, groupId);
  await ensureSeed(ctx, gid);
  // 推进对话失败不能拖垮读状态：页面先正常显示，下一轮轮询再补推。
  try {
    await reconcileReplyState(ctx, true, gid);
    await maybeAdvanceIdle(ctx, gid);
    await advanceOtherGroupsIdle(ctx, gid);
  } catch {
    // 静默，下次轮询重试推进。
  }
  const db = ctx.db<typeof schema>();
  const { members, settings } = await loadMembersAndSettings(ctx, gid);
  // 只取最新约 100 条（倒序取、再正序呈现）；更早的上滑分段加载。
  // 修掉旧 limit(1000) 升序取最旧、超 1000 条新消息不显示的隐患。
  const latest = await db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.groupId, gid))
    .orderBy(desc(schema.messages.id))
    .limit(MESSAGE_PAGE_SIZE);
  const rows = [...latest].reverse();
  const stats = await messageStats(ctx, gid);
  const setting = await getSettingRow(ctx, gid);
  return {
    members,
    settings,
    messages: await mapMessages(ctx, rows),
    stats,
    sync: {
      membersVersion: versionHash(members),
      settingsVersion: versionHash(settings),
      latestMessageId: rows[rows.length - 1]?.id ?? 0,
      oldestMessageId: rows[0]?.id ?? 0,
      totalMessages: stats.totalMessages,
      hasOlder: stats.totalMessages > rows.length,
      recordsVersion: setting?.recordsVersion ?? 0,
    },
  };
}

/* 增量轮询：只回变化。消息按 sinceMessageId 只回新增；成员/设置
   版本没变回 null。无变化时就是一个极小包。游标对不上（清空/
   换库/latest 比本地还小）时 reset 并回最新窗口整体替换。 */
async function loadPollState(
  ctx: Ctx,
  args: {
    sinceMessageId: number;
    membersVersion: string;
    settingsVersion: string;
    recordsVersion?: number;
    groupId?: number;
  },
): Promise<PollState> {
  const gid = await activeGroupId(ctx);
  await ensureSeed(ctx, gid);
  // 推进对话失败不能拖垮读状态：页面先正常显示，下一轮轮询再补推。
  try {
    await reconcileReplyState(ctx, true, gid);
    await maybeAdvanceIdle(ctx, gid);
    await advanceOtherGroupsIdle(ctx, gid);
  } catch {
    // 静默，下次轮询重试推进。
  }
  const db = ctx.db<typeof schema>();
  const { members, settings } = await loadMembersAndSettings(ctx, gid);
  const membersVersion = versionHash(members);
  const settingsVersion = versionHash(settings);
  const stats = await messageStats(ctx, gid);
  const latestRows = await db
    .select({ id: schema.messages.id })
    .from(schema.messages)
    .where(eq(schema.messages.groupId, gid))
    .orderBy(desc(schema.messages.id))
    .limit(1);
  const latestMessageId = latestRows[0]?.id ?? 0;
  const setting = await getSettingRow(ctx, gid);
  const recordsVersion = setting?.recordsVersion ?? 0;
  // 顶部记录删过附件/空消息：增量包带不走删除，reset 回最新
  // 窗口整体替换，另一端同步消失（更早历史可再上滑加载）。
  // 另一端切了群聊（groupId 对不上）同样 reset 整体换成新群聊。
  const reset =
    (args.groupId !== undefined && args.groupId !== gid) ||
    args.sinceMessageId > latestMessageId ||
    (args.recordsVersion !== undefined &&
      args.recordsVersion !== recordsVersion);
  let rows: MessageRow[];
  if (reset) {
    const latest = await db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.groupId, gid))
      .orderBy(desc(schema.messages.id))
      .limit(MESSAGE_PAGE_SIZE);
    rows = [...latest].reverse();
  } else {
    // 除新增消息外，近两分钟的消息与附件描述还没就绪（pending）
    // 的消息也带回刷新：图片三版先落库、描述后补，另一端先同步
    // 压缩图秒显，随后状态 pending→done/failed 也要跟上，不能
    // 只靠新消息 id 增量（附件后补时消息 id 已经越过游标）。
    const pendingAttachmentRows = await db
      .select({ messageId: schema.messageAttachments.messageId })
      .from(schema.messageAttachments)
      .where(
        and(
          eq(schema.messageAttachments.groupId, gid),
          eq(schema.messageAttachments.status, "pending"),
        ),
      );
    const pendingMessageIds = [
      ...new Set(pendingAttachmentRows.map((r) => r.messageId)),
    ];
    const recentSince = new Date(Date.now() - 2 * 60 * 1000);
    rows = await db
      .select()
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.groupId, gid),
          or(
            gt(schema.messages.id, args.sinceMessageId),
            sql`${schema.messages.createdAt} >= ${recentSince.getTime()}`,
            ...(pendingMessageIds.length > 0
              ? [inArray(schema.messages.id, pendingMessageIds)]
              : []),
          ),
        ),
      )
      .orderBy(asc(schema.messages.id))
      .limit(500);
  }
  const oldestRows = await db
    .select({ id: schema.messages.id })
    .from(schema.messages)
    .where(eq(schema.messages.groupId, gid))
    .orderBy(asc(schema.messages.id))
    .limit(1);
  return {
    members: membersVersion === args.membersVersion ? null : members,
    settings: settingsVersion === args.settingsVersion ? null : settings,
    messages: await mapMessages(ctx, rows),
    stats,
    sync: {
      membersVersion,
      settingsVersion,
      latestMessageId,
      oldestMessageId: oldestRows[0]?.id ?? 0,
      totalMessages: stats.totalMessages,
      hasOlder: stats.totalMessages > MESSAGE_PAGE_SIZE,
      recordsVersion,
    },
    reset,
  };
}
async function getMember(ctx: Ctx, id: string, groupId?: number) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const rows = await db
    .select()
    .from(schema.members)
    .where(and(eq(schema.members.groupId, gid), eq(schema.members.id, id)));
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

async function getSettingRow(ctx: Ctx, groupId?: number) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const rows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.id, gid));
  return rows[0] ?? null;
}

/* 方舟 API 成员那一段失败收尾：原子标记 failed + 系统提示
   「暂时没接上」+ 清插队 + 推 handled。调用方负责释放回复认领
   并推进队列。已处理过的 turn 返回 false，不重复写提示。 */
async function failApiTurnInternal(
  ctx: Ctx,
  turn: {
    id: number;
    groupId: number;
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
    groupId: turn.groupId,
    authorId: "system",
    text: `${turn.displayName} 暂时没接上`,
  });
  const setting = await getSettingRow(ctx, turn.groupId);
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
      turn.groupId,
    );
  }
  await maybeAdvanceHandled(ctx, turn.ownerMessageId, turn.groupId);
  return true;
}

/* 释放单飞回复认领（只释放自己成员的那份），让队列能继续推进。 */
async function releaseReplyClaim(
  ctx: Ctx,
  memberId: string,
  groupId?: number,
) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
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
        eq(schema.settings.id, gid),
        eq(schema.settings.replyMemberId, memberId),
      ),
    );
}

/* 地图准备段失败收尾：发一张「没查到」数据卡、标记本轮地图失败、
   释放认领，调用方推进队列——成员照常回答并说明没查到，不卡整轮。 */
async function failMapPrepareInternal(
  ctx: Ctx,
  turn: {
    id: number;
    groupId: number;
    ownerMessageId: number;
    configJson?: string;
  },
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
    groupId: turn.groupId,
    authorId: "map",
    text: card.title,
    mapCardJson: JSON.stringify(card),
  });
  await releaseReplyClaim(ctx, "huangdou", turn.groupId);
  // 中途插入的地图段挂在插话消息上：handled 推进归本轮触发消息
  // 的发言段管，这里推进会把还没答完的本轮误标已处理。
  if (!parseTurnConfig(turn.configJson).midRoundPrepare) {
    await maybeAdvanceHandled(ctx, turn.ownerMessageId, turn.groupId);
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
async function reconcileReplyState(
  ctx: Ctx,
  advanceAfter = true,
  groupId?: number,
) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const setting = await getSettingRow(ctx, gid);
  if (!setting) return;
  // 并行唤醒的段落超时未回：方舟 API 成员那段失败跳过不重复刷
  // 额度；黄豆那段清掉唤醒标记，推进时重新唤醒他。
  const spawnedTurns = await db
    .select()
    .from(schema.mentionTurns)
    .where(
      and(
        eq(schema.mentionTurns.groupId, gid),
        eq(schema.mentionTurns.status, "pending"),
      ),
    )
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
    await advanceConversation(ctx, "message", gid);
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
    .where(
      and(
        eq(schema.mentionTurns.groupId, gid),
        eq(schema.mentionTurns.status, "pending"),
      ),
    )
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
    if (advanceAfter) await advanceConversation(ctx, "message", gid);
    return;
  }
  if (setting.replyMemberId && isApiMember(setting.replyMemberId)) {
    const apiMemberId = setting.replyMemberId;
    const turns = await db
      .select()
      .from(schema.mentionTurns)
      .where(
        and(
          eq(schema.mentionTurns.groupId, gid),
          eq(schema.mentionTurns.status, "pending"),
        ),
      )
      .orderBy(asc(schema.mentionTurns.id));
    const turn = turns.find(
      (t) =>
        t.memberId === apiMemberId &&
        t.status === "pending" &&
        (setting.huangdouReplyTargetId === null ||
          t.ownerMessageId === setting.huangdouReplyTargetId),
    );
    if (turn) await failApiTurnInternal(ctx, turn);
    await releaseReplyClaim(ctx, apiMemberId, gid);
    if (advanceAfter) await advanceConversation(ctx, "message", gid);
    return;
  }
  await db
    .update(schema.settings)
    .set({ huangdouReplyState: "failed" })
    .where(
      and(eq(schema.settings.id, gid), eq(schema.settings.huangdouReplyState, "pending")),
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
  groupId?: number,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const members = await db
    .select()
    .from(schema.members)
    .where(eq(schema.members.groupId, gid));
  const parsed = parseMentionTurns(text, members);
  const setting = await getSettingRow(ctx, gid);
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
    groupId: number;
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
          groupId: gid,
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
      groupId: gid,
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
        groupId: gid,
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
    if (queue.length > 0) await savePriorityQueue(ctx, [], gid);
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
      groupId: gid,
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
  if (queue.length > 0) await savePriorityQueue(ctx, [], gid);
  return true;
}

/* 某条群主消息的 turn 全部执行完后，把 handled 推过它——但不能越过
   更早的、还没被黄豆回答的无 turn 消息（legacy 路径），免得跳答。 */
async function maybeAdvanceHandled(
  ctx: Ctx,
  ownerMessageId: number,
  groupId?: number,
) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const setting = await getSettingRow(ctx, gid);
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
  const msgs = await db
    .select()
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.groupId, gid),
        eq(schema.messages.authorId, "owner"),
        gt(schema.messages.id, setting.huangdouLastHandledOwnerId),
        lt(schema.messages.id, ownerMessageId + 1),
      ),
    )
    .orderBy(asc(schema.messages.id));
  const turnRows = msgs.length
    ? await db
        .select({ ownerMessageId: schema.mentionTurns.ownerMessageId })
        .from(schema.mentionTurns)
        .where(
          inArray(
            schema.mentionTurns.ownerMessageId,
            msgs.map((m) => m.id),
          ),
        )
    : [];
  const turnOwnerIds = new Set(turnRows.map((t) => t.ownerMessageId));
  const members = await db
    .select()
    .from(schema.members)
    .where(eq(schema.members.groupId, gid));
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
    .where(eq(schema.settings.id, gid));
}

/**
 * Single-flight claim on the settings row, then spawn the owner's
 * own Muse agent: 黄豆本人回答、地图准备、方舟 5 位轻量编排
 * （服务端组上下文，agent 只调用+回填）共用同一套认领语义：
 * 并发触发至多一份认领，超时认领可接管，replyMemberId 让页面
 * 显示谁在回复、失败处理知道跳过谁。@ 排班逻辑层完全不动。
 */
async function claimReply(
  ctx: Ctx,
  memberId: string,
  targetOwnerId: number,
  parallelTurnId?: number,
  groupId?: number,
): Promise<number | null> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const now = new Date();
  const staleBefore = new Date(now.getTime() - REPLY_STALE_MS);
  // 轮流「按完成先后」/混乱同轮并行：认领落在 turn 的 spawnedAt
  // 上，不占单飞认领，同轮其他人可同时开口，谁先答完谁先显示。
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
    if (claimedTurn.length === 0) return null;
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
          eq(schema.settings.id, gid),
          ne(schema.settings.huangdouReplyState, "pending"),
        ),
      );
    return Date.now();
  }
  const claimed = await db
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
        eq(schema.settings.id, gid),
        or(
          ne(schema.settings.huangdouReplyState, "pending"),
          isNull(schema.settings.huangdouReplyRequestedAt),
          lt(schema.settings.huangdouReplyRequestedAt, staleBefore),
        ),
      ),
    )
    .returning({ attempts: schema.settings.huangdouReplyAttempts });
  return claimed[0]?.attempts ?? null;
}

async function claimAndSpawnReply(
  ctx: Ctx,
  memberId: string,
  targetOwnerId: number,
  dedupeSuffix: string,
  taskMessage: string,
  parallelTurnId?: number,
  expectsAction = "postMemberMessage",
  groupId?: number,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const attempts = await claimReply(
    ctx,
    memberId,
    targetOwnerId,
    parallelTurnId,
    gid,
  );
  if (attempts === null) return false;
  const markFailed = async () => {
    if (expectsAction === "completeMapQuery") {
      const turns = await db
        .select()
        .from(schema.mentionTurns)
        .where(
          and(
            eq(schema.mentionTurns.groupId, gid),
            eq(schema.mentionTurns.status, "pending"),
          ),
        )
        .orderBy(asc(schema.mentionTurns.id));
      const turn = turns.find(
        (t) => t.kind === "prepare" && t.ownerMessageId === targetOwnerId,
      );
      if (turn) await failMapPrepareInternal(ctx, turn);
      await advanceConversation(ctx, "message", gid);
      return;
    }
    await db
      .update(schema.settings)
      .set({ huangdouReplyState: "failed" })
      .where(
        and(
          eq(schema.settings.id, gid),
          eq(schema.settings.huangdouReplyState, "pending"),
          eq(schema.settings.huangdouReplyTargetId, targetOwnerId),
        ),
      );
  };
  try {
    const result = await ctx.agent.spawnTask(taskMessage, {
      expectsAction,
      dedupeKey: `${memberId}-reply-${dedupeSuffix}-${attempts}`,
    });
    if (result.ok) {
      if (parallelTurnId !== undefined) return true;
      await db
        .update(schema.settings)
        .set({ huangdouReplyTaskId: result.taskId })
        .where(
          and(
            eq(schema.settings.id, gid),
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

/* 服务端组上下文（性能第二档）：按设计框 contextLimit 截最近 N 条
   （null=不设上限），盲答只取截止 id 以内 + 群主插话，系统胶囊/
   地图卡省略。每行「名字：内容」，名字用当前显示名。黄豆任务与
   方舟轻量编排共用，不再让 agent 读全量 getState 自己组。 */
async function buildContextLines(
  ctx: Ctx,
  members: { id: string; displayName: string }[],
  config: TurnConfigSnapshot,
  blindCutoffId: number | null,
  groupId?: number,
): Promise<string[]> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const fetchLimit =
    config.contextLimit === null
      ? 2000
      : Math.min(2000, Math.max(config.contextLimit * 3, config.contextLimit + 60));
  const latest = await db
    .select()
    .from(schema.messages)
    .where(eq(schema.messages.groupId, gid))
    .orderBy(desc(schema.messages.id))
    .limit(fetchLimit);
  const nameOf = (id: string) =>
    id === "owner"
      ? (members.find((m) => m.id === "owner")?.displayName ?? "群主")
      : (members.find((m) => m.id === id)?.displayName ?? id);
  const rows = [...latest]
    .reverse()
    .filter((m) => m.authorId !== "system" && m.authorId !== "map")
    // 演示记录只供记录查询测试，永不喂给成员当上下文。
    .filter((m) => !(m.id < 0 && m.text.startsWith(DEMO_PREFIX)))
    .filter(
      (m) =>
        blindCutoffId === null ||
        m.id <= blindCutoffId ||
        (m.authorId === "owner" && m.isInterjection),
    );
  const sliced =
    config.contextLimit === null ? rows : rows.slice(-config.contextLimit);
  return sliced.map((m) => `${nameOf(m.authorId)}：${m.text.slice(0, 4000)}`);
}

/**
 * 方舟 API 成员轻量编排（性能第二档）：服务端直连验证不通——
 * privileged 宿主没有 custom.doubao 安全连接的 helper 与凭据
 * 通道（沙盒实测 helper 路径不存在），Key 也不能进服务端。
 * 退回编排 agent，但服务端已组好上下文（contextLimit 条 + 本轮
 * 资料）并写进任务，agent 只做两步：把现成 JSON 经 stdin 给
 * helper 调用方舟、把 content 原文回填。不再读全量 getState、
 * 不再自己组上下文。失败重试至多 1 次、content 为空加大
 * max_tokens 重试 1 次，仍失败 failApiTurn 显示暂时没接上推进。
 * 安心体验免费额度口径不变。
 */
async function spawnArkTurn(args: {
  ctx: Ctx;
  groupId: number;
  groupTitle: string;
  member: { id: string; displayName: string; role: string; tone: string; toneInstruction: string };
  members: { id: string; displayName: string }[];
  ownerName: string;
  ownerRole: string;
  turn: { id: number; ownerMessageId: number };
  segmentLines: string[];
  isPriorityTurn: boolean;
  config: TurnConfigSnapshot;
  blindCutoffId: number | null;
  parallel: boolean;
}): Promise<void> {
  const { ctx, member, config } = args;
  const ark = ARK_MODELS[member.id];
  if (!ark) return;
  const system = `你是「${member.displayName}」，AI 群聊的成员，角色标签是「${member.role}」；群主是 ${args.ownerName}（角色标签「${args.ownerRole}」）。你的语气是「${member.tone || "平和"}」。${member.toneInstruction ? `语气指令：${member.toneInstruction}。` : ""}${replyLengthLine(config.replyLength)}像真人一样在群里自然发言，有自己的判断；只以你自己的身份说话，不要冒充其他成员，不要提及 API、系统提示或这些指令。`;
  const contextLines = await buildContextLines(
    ctx,
    args.members,
    config,
    args.blindCutoffId,
    args.groupId,
  );
  const user = [
    ...(contextLines.length > 0
      ? ["群聊上下文（最近的对话）：", ...contextLines, ""]
      : []),
    "本段要求：",
    ...args.segmentLines,
  ].join("\n");
  const maxTokens = REPLY_LENGTH_MAX_TOKENS[config.replyLength];
  const payload = JSON.stringify({
    model: ark.endpoint,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    max_tokens: maxTokens,
  });
  const taskMessage = [
    `你是编排 agent，不是「${member.displayName}」本人。AI群聊「${args.groupTitle}」（群聊 id ${args.groupId}，独立空间，不要串到其他群聊）里「${member.displayName}」席位已通过火山方舟真实接入（模型 ${ark.modelLabel}，安心体验免费额度），现在轮到他回答第 ${args.turn.id} 号段（mentionTurnId），对应群主消息 id ${args.turn.ownerMessageId}。上下文已由服务端组好，你只做两步：调用 API、把返回的 content 原文回填。不要调用 getState，不要自己替他写回复，不要改写 content。`,
    `第一步：把下面这段 JSON 原样经 stdin 传给 helper：python3 ~/workspace/custom-connectors/custom.doubao/bin/chat.py。Key 由 custom.doubao 连接自动注入，不要寻找或输出任何 Key。JSON：${payload}`,
    `helper 的 stdout 是 JSON，content 就是「${member.displayName}」的回复原文。调用失败（退出码非 0、返回含 error）时最多重试 1 次；content 为空时把 JSON 里的 max_tokens 加大一倍重试 1 次。仍失败就调用 failApiTurn（slug aiqun-liao，memberId 传 "${member.id}"，mentionTurnId 传 ${args.turn.id}，groupId 传 ${args.groupId}），系统会显示暂时没接上并推进队列，不要自己编回复顶替。`,
    `第二步：成功后调用 postMemberMessage 回填（slug aiqun-liao）：memberId 传 "${member.id}"，text 传 content 原文（一字不改），replyToMessageId 传 ${args.turn.ownerMessageId}，mentionTurnId 传 ${args.turn.id}，groupId 传 ${args.groupId}，isPriorityReply 传 ${args.isPriorityTurn ? "true" : "false"}。只发这一条，不要在主聊天另行汇报。`,
  ].join("\n");
  await claimAndSpawnReply(
    ctx,
    member.id,
    args.turn.ownerMessageId,
    `turn-${args.turn.id}`,
    taskMessage,
    args.parallel ? args.turn.id : undefined,
    "postMemberMessage",
    args.groupId,
  );
}

function huangdouTaskHeader(
  huangdou: { displayName: string; role: string; tone: string; toneInstruction: string },
  ownerName: string,
  ownerRole: string,
  groupId: number,
  groupTitle: string,
): string[] {
  return [
    `你是黄豆本人（群主 ${ownerName} 的主聊天助手），你在群里的显示名是「${huangdou.displayName}」、角色标签是「${huangdou.role}」，群主的角色标签是「${ownerRole}」。角色只是可自定义的显示标签，身份按内部 id 判断。现在要回复 AI群聊「${groupTitle}」（群聊 id ${groupId}，独立空间，只看这个群聊的上下文，不要串到其他群聊）里群主的消息。这不是角色扮演，也不要用任何外部模型冒充你自己；群里以当前显示名自称。你的语气是「${huangdou.tone || "温柔"}」。${huangdou.toneInstruction ? `语气指令：${huangdou.toneInstruction}。` : ""}`,
    "上下文已由服务端按设计框截好附在下面，不用再调用 getState 读全量。成员状态里的「在线」是群主手动选的，不代表实际接入；真正接入的只有你和火山方舟免费额度的 5 个模型（大肥鱼 DeepSeek 经济版、豆包、GLM、Kimi、Character，由方舟 API 回答），其他人被 @ 时系统会显示离线中并跳过。那 5 位的回复由方舟 API 原文产生，你不要替他们回答。",
  ];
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
 *   成员时 spawn 轻量编排（服务端组好上下文写进任务，agent 只
 *   调用方舟并原文回填，不再读全量 getState）；
 * - 入队机制之前的旧群主消息走 legacy 路径，排在 turn 队列之前。
 * 回复进行中（pending 且未超时）时不推进顺序段，保住全局顺序；
 * pending 已超时先 reconcile（API 成员那段失败跳过，不重复刷额度）。
 */
async function advanceConversation(
  ctx: Ctx,
  reason: "message" | "priority",
  groupId?: number,
) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const setting0 = await getSettingRow(ctx, gid);
  if (!setting0) return;
  if (setting0.huangdouReplyState === "pending") {
    const age =
      Date.now() - (setting0.huangdouReplyRequestedAt?.getTime() ?? 0);
    if (age > REPLY_STALE_MS) {
      await reconcileReplyState(ctx, false, gid);
    }
  }
  // 黄豆任务失败后点头像/发消息重试：清掉并行段的唤醒标记重唤醒。
  const settingAfter = await getSettingRow(ctx, gid);
  if (settingAfter?.huangdouReplyState === "failed") {
    const turns = await db
      .select()
      .from(schema.mentionTurns)
      .where(
        and(
          eq(schema.mentionTurns.groupId, gid),
          eq(schema.mentionTurns.status, "pending"),
          eq(schema.mentionTurns.memberId, "huangdou"),
        ),
      );
    for (const turn of turns) {
      if (turn.spawnedAt) {
        await db
          .update(schema.mentionTurns)
          .set({ spawnedAt: null })
          .where(eq(schema.mentionTurns.id, turn.id));
      }
    }
  }

  for (let step = 0; step < 80; step++) {
    const setting = await getSettingRow(ctx, gid);
    if (!setting) return;
    const groupTitle = setting.groupTitle || "AI 群聊";
    const members = await db
      .select()
      .from(schema.members)
      .where(eq(schema.members.groupId, gid));
    const huangdou = members.find((m) => m.id === "huangdou");
    const owner = members.find((m) => m.id === "owner");
    const ownerName = owner?.displayName ?? "群主";
    const ownerRole = owner?.role ?? "群主";
    // 只查相关范围：pending 段 + 最早 pending 所属那轮的全部段
    // （混乱计数/胶囊去重用），不再全表扫描 turns/messages。
    const pendingTurns = await db
      .select()
      .from(schema.mentionTurns)
      .where(
        and(
          eq(schema.mentionTurns.groupId, gid),
          eq(schema.mentionTurns.status, "pending"),
        ),
      )
      .orderBy(asc(schema.mentionTurns.id));
    const pendingTurn = pendingTurns[0];
    const sameRoundTurns = pendingTurn
      ? await db
          .select()
          .from(schema.mentionTurns)
          .where(
            eq(schema.mentionTurns.ownerMessageId, pendingTurn.ownerMessageId),
          )
          .orderBy(asc(schema.mentionTurns.id))
      : [];
    const turnById = new Map<number, (typeof pendingTurns)[number]>();
    for (const t of [...sameRoundTurns, ...pendingTurns]) turnById.set(t.id, t);
    const allTurns = [...turnById.values()].sort((a, b) => a.id - b.id);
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
        await spawnArkTurn({
          ctx,
          groupId: gid,
          groupTitle,
          member: turnMember,
          members,
          ownerName,
          ownerRole,
          turn,
          segmentLines,
          isPriorityTurn,
          config,
          blindCutoffId,
          parallel,
        });
        return;
      }
      if (!huangdou) return;
      const contextLines = await buildContextLines(
        ctx,
        members,
        config,
        blindCutoffId,
        gid,
      );
      const taskMessage = [
        ...huangdouTaskHeader(huangdou, ownerName, ownerRole, gid, groupTitle),
        `本次要回复的群主消息 id 是 ${turn.ownerMessageId}，这是按顺序排到的第 ${turn.id} 号回答段（mentionTurnId）。你之前可能已经回答过同一条消息的其他段落或上一轮，那是正常的，不要因为已有你的回复就跳过这一段。`,
        ...(contextLines.length > 0
          ? ["群聊上下文（服务端按设计框截好）：", ...contextLines]
          : []),
        ...segmentLines,
        ...(blindCutoffId !== null
          ? [
              "盲答范围：上方上下文已由服务端截止到群主这条消息，其他成员本轮的回复不在里面，不要引用或猜测他们说了什么；群主中途插话与本轮资料是补充背景，可以看。",
            ]
          : []),
        "除你和方舟 5 个模型（大肥鱼、豆包、GLM、Kimi、Character）外其他成员尚未实际接入（无论其当前显示名和状态是什么），绝不冒充它们发言，也不要替那 5 位回答；你只以 huangdou 身份发言。排在你前面的没真连接成员已由系统显示离线中。",
        `按你自己的判断和记忆、结合当前语气与指令，调用 postMemberMessage 发一条回复：memberId 传 "huangdou"，replyToMessageId 传 ${turn.ownerMessageId}，mentionTurnId 传 ${turn.id}，groupId 传 ${gid}，isPriorityReply 传 ${isPriorityTurn ? "true" : "false"}。只发这一条，服务端会按 mentionTurnId 防重复；不要在主聊天另行汇报。`,
      ].join("\n");
      await claimAndSpawnReply(
        ctx,
        "huangdou",
        turn.ownerMessageId,
        `turn-${turn.id}`,
        taskMessage,
        parallel ? turn.id : undefined,
        "postMemberMessage",
        gid,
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
          groupId: gid,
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
          gid,
        );
      }
      await maybeAdvanceHandled(ctx, turn.ownerMessageId, gid);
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
          ? `你是 AI群聊「${groupTitle}」（群聊 id ${gid}，独立空间）的编排 agent。群主在对话进行中插入了「地图查询」，现在立刻查一次高德地图，结果发成数据卡进群，资料追加进本轮：还没发言的成员接下来回答时共用同一份真实数据，已经说完的成员不重说，当前发言人不打断。这次插入不新增轮次，你只查地图出卡，不要替任何成员回答。插话消息 id 是 ${prepareTurn.ownerMessageId}，准备段 id（mentionTurnId）是 ${prepareTurn.id}。群主这条插话是：「${prepareTurn.segment}」`
          : `你是 AI群聊「${groupTitle}」（群聊 id ${gid}，独立空间）的编排 agent。群主本轮点开了「地图查询」，现在先查一次高德地图，结果发成数据卡进群，本轮所有发言成员共用同一份真实数据，然后才轮到他们回答。群主消息 id 是 ${prepareTurn.ownerMessageId}，准备段 id（mentionTurnId）是 ${prepareTurn.id}。群主这条消息是：「${prepareTurn.segment}」`,
        "按问题判断查什么，只做一次地图查询（路线需要起终点坐标时，可先用 geocode 把地址转坐标，那是同一次查询的辅助步骤）：问地点/店铺/景点/附近有什么 → poi_search（params: keywords 关键词，city 城市名如有，offset 3）；问怎么走/多远/多久 → 先 geocode 起终点，再按出行方式选 driving/walking/transit（params: origin、destination 为 \"经度,纬度\"）；问天气 → weather（params: city 城市名或 adcode）。问题里没写城市又判断不出来时，不要猜城市，直接按查不到收尾。",
        "调用方式：把 JSON 经 stdin 管道给 helper：python3 ~/workspace/custom-connectors/custom.amap/bin/amap.py，stdin 内容为 {\"op\":\"poi_search|geocode|regeo|driving|walking|transit|weather\",\"params\":{...}}。Key 由 custom.amap 连接自动注入，不要寻找、输出或写入任何 Key。返回 JSON 先看 status 与 infocode：status 为 \"1\" 且 infocode 为 \"10000\" 才是成功；地点结果含 name、address、location、tel、biz_ext 里的 rating 与 open_time（有才写）。",
        `查完调用 completeMapQuery 回填（slug aiqun-liao）：mentionTurnId 传 ${prepareTurn.id}，ownerMessageId 传 ${prepareTurn.ownerMessageId}，groupId 传 ${gid}。成功时 status 传 "done"，title 传简短标题（如「故宫博物院 · 高德地图」或「北京东城天气 · 高德地图」），lines 传 2 到 5 行卡片要点（地点名/地址/评分/开放时间，或路线距离与耗时，或天气现象/温度/风向风力，只写高德返回的真实字段，没有的不要编），contextText 传给成员看的完整真实数据摘要（一两百字，含关键数字）。查不到、报错、城市不明时 status 传 "failed"，title 传「地图查询没查到」，lines 传一行说明，contextText 传空字符串。只调用这一次 completeMapQuery，不要自己发群消息，不要替成员回答，不要在主聊天另行汇报。`,
      ].join("\n");
      await claimAndSpawnReply(
        ctx,
        "huangdou",
        prepareTurn.ownerMessageId,
        `map-${prepareTurn.id}`,
        taskMessage,
        undefined,
        "completeMapQuery",
        gid,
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
          await maybeAdvanceHandled(ctx, pendingTurn.ownerMessageId, gid);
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
    const lastHuangdouRows = await db
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.groupId, gid),
          eq(schema.messages.authorId, "huangdou"),
        ),
      )
      .orderBy(desc(schema.messages.id))
      .limit(1);
    const lastHuangdouId = lastHuangdouRows[0]?.id ?? 0;
    const coveredRows = lastHuangdouId
      ? await db
          .select({ id: schema.messages.id })
          .from(schema.messages)
          .where(
            and(
              eq(schema.messages.groupId, gid),
              eq(schema.messages.authorId, "owner"),
              lt(schema.messages.id, lastHuangdouId),
            ),
          )
          .orderBy(desc(schema.messages.id))
          .limit(1)
      : [];
    const coveredBeforeReply = coveredRows[0]?.id ?? 0;
    const handled = Math.max(setting.huangdouLastHandledOwnerId, coveredBeforeReply);
    const ownerMsgsAfterHandled = await db
      .select()
      .from(schema.messages)
      .where(
        and(
          eq(schema.messages.groupId, gid),
          eq(schema.messages.authorId, "owner"),
          gt(schema.messages.id, handled),
        ),
      )
      .orderBy(asc(schema.messages.id))
      .limit(200);
    const legacyTurnRows = ownerMsgsAfterHandled.length
      ? await db
          .select({ ownerMessageId: schema.mentionTurns.ownerMessageId })
          .from(schema.mentionTurns)
          .where(
            inArray(
              schema.mentionTurns.ownerMessageId,
              ownerMsgsAfterHandled.map((m) => m.id),
            ),
          )
      : [];
    const turnOwnerIds = new Set(legacyTurnRows.map((t) => t.ownerMessageId));
    // Legacy 候选：未回复、无 turn、且需要黄豆回答的群主消息；
    // 只看排在最早 pending turn 之前的，保住全局顺序。
    const legacyCandidates = ownerMsgsAfterHandled.filter((m) => {
      // 插话永不作为新一轮触发：对话结束后也不会被 legacy 捡起来答。
      if (m.isInterjection) return false;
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
      const legacyContext = await buildContextLines(
        ctx,
        members,
        { ...currentConfig },
        null,
        gid,
      );
      const taskMessage = [
        ...huangdouTaskHeader(huangdou, ownerName, ownerRole, gid, groupTitle),
        `本次要回复的群主消息 id 是 ${latest.id}，连同它之前所有尚未回复的群主消息一起，用一条回复回应。服务端已核对这条尚未被你回复，不要重复发。`,
        ...(legacyContext.length > 0
          ? ["群聊上下文（服务端按设计框截好）：", ...legacyContext]
          : []),
        ...(assignmentLines.length > 0
          ? assignmentLines
          : [
              "遵守群主选择的讨论方法：逐句讨论＝看最新消息、按顺序发言；轮流讨论＝只回答群主这一句，不引用其他成员本轮的回复；混乱讨论＝可以自由插队发言。",
            ]),
        ...(await roundContextLines(ctx, latest.id)),
        replyLengthLine(currentConfig.replyLength),
        contextLine(currentConfig.contextLimit),
        "除你和方舟 5 个模型（大肥鱼、豆包、GLM、Kimi、Character）外其他成员尚未实际接入（无论其当前显示名和状态是什么），绝不冒充它们发言，也不要替那 5 位回答；你只以 huangdou 身份发言。",
        `按你自己的判断和记忆、结合当前语气与指令，调用 postMemberMessage 发一条回复：memberId 传 "huangdou"，replyToMessageId 传 ${latest.id}，groupId 传 ${gid}，isPriorityReply 传 ${isPriority ? "true" : "false"}。只发这一条，不要在主聊天另行汇报。`,
      ].join("\n");
      await claimAndSpawnReply(
        ctx,
        "huangdou",
        latest.id,
        `${latest.id}`,
        taskMessage,
        undefined,
        "postMemberMessage",
        gid,
      );
      return;
    }
    if (!pendingTurn) {
      // 队列已空：把 handled 推过 turn 全部执行完的 @ 消息。
      const maxTurnRows = await db
        .select({
          n: sql<number>`coalesce(max(${schema.mentionTurns.ownerMessageId}), 0)`,
        })
        .from(schema.mentionTurns)
        .where(eq(schema.mentionTurns.groupId, gid));
      const maxTurnOwner = Number(maxTurnRows[0]?.n ?? 0);
      if (maxTurnOwner > 0) {
        await maybeAdvanceHandled(ctx, maxTurnOwner, gid);
      }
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

/* 头像一趟保存（性能第一档）：客户端已压成约 256px 方形
   WebP/JPEG 小图，保存时字段与头像同一请求。服务端存原图 +
   显示版（小图两者同键；大图经 makeAvatarDisplay 生成显示版），
   页面只加载显示版，原图保留可回退。成员头像默认写 members 行；
   群聊头像传 apply 写 settings 行，存图/清理逻辑同一套。 */
async function storeAvatar(
  ctx: Ctx,
  memberId: string,
  avatar: { dataBase64: string; mimeType: string },
  previous: {
    avatarBlobKey: string | null;
    avatarDisplayBlobKey: string | null;
  },
  apply?: (key: string, displayKey: string | null) => Promise<void>,
  groupId?: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const extByMime: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  const ext = extByMime[avatar.mimeType];
  if (!ext) throw new Error("只支持 JPG、PNG、WebP 或 GIF 头像");
  const bytes = Buffer.from(avatar.dataBase64, "base64");
  if (bytes.length === 0 || bytes.length > 4_500_000) {
    throw new Error("头像图片太大了，请换一张小一点的");
  }
  // 头像原件按群聊分开存，删一个群聊的头像不碰另一个群聊的。
  const key = `avatars/g${gid}/${memberId}/${Date.now()}.${ext}`;
  await ctx.blobs.put(key, bytes, { contentType: avatar.mimeType });
  let displayKey: string | null = null;
  if (bytes.length <= 120_000 && avatar.mimeType !== "image/gif") {
    displayKey = key;
  } else {
    try {
      const made = await ctx.executePrivileged(privileged.makeAvatarDisplay, {
        dataBase64: avatar.dataBase64,
        mimeType: avatar.mimeType,
      });
      if (made.ok && made.dataBase64) {
        displayKey = `avatars/g${gid}/${memberId}/display-${Date.now()}.webp`;
        await ctx.blobs.put(displayKey, Buffer.from(made.dataBase64, "base64"), {
          contentType: "image/webp",
        });
      }
    } catch {
      displayKey = null;
    }
  }
  if (apply) {
    await apply(key, displayKey);
  } else {
    await db
      .update(schema.members)
      .set({ avatarBlobKey: key, avatarDisplayBlobKey: displayKey })
      .where(
        and(eq(schema.members.groupId, gid), eq(schema.members.id, memberId)),
      );
  }
  for (const old of [previous.avatarBlobKey, previous.avatarDisplayBlobKey]) {
    if (old && old !== key && old !== displayKey) {
      await ctx.blobs.delete(old).catch(() => undefined);
    }
  }
}

async function clearAvatar(
  ctx: Ctx,
  member: {
    groupId: number;
    id: string;
    avatarBlobKey: string | null;
    avatarDisplayBlobKey: string | null;
  },
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.members)
    .set({ avatarBlobKey: null, avatarDisplayBlobKey: null })
    .where(
      and(
        eq(schema.members.groupId, member.groupId),
        eq(schema.members.id, member.id),
      ),
    );
  for (const old of [member.avatarBlobKey, member.avatarDisplayBlobKey]) {
    if (old) await ctx.blobs.delete(old).catch(() => undefined);
  }
}

/* 删除一个席位的全部连带清理（单个删除与成员面板批量移除共用）：
   历史消息保留（作者显示已移除成员）；移出插队队列；从三种讨论
   方法参与成员里摘掉，摘空回退黄豆；头像原件与显示版一并删；
   剩余席位按三区压连续。群主与黄豆是系统身份，调用方先拦。 */
async function deleteMemberSeat(
  ctx: Ctx,
  member: Awaited<ReturnType<typeof getMember>>,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .delete(schema.members)
    .where(
      and(
        eq(schema.members.groupId, member.groupId),
        eq(schema.members.id, member.id),
      ),
    );
  await renormalizeSeats(ctx, undefined, member.groupId);
  for (const old of [member.avatarBlobKey, member.avatarDisplayBlobKey]) {
    if (old) await ctx.blobs.delete(old).catch(() => undefined);
  }
  const setting = await getSettingRow(ctx, member.groupId);
  const queue = parsePriorityQueue(setting);
  if (queue.includes(member.id)) {
    await savePriorityQueue(
      ctx,
      queue.filter((id) => id !== member.id),
      member.groupId,
    );
  }
  const configs = parseDiscussionConfigs(setting?.discussionConfigs);
  let configsChanged = false;
  for (const name of DISCUSSION_METHOD_NAMES) {
    if (configs[name].participants.includes(member.id)) {
      configs[name] = {
        ...configs[name],
        participants: configs[name].participants.filter(
          (id) => id !== member.id,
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
      .where(eq(schema.settings.id, member.groupId));
  }
}

/* ---- 顶部记录演示数据（群主 2026-12-21 要求虚构跨周跨月记录，
   专门用来看记录查询效果）----
   识别标记：消息正文以「【演示】」开头且 id 为负数（只有这里
   会写负 id），附件名带【演示】、blobKey 以 demo-records/ 开头。
   负 id 按时间升序排在全部真实消息之前：不进最新 100 条窗口、
   不冒充新消息、不触发黄豆/成员回复（lastHandled 只看正 id）、
   不进成员上下文（buildContextLines 过滤）、不影响插队/讨论
   状态。清除只删这批演示消息与演示附件，真实记录不动。
   时间取 UTC 中午前后，国内与美东看都是同一天，日历日期不串。 */
const DEMO_PREFIX = "【演示】";
const DEMO_BLOB_PREFIX = "demo-records/";

type DemoDay = {
  date: string;
  lines: [string, string, string, string];
  image?: { name: string; label: string; hue: number };
  file?: { name: string; body: string };
};

const DEMO_DAYS: DemoDay[] = [
  {
    date: "2026-08-03",
    lines: [
      "这批是虚构的演示聊天记录，专门用来测试顶部记录的查询，跨了好几个月，测完可以在记录首页一键清除。",
      "好，那我们就从八月开始聊。先说说这个月的预算怎么分？",
      "预算我建议先留一半给固定开支，剩下的再排吃喝和出门玩。",
      "行，就这么定。后面几周我们慢慢把计划补齐。",
    ],
  },
  {
    date: "2026-08-07",
    lines: [
      "阳台的绿植长得特别好，我拍了张图片发上来，你们看看。",
      "这张图片光线真好，叶子油亮油亮的，养得不错。",
      "右边那盆有点缺水，周末记得浇一下就好。",
      "好，周末我统一浇一遍，顺便换个大点的盆。",
    ],
    image: { name: "【演示】阳台绿植.svg", label: "8月 · 阳台绿植", hue: 140 },
  },
  {
    date: "2026-08-12",
    lines: [
      "下个月想出去走走，你们觉得去海边好还是去山里好？",
      "八月海边太晒，山里凉快，还能顺路吃农家菜。",
      "我也投山里一票，住一晚民宿，早上看云海。",
      "好，那就山里。路线我这周末排出来给大家看。",
    ],
  },
  {
    date: "2026-08-17",
    lines: [
      "八月的预算表我整理成文件发上来了，你们帮我核对一下数字。",
      "文件我看了，餐饮那栏比上月高了一点，其他都挺稳。",
      "交通预算留得有点紧，出去玩那趟可能要超。",
      "好，我把交通那栏上调一点，餐饮压一压，正好平衡。",
    ],
    file: {
      name: "【演示】8月预算表.txt",
      body: "【演示文件】8月预算表\n固定开支：一半\n餐饮：待核对\n交通：计划上调\n备注：虚构演示数据，测完可清除。",
    },
  },
  {
    date: "2026-08-21",
    lines: [
      "今晚自己做了三菜一汤，图片发你们馋一下。",
      "这图片看着就有食欲，番茄炒蛋的颜色绝了。",
      "汤里放了什么？看起来很清爽，适合夏天。",
      "冬瓜虾仁汤，做法简单，下次聚餐我做给你们吃。",
    ],
    image: { name: "【演示】晚饭三菜一汤.svg", label: "8月 · 晚饭", hue: 28 },
  },
  {
    date: "2026-08-26",
    lines: [
      "周末想看部电影，老片新片都行，有推荐吗？",
      "最近那部悬疑片口碑很好，节奏紧，不拖沓。",
      "我更想看喜剧，八月太热了，笑一笑解暑。",
      "好，那就先喜剧，悬疑片留到九月慢慢看。",
    ],
  },
  {
    date: "2026-09-02",
    lines: [
      "九月读书清单整理好了，文件发上来，一共六本。",
      "清单不错，有两本我正好也想看，可以一起讨论。",
      "其中一本有点厚，建议放到国庆假期慢慢啃。",
      "好，就按这个顺序来，读完一本我们在群里聊一本。",
    ],
    file: {
      name: "【演示】9月读书清单.txt",
      body: "【演示文件】9月读书清单\n共六本，按顺序读。\n厚的那本留到假期。\n备注：虚构演示数据。",
    },
  },
  {
    date: "2026-09-07",
    lines: [
      "最近想恢复运动，一周三次，每次半小时，你们觉得够吗？",
      "刚开始够了，关键是坚持，强度慢慢加就好。",
      "可以加上周末一次散步，凑够四次，状态会更好。",
      "好，就这么安排，谁偷懒了在群里互相提醒。",
    ],
  },
  {
    date: "2026-09-11",
    lines: [
      "今天傍晚的云特别好看，图片拍下来了。",
      "这张图片像一幅画，云层一层一层的。",
      "秋天的云就是通透，过几天降温更明显。",
      "是啊，九月的好天气要珍惜，多出门走走。",
    ],
    image: { name: "【演示】傍晚的云.svg", label: "9月 · 傍晚的云", hue: 210 },
  },
  {
    date: "2026-09-16",
    lines: [
      "今天的会议纪要我整理成文件了，重点都在第一页。",
      "文件收到了，待办事项列得很清楚，好跟进。",
      "第三条的时间节点再确认一下，别和假期撞上。",
      "好，我明天确认完在群里同步最终版。",
    ],
    file: {
      name: "【演示】会议纪要-9月16日.txt",
      body: "【演示文件】会议纪要\n重点见第一页。\n第三条时间节点待确认。\n备注：虚构演示数据。",
    },
  },
  {
    date: "2026-09-21",
    lines: [
      "九月预算执行到现在还剩多少？我们复盘一下。",
      "还剩三成左右，月底前不乱花就完全够用。",
      "上次超支的交通这月控制得很好，值得表扬。",
      "好，十月预算就照这个节奏来，不用大改。",
    ],
  },
  {
    date: "2026-09-25",
    lines: [
      "下班路上拍的晚霞，图片原图直出，没修过。",
      "这图片绝了，橘色和紫色过渡得特别自然。",
      "九月底的晚霞就是好看，明天我也蹲一个。",
      "好，明天同一时间我们比比谁拍得更好看。",
    ],
    image: { name: "【演示】下班晚霞.svg", label: "9月 · 晚霞", hue: 18 },
  },
  {
    date: "2026-09-30",
    lines: [
      "明天就放假了，出行计划最后确认一遍：早出发，避开高峰。",
      "好，我这边行李都收拾完了，就等出发。",
      "路上吃的喝的我来带，你们带好证件就行。",
      "完美，假期愉快，路上多拍点好看的图片回来分享。",
    ],
  },
  {
    date: "2026-10-05",
    lines: [
      "假期在山里拍了好多图片，回来慢慢整理给你们看。",
      "先发几张解解馋，云海那张我等了一早上。",
      "山里的空气是真好，晚上星星特别亮。",
      "好，等我整理完发个合集，图片太多要挑一挑。",
    ],
  },
  {
    date: "2026-10-09",
    lines: [
      "楼下的树叶开始黄了，图片拍了一张，秋天真的来了。",
      "这张图片构图好，落叶铺满小路的感觉很治愈。",
      "再过两周颜色更浓，到时候去公园拍一组。",
      "好，约好了，十月底我们去公园走一圈。",
    ],
    image: { name: "【演示】初秋落叶.svg", label: "10月 · 落叶", hue: 36 },
  },
  {
    date: "2026-10-14",
    lines: [
      "项目排期表更新了，文件发上来，大家看自己的部分。",
      "文件我打开了，我负责的那块时间够用。",
      "中间有个节点和月底撞了，建议提前两天启动。",
      "好，我调整一下排期，改完再发一版确认。",
    ],
    file: {
      name: "【演示】项目排期表-10月.txt",
      body: "【演示文件】项目排期表\n月底节点建议提前两天。\n备注：虚构演示数据。",
    },
  },
  {
    date: "2026-10-19",
    lines: [
      "这几天明显降温了，你们都把厚衣服找出来没有？",
      "找出来了，昨晚还加了床被子，睡得特别好。",
      "换季容易感冒，大家多喝热水，注意休息。",
      "好，听你们的，这周开始早睡，养好状态。",
    ],
  },
  {
    date: "2026-10-23",
    lines: [
      "今天的咖啡拉花成功了，图片纪念一下，手艺见长。",
      "这图片里的爱心拉花很完整，可以出师了。",
      "下次聚会露一手，我负责带豆子。",
      "好，就这么说定了，周末来我家喝咖啡。",
    ],
    image: { name: "【演示】咖啡拉花.svg", label: "10月 · 咖啡拉花", hue: 24 },
  },
  {
    date: "2026-10-28",
    lines: [
      "十月预算快收尾了，这个月整体控制得怎么样？",
      "比九月还好一点，假期那趟也没超太多。",
      "主要是餐饮省下来了，自己做饭确实划算。",
      "好，十一月预算继续这个标准，年底还能攒一笔。",
    ],
    file: {
      name: "【演示】10月预算复盘.txt",
      body: "【演示文件】10月预算复盘\n整体控制良好。\n餐饮节省明显。\n备注：虚构演示数据。",
    },
  },
  {
    date: "2026-11-02",
    lines: [
      "九月清单里的书读完四本了，你们进度怎么样？",
      "我读完三本，厚的那本刚过半，写得真好。",
      "读完的几本里我最喜欢第二本，结尾很妙。",
      "好，周末我们开个小读书会，聊聊各自的感受。",
    ],
  },
  {
    date: "2026-11-06",
    lines: [
      "昨晚的城市夜景，图片拍得有点糊但氛围很好。",
      "糊一点反而有电影感，这张图片我喜欢。",
      "冬天天黑得早，夜景的灯光显得更暖了。",
      "是啊，十一月的晚上适合散步，裹紧外套慢慢走。",
    ],
    image: { name: "【演示】城市夜景.svg", label: "11月 · 夜景", hue: 258 },
  },
  {
    date: "2026-11-11",
    lines: [
      "购物清单列好了，文件发上来，先说好预算上限，不许超。",
      "文件看了，必需品占大头，这次买得很理性。",
      "有一件可以等月底再买，价格应该更划算。",
      "好，就按清单来，超预算的一律删掉。",
    ],
    file: {
      name: "【演示】11月购物清单.txt",
      body: "【演示文件】11月购物清单\n预算上限已定，不许超。\n备注：虚构演示数据。",
    },
  },
  {
    date: "2026-11-16",
    lines: [
      "这周工作有点满，大家状态还好吗？",
      "还行，把大任务拆小了，每天推进一点点。",
      "周末好好休息一下，恢复好了下周效率更高。",
      "好，周五晚上我们就不聊工作了，纯聊天放松。",
    ],
  },
  {
    date: "2026-11-20",
    lines: [
      "楼下小猫今天主动凑过来了，图片抓拍到它打哈欠。",
      "这图片太可爱了，哈欠打得眼睛都眯起来了。",
      "冬天小猫都爱找暖和地方，记得别喂太咸的。",
      "好，我买了猫粮放门卫那儿，路过就喂一点。",
    ],
    image: { name: "【演示】楼下小猫.svg", label: "11月 · 小猫", hue: 46 },
  },
  {
    date: "2026-11-25",
    lines: [
      "年终计划草稿写好了，文件发上来，你们帮我看看漏了什么。",
      "文件结构很好，就是十二月排得有点满。",
      "可以把其中两项挪到一月，节奏会舒服很多。",
      "好，我改一版，年底我们照着这个计划收尾。",
    ],
    file: {
      name: "【演示】年终计划草稿.txt",
      body: "【演示文件】年终计划草稿\n十二月略满，建议挪两项到一月。\n备注：虚构演示数据。",
    },
  },
  {
    date: "2026-12-02",
    lines: [
      "十二月预算表做好了，文件在这里，年底花销大，提前规划好。",
      "文件我看了，聚餐和礼物这两项留得比较充足。",
      "预算总额比十一月高一点，但都在可控范围。",
      "好，十二月就按这张表走，月底我们再复盘全年。",
    ],
    file: {
      name: "【演示】12月预算表.txt",
      body: "【演示文件】12月预算表\n聚餐与礼物预留充足。\n月底复盘全年。\n备注：虚构演示数据。",
    },
  },
  {
    date: "2026-12-07",
    lines: [
      "今年的第一场雪，图片拍下来了，屋顶都白了。",
      "这图片好干净，雪后的街道特别安静。",
      "下雪天路滑，大家出门慢一点，穿防滑的鞋。",
      "好，晚上煮点热汤，雪天和热汤最配了。",
    ],
    image: { name: "【演示】初雪.svg", label: "12月 · 初雪", hue: 200 },
  },
  {
    date: "2026-12-11",
    lines: [
      "街边的灯光装饰亮起来了，图片拍了一张，年底氛围拉满。",
      "这张图片暖洋洋的，看着心情就好。",
      "十二月就是适合聚会，我们约个时间吃顿好的。",
      "好，下周就约，地点你们定，我请客。",
    ],
    image: { name: "【演示】街边灯光.svg", label: "12月 · 灯光", hue: 330 },
  },
  {
    date: "2026-12-14",
    lines: [
      "新的一周开始了，这周的重点是把年终计划收尾。",
      "好，我这边的部分周三前能完成。",
      "收尾之余也别太累，晚上早点休息。",
      "收到，大家一起加油，这周过完就轻松了。",
    ],
  },
  {
    date: "2026-12-16",
    lines: [
      "桌面整理好了，图片发你们看看，清爽多了。",
      "这图片看着就舒服，东西各归其位效率高。",
      "我也该整理了，桌面文件堆得找不到东西。",
      "好，周末我们互相监督，把桌面都清一遍。",
    ],
    image: { name: "【演示】整理后的桌面.svg", label: "12月 · 桌面", hue: 168 },
  },
  {
    date: "2026-12-18",
    lines: [
      "演示记录到这里就齐了，说明文件也发上来了：搜「好」「预算」「图片」都能查到跨月的内容。",
      "好，日期日历从八月翻到十二月，有聊天的日子都会亮起来。",
      "图片和文件按天、按周、按月、按年分组也都能看出效果。",
      "测完记得在记录首页点「清除演示数据」，只删演示的，真实记录不动。",
    ],
    file: {
      name: "【演示】记录查询测试说明.txt",
      body: "【演示文件】记录查询测试说明\n1. 搜索「好」「预算」「图片」看跨月结果。\n2. 日期日历翻到 8-12 月看亮起的日子。\n3. 图片/文件切换按天/按周/按月/按年分组。\n4. 测完在记录首页清除演示数据，真实记录不动。",
    },
  },
];

const DEMO_SPEAKER_PAIRS: [string, string][] = [
  ["huangdou", "deepseek"],
  ["doubao", "glm"],
  ["kimi", "character"],
  ["deepseek", "doubao"],
  ["glm", "kimi"],
  ["character", "huangdou"],
];

function demoMessageCondition(groupId: number) {
  return and(
    eq(schema.messages.groupId, groupId),
    lt(schema.messages.id, 0),
    sql`${schema.messages.text} like ${`${DEMO_PREFIX}%`}`,
  );
}

async function demoCounts(ctx: Ctx, groupId?: number) {
  const db = ctx.db<typeof schema>();
  const gid = await resolveGroupId(ctx, groupId);
  const msgRows = await db
    .select({ n: sql<number>`count(*)` })
    .from(schema.messages)
    .where(demoMessageCondition(gid));
  const attRows = await db
    .select({
      kind: schema.messageAttachments.kind,
      n: sql<number>`count(*)`,
    })
    .from(schema.messageAttachments)
    .where(
      and(
        eq(schema.messageAttachments.groupId, gid),
        sql`${schema.messageAttachments.blobKey} like ${`${DEMO_BLOB_PREFIX}%`}`,
      ),
    )
    .groupBy(schema.messageAttachments.kind);
  return {
    messageCount: Number(msgRows[0]?.n ?? 0),
    imageCount: Number(attRows.find((r) => r.kind === "image")?.n ?? 0),
    fileCount: Number(attRows.find((r) => r.kind === "file")?.n ?? 0),
  };
}

function demoImageSvg(label: string, hue: number): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">`,
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">`,
    `<stop offset="0" stop-color="hsl(${hue},72%,62%)"/>`,
    `<stop offset="1" stop-color="hsl(${(hue + 60) % 360},72%,38%)"/>`,
    `</linearGradient></defs>`,
    `<rect width="800" height="600" fill="url(#g)"/>`,
    `<circle cx="640" cy="140" r="90" fill="rgba(255,255,255,0.35)"/>`,
    `<path d="M0 470 L220 330 L420 440 L600 320 L800 450 L800 600 L0 600 Z" fill="rgba(10,16,38,0.35)"/>`,
    `<text x="48" y="96" font-family="sans-serif" font-size="44" font-weight="bold" fill="#ffffff">${label}</text>`,
    `<text x="48" y="150" font-family="sans-serif" font-size="30" fill="rgba(255,255,255,0.85)">演示占位图 · 非真实照片</text>`,
    `</svg>`,
  ].join("");
}

export const Actions = {
  getState: defineAction({
    description: "读取群聊成员、讨论方法与设计框设置、多插队队列、最新约 100 条消息与真实对话统计（更早消息用 loadOlderMessages 分段加载，记录搜索用 searchMessages 查全部）。",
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

  pollState: defineAction({
    description:
      "增量同步群聊状态：带上本地最新消息 id 与成员/设置版本，只回新增消息与变化的成员/设置，无变化时极小包；游标对不上时 reset 回最新约 100 条窗口。",
    request: z.object({
      sinceMessageId: z.number().int().min(0),
      membersVersion: z.string().max(64),
      settingsVersion: z.string().max(64),
      recordsVersion: z.number().int().min(0).optional(),
      groupId: z.number().int().positive().optional(),
    }),
    response: pollResponse,
    async handler(ctx, args): Promise<PollState> {
      return loadPollState(ctx, args);
    },
  }),

  loadOlderMessages: defineAction({
    description:
      "上滑分段加载更早消息：传当前最旧消息 id，返回它之前约 100 条与是否还有更早。",
    request: z.object({
      // 演示记录是负 id，定位跳转会传负数，不能限制为正。
      beforeMessageId: z.number().int(),
    }),
    response: z.object({
      messages: z.array(messageSchema),
      hasOlder: z.boolean(),
      totalMessages: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const latest = await db
        .select()
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.groupId, gid),
            lt(schema.messages.id, args.beforeMessageId),
          ),
        )
        .orderBy(desc(schema.messages.id))
        .limit(MESSAGE_PAGE_SIZE + 1);
      const hasOlder = latest.length > MESSAGE_PAGE_SIZE;
      const rows = latest.slice(0, MESSAGE_PAGE_SIZE).reverse();
      const stats = await messageStats(ctx, gid);
      return {
        messages: await mapMessages(ctx, rows),
        hasOlder,
        totalMessages: stats.totalMessages,
      };
    },
  }),

  searchMessages: defineAction({
    description:
      "聊天记录搜索：查全部历史（不只已加载窗口），只搜文字——按正文、成员显示名或图片/文件名称匹配（名称相同的对话也出），按消息时间返回最新约 500 条匹配与匹配总数；空搜索返回全部对话最新约 500 条。",
    request: z.object({
      query: z.string().trim().max(120),
    }),
    response: z.object({
      messages: z.array(messageSchema),
      total: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const q = args.query.trim().toLowerCase();
      if (!q) {
        const stats = await messageStats(ctx, gid);
        const latest = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.groupId, gid))
          .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
          .limit(500);
        return {
          messages: await mapMessages(ctx, [...latest].reverse()),
          total: stats.totalMessages,
        };
      }
      const members = await db
        .select()
        .from(schema.members)
        .where(eq(schema.members.groupId, gid));
      const authorIds = members
        .filter((m) => m.displayName.toLowerCase().includes(q))
        .map((m) => m.id);
      const pattern = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
      // 图片名/文件名相同的对话也出：先找出名称命中的附件所在消息。
      const namedAttachments = await db
        .select({ messageId: schema.messageAttachments.messageId })
        .from(schema.messageAttachments)
        .where(
          and(
            eq(schema.messageAttachments.groupId, gid),
            sql`lower(${schema.messageAttachments.name}) like ${pattern} escape '\\'`,
          ),
        );
      const namedMessageIds = [
        ...new Set(namedAttachments.map((a) => a.messageId)),
      ];
      const parts = [
        sql`lower(${schema.messages.text}) like ${pattern} escape '\\'`,
        ...(authorIds.length > 0
          ? [inArray(schema.messages.authorId, authorIds)]
          : []),
        ...(namedMessageIds.length > 0
          ? [inArray(schema.messages.id, namedMessageIds)]
          : []),
      ];
      const condition = and(
        eq(schema.messages.groupId, gid),
        parts.length > 1 ? or(...parts) : parts[0],
      );
      const countRows = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.messages)
        .where(condition);
      const latest = await db
        .select()
        .from(schema.messages)
        .where(condition)
        .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
        .limit(500);
      return {
        messages: await mapMessages(ctx, [...latest].reverse()),
        total: Number(countRows[0]?.n ?? 0),
      };
    },
  }),

  /* ---- 顶部「记录」面板（与 +号聊天记录分开）----
     首页搜索复用 searchMessages 查全部对话；下面四个动作只服务
     顶部记录的分类格子/日历/图片/文件与删除。 */
  getRecordOverview: defineAction({
    description:
      "顶部记录首页总览：全部消息数、图片数、文件数、最新一条消息时间与演示数据计数（分类格子计数、日历起始月与清除演示数据按钮显隐用）。",
    request: z.object({}),
    response: z.object({
      totalMessages: z.number(),
      imageCount: z.number(),
      fileCount: z.number(),
      latestMessageAt: z.string().nullable(),
      earliestMessageAt: z.string().nullable(),
      demoMessageCount: z.number(),
      demoAttachmentCount: z.number(),
    }),
    async handler(ctx) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const stats = await messageStats(ctx, gid);
      const counts = await db
        .select({
          kind: schema.messageAttachments.kind,
          n: sql<number>`count(*)`,
        })
        .from(schema.messageAttachments)
        .where(eq(schema.messageAttachments.groupId, gid))
        .groupBy(schema.messageAttachments.kind);
      const latest = await db
        .select({ createdAt: schema.messages.createdAt })
        .from(schema.messages)
        .where(eq(schema.messages.groupId, gid))
        .orderBy(desc(schema.messages.createdAt), desc(schema.messages.id))
        .limit(1);
      const earliest = await db
        .select({ createdAt: schema.messages.createdAt })
        .from(schema.messages)
        .where(eq(schema.messages.groupId, gid))
        .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id))
        .limit(1);
      const demo = await demoCounts(ctx, gid);
      return {
        totalMessages: stats.totalMessages,
        imageCount: Number(counts.find((c) => c.kind === "image")?.n ?? 0),
        fileCount: Number(counts.find((c) => c.kind === "file")?.n ?? 0),
        latestMessageAt: latest[0]?.createdAt.toISOString() ?? null,
        earliestMessageAt: earliest[0]?.createdAt.toISOString() ?? null,
        demoMessageCount: demo.messageCount,
        demoAttachmentCount: demo.imageCount + demo.fileCount,
      };
    },
  }),

  getRecordMonth: defineAction({
    description:
      "顶部记录日期日历：按客户端本地时区算某个月里哪些天有聊天，返回每天最早一条消息 id 与条数；没聊天的日子不返回（客户端显示灰色不可点）。",
    request: z.object({
      // 本地月首 0 点与下月首 0 点的 epoch 毫秒（右开区间）。
      fromMs: z.number().int(),
      toMs: z.number().int(),
      utcOffsetMinutes: z.number().int().min(-720).max(840),
    }),
    response: z.object({
      days: z.array(
        z.object({
          // 本地日期序号：floor((epochMs + offset) / 86400000)，
          // 客户端用 UTC 年月日读它即本地日期。
          dayIndex: z.number(),
          firstMessageId: z.number(),
          count: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      if (args.toMs <= args.fromMs || args.toMs - args.fromMs > 62 * 86400000) {
        throw new Error("日期范围不对，再试一次");
      }
      const db = ctx.db<typeof schema>();
      const offsetMs = args.utcOffsetMinutes * 60000;
      const dayExpr = sql<number>`cast((${schema.messages.createdAt} + ${offsetMs}) / 86400000 as integer)`;
      const rows = await db
        .select({
          dayIndex: dayExpr,
          firstMessageId: sql<number>`min(${schema.messages.id})`,
          count: sql<number>`count(*)`,
        })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.groupId, gid),
            sql`${schema.messages.createdAt} >= ${args.fromMs}`,
            sql`${schema.messages.createdAt} < ${args.toMs}`,
          ),
        )
        .groupBy(dayExpr)
        .orderBy(dayExpr);
      return {
        days: rows.map((r) => ({
          dayIndex: Number(r.dayIndex),
          firstMessageId: Number(r.firstMessageId),
          count: Number(r.count),
        })),
      };
    },
  }),

  getRecordMonths: defineAction({
    description:
      "顶部记录日期日历的年月选择器：按客户端本地时区返回所有有聊天的年月与条数，供直接选年份/月份时标示哪些月有聊天。",
    request: z.object({
      utcOffsetMinutes: z.number().int().min(-720).max(840),
    }),
    response: z.object({
      months: z.array(
        z.object({
          year: z.number(),
          month: z.number(),
          count: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const offsetMs = args.utcOffsetMinutes * 60000;
      const ymExpr = sql<string>`strftime('%Y-%m', (${schema.messages.createdAt} + ${offsetMs}) / 1000, 'unixepoch')`;
      const rows = await db
        .select({
          ym: ymExpr,
          count: sql<number>`count(*)`,
        })
        .from(schema.messages)
        .where(eq(schema.messages.groupId, gid))
        .groupBy(ymExpr)
        .orderBy(ymExpr);
      return {
        months: rows
          .filter((r) => r.ym)
          .map((r) => {
            const [y = "0", m = "0"] = String(r.ym).split("-");
            return {
              year: Number(y),
              month: Number(m),
              count: Number(r.count),
            };
          }),
      };
    },
  }),

  listRecordAttachments: defineAction({
    description:
      "顶部记录图片/文件页：列出全部图片或全部文件（新到旧），带发送者、所在消息与时间，供按天/周/月/年分组、放大/看信息、下载与多选删除。对话框删消息或群聊设置清空对话后，所在消息已删的图片/文件源文件仍在这里（发送者与时间读附件快照，messageExists=false 时不能定位到聊天）；对话框删过的图片 sourceOnly=true（只剩真原图，url 即真原图），记录打开时从真原图再生压缩图/大图版并缓存，下载仍给真原图。",
    request: z.object({
      kind: z.enum(["image", "file"]),
    }),
    response: z.object({
      items: z.array(
        attachmentSchema.extend({
          messageId: z.number(),
          // 所在消息是否还在：清空对话保留的附件为 false，
          // 记录里不显示「定位到聊天」。
          messageExists: z.boolean(),
          authorId: z.string(),
          messageText: z.string(),
          createdAt: z.string(),
        }),
      ),
      total: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          id: schema.messageAttachments.id,
          kind: schema.messageAttachments.kind,
          name: schema.messageAttachments.name,
          mimeType: schema.messageAttachments.mimeType,
          size: schema.messageAttachments.size,
          blobKey: schema.messageAttachments.blobKey,
          thumbBlobKey: schema.messageAttachments.thumbBlobKey,
          originalBlobKey: schema.messageAttachments.originalBlobKey,
          originalName: schema.messageAttachments.originalName,
          originalSize: schema.messageAttachments.originalSize,
          width: schema.messageAttachments.width,
          height: schema.messageAttachments.height,
          status: schema.messageAttachments.status,
          error: schema.messageAttachments.error,
          messageId: schema.messageAttachments.messageId,
          // 左关联：清空对话后消息没了，附件仍在记录里，发送者与
          // 时间读附件自己的快照（迁移回填 + 清空时补写）。
          messageRowId: schema.messages.id,
          authorId: sql<string>`coalesce(${schema.messageAttachments.authorId}, ${schema.messages.authorId}, 'owner')`,
          messageText: schema.messages.text,
          messageCreatedAtMs: sql<number>`coalesce(${schema.messageAttachments.messageCreatedAt}, ${schema.messages.createdAt}, ${schema.messageAttachments.createdAt})`,
        })
        .from(schema.messageAttachments)
        .leftJoin(
          schema.messages,
          eq(schema.messages.id, schema.messageAttachments.messageId),
        )
        .where(
          and(
            eq(schema.messageAttachments.groupId, gid),
            eq(schema.messageAttachments.kind, args.kind),
          ),
        )
        // 按所在消息时间新到旧：演示附件日期旧，排在真实附件之后，
        // 按天/周/月/年分组顺序才对。
        .orderBy(
          desc(
            sql`coalesce(${schema.messageAttachments.messageCreatedAt}, ${schema.messages.createdAt}, ${schema.messageAttachments.createdAt})`,
          ),
          desc(schema.messageAttachments.id),
        );
      const items = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          kind: row.kind,
          name: row.name,
          mimeType: row.mimeType,
          size: row.size,
          url: await ctx.blobs.getUrl(row.blobKey),
          thumbUrl: row.thumbBlobKey
            ? await ctx.blobs.getUrl(row.thumbBlobKey)
            : null,
          originalUrl: row.originalBlobKey
            ? await ctx.blobs.getUrl(row.originalBlobKey)
            : null,
          sourceOnly: isSourceOnly(row),
          originalName: row.originalName,
          originalSize: row.originalSize,
          width: row.width,
          height: row.height,
          status: row.status,
          error: row.error,
          messageId: row.messageId,
          messageExists: row.messageRowId !== null,
          authorId: row.authorId,
          messageText: (row.messageText ?? "").slice(0, 200),
          createdAt: new Date(Number(row.messageCreatedAtMs)).toISOString(),
        })),
      );
      return { items, total: items.length };
    },
  }),

  deleteRecordAttachments: defineAction({
    description:
      "顶部记录删除图片/文件（单个或批量，幂等）：这是唯一真正删源文件的路径——压缩图、大图版、真原图/文件源文件全删，附件记录一并删，聊天里同步消失；所在消息只剩这份附件且没文字时整条空消息一并删，另一端轮询同步。重复删已删的不报错。",
    request: z.object({
      ids: z.array(z.number().int().positive()).min(1).max(200),
    }),
    response: z.object({
      deletedIds: z.array(z.number()),
      deletedMessageIds: z.array(z.number()),
      recordsVersion: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const ids = [...new Set(args.ids)];
      const rows = await db
        .select()
        .from(schema.messageAttachments)
        .where(
          and(
            eq(schema.messageAttachments.groupId, gid),
            inArray(schema.messageAttachments.id, ids),
          ),
        );
      const setting = await getSettingRow(ctx, gid);
      if (rows.length === 0) {
        // 幂等：已经删过（或另一端先删）直接成功，不递增版本。
        return {
          deletedIds: [],
          deletedMessageIds: [],
          recordsVersion: setting?.recordsVersion ?? 0,
        };
      }
      // 先删附件记录再删云端原件：反过来中间一瞬间列表/聊天会
      // 读到「记录还在、原件没了」而报错；原件删失败只留孤儿
      // blob，不影响任何显示。
      await db
        .delete(schema.messageAttachments)
        .where(
          inArray(
            schema.messageAttachments.id,
            rows.map((r) => r.id),
          ),
        );
      for (const row of rows) {
        // sourceOnly 时 blobKey 与 originalBlobKey 是同一个真
        // 原图 key，去重后只删一次。
        const keys = [
          ...new Set(
            [row.blobKey, row.thumbBlobKey, row.originalBlobKey].filter(
              (k): k is string => Boolean(k),
            ),
          ),
        ];
        for (const key of keys) {
          await ctx.blobs.delete(key).catch(() => undefined);
        }
      }
      // 所在消息没文字、没地图卡、附件也删空了：整条空消息一并
      // 删，不在聊天里留一条只有名字时间的空壳；还有排队段落
      // 引用它时保留消息，只删附件，不打断正在进行的对话。
      const deletedMessageIds: number[] = [];
      const parentIds = [...new Set(rows.map((r) => r.messageId))];
      for (const messageId of parentIds) {
        const msgRows = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.id, messageId));
        const msg = msgRows[0];
        if (!msg || msg.groupId !== gid || msg.text.trim() !== "" || msg.mapCardJson)
          continue;
        const remaining = await db
          .select({ id: schema.messageAttachments.id })
          .from(schema.messageAttachments)
          .where(eq(schema.messageAttachments.messageId, messageId))
          .limit(1);
        if (remaining.length > 0) continue;
        const pending = await db
          .select({ id: schema.mentionTurns.id })
          .from(schema.mentionTurns)
          .where(
            and(
              eq(schema.mentionTurns.ownerMessageId, messageId),
              eq(schema.mentionTurns.status, "pending"),
            ),
          )
          .limit(1);
        if (pending.length > 0) continue;
        await db
          .delete(schema.roundContexts)
          .where(eq(schema.roundContexts.ownerMessageId, messageId));
        await db
          .delete(schema.mentionTurns)
          .where(eq(schema.mentionTurns.ownerMessageId, messageId));
        await db
          .delete(schema.messages)
          .where(eq(schema.messages.id, messageId));
        deletedMessageIds.push(messageId);
      }
      await db
        .update(schema.settings)
        .set({
          recordsVersion: sql`${schema.settings.recordsVersion} + 1`,
          ...(deletedMessageIds.includes(
            setting?.huangdouReplyTargetId ?? -1,
          ) && setting?.huangdouReplyState !== "pending"
            ? { huangdouReplyTargetId: null }
            : {}),
        })
        .where(eq(schema.settings.id, gid));
      const next = await getSettingRow(ctx, gid);
      ctx.invalidateQueries();
      return {
        deletedIds: rows.map((r) => r.id),
        deletedMessageIds,
        recordsVersion: next?.recordsVersion ?? 0,
      };
    },
  }),

  deleteMessages: defineAction({
    description:
      "对话框删除消息（单条或多选批量，幂等）：只删对话记录，含群主自己消息、系统胶囊与地图卡片；所带图片删压缩图+大图版、真原图源文件保留云端并仍在顶部记录可看可下载（无定位，记录打开时从真原图再生压缩图/大图版并缓存，旧图无真原图以大图版为源文件保留），所带文件删对话对应记录、文件源文件同样保留记录；真正删源文件只能去顶部记录删附件。删正在被回答的触发条等于停止本轮（排队段落取消、未回填作废）。另一端轮询同步消失，重复删已删的不报错。",
    request: z.object({
      ids: z.array(z.number().int()).min(1).max(200),
    }),
    response: z.object({
      deletedIds: z.array(z.number()),
      recordsVersion: z.number(),
    }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const ids = [...new Set(args.ids)];
      const rows = await db
        .select()
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.groupId, gid),
            inArray(schema.messages.id, ids),
          ),
        );
      const setting = await getSettingRow(ctx, gid);
      if (rows.length === 0) {
        return {
          deletedIds: [],
          recordsVersion: setting?.recordsVersion ?? 0,
        };
      }
      const deletedIds = rows.map((r) => r.id);
      // 删正在被回答的触发条＝停止本轮：还有 pending 段落挂在
      // 被删消息上、或当前回复目标正是它时，整轮停掉。
      const pendingTurns = await db
        .select({ id: schema.mentionTurns.id })
        .from(schema.mentionTurns)
        .where(
          and(
            inArray(schema.mentionTurns.ownerMessageId, deletedIds),
            eq(schema.mentionTurns.status, "pending"),
          ),
        )
        .limit(1);
      const stopsRound =
        pendingTurns.length > 0 ||
        (setting?.huangdouReplyState === "pending" &&
          deletedIds.includes(setting.huangdouReplyTargetId ?? -1));
      // 附件不删行：收成只剩源文件留在顶部记录（图片删压缩图+
      // 大图版、真原图保留；文件源文件保留），真正删源文件走
      // 顶部记录 deleteRecordAttachments。
      const attachmentRows = await db
        .select()
        .from(schema.messageAttachments)
        .where(inArray(schema.messageAttachments.messageId, deletedIds));
      if (attachmentRows.length > 0) {
        await stripAttachmentsToSource(
          ctx,
          attachmentRows,
          new Map(rows.map((r) => [r.id, r])),
        );
      }
      await db
        .delete(schema.roundContexts)
        .where(inArray(schema.roundContexts.ownerMessageId, deletedIds));
      await db
        .delete(schema.mentionTurns)
        .where(inArray(schema.mentionTurns.ownerMessageId, deletedIds));
      // 被删的是成员回复：段落本身保留（已完成），只摘掉回复引用。
      await db
        .update(schema.mentionTurns)
        .set({ replyMessageId: null })
        .where(inArray(schema.mentionTurns.replyMessageId, deletedIds));
      await db
        .delete(schema.messages)
        .where(inArray(schema.messages.id, deletedIds));
      if (stopsRound) {
        // 与停止按钮同一收尾：取消全部排队段、回复状态回 idle、
        // handled 推过现存群主消息，迟到回填被拒绝作废。
        await db
          .delete(schema.mentionTurns)
          .where(
            and(
              eq(schema.mentionTurns.groupId, gid),
              eq(schema.mentionTurns.status, "pending"),
            ),
          );
        await db
          .update(schema.roundContexts)
          .set({ mapStatus: "failed", mapText: "" })
          .where(
            and(
              eq(schema.roundContexts.groupId, gid),
              eq(schema.roundContexts.mapStatus, "pending"),
            ),
          );
        const remaining = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.groupId, gid));
        const maxOwnerId = remaining.reduce(
          (max, m) => (m.authorId === "owner" ? Math.max(max, m.id) : max),
          0,
        );
        await db
          .update(schema.settings)
          .set({
            recordsVersion: sql`${schema.settings.recordsVersion} + 1`,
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
          .where(eq(schema.settings.id, gid));
      } else {
        await db
          .update(schema.settings)
          .set({
            recordsVersion: sql`${schema.settings.recordsVersion} + 1`,
            ...(deletedIds.includes(setting?.huangdouReplyTargetId ?? -1)
              ? { huangdouReplyTargetId: null }
              : {}),
          })
          .where(eq(schema.settings.id, gid));
      }
      const next = await getSettingRow(ctx, gid);
      ctx.invalidateQueries();
      return {
        deletedIds,
        recordsVersion: next?.recordsVersion ?? 0,
      };
    },
  }),

  seedDemoRecords: defineAction({
    description:
      "写入跨周跨月的虚构演示聊天记录（2026年8-12月，全部带【演示】标记，含演示图片/文件附件），供测试顶部记录的搜索、日期日历与图片/文件分组；不触发成员回复、不影响插队与讨论状态。已有演示数据时不重复写入。",
    request: z.object({}),
    response: z.object({
      seeded: z.boolean(),
      messageCount: z.number(),
      imageCount: z.number(),
      fileCount: z.number(),
    }),
    async handler(ctx) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const existing = await demoCounts(ctx, gid);
      // 演示记录只属于第一个群聊（负 id 全局唯一），新群聊保持空白。
      if (existing.messageCount > 0 || gid !== 1) {
        return { seeded: false, ...existing };
      }
      // 先把全部演示消息排好序，负 id 按时间升序（最早最负），
      // 排在全部真实消息之前。
      const rows: {
        id: number;
        authorId: string;
        text: string;
        createdAt: Date;
        day: DemoDay;
        lineIndex: number;
      }[] = [];
      DEMO_DAYS.forEach((day, dayIndex) => {
        const pair =
          DEMO_SPEAKER_PAIRS[dayIndex % DEMO_SPEAKER_PAIRS.length] ??
          DEMO_SPEAKER_PAIRS[0]!;
        const authors = ["owner", pair[0], pair[1], "owner"];
        day.lines.forEach((line, lineIndex) => {
          const minute = 5 + lineIndex * 8 + (dayIndex % 7);
          rows.push({
            id: 0,
            authorId: authors[lineIndex] ?? "owner",
            text: `${DEMO_PREFIX}${line}`,
            createdAt: new Date(`${day.date}T12:${String(minute).padStart(2, "0")}:00.000Z`),
            day,
            lineIndex,
          });
        });
      });
      rows.forEach((row, i) => {
        row.id = i - rows.length;
      });
      // 先存演示附件原件（占位图/小文本），再写消息与附件记录；
      // 中途失败不留半批消息，重试可覆盖同名 blob。
      const attachmentValues: {
        groupId: number;
        messageId: number;
        kind: "image" | "file";
        name: string;
        mimeType: string;
        size: number;
        blobKey: string;
        extractedText: string;
        status: "done";
        error: string;
      }[] = [];
      for (const row of rows) {
        if (row.lineIndex !== 0) continue;
        const { day } = row;
        if (day.image) {
          const bytes = Buffer.from(
            demoImageSvg(day.image.label, day.image.hue),
            "utf8",
          );
          const blobKey = `${DEMO_BLOB_PREFIX}img-${day.date}.svg`;
          await ctx.blobs.put(blobKey, bytes, {
            contentType: "image/svg+xml",
          });
          attachmentValues.push({
            groupId: gid,
            messageId: row.id,
            kind: "image",
            name: day.image.name,
            mimeType: "image/svg+xml",
            size: bytes.length,
            blobKey,
            extractedText: `${DEMO_PREFIX}占位图片「${day.image.label}」，非真实照片。`,
            status: "done",
            error: "",
          });
        }
        if (day.file) {
          const bytes = Buffer.from(day.file.body, "utf8");
          const blobKey = `${DEMO_BLOB_PREFIX}file-${day.date}.txt`;
          await ctx.blobs.put(blobKey, bytes, {
            contentType: "text/plain; charset=utf-8",
          });
          attachmentValues.push({
            groupId: gid,
            messageId: row.id,
            kind: "file",
            name: day.file.name,
            mimeType: "text/plain",
            size: bytes.length,
            blobKey,
            extractedText: day.file.body,
            status: "done",
            error: "",
          });
        }
      }
      for (let i = 0; i < rows.length; i += 50) {
        await db.insert(schema.messages).values(
          rows.slice(i, i + 50).map((row) => ({
            groupId: gid,
            id: row.id,
            authorId: row.authorId,
            text: row.text,
            isInterjection: false,
            createdAt: row.createdAt,
          })),
        );
      }
      if (attachmentValues.length > 0) {
        await db.insert(schema.messageAttachments).values(attachmentValues);
      }
      await db
        .update(schema.settings)
        .set({
          recordsVersion: sql`${schema.settings.recordsVersion} + 1`,
        })
        .where(eq(schema.settings.id, gid));
      ctx.invalidateQueries();
      const counts = await demoCounts(ctx, gid);
      return { seeded: true, ...counts };
    },
  }),

  clearDemoRecords: defineAction({
    description:
      "清除全部演示数据：只删带【演示】标记的负 id 演示消息与演示图片/文件附件（含云端原件），真实聊天记录与真实附件不动；没有演示数据时直接成功。另一端轮询同步消失。",
    request: z.object({}),
    response: z.object({
      deletedMessageCount: z.number(),
      deletedAttachmentCount: z.number(),
      recordsVersion: z.number(),
    }),
    async handler(ctx) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const demoMessages = await db
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(demoMessageCondition(gid));
      const demoIds = demoMessages.map((m) => m.id);
      const attachmentRows = await db
        .select()
        .from(schema.messageAttachments)
        .where(
          and(
            eq(schema.messageAttachments.groupId, gid),
            demoIds.length > 0
              ? or(
                  inArray(schema.messageAttachments.messageId, demoIds),
                  sql`${schema.messageAttachments.blobKey} like ${`${DEMO_BLOB_PREFIX}%`}`,
                )
              : sql`${schema.messageAttachments.blobKey} like ${`${DEMO_BLOB_PREFIX}%`}`,
          ),
        );
      const setting = await getSettingRow(ctx, gid);
      if (demoIds.length === 0 && attachmentRows.length === 0) {
        return {
          deletedMessageCount: 0,
          deletedAttachmentCount: 0,
          recordsVersion: setting?.recordsVersion ?? 0,
        };
      }
      if (attachmentRows.length > 0) {
        await db
          .delete(schema.messageAttachments)
          .where(
            inArray(
              schema.messageAttachments.id,
              attachmentRows.map((r) => r.id),
            ),
          );
        for (const row of attachmentRows) {
          await ctx.blobs.delete(row.blobKey).catch(() => undefined);
          if (row.thumbBlobKey) {
            await ctx.blobs.delete(row.thumbBlobKey).catch(() => undefined);
          }
          if (row.originalBlobKey) {
            await ctx.blobs.delete(row.originalBlobKey).catch(() => undefined);
          }
        }
      }
      if (demoIds.length > 0) {
        // 演示消息从不入队，这里只是兜底清掉任何引用，不碰真实轮次。
        await db
          .delete(schema.roundContexts)
          .where(inArray(schema.roundContexts.ownerMessageId, demoIds));
        await db
          .delete(schema.mentionTurns)
          .where(inArray(schema.mentionTurns.ownerMessageId, demoIds));
        await db
          .delete(schema.messages)
          .where(inArray(schema.messages.id, demoIds));
      }
      await db
        .update(schema.settings)
        .set({
          recordsVersion: sql`${schema.settings.recordsVersion} + 1`,
        })
        .where(eq(schema.settings.id, gid));
      const next = await getSettingRow(ctx, gid);
      ctx.invalidateQueries();
      return {
        deletedMessageCount: demoIds.length,
        deletedAttachmentCount: attachmentRows.length,
        recordsVersion: next?.recordsVersion ?? 0,
      };
    },
  }),

  setAvatarDisplay: defineAction({
    description:
      "回存客户端为存量头像生成的 256px 显示版（原图保留可回退，页面只加载显示版）；已有显示版时覆盖为同规格新版。",
    request: z.object({
      id: z.string().min(1),
      dataBase64: z.string().min(1).max(600_000, "显示版头像太大了"),
      mimeType: z.enum(["image/webp", "image/jpeg", "image/png"]),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.id, gid);
      if (!member.avatarBlobKey) return loadState(ctx, gid);
      // 显示版只是加速：存不上也不能让页面报错，原图照常显示。
      try {
        const bytes = Buffer.from(args.dataBase64, "base64");
        if (bytes.length === 0 || bytes.length > 450_000) {
          return loadState(ctx, gid);
        }
        const ext =
          args.mimeType === "image/webp"
            ? "webp"
            : args.mimeType === "image/png"
              ? "png"
              : "jpg";
        const displayKey = `avatars/g${gid}/${args.id}/display-${Date.now()}.${ext}`;
        await ctx.blobs.put(displayKey, bytes, { contentType: args.mimeType });
        await db
          .update(schema.members)
          .set({ avatarDisplayBlobKey: displayKey })
          .where(
            and(
              eq(schema.members.groupId, gid),
              eq(schema.members.id, args.id),
            ),
          );
        if (
          member.avatarDisplayBlobKey &&
          member.avatarDisplayBlobKey !== displayKey &&
          member.avatarDisplayBlobKey !== member.avatarBlobKey
        ) {
          await ctx.blobs
            .delete(member.avatarDisplayBlobKey)
            .catch(() => undefined);
        }
        ctx.invalidateQueries();
      } catch {
        // 静默：显示版没存上不影响使用，仍显示原图。
      }
      return loadState(ctx, gid);
    },
  }),

  saveAttachmentThumb: defineAction({
    description:
      "回存客户端为存量聊天图片生成的压缩图（最长边 480px，大图版与真原图保留，聊天框/记录网格只加载压缩图、点开看大图版、下载真原图）；已有显示版时覆盖为同规格新版。与头像显示版同一逻辑。",
    request: z.object({
      id: z.number().int().positive(),
      dataBase64: z.string().min(1).max(2_800_000, "显示版图片太大了"),
      mimeType: z.enum(["image/webp", "image/jpeg", "image/png"]),
      width: z.number().int().positive().max(100000).optional(),
      height: z.number().int().positive().max(100000).optional(),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.messageAttachments)
        .where(eq(schema.messageAttachments.id, args.id))
        .limit(1);
      const row = rows[0];
      if (!row || row.groupId !== gid || row.kind !== "image")
        return loadState(ctx, gid);
      // 显示版小图只是加速：存不上也不能让页面报错，原图照常显示，
      // 下次打开还会再补。任何失败都静默返回当前状态。
      try {
        const bytes = Buffer.from(args.dataBase64, "base64");
        if (bytes.length === 0 || bytes.length > 2_100_000) {
          return loadState(ctx, gid);
        }
        const ext =
          args.mimeType === "image/webp"
            ? "webp"
            : args.mimeType === "image/png"
              ? "png"
              : "jpg";
        const thumbKey = `attachments/${row.messageId}/thumb-${Date.now()}-${row.id}.${ext}`;
        await ctx.blobs.put(thumbKey, bytes, { contentType: args.mimeType });
        await db
          .update(schema.messageAttachments)
          .set({
            thumbBlobKey: thumbKey,
            ...(args.width ? { width: args.width } : {}),
            ...(args.height ? { height: args.height } : {}),
          })
          .where(eq(schema.messageAttachments.id, args.id));
        if (row.thumbBlobKey && row.thumbBlobKey !== thumbKey) {
          await ctx.blobs.delete(row.thumbBlobKey).catch(() => undefined);
        }
        ctx.invalidateQueries();
      } catch {
        // 静默：小图没存上不影响聊天，原图仍可看。
      }
      return loadState(ctx, gid);
    },
  }),

  saveAttachmentDerived: defineAction({
    description:
      "回存客户端在顶部记录从真原图再生的大图版（最长边 1600px）与压缩图（最长边 480px）：只对对话框删消息后只剩真原图的附件（sourceOnly）生效，再生后缓存回云端、之后记录网格/放大恢复快显，下载仍给真原图；不是只剩真原图的附件直接返回 regenerated=false 不覆盖。",
    request: z.object({
      id: z.number().int().positive(),
      largeDataBase64: z.string().min(1).max(14_000_000, "大图版太大了"),
      largeMimeType: z.enum(["image/jpeg", "image/png"]),
      thumbDataBase64: z.string().min(1).max(2_800_000, "压缩图太大了"),
      thumbMimeType: z.enum(["image/webp", "image/jpeg", "image/png"]),
      width: z.number().int().positive().max(100000).optional(),
      height: z.number().int().positive().max(100000).optional(),
    }),
    response: z.object({ regenerated: z.boolean() }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.messageAttachments)
        .where(eq(schema.messageAttachments.id, args.id))
        .limit(1);
      const row = rows[0];
      if (!row || row.groupId !== gid || !isSourceOnly(row)) {
        return { regenerated: false };
      }
      // 再生只是缓存加速：存不上不报错，记录仍直接看真原图，
      // 下次打开还会再试。
      try {
        const largeBytes = Buffer.from(args.largeDataBase64, "base64");
        const thumbBytes = Buffer.from(args.thumbDataBase64, "base64");
        if (
          largeBytes.length === 0 ||
          largeBytes.length > 10 * 1024 * 1024 ||
          thumbBytes.length === 0 ||
          thumbBytes.length > 2_100_000
        ) {
          return { regenerated: false };
        }
        const stamp = Date.now();
        const largeExt = args.largeMimeType === "image/png" ? "png" : "jpg";
        const thumbExt =
          args.thumbMimeType === "image/webp"
            ? "webp"
            : args.thumbMimeType === "image/png"
              ? "png"
              : "jpg";
        const largeKey = `attachments/${row.messageId}/regen-large-${stamp}-${row.id}.${largeExt}`;
        const thumbKey = `attachments/${row.messageId}/thumb-${stamp}-${row.id}.${thumbExt}`;
        await ctx.blobs.put(largeKey, largeBytes, {
          contentType: args.largeMimeType,
        });
        await ctx.blobs.put(thumbKey, thumbBytes, {
          contentType: args.thumbMimeType,
        });
        await db
          .update(schema.messageAttachments)
          .set({
            blobKey: largeKey,
            thumbBlobKey: thumbKey,
            mimeType: args.largeMimeType,
            size: largeBytes.length,
            ...(args.width ? { width: args.width } : {}),
            ...(args.height ? { height: args.height } : {}),
          })
          .where(eq(schema.messageAttachments.id, args.id));
        if (row.thumbBlobKey && row.thumbBlobKey !== thumbKey) {
          await ctx.blobs.delete(row.thumbBlobKey).catch(() => undefined);
        }
        ctx.invalidateQueries();
        return { regenerated: true };
      } catch {
        return { regenerated: false };
      }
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
      avatar: z
        .object({
          dataBase64: z.string().min(1).max(6_000_000, "头像图片太大了，请换一张小一点的"),
          mimeType: z.string().min(1).max(80),
        })
        .optional(),
    }),
    response: stateResponse,
    privileged: [privileged.makeAvatarDisplay],
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.members)
        .where(eq(schema.members.groupId, gid))
        .orderBy(asc(schema.members.sortOrder));
      const used = new Set(rows.map((r) => r.avatarColor));
      const gradient =
        args.avatarColor ??
        GRADIENTS.find((g) => !used.has(g)) ??
        GRADIENTS[rows.length % GRADIENTS.length] ??
        "indigo";
      const maxOrder = rows.reduce((max, r) => Math.max(max, r.sortOrder), -1);
      const id = `member-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await db.insert(schema.members).values({
        groupId: gid,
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
      await renormalizeSeats(ctx, id, gid);
      if (args.avatar) {
        await storeAvatar(
          ctx,
          id,
          args.avatar,
          { avatarBlobKey: null, avatarDisplayBlobKey: null },
          undefined,
          gid,
        );
      }
      ctx.invalidateQueries();
      return loadState(ctx, gid);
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
      avatar: z
        .object({
          dataBase64: z.string().min(1).max(6_000_000, "头像图片太大了，请换一张小一点的"),
          mimeType: z.string().min(1).max(80),
        })
        .optional(),
      removeAvatar: z.boolean().optional(),
    }),
    response: stateResponse,
    privileged: [privileged.makeAvatarDisplay],
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.id, gid);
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
        .where(
          and(
            eq(schema.members.groupId, gid),
            eq(schema.members.id, args.id),
          ),
        );
      // 插队仍不许选离线的人：改成离线就移出插队队列，后面补位。
      if (status === "not_connected") {
        const setting = await getSettingRow(ctx, gid);
        const queue = parsePriorityQueue(setting);
        if (queue.includes(args.id)) {
          await savePriorityQueue(ctx, queue.filter((id) => id !== args.id), gid);
        }
      }
      // 三区排序：状态变了就排到新区最后一位（如离线改在线 →
      // 在线区末尾），页面以弹性滑动动画呈现；状态不变不挪位，
      // 只把顺序压回三区连续值。
      // 头像与字段一趟保存：带 avatar 换新图，removeAvatar 恢复默认。
      if (args.avatar) {
        await storeAvatar(ctx, args.id, args.avatar, member, undefined, gid);
      } else if (args.removeAvatar) {
        await clearAvatar(ctx, member);
      }
      const statusChanged = member.id !== "owner" && member.status !== status;
      await renormalizeSeats(ctx, statusChanged ? args.id : undefined, gid);
      ctx.invalidateQueries();
      return loadState(ctx, gid);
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
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      await getMember(ctx, args.id, gid);
      await db
        .update(schema.members)
        .set({ tone: args.tone, toneInstruction: args.toneInstruction })
        .where(
          and(
            eq(schema.members.groupId, gid),
            eq(schema.members.id, args.id),
          ),
        );
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  setMemberStatus: defineAction({
    description:
      "成员面板里直接改一位成员的状态（在线/待命/离线），立即生效：状态变了席位自动排到新区最后一位（三区排序不变）；改成离线同时移出开始前插队队列、后面补位；群主恒为在线。轮到发言时以当时状态为准，待命显示待命中、离线或未真接入显示离线中跳过。",
    request: z.object({
      id: z.string().min(1),
      status: z.enum(["online", "standby", "not_connected"]),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.id, gid);
      const status = member.id === "owner" ? "online" : args.status;
      if (member.status !== status) {
        await db
          .update(schema.members)
          .set({ status })
          .where(
            and(
              eq(schema.members.groupId, gid),
              eq(schema.members.id, args.id),
            ),
          );
        // 插队仍不许选离线的人：改成离线就移出插队队列，后面补位
        // （与编辑框改状态同一连带规则）。
        if (status === "not_connected") {
          const setting = await getSettingRow(ctx, gid);
          const queue = parsePriorityQueue(setting);
          if (queue.includes(args.id)) {
            await savePriorityQueue(
              ctx,
              queue.filter((id) => id !== args.id),
              gid,
            );
          }
        }
        await renormalizeSeats(
          ctx,
          member.id !== "owner" ? args.id : undefined,
          gid,
        );
      }
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  uploadAvatar: defineAction({
    description: "上传并保存某个成员的头像图片（存原图与 256px 显示版，页面只加载显示版）。",
    request: z.object({
      id: z.string().min(1),
      dataBase64: z.string().min(1).max(6_000_000, "头像图片太大了，请换一张小一点的"),
      mimeType: z.string().min(1).max(80),
    }),
    response: stateResponse,
    privileged: [privileged.makeAvatarDisplay],
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const member = await getMember(ctx, args.id, gid);
      await storeAvatar(
        ctx,
        args.id,
        { dataBase64: args.dataBase64, mimeType: args.mimeType },
        member,
        undefined,
        gid,
      );
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  removeAvatar: defineAction({
    description: "移除成员上传的头像，恢复默认头像。",
    request: z.object({ id: z.string().min(1) }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const member = await getMember(ctx, args.id, gid);
      await clearAvatar(ctx, member);
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  deleteMember: defineAction({
    description: "删除一个已存在的成员席位（群主与黄豆是系统身份不可删除，其余包括方舟 API 成员都可删除）；历史消息保留。",
    request: z.object({ id: z.string().min(1) }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const member = await getMember(ctx, args.id, gid);
      if (member.id === "owner" || member.id === "huangdou") {
        throw new Error("群主和黄豆是系统身份，不能移除");
      }
      await deleteMemberSeat(ctx, member);
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  deleteMembers: defineAction({
    description:
      "成员面板批量移除席位：一次删除多个已存在的成员席位（群主与黄豆是系统身份不可删除，名单里带上也自动跳过；不存在的 id 跳过）；每个席位的连带清理与单个删除一致——历史消息保留、移出插队队列、从讨论参与成员摘掉、头像文件删除。",
    request: z.object({
      ids: z.array(z.string().min(1)).min(1).max(64),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const uniqueIds = [...new Set(args.ids)].filter(
        (id) => id !== "owner" && id !== "huangdou",
      );
      if (uniqueIds.length > 0) {
        const rows = await db
          .select()
          .from(schema.members)
          .where(
            and(
              eq(schema.members.groupId, gid),
              inArray(schema.members.id, uniqueIds),
            ),
          );
        for (const member of rows) {
          await deleteMemberSeat(ctx, member);
        }
      }
      ctx.invalidateQueries();
      return loadState(ctx, gid);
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
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.members)
        .where(eq(schema.members.groupId, gid));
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
      await persistSeatOrder(ctx, ordered, gid);
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  setDiscussionMethod: defineAction({
    description:
      "选择启用讨论模式（逐句讨论、轮流讨论或混乱讨论），只切换启用、不改规则（规则在顶部总设置改）。切换后顶部只读讨论模式提醒、总设置讨论模式卡片高亮与 +号群聊设置胶囊三边同步显示同一当前模式（同一字段、轮询同步）。",
    request: z.object({
      discussionMethod: z.enum(["逐句讨论", "轮流讨论", "混乱讨论"]),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.settings)
        .set({ discussionMethod: args.discussionMethod })
        .where(eq(schema.settings.id, gid));
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  saveDiscussionConfig: defineAction({
    description:
      "保存讨论方法设计框设置：参与成员（所有已增加席位都可勾，在线/待命/离线均可，不含群主；轮到时在线+真接入才回答，待命显示待命中、离线被勾选或在线未真接入显示离线中，没被勾选的离线人不出现提示）、逐句回答轮数（自填整数）、回复长度（简短/正常/详细，方舟 API 成员调用 max_tokens 分别约 800/1500/3000，上限覆盖思考 token）、上下文（10/30/50/不设上限或自填整数）、逐句顺序与态度、轮流盲答+公开再议开关与再议轮次和展示顺序、混乱每人最多发言（1/3/5/自定义整数）与全场上限（5/10/20/最高档，最高档=所选参与席位数×每人最多）。三种方法各自保存，取消不调用它、不改任何设置。activate=true（默认，从 +号群聊设置/顶栏下拉打开）保存同时启用该方法；activate=false（从顶部总设置打开）只保存规则、不切换当前启用模式——总设置只能定规则，选启动在 +号那边。",
    request: z.object({
      discussionMethod: z.enum(["逐句讨论", "轮流讨论", "混乱讨论"]),
      // 是否同时启用该模式。总设置传 false（只存规则），
      // +号旧版/顶栏下拉传 true 或不传（保存并启用，旧行为）。
      activate: z.boolean().default(true),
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
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const members = await db
        .select()
        .from(schema.members)
        .where(eq(schema.members.groupId, gid));
      const participants = [...new Set(args.config.participants)].filter(
        (id) => id !== "owner" && members.some((m) => m.id === id),
      );
      if (participants.length === 0) {
        throw new Error("至少勾选一位参与成员");
      }
      const setting = await getSettingRow(ctx, gid);
      const configs = parseDiscussionConfigs(setting?.discussionConfigs);
      configs[args.discussionMethod] = { ...args.config, participants };
      await db
        .update(schema.settings)
        .set({
          // 总设置只存规则（activate=false）：不碰当前启用模式，
          // 胶囊/高亮继续显示群聊设置那边选的模式（同一字段同步）。
          ...(args.activate
            ? { discussionMethod: args.discussionMethod }
            : {}),
          discussionConfigs: JSON.stringify(configs),
        })
        .where(eq(schema.settings.id, gid));
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  requestPriority: defineAction({
    description:
      "插队开关，两种逻辑并存：无对话时点成员头像加入开始前插队队列（按点击先后排，可点多个，再点移出、后面补位），发送时决定本轮发言顺序并计入轮次（无 @ 队列先答、未点者按席位跟随、全员都答；带 @ 先按 @ 分段、队列没被 @ 的人后面补答、同人只答一次，发送后队列清空）。对话进行中点头像为中途插队：当前发言人说完后插队者立刻下一个发言，多个按点击顺序，额外发言不计入逐句轮次/轮流再议轮次/混乱每人最多与全场上限，答完回到原顺序继续、原轮次一轮不少；再点一次取消他等待中的中途插队。memberId 传 null 清空队列（进行中只取消等待中的中途插队，不打断正在说的）。在线和待命可插队，离线不许选、不能插队；待命排到时显示待命中胶囊跳过，在线未真接入者排到时显示离线中胶囊跳过。",
    request: z.object({ memberId: z.string().min(1).nullable() }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const active = await conversationIsActive(ctx, gid);
      if (args.memberId === null) {
        if (active) {
          // 只取消等待中的中途插队，正在说的那一位不受影响。
          const setting = await getSettingRow(ctx, gid);
          const claimBusy =
            setting?.huangdouReplyState === "pending" &&
            Date.now() -
              (setting.huangdouReplyRequestedAt?.getTime() ?? 0) <=
              REPLY_STALE_MS;
          const allTurns = await db
            .select()
            .from(schema.mentionTurns)
            .where(eq(schema.mentionTurns.groupId, gid))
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
          await savePriorityQueue(ctx, [], gid);
        }
      } else {
        const member = await getMember(ctx, args.memberId, gid);
        if (member.id === "owner") throw new Error("群主直接发言即可");
        if (member.status === "not_connected") {
          throw new Error(`${member.displayName} 离线，不能插队发言`);
        }
        if (active) {
          // 中途插队：入队为额外段，推进时排在当前发言人之后、
          // 所有原顺序段落之前。再点一次取消等待中的那一段；
          // 他正在说（原顺序或中途插队）时再点是再排一次额外发言。
          const setting = await getSettingRow(ctx, gid);
          const claimBusy =
            setting?.huangdouReplyState === "pending" &&
            Date.now() -
              (setting.huangdouReplyRequestedAt?.getTime() ?? 0) <=
              REPLY_STALE_MS;
          const allTurns = await db
            .select()
            .from(schema.mentionTurns)
            .where(eq(schema.mentionTurns.groupId, gid))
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
              groupId: gid,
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
            await advanceConversation(ctx, "priority", gid);
          }
        } else {
          const setting = await getSettingRow(ctx, gid);
          const queue = parsePriorityQueue(setting);
          const adding = !queue.includes(member.id);
          await savePriorityQueue(
            ctx,
            adding
              ? [...queue, member.id]
              : queue.filter((id) => id !== member.id),
            gid,
          );
          // 点在线+真接入者头像且有未回复/失败待重试的消息时立即
          // 推进；待命入队只排队等发送，轮到时显示待命中。移出不触发。
          if (
            adding &&
            isActuallyConnected(member.id) &&
            member.status === "online"
          ) {
            await advanceConversation(ctx, "priority", gid);
          }
        }
      }
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  setPriorityPosition: defineAction({
    description:
      "成员面板里把一位成员插队到指定位置：position 是他在插队队列里的最终名次（1 起，超出队尾按队尾），position 传 null 是不插队（移出队列）。无对话时排的是开始前插队顺序，发送时按此顺序先答；对话进行中排的是中途插队等待顺序，当前发言人说完后按此顺序依次额外发言、不计轮次。已在队列里的人可直接改位置，后面的人自动顺延；离线不许插队（移出不受限），在线和待命可插队。",
    request: z.object({
      memberId: z.string().min(1),
      position: z.number().int().min(1).max(64).nullable(),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const member = await getMember(ctx, args.memberId, gid);
      if (member.id === "owner") throw new Error("群主直接发言即可");
      if (args.position !== null && member.status === "not_connected") {
        throw new Error(`${member.displayName} 离线，不能插队发言`);
      }
      const active = await conversationIsActive(ctx, gid);
      if (!active) {
        const setting = await getSettingRow(ctx, gid);
        const queue = parsePriorityQueue(setting).filter(
          (id) => id !== member.id,
        );
        if (args.position !== null) {
          const at = Math.min(args.position - 1, queue.length);
          queue.splice(at, 0, member.id);
        }
        await savePriorityQueue(ctx, queue, gid);
        // 与点头像加入队列同一规则：在线+真接入者入队且有未回复/
        // 待重试消息时立即推进；移出不触发。
        if (
          args.position !== null &&
          isActuallyConnected(member.id) &&
          member.status === "online"
        ) {
          await advanceConversation(ctx, "priority", gid);
        }
      } else {
        // 中途插队等待名单按段 id 顺序执行：把等待段按新顺序
        // 删后重插（等待段还没被唤醒，没有任务引用它们的 id），
        // 新 id 更大也不影响——推进时中途插队恒排在原顺序段前。
        const setting = await getSettingRow(ctx, gid);
        const claimBusy =
          setting?.huangdouReplyState === "pending" &&
          Date.now() -
            (setting.huangdouReplyRequestedAt?.getTime() ?? 0) <=
            REPLY_STALE_MS;
        const allTurns = await db
          .select()
          .from(schema.mentionTurns)
          .where(eq(schema.mentionTurns.groupId, gid))
          .orderBy(asc(schema.mentionTurns.id));
        const waiting = waitingMidTurns(allTurns, claimBusy);
        const mine = waiting.find((t) => t.memberId === member.id);
        const others = waiting.filter((t) => t.memberId !== member.id);
        type TurnValues = typeof schema.mentionTurns.$inferInsert;
        const toValues = (t: (typeof waiting)[number]): TurnValues => ({
          groupId: t.groupId,
          ownerMessageId: t.ownerMessageId,
          memberId: t.memberId,
          displayName: t.displayName,
          segment: t.segment,
          background: t.background,
          kind: t.kind,
          discussionMethod: t.discussionMethod,
          clearsPriority: t.clearsPriority,
          round: t.round,
          configJson: t.configJson,
        });
        const ordered: TurnValues[] = others.map(toValues);
        if (args.position !== null) {
          let mineValues: TurnValues;
          if (mine) {
            mineValues = toValues(mine);
          } else {
            // 新加入中途插队：与对话进行中点头像同一构造，锚定
            // 本轮段落/正在答的群主消息，沿用本轮设置快照。
            const anchorTurn = allTurns.find((t) => t.status === "pending");
            const anchorOwnerId =
              anchorTurn?.ownerMessageId ??
              setting?.huangdouReplyTargetId ??
              undefined;
            if (anchorOwnerId === undefined) {
              throw new Error("对话已经结束，重新点一次插队");
            }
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
            mineValues = {
              groupId: gid,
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
            };
          }
          const at = Math.min(args.position - 1, ordered.length);
          ordered.splice(at, 0, mineValues);
        }
        for (const turn of waiting) {
          await db
            .delete(schema.mentionTurns)
            .where(
              and(
                eq(schema.mentionTurns.id, turn.id),
                eq(schema.mentionTurns.status, "pending"),
              ),
            );
        }
        for (const values of ordered) {
          await db.insert(schema.mentionTurns).values(values);
        }
        // 没人在说就马上轮到队首，有人在说等他说完（推进内部挡住）。
        await advanceConversation(ctx, "priority", gid);
      }
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  sendMessage: defineAction({
    description:
      "以群主身份发送一条消息并保存，可带本轮地图查询开关与图片/文件附件（图片、文件各至多 10 个可批量带，单文件不超过 20MB；图片三版存储：压缩图最长边480px聊天框秒显、大图版最长边1600px点开放大、真原图未压缩原始文件下载时给它，旧图无真原图下载回退大图版）。地图查询只有群主在 + 菜单点开才生效、只对这一轮有效：编排查一次高德发数据卡，真实数据供本轮发言成员共用，本轮结束自动关闭；没点开任何成员不得调用高德。附件随消息进群保留在记录里，图片转文字描述、文件提取文字（txt/md/pdf/docx/xlsx 等）只喂本轮发言成员，之后轮次不再自动喂；提取失败明确标记不卡整轮。对话进行中发送统一视为插话：文字只作补充背景，绝不重启/新增轮次、不重置混乱上限；但插话带地图查询/图片/文件时真插入本轮——地图在当前发言人说完后、下一位开口前当场查高德出数据卡，图片/文件当场提取，资料追加进本轮喂给还没发言的成员（含中途插队额外发言与后续轮次发言者），当前正在生成的成员不打断、已说完的不重说；全员说完后插入只出卡片/附件不触发新一轮。只有对话完全结束后发送才开启新一轮：@ 与开始前插队队列优先级最高，无 @ 按当前讨论方法设计框设置执行，发送后队列清空。黄豆本人答，方舟 5 个模型由免费额度 API 真实回答，未实际接入者轮到时显示离线中并跳过。",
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
            // 图片三版：dataBase64 是大图版（最长边 1600px，点开
            // 放大/转描述）；thumb 是压缩图（最长边 480px，聊天框
            // 秒显）；original 是未压缩真原图（下载给它）。文件不带
            // thumb/original，dataBase64 即文件本身。
            thumbDataBase64: z.string().min(1).max(2_800_000).optional(),
            thumbMimeType: z.enum(["image/webp", "image/jpeg", "image/png"]).optional(),
            originalName: z.string().trim().min(1).max(240).optional(),
            originalMimeType: z.string().min(1).max(120).optional(),
            originalSize: z
              .number()
              .int()
              .positive()
              .max(20 * 1024 * 1024, "单个文件不能超过 20MB")
              .optional(),
            originalDataBase64: z
              .string()
              .min(1)
              .max(28_000_000, "文件太大了，单个不能超过 20MB")
              .optional(),
            width: z.number().int().positive().max(100000).optional(),
            height: z.number().int().positive().max(100000).optional(),
          }),
        )
        .max(20)
        .optional()
        .default([]),
    }),
    response: stateResponse,
    privileged: [privileged.extractFileText],
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const attachments = args.attachments ?? [];
      if (!args.text && attachments.length === 0) {
        throw new Error("先写点什么再发送");
      }
      if (args.mapEnabled && !args.text) {
        throw new Error("地图查询要配一句问题再发送");
      }
      if (
        attachments.filter((a) => a.kind === "image").length > 10 ||
        attachments.filter((a) => a.kind === "file").length > 10
      ) {
        throw new Error("图片和文件各最多带 10 个");
      }
      // 发送前判定：对话进行中统一是插话（哪怕带 @），不入队任何
      // 新发言段落、不取消混乱剩余段、不消费插队队列；原队列照常
      // 推进，后续发言者能在上下文里看到这句插话作补充背景。
      // 但插话带地图/附件时真插入本轮：附件照常当场提取、资料
      // 追加进本轮（roundContextLines 现读插话资料喂还没发言的
      // 人）；地图入队一个中途准备段，当前发言人说完后、下一位
      // 开口前真查高德出卡。当前正在生成的成员不打断。
      const active = await conversationIsActive(ctx, gid);
      const mapEnabled = Boolean(args.mapEnabled);
      const inserted = await db
        .insert(schema.messages)
        .values({
          groupId: gid,
          authorId: "owner",
          text: args.text,
          isInterjection: active,
        })
        .returning({ id: schema.messages.id });
      const ownerMessageId = inserted[0]?.id;
      if (ownerMessageId === undefined) throw new Error("发送失败，再试一次");

      // 三版先存先落库、描述后补：压缩图/大图版/真原图存好就
      // 插入附件行（status=pending），另一端轮询立刻能同步压缩
      // 图秒显，不等图片描述；描述/文件提取随后并行生成回填，
      // 全部就绪才入队推进发言，成员回答等描述、不看半成品。
      const storedAttachments = await Promise.all(
        attachments.map(async (attachment, index) => {
          const bytes = Buffer.from(attachment.dataBase64, "base64");
          if (bytes.length === 0 || bytes.length > 20 * 1024 * 1024) {
            throw new Error("单个文件不能超过 20MB");
          }
          const safeName = attachment.name.replace(/[^\w.\-()\u4e00-\u9fff ]/g, "_");
          const blobKey = `attachments/${ownerMessageId}/${Date.now()}-${index}-${safeName}`;
          await ctx.blobs.put(blobKey, bytes, {
            contentType: attachment.mimeType,
          });
          // 压缩图（最长边 480px）：聊天框/记录网格先加载它秒出
          // 图，点开才加载大图版。存失败不卡发送，回退大图版显示，
          // 打开页面会自动补生成。
          let thumbBlobKey: string | null = null;
          if (
            attachment.kind === "image" &&
            attachment.thumbDataBase64 &&
            attachment.thumbMimeType
          ) {
            try {
              const thumbBytes = Buffer.from(
                attachment.thumbDataBase64,
                "base64",
              );
              if (thumbBytes.length > 0 && thumbBytes.length <= 2_100_000) {
                const ext =
                  attachment.thumbMimeType === "image/webp"
                    ? "webp"
                    : attachment.thumbMimeType === "image/png"
                      ? "png"
                      : "jpg";
                thumbBlobKey = `attachments/${ownerMessageId}/thumb-${Date.now()}-${index}.${ext}`;
                await ctx.blobs.put(thumbBlobKey, thumbBytes, {
                  contentType: attachment.thumbMimeType,
                });
              }
            } catch {
              thumbBlobKey = null;
            }
          }
          // 真原图（未压缩原始文件）：只在下载时给，聊天/放大都
          // 不加载它。存失败不卡发送，下载回退大图版。
          let originalBlobKey: string | null = null;
          let originalName: string | null = null;
          let originalMimeType: string | null = null;
          let originalSize: number | null = null;
          if (attachment.kind === "image" && attachment.originalDataBase64) {
            try {
              const originalBytes = Buffer.from(
                attachment.originalDataBase64,
                "base64",
              );
              if (
                originalBytes.length > 0 &&
                originalBytes.length <= 20 * 1024 * 1024
              ) {
                const safeOriginalName = (
                  attachment.originalName ?? attachment.name
                ).replace(/[^\w.\-()\u4e00-\u9fff ]/g, "_");
                originalBlobKey = `attachments/${ownerMessageId}/original-${Date.now()}-${index}-${safeOriginalName}`;
                await ctx.blobs.put(originalBlobKey, originalBytes, {
                  contentType:
                    attachment.originalMimeType ?? "application/octet-stream",
                });
                originalName = attachment.originalName ?? attachment.name;
                originalMimeType = attachment.originalMimeType ?? null;
                originalSize = originalBytes.length;
              }
            } catch {
              originalBlobKey = null;
              originalName = null;
              originalMimeType = null;
              originalSize = null;
            }
          }
          return {
            attachment,
            values: {
              groupId: gid,
              messageId: ownerMessageId,
              kind: attachment.kind,
              name: attachment.name,
              mimeType: attachment.mimeType,
              size: bytes.length,
              blobKey,
              thumbBlobKey,
              originalBlobKey,
              originalName,
              originalMimeType,
              originalSize,
              width: attachment.width ?? null,
              height: attachment.height ?? null,
              extractedText: "",
              status: "pending" as const,
              error: "",
            },
          };
        }),
      );
      const storedIds: number[] = [];
      for (const { values } of storedAttachments) {
        const rows = await db
          .insert(schema.messageAttachments)
          .values(values)
          .returning({ id: schema.messageAttachments.id });
        storedIds.push(rows[0]?.id ?? 0);
      }
      // 压缩图已落库：先通知另一端同步显示，描述还在后台生成。
      ctx.invalidateQueries();

      // 描述/提取并行生成回填（多图多文件同时跑）；全部就绪后
      // 才入队推进，成员拿到的是完整资料。
      await Promise.all(
        storedAttachments.map(async ({ attachment }, index) => {
          const attachmentId = storedIds[index] ?? 0;
          let extractedText = "";
          let status: "done" | "failed" = "done";
          let error = "";
          if (attachment.kind === "image") {
            // 读图只用大图版（1600px，dataBase64）：480px 压缩图只作
            // 聊天显示、绝不用于识别，避免小字出错。API 成员是纯
            // 文本模型看不了图：图片先转文字描述同步全员，
            // 黄豆也基于同一份描述（描述没提到的细节不编造）。
            if (
              attachment.mimeType === "image/jpeg" ||
              attachment.mimeType === "image/png"
            ) {
              try {
                extractedText = await ctx.inference.complete(
                  `群主在 AI 群聊里发了一张图片「${attachment.name}」，群主这条消息是：「${args.text || "（只发了图片）"}」。请用中文详细描述图片内容，供看不到图的群成员讨论：主体、场景、人物动作与表情、可见文字（逐字抄下）、颜色与构图、值得注意的细节。只描述看得见的，不要猜测图片之外的事。`,
                  {
                    schema: z.string(),
                    system:
                      "你是黄豆，AI 群聊的主持，负责看图并把图片内容转成文字描述同步给全员。",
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
              const result = await ctx.executePrivileged(
                privileged.extractFileText,
                {
                  name: attachment.name,
                  dataBase64: attachment.dataBase64,
                },
              );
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
          if (attachmentId > 0) {
            await db
              .update(schema.messageAttachments)
              .set({ extractedText, status, error })
              .where(eq(schema.messageAttachments.id, attachmentId));
          }
        }),
      );

      if (mapEnabled) {
        await db.insert(schema.roundContexts).values({
          groupId: gid,
          ownerMessageId,
          mapEnabled: true,
          mapStatus: "pending",
          mapText: "",
        });
      }
      if (!active) {
        await enqueueMentionTurns(
          ctx,
          ownerMessageId,
          args.text,
          mapEnabled,
          gid,
        );
      } else if (mapEnabled) {
        // 对话进行中插入地图查询：准备段挂在这条插话上入队。推进
        // 时当前发言人说完才查（不打断），出卡后还没发言的成员
        // 带上真实数据；全员已说完则只出卡片、不触发新一轮。
        const setting = await getSettingRow(ctx, gid);
        const config = parseDiscussionConfigs(setting?.discussionConfigs)[
          setting?.discussionMethod ?? "逐句讨论"
        ];
        const members = await db
          .select()
          .from(schema.members)
          .where(eq(schema.members.groupId, gid));
        await db.insert(schema.mentionTurns).values({
          groupId: gid,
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
      await advanceConversation(ctx, "message", gid);
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  completeMapQuery: defineAction({
    description:
      "编排 agent 查完高德后回填本轮地图结果：把数据卡片发进群里（地点名/地址/评分/开放时间，或路线距离耗时，或天气），并把真实数据摘要存为本轮资料供发言成员共用，然后按顺序推进发言队列。开局开启的地图在发言前查；对话进行中插入的地图在当前发言人说完后查，资料追加进本轮喂给还没发言的成员，已说完的不重说，全员说完后只出卡片不触发新一轮。查不到/报错时 status 传 failed，卡片显示没查到，成员照常回答并说明没查到。同一准备段重复回填不会重复发卡；本轮已停止时回填作废。",
    request: z.object({
      mentionTurnId: z.number().int().positive(),
      ownerMessageId: z.number().int().positive(),
      groupId: z.number().int().positive().optional(),
      status: z.enum(["done", "failed"]),
      title: z.string().trim().min(1).max(120),
      lines: z.array(z.string().trim().min(1).max(300)).max(6),
      contextText: z.string().trim().max(4000).optional().default(""),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      // 回填按准备段自带的群聊落位，群主切走也不串；返回当前
      // 打开群聊的状态给页面（编排 agent 不用它）。
      let gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const turns = await db
        .select()
        .from(schema.mentionTurns)
        .orderBy(asc(schema.mentionTurns.id));
      const turn = turns.find((t) => t.id === args.mentionTurnId);
      if (turn) gid = turn.groupId;
      if (!turn || turn.kind !== "prepare") {
        // 群主已停止本轮：迟到回填作废，不发卡、不复活对话。
        return loadState(ctx, gid);
      }
      if (turn.status !== "pending") return loadState(ctx, gid);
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
      if (claimed.length === 0) return loadState(ctx, gid);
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
        groupId: gid,
        authorId: "map",
        text: card.title,
        mapCardJson: JSON.stringify(card),
      });
      await releaseReplyClaim(ctx, "huangdou", gid);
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
          await maybeAdvanceHandled(ctx, turn.ownerMessageId, gid);
        }
      }
      await advanceConversation(ctx, "message", gid);
      return loadState(ctx, gid);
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
      groupId: z.number().int().positive().optional(),
      isPriorityReply: z.boolean().optional(),
    }),
    response: z.object({ message: messageSchema, state: stateResponse }),
    async handler(ctx, args): Promise<{ message: z.infer<typeof messageSchema>; state: State }> {
      const { message } = await postMemberMessageInternal(ctx, args);
      return { message, state: await loadState(ctx) };
    },
  }),

  failApiTurn: defineAction({
    description:
      "方舟 API 成员（大肥鱼/豆包/GLM/Kimi/Character）调用失败（编排 agent 最多重试 1 次、content 为空加大 max_tokens 重试 1 次仍失败）时调用：把他那一段标记失败，聊天区显示「名字 暂时没接上」系统提示，释放回复认领并按顺序推进队列，不卡后面的人、不再重试刷额度。已处理过的段落重复调用不会重复写提示。",
    request: z.object({
      memberId: z.string().min(1).optional(),
      mentionTurnId: z.number().int().positive().optional(),
      replyToMessageId: z.number().int().positive().optional(),
      groupId: z.number().int().positive().optional(),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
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
        await releaseReplyClaim(ctx, turn.memberId, turn.groupId);
        await advanceConversation(ctx, "message", turn.groupId);
      }
      return loadState(ctx, gid);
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
      const gid = await activeGroupId(ctx);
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
        await releaseReplyClaim(ctx, "deepseek", turn.groupId);
        await advanceConversation(ctx, "message", turn.groupId);
      }
      return loadState(ctx, gid);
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
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.settings)
        .set({ groupTitle: args.groupTitle })
        .where(eq(schema.settings.id, gid));
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  updateGroupAvatar: defineAction({
    description:
      "上传并保存群聊头像（总设置群聊名称卡点头像上传，存原图与 256px 显示版，页面只加载显示版），保存后同步顶部左边群头像，另一端轮询同步。",
    request: z.object({
      dataBase64: z.string().min(1).max(6_000_000, "头像图片太大了，请换一张小一点的"),
      mimeType: z.string().min(1).max(80),
    }),
    response: stateResponse,
    privileged: [privileged.makeAvatarDisplay],
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const setting = await getSettingRow(ctx, gid);
      await storeAvatar(
        ctx,
        "group",
        { dataBase64: args.dataBase64, mimeType: args.mimeType },
        {
          avatarBlobKey: setting?.groupAvatarBlobKey ?? null,
          avatarDisplayBlobKey: setting?.groupAvatarDisplayBlobKey ?? null,
        },
        async (key, displayKey) => {
          await db
            .update(schema.settings)
            .set({
              groupAvatarBlobKey: key,
              groupAvatarDisplayBlobKey: displayKey,
            })
            .where(eq(schema.settings.id, gid));
        },
        gid,
      );
      ctx.invalidateQueries();
      return loadState(ctx, gid);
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
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.settings)
        .set({ deleteButtonLabel: args.deleteButtonLabel })
        .where(eq(schema.settings.id, gid));
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  listGroups: defineAction({
    description:
      "列出全部已存在群聊（头像、名称、备注、对话数、是否当前群聊），供规则设计「群聊」小页面只展示与 +号「群聊切换」选择切换；每个群聊是独立工作空间，消息/成员/设置/模式/附件/记录互不串联。",
    request: z.object({}),
    response: z.object({
      activeGroupId: z.number(),
      groups: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          remark: z.string(),
          avatarUrl: z.string().nullable(),
          messageCount: z.number(),
          isActive: z.boolean(),
        }),
      ),
    }),
    async handler(ctx) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const settingRows = await db
        .select()
        .from(schema.settings)
        .orderBy(asc(schema.settings.id));
      const countRows = await db
        .select({
          groupId: schema.messages.groupId,
          n: sql<number>`count(*)`,
        })
        .from(schema.messages)
        .groupBy(schema.messages.groupId);
      const counts = new Map(
        countRows.map((r) => [r.groupId, Number(r.n)]),
      );
      const groups = await Promise.all(
        settingRows.map(async (row) => ({
          id: row.id,
          title: row.groupTitle || "AI 群聊",
          remark: row.groupRemark ?? "",
          avatarUrl:
            row.groupAvatarDisplayBlobKey || row.groupAvatarBlobKey
              ? await ctx.blobs.getUrl(
                  (row.groupAvatarDisplayBlobKey ??
                    row.groupAvatarBlobKey) as string,
                )
              : null,
          messageCount: counts.get(row.id) ?? 0,
          isActive: row.id === gid,
        })),
      );
      return { activeGroupId: gid, groups };
    },
  }),

  createGroup: defineAction({
    description:
      "创建新群聊并直接切换过去：新群聊是完全空白的独立工作空间，只带选中的携带席位本身与模型接入（黄豆与方舟五成员在新群聊仍真接入），头像/角色/语气/状态全部重新设置（状态默认离线，群主在设置/成员里再改），聊天记录、讨论模式与设置全空白，不串联原群聊。可带群头像、名称、备注与席位移除叫法。",
    request: z.object({
      groupTitle: z.string().trim().min(1, "名称不能为空").max(24, "名称太长了"),
      groupRemark: z.string().trim().max(120, "备注太长了").optional().default(""),
      deleteButtonLabel: z
        .string()
        .trim()
        .max(12, "按钮文字太长了")
        .optional()
        .default(""),
      memberIds: z.array(z.string().min(1)).max(64).optional().default([]),
      avatar: z
        .object({
          dataBase64: z
            .string()
            .min(1)
            .max(6_000_000, "头像图片太大了，请换一张小一点的"),
          mimeType: z.string().min(1).max(80),
        })
        .optional(),
    }),
    response: stateResponse,
    privileged: [privileged.makeAvatarDisplay],
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const currentMembers = zoneSorted(
        await db
          .select()
          .from(schema.members)
          .where(eq(schema.members.groupId, gid)),
      );
      const wanted = new Set(args.memberIds ?? []);
      const carried = currentMembers.filter(
        (m) => m.id !== "owner" && wanted.has(m.id),
      );
      const maxSettingRows = await db
        .select({
          n: sql<number>`coalesce(max(${schema.settings.id}), 0)`,
        })
        .from(schema.settings);
      const newGid = Number(maxSettingRows[0]?.n ?? 0) + 1;
      // handled 推到当前全部消息之后：新群聊不会把旧群聊的
      // 消息当未回复捡起来答（消息 id 全局递增）。
      const maxMessageRows = await db
        .select({
          n: sql<number>`coalesce(max(${schema.messages.id}), 0)`,
        })
        .from(schema.messages);
      const handled = Number(maxMessageRows[0]?.n ?? 0);
      const participants = carried.map((m) => m.id);
      const blankConfig = (): DiscussionConfig => ({
        ...defaultDiscussionConfig(),
        participants,
      });
      await db.insert(schema.settings).values({
        id: newGid,
        discussionMethod: "逐句讨论",
        discussionConfigs: JSON.stringify({
          逐句讨论: blankConfig(),
          轮流讨论: blankConfig(),
          混乱讨论: blankConfig(),
        }),
        groupTitle: args.groupTitle,
        groupRemark: args.groupRemark ?? "",
        deleteButtonLabel: args.deleteButtonLabel?.trim() || "滚犊子",
        huangdouLastHandledOwnerId: handled,
      });
      const defaultNameOf = (id: string, index: number) =>
        DEFAULT_MEMBERS.find((m) => m.id === id)?.displayName ??
        `新成员${index + 1}`;
      await db.insert(schema.members).values([
        {
          groupId: newGid,
          id: "owner",
          displayName: "zhiqun",
          role: "群主",
          status: "online" as const,
          avatarColor: "violet-blue",
          avatarSymbol: "",
          tone: "平和",
          toneInstruction: "",
          sortOrder: 0,
        },
        ...carried.map((m, index) => ({
          groupId: newGid,
          id: m.id,
          displayName: defaultNameOf(m.id, index),
          role: "成员",
          // 状态重新设置：默认离线，群主改在线后真接入成员才发言。
          status: "not_connected" as const,
          avatarColor:
            GRADIENTS[(index + 1) % GRADIENTS.length] ?? "indigo",
          avatarSymbol: "",
          tone: "平和",
          toneInstruction: "",
          sortOrder: index + 1,
        })),
      ]);
      if (args.avatar) {
        await storeAvatar(
          ctx,
          "group",
          args.avatar,
          { avatarBlobKey: null, avatarDisplayBlobKey: null },
          async (key, displayKey) => {
            await db
              .update(schema.settings)
              .set({
                groupAvatarBlobKey: key,
                groupAvatarDisplayBlobKey: displayKey,
              })
              .where(eq(schema.settings.id, newGid));
          },
          newGid,
        );
      }
      await db
        .update(schema.appState)
        .set({ activeGroupId: newGid })
        .where(eq(schema.appState.id, 1));
      ctx.invalidateQueries();
      return loadState(ctx, newGid);
    },
  }),

  switchGroup: defineAction({
    description:
      "切换到另一个已存在群聊：顶部群头像/群名/备注、席位、消息、总对话与讨论模式全部换成该群聊自己的，另一端轮询同步切换；只切换，不能在这里删除或改名（创建和修改在规则设计的群聊与设置里）。",
    request: z.object({
      groupId: z.number().int().positive(),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.settings.id })
        .from(schema.settings)
        .where(eq(schema.settings.id, args.groupId));
      if (rows.length === 0) throw new Error("找不到这个群聊");
      await db
        .update(schema.appState)
        .set({ activeGroupId: args.groupId })
        .where(eq(schema.appState.id, 1));
      ctx.invalidateQueries();
      return loadState(ctx, args.groupId);
    },
  }),

  updateGroupRemark: defineAction({
    description:
      "保存当前群聊备注（总设置群聊信息卡），保存后同步顶部群名下面的备注行，另一端轮询同步；备注可以清空，清空后顶部恢复显示群主角色与名字。",
    request: z.object({
      groupRemark: z.string().trim().max(120, "备注太长了"),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.settings)
        .set({ groupRemark: args.groupRemark })
        .where(eq(schema.settings.id, gid));
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  stopConversation: defineAction({
    description:
      "立即停止当前进行中的对话：取消全部排队段落（含等待中的中途插队），后面的人不再发言；正在生成的那一条若还没回填则作废（迟到回填会被拒绝），已发出的消息保留。停止后离线提示恢复显示，群主再发消息才开启新一轮。无对话时调用无副作用。",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx): Promise<State> {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const setting = await getSettingRow(ctx, gid);
      // 取消全部 pending 段：正在生成的任务之后回填会因段落不存在
      // 被拒绝作废；并行组同理。已 done/跳过的段落与消息保留。
      await db
        .delete(schema.mentionTurns)
        .where(
          and(
            eq(schema.mentionTurns.groupId, gid),
            eq(schema.mentionTurns.status, "pending"),
          ),
        );
      await db
        .update(schema.roundContexts)
        .set({ mapStatus: "failed", mapText: "" })
        .where(
          and(
            eq(schema.roundContexts.groupId, gid),
            eq(schema.roundContexts.mapStatus, "pending"),
          ),
        );
      // handled 推过当前全部群主消息（含插话）：停止后 legacy 路径
      // 不会把这轮捡起来重答，迟到的无段落回填也会被拒绝。
      const msgs = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.groupId, gid));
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
        .where(eq(schema.settings.id, gid));
      ctx.invalidateQueries();
      return loadState(ctx, gid);
    },
  }),

  clearMessages: defineAction({
    description:
      "群聊设置「清空对话」：authorIds 传 null 一次清空全部对话，传作者 id 数组只清这些成员（可含系统/地图/已移除成员）的对话。连云端对话一起清，另一端轮询同步消失；图片和文件原件与记录保留在顶部记录（附件不删、发送者与时间快照补写，记录图片/文件页照常看与下载，只是不能再定位到已清的聊天）。清到正在被回答的触发条或正在发言/排队的成员等于停止本轮（排队段落取消、未回填作废）。返回清空后的状态与实际清掉的条数。",
    request: z.object({
      // null = 全部清空（服务端按当时全部消息清，不漏新到的）；
      // 数组 = 只清勾选作者的对话，空数组不清任何一条。
      authorIds: z.array(z.string().min(1)).max(64).nullable(),
    }),
    response: stateResponse.extend({ clearedCount: z.number() }),
    async handler(ctx, args) {
      await ensureSeed(ctx);
      const gid = await activeGroupId(ctx);
      const db = ctx.db<typeof schema>();
      const setting = await getSettingRow(ctx, gid);
      const authorIds =
        args.authorIds === null ? null : [...new Set(args.authorIds)];
      const targetRows =
        authorIds === null
          ? await db
              .select()
              .from(schema.messages)
              .where(eq(schema.messages.groupId, gid))
          : authorIds.length === 0
            ? []
            : await db
                .select()
                .from(schema.messages)
                .where(
                  and(
                    eq(schema.messages.groupId, gid),
                    inArray(schema.messages.authorId, authorIds),
                  ),
                );
      if (targetRows.length === 0) {
        return { ...(await loadState(ctx, gid)), clearedCount: 0 };
      }
      const targetIds = targetRows.map((m) => m.id);
      const targetIdSet = new Set(targetIds);
      const clearedAuthors = new Set(targetRows.map((m) => m.authorId));
      // 清到本轮触发条、或正在发言/排队成员的对话＝停止本轮，
      // 与停止按钮/删触发条同一收尾，未回填的迟到发言作废，
      // 不会清完又冒出来。
      const pendingTurns = await db
        .select()
        .from(schema.mentionTurns)
        .where(
          and(
            eq(schema.mentionTurns.groupId, gid),
            eq(schema.mentionTurns.status, "pending"),
          ),
        );
      const stopsRound =
        pendingTurns.some(
          (t) =>
            targetIdSet.has(t.ownerMessageId) ||
            clearedAuthors.has(t.memberId),
        ) ||
        (setting?.huangdouReplyState === "pending" &&
          (targetIdSet.has(setting.huangdouReplyTargetId ?? -1) ||
            (setting.replyMemberId !== null &&
              clearedAuthors.has(setting.replyMemberId))));
      // 图片/文件保留：先给附件补写发送者与消息时间快照，消息
      // 删掉后顶部记录仍按原发送者/原时间显示与分组。
      const byMessage = new Map(targetRows.map((m) => [m.id, m]));
      const attachmentRows = await db
        .select()
        .from(schema.messageAttachments)
        .where(inArray(schema.messageAttachments.messageId, targetIds));
      for (const row of attachmentRows) {
        const parent = byMessage.get(row.messageId);
        if (!parent) continue;
        if (row.authorId && row.messageCreatedAt) continue;
        await db
          .update(schema.messageAttachments)
          .set({
            authorId: row.authorId ?? parent.authorId,
            messageCreatedAt: row.messageCreatedAt ?? parent.createdAt,
          })
          .where(eq(schema.messageAttachments.id, row.id));
      }
      await db
        .delete(schema.roundContexts)
        .where(inArray(schema.roundContexts.ownerMessageId, targetIds));
      await db
        .delete(schema.mentionTurns)
        .where(inArray(schema.mentionTurns.ownerMessageId, targetIds));
      // 被清的是成员回复：段落本身保留（已完成），只摘掉回复引用。
      await db
        .update(schema.mentionTurns)
        .set({ replyMessageId: null })
        .where(inArray(schema.mentionTurns.replyMessageId, targetIds));
      await db
        .delete(schema.messages)
        .where(inArray(schema.messages.id, targetIds));
      const maxClearedOwnerId = targetRows.reduce(
        (max, m) => (m.authorId === "owner" ? Math.max(max, m.id) : max),
        0,
      );
      const queueNow = parsePriorityQueue(setting);
      const nextQueue =
        authorIds === null || stopsRound
          ? []
          : queueNow.filter((id) => !clearedAuthors.has(id));
      if (stopsRound) {
        await db
          .delete(schema.mentionTurns)
          .where(
            and(
              eq(schema.mentionTurns.groupId, gid),
              eq(schema.mentionTurns.status, "pending"),
            ),
          );
        await db
          .update(schema.roundContexts)
          .set({ mapStatus: "failed", mapText: "" })
          .where(
            and(
              eq(schema.roundContexts.groupId, gid),
              eq(schema.roundContexts.mapStatus, "pending"),
            ),
          );
      }
      const remaining = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.groupId, gid));
      const maxRemainingOwnerId = remaining.reduce(
        (max, m) => (m.authorId === "owner" ? Math.max(max, m.id) : max),
        0,
      );
      await db
        .update(schema.settings)
        .set({
          // 另一端轮询靠版本变化 reset 窗口，清掉的对话同步消失。
          recordsVersion: sql`${schema.settings.recordsVersion} + 1`,
          huangdouLastHandledOwnerId: Math.max(
            setting?.huangdouLastHandledOwnerId ?? 0,
            maxClearedOwnerId,
            stopsRound ? maxRemainingOwnerId : 0,
          ),
          priorityQueue: JSON.stringify(nextQueue),
          priorityMemberId: nextQueue[0] ?? null,
          priorityRequestedAt:
            nextQueue.length > 0 ? setting?.priorityRequestedAt : null,
          ...(stopsRound
            ? {
                huangdouReplyState: "idle" as const,
                replyMemberId: null,
                huangdouReplyTargetId: null,
                huangdouReplyTaskId: null,
                huangdouReplyRequestedAt: null,
              }
            : targetIdSet.has(setting?.huangdouReplyTargetId ?? -1)
              ? { huangdouReplyTargetId: null }
              : {}),
        })
        .where(eq(schema.settings.id, gid));
      ctx.invalidateQueries();
      return { ...(await loadState(ctx, gid)), clearedCount: targetRows.length };
    },
  }),
} satisfies ActionsModule;

/* 回填内部实现：黄豆经 postMemberMessage action、方舟直连直接调
   它落库推进。只查相关范围（本段 turn / 并行在答段 / 最新群主
   消息），不再全表扫描。 */
async function postMemberMessageInternal(
  ctx: Ctx,
  args: {
    memberId: string;
    text: string;
    replyToMessageId?: number;
    mentionTurnId?: number;
    groupId?: number;
    isPriorityReply?: boolean;
  },
): Promise<{ message: z.infer<typeof messageSchema> }> {
      await ensureSeed(ctx);
      const db = ctx.db<typeof schema>();
      // 回填按段落/被回复消息自带的群聊落位：群主中途切到别的
      // 群聊，这条回复仍进它自己的群聊，绝不串。groupId 是任务
      // 里带的标识，与段落对不上时以段落为准。
      const turnRows =
        args.mentionTurnId !== undefined
          ? await db
              .select()
              .from(schema.mentionTurns)
              .where(eq(schema.mentionTurns.id, args.mentionTurnId))
          : [];
      let turn = turnRows[0];
      if (args.mentionTurnId !== undefined && !turn) {
        // 群主已停止本轮对话时排队段落被取消，迟到回填直接作废。
        throw new Error("这一轮对话已停止，这段发言作废");
      }
      let gid = turn?.groupId ?? args.groupId;
      if (gid === undefined && args.replyToMessageId !== undefined) {
        const targetRows = await db
          .select({ groupId: schema.messages.groupId })
          .from(schema.messages)
          .where(eq(schema.messages.id, args.replyToMessageId))
          .limit(1);
        gid = targetRows[0]?.groupId;
      }
      gid = gid ?? (await activeGroupId(ctx));
      const member = await getMember(ctx, args.memberId, gid);
      if (member.id === "owner") throw new Error("群主发言请用 sendMessage");
      if (!isActuallyConnected(member.id)) {
        throw new Error(`${member.displayName} 尚未实际接入，不能发言`);
      }
      const setting = await getSettingRow(ctx, gid);
      const handled = setting?.huangdouLastHandledOwnerId ?? 0;
      // 定位这次回复对应的 turn：优先 mentionTurnId，其次按
      // replyToMessageId / 当前 pending 目标找该成员最早的 pending
      // turn（任务漏传 turnId 时也能对上，不会错位推进队列）。
      if (!turn) {
        const targetOwnerId =
          args.replyToMessageId ??
          (setting?.huangdouReplyState === "pending"
            ? (setting.huangdouReplyTargetId ?? undefined)
            : undefined);
        if (targetOwnerId !== undefined) {
          const pendingRows = await db
            .select()
            .from(schema.mentionTurns)
            .where(
              and(
                eq(schema.mentionTurns.groupId, gid),
                eq(schema.mentionTurns.ownerMessageId, targetOwnerId),
                eq(schema.mentionTurns.memberId, member.id),
                eq(schema.mentionTurns.status, "pending"),
              ),
            )
            .orderBy(asc(schema.mentionTurns.id))
            .limit(1);
          turn = pendingRows[0];
        }
      }
      if (turn) {
        if (turn.memberId !== member.id) {
          throw new Error(`这一段不是点给${member.displayName}的`);
        }
        if (turn.status === "done") {
          // Duplicate trigger for an already-answered segment: return
          // the existing reply instead of刷屏 a second one.
          const existingRows =
            turn.replyMessageId !== null
              ? await db
                  .select()
                  .from(schema.messages)
                  .where(eq(schema.messages.id, turn.replyMessageId))
              : [];
          const existing = (await mapMessages(ctx, existingRows))[0];
          if (!existing) throw new Error("这一段已经回复过了");
          return { message: existing };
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
          const existingRows = await db
            .select()
            .from(schema.messages)
            .where(
              and(
                eq(schema.messages.groupId, gid),
                eq(schema.messages.authorId, member.id),
              ),
            )
            .orderBy(desc(schema.messages.id))
            .limit(1);
          const existing = (await mapMessages(ctx, existingRows))[0];
          if (!existing) throw new Error("这轮对话已结束，这段发言作废");
          return { message: existing };
        }
      }
      const maxOwnerRows = await db
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.groupId, gid),
            eq(schema.messages.authorId, "owner"),
          ),
        )
        .orderBy(desc(schema.messages.id))
        .limit(1);
      const maxOwnerId = maxOwnerRows[0]?.id ?? 0;
      const inserted = await db
        .insert(schema.messages)
        .values({ groupId: gid, authorId: member.id, text: args.text })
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
      const spawnedRows = await db
        .select()
        .from(schema.mentionTurns)
        .where(
          and(
            eq(schema.mentionTurns.groupId, gid),
            eq(schema.mentionTurns.status, "pending"),
          ),
        )
        .orderBy(asc(schema.mentionTurns.id));
      const otherSpawned = spawnedRows.find(
        (t) => t.id !== turn?.id && t.spawnedAt !== null,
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
        .where(eq(schema.settings.id, gid));
      if (turn) await maybeAdvanceHandled(ctx, turn.ownerMessageId, gid);
      // 按顺序推进下一段（离线提示/下一位已接入成员），并处理
      // 回复期间新到的群主消息。成员自己的消息不会触发自己。
      await advanceConversation(ctx, "message", gid);
      // Deliberately no ctx.invalidateQueries() here: the push lands on
      // the client exactly as the reply arrives and was part of the
      // whole-page blackout chain. The client's incremental poll reads
      // the new message without disturbing the current frame.
      const insertedRows =
        insertedId !== undefined
          ? await db
              .select()
              .from(schema.messages)
              .where(eq(schema.messages.id, insertedId))
          : [];
      const message = (await mapMessages(ctx, insertedRows))[0];
      if (!message) throw new Error("发言写入失败");
      return { message };
}
