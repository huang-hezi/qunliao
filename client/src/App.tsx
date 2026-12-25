// dq: discussion queue UI lives in this file.
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, bytesToBase64, fileToBase64 } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import avatarOwner from "./assets/avatar-owner.jpg";
import avatarHuangdou from "./assets/avatar-huangdou.jpg";
import avatarAgy from "./assets/avatar-agy.jpg";
import avatarCodex from "./assets/avatar-codex.jpg";
import avatarDeepseek from "./assets/avatar-deepseek.jpg";
import avatarDoubao from "./assets/avatar-doubao.jpg";
import avatarGlm from "./assets/avatar-glm.jpg";
import avatarKimi from "./assets/avatar-kimi.jpg";
import avatarCharacter from "./assets/avatar-character.jpg";
import avatarExtraRose from "./assets/avatar-extra-rose.jpg";
import avatarExtraEmerald from "./assets/avatar-extra-emerald.jpg";
import avatarExtraCoral from "./assets/avatar-extra-coral.jpg";
import avatarExtraViolet from "./assets/avatar-extra-violet.jpg";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type PollState = ApiResponse<typeof api, "pollState">;
type Member = State["members"][number];
type Message = State["messages"][number];
type Status = Member["status"];
type DiscussionMethod = State["settings"]["discussionMethod"];
type DiscussionConfig = State["settings"]["discussionConfigs"][DiscussionMethod];
type GroupSummary = ApiResponse<typeof api, "listGroups">["groups"][number];

const DEFAULT_DISCUSSION_CONFIG: DiscussionConfig = {
  participants: ["huangdou", "deepseek", "doubao", "glm", "kimi", "character"],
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
// records = +号里的聊天记录（只搜文字、点对话定位）；topRecords =
// 顶部「记录」新面板（搜索/日期/图片/文件/删除），两者分开。
type Panel =
  | "groups"
  | "groupSwitch"
  | "members"
  | "records"
  | "topRecords"
  | "settings"
  | "groupSettings"
  | null;

/* 一次席位按压手势：轻点＝插队；长按浮起后拖动＝换位；原地松手＝滚犊子。
   群主席位固定第一位，只走长按弹提示，不进入拖动。 */
type SeatGesture = {
  id: string;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  timer: number | null;
  lifted: boolean;
  dragging: boolean;
  movedFar: boolean;
  longPressed: boolean;
  detach: (() => void) | null;
  originIndex: number;
  targetIndex: number;
  // 三区拖动边界：只能在自己状态区内调位，换区靠改状态。
  zoneMin: number;
  zoneMax: number;
  orderIds: string[];
  centers: number[];
  slotLefts: number[];
  slotTops: number[];
  slotWidths: number[];
  slotHeights: number[];
  startScrollLeft: number;
  raf: number | null;
  blockTouchMove: ((e: TouchEvent) => void) | null;
};

const DISCUSSION_METHODS: { name: DiscussionMethod; description: string }[] = [
  { name: "逐句讨论", description: "所有人可以看到最新消息，并按顺序发言" },
  { name: "轮流讨论", description: "所有人同时回答同一句话，互不看对方的回复" },
  { name: "混乱讨论", description: "可以混乱发言、随意插队讨论" },
];

const STATUS_LABEL: Record<Status, string> = {
  online: "在线",
  standby: "待命",
  not_connected: "离线",
};

/* 席位三区：在线区前、待命区中、离线区后（群主固定第一位）。
   服务端落库三区顺序，客户端拖动按区限位、改状态后 FLIP 滑动。 */
const STATUS_RANK: Record<Status, number> = {
  online: 0,
  standby: 1,
  not_connected: 2,
};

const STATUS_DOT: Record<Status, string> = {
  online: "#34e6a0",
  standby: "#f5b84c",
  not_connected: "#5f6f8f",
};

type Gradient = { from: string; to: string; glow: string; label: string };
const GRADIENTS: Record<string, Gradient> = {
  "violet-blue": { from: "#8b5cf6", to: "#3b82f6", glow: "rgba(124,108,255,0.65)", label: "紫蓝" },
  "amber-orange": { from: "#fbbf24", to: "#f97316", glow: "rgba(251,176,36,0.6)", label: "金黄橙" },
  "pink-violet": { from: "#f472b6", to: "#a855f7", glow: "rgba(232,121,249,0.6)", label: "粉紫" },
  "cyan-teal": { from: "#22d3ee", to: "#14b8a6", glow: "rgba(45,212,191,0.55)", label: "青绿蓝" },
  "navy-cyan": { from: "#2563eb", to: "#06b6d4", glow: "rgba(56,150,248,0.5)", label: "深蓝青" },
  "rose-red": { from: "#fb7185", to: "#dc2626", glow: "rgba(244,63,94,0.55)", label: "玫瑰红" },
  emerald: { from: "#34d399", to: "#059669", glow: "rgba(52,211,153,0.55)", label: "翡翠绿" },
  coral: { from: "#fb923c", to: "#f43f5e", glow: "rgba(251,146,60,0.55)", label: "珊瑚橙" },
  indigo: { from: "#818cf8", to: "#6d28d9", glow: "rgba(129,140,248,0.6)", label: "靛紫" },
  lime: { from: "#a3e635", to: "#16a34a", glow: "rgba(163,230,53,0.5)", label: "青柠绿" },
  sky: { from: "#38bdf8", to: "#6366f1", glow: "rgba(56,189,248,0.55)", label: "天蓝" },
  fuchsia: { from: "#e879f9", to: "#db2777", glow: "rgba(232,121,249,0.55)", label: "品红" },
  // Legacy keys from the previous version, mapped to the nearest gradient.
  rose: { from: "#fb7185", to: "#c25b7e", glow: "rgba(244,63,94,0.5)", label: "玫瑰" },
  amber: { from: "#fbbf24", to: "#f97316", glow: "rgba(251,176,36,0.55)", label: "金黄" },
  violet: { from: "#a78bfa", to: "#7c3aed", glow: "rgba(167,139,250,0.55)", label: "紫罗兰" },
  teal: { from: "#2dd4bf", to: "#0d9488", glow: "rgba(45,212,191,0.5)", label: "青绿" },
  blue: { from: "#60a5fa", to: "#2563eb", glow: "rgba(96,165,250,0.5)", label: "蓝" },
  slate: { from: "#64748b", to: "#334155", glow: "rgba(100,116,139,0.45)", label: "灰蓝" },
};
const GRADIENT_KEYS = [
  "violet-blue", "amber-orange", "pink-violet", "cyan-teal", "navy-cyan", "rose-red",
  "emerald", "coral", "indigo", "lime", "sky", "fuchsia",
] as const;

const DEFAULT_AVATARS: Record<string, string> = {
  owner: avatarOwner,
  huangdou: avatarHuangdou,
  agy: avatarAgy,
  codex: avatarCodex,
  deepseek: avatarDeepseek,
  doubao: avatarDoubao,
  glm: avatarGlm,
  kimi: avatarKimi,
  character: avatarCharacter,
  "rose-red": avatarExtraRose,
  emerald: avatarExtraEmerald,
  coral: avatarExtraCoral,
  indigo: avatarExtraViolet,
};

const DEFAULT_TONES: Record<string, { tone: string; instruction: string }> = {
  owner: { tone: "从容", instruction: "表达清楚，节奏从容" },
  huangdou: { tone: "温柔", instruction: "说话温和，但观点要明确" },
  agy: { tone: "犀利", instruction: "直指问题，给出可执行的判断" },
  codex: { tone: "严谨", instruction: "结构清晰，注重约束与验证" },
  deepseek: { tone: "冷静", instruction: "冷静分析，先分清事实与推断" },
  doubao: { tone: "活泼", instruction: "说话自然亲切，像朋友聊天" },
  glm: { tone: "严谨", instruction: "条理清楚，先结论后理由" },
  kimi: { tone: "细腻", instruction: "擅长长文和细节，娓娓道来" },
  character: { tone: "入戏", instruction: "角色扮演气氛组，接梗推进剧情" },
};

/* 群主与黄豆是系统身份：右键/长按有反馈，但不能移除。其余已存在席位都可移除。 */
const PROTECTED_SEAT_IDS = ["owner", "huangdou"];

/* 席位被移除后，历史消息保留，作者显示为已移除成员，不冒充群主。 */
function removedAuthor(id: string): Member {
  return {
    id,
    displayName: "已移除成员",
    role: "成员",
    status: "not_connected",
    avatarColor: "slate",
    avatarUrl: null,
    avatarOptimized: true,
    tone: "平和",
    toneInstruction: "",
    sortOrder: 999,
  };
}

/* 系统提示（被 @ 者未实际接入、轮到时显示「名字 离线中」）的作者。 */
function systemAuthor(): Member {
  return {
    id: "system",
    displayName: "系统",
    role: "提示",
    status: "standby",
    avatarColor: "slate",
    avatarUrl: null,
    avatarOptimized: true,
    tone: "平和",
    toneInstruction: "",
    sortOrder: 999,
  };
}

const EMOJIS = ["😀", "😂", "🥰", "😎", "🤔", "👍", "👏", "🙏", "🔥", "✨", "💡", "🎉", "❤️", "👀", "🚀", "🍵"];

/* 本轮附件（发送前暂存）：图片本地生成三版——压缩图（最长边
   480px、JPEG 质量约 0.72，聊天框/记录网格秒显，只作显示、
   绝不用于读图识别）+ 大图版（最长边 1600px、质量 0.85，
   点开放大看，成员读图描述只用它）+ 真原图（未压缩原始
   文件，下载时给它）；文件原样发。单个不超过 20MB，图片/
   文件各至多 10 个可批量选。发送后标签清除，附件随消息留在
   聊天记录里，资料只喂发送那一轮。选完立刻本地预览
   （previewUrl 是压缩图），点发送立刻乐观进对话带上传中状态，
   不等原图上传/描述/同步。 */
type PendingAttachment = {
  id: string;
  kind: "image" | "file";
  name: string;
  mimeType: string;
  size: number;
  dataBase64: string;
  previewUrl: string | null;
  thumbDataBase64?: string;
  thumbMimeType?: "image/webp" | "image/jpeg" | "image/png";
  originalName?: string;
  originalMimeType?: string;
  originalSize?: number;
  originalDataBase64?: string;
  width?: number;
  height?: number;
};
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_KIND = 10;
let pendingAttachmentSeq = 0;
function nextPendingId(): string {
  pendingAttachmentSeq += 1;
  return `pending-${Date.now()}-${pendingAttachmentSeq}`;
}
function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/* 把图片源按最长边缩放画到 canvas 并编码，三版规格定版：
   压缩图最长边 480px、JPEG 质量约 0.72（目标每张约 30-80KB，
   聊天框显示宽约 200-260px，高清屏仍清晰、传输最快）；带透明
   的图保留 PNG 小图不铺底发黑。大图版最长边 1600px、JPEG
   质量 0.85，透明处铺白底。压缩图只作显示，读图识别只用
   大图版，避免小字出错。 */
async function encodeScaledImage(
  source: CanvasImageSource,
  naturalWidth: number,
  naturalHeight: number,
  maxSide: number,
  mode: "thumb" | "large",
): Promise<{ blob: Blob; width: number; height: number }> {
  const scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("图片处理失败，换一张试试");
  if (mode === "large") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  let hasAlpha = false;
  if (mode === "thumb") {
    try {
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < pixels.length; i += 4) {
        if ((pixels[i] ?? 255) < 250) {
          hasAlpha = true;
          break;
        }
      }
    } catch {
      hasAlpha = false;
    }
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    hasAlpha
      ? canvas.toBlob(resolve, "image/png")
      : canvas.toBlob(resolve, "image/jpeg", mode === "thumb" ? 0.72 : 0.85),
  );
  if (!blob) throw new Error("图片处理失败，换一张试试");
  return { blob, width: canvas.width, height: canvas.height };
}

async function loadImageSource(file: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (bitmap) {
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片读不出来，换一张试试"));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

async function compressImage(file: File): Promise<PendingAttachment> {
  const loaded = await loadImageSource(file);
  try {
    if (loaded.width <= 0 || loaded.height <= 0) {
      throw new Error("图片读不出来，换一张试试");
    }
    const [full, thumb] = await Promise.all([
      encodeScaledImage(loaded.source, loaded.width, loaded.height, 1600, "large"),
      encodeScaledImage(loaded.source, loaded.width, loaded.height, 480, "thumb"),
    ]);
    const [fullBytes, thumbBytes, originalBytes] = await Promise.all([
      full.blob.arrayBuffer().then((b) => new Uint8Array(b)),
      thumb.blob.arrayBuffer().then((b) => new Uint8Array(b)),
      file.arrayBuffer().then((b) => new Uint8Array(b)),
    ]);
    return {
      id: nextPendingId(),
      kind: "image",
      name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
      mimeType: "image/jpeg",
      size: fullBytes.length,
      dataBase64: bytesToBase64(fullBytes),
      previewUrl: URL.createObjectURL(thumb.blob),
      thumbDataBase64: bytesToBase64(thumbBytes),
      thumbMimeType: thumb.blob.type === "image/png" ? "image/png" : "image/jpeg",
      originalName: file.name,
      originalMimeType: file.type || "application/octet-stream",
      originalSize: file.size,
      originalDataBase64: bytesToBase64(originalBytes),
      width: loaded.width,
      height: loaded.height,
    };
  } finally {
    loaded.cleanup();
  }
}

/* 为存量图片补生成压缩图（旧图没有压缩图时打开页面自动跑）：
   取大图版本地缩到最长边 480px 回存，规格与新图一致。 */
async function makeAttachmentThumb(url: string): Promise<{
  dataBase64: string;
  mimeType: "image/webp" | "image/jpeg" | "image/png";
  width: number;
  height: number;
} | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  const blob = await response.blob();
  const loaded = await loadImageSource(blob);
  try {
    if (loaded.width <= 0 || loaded.height <= 0) return null;
    const thumb = await encodeScaledImage(
      loaded.source,
      loaded.width,
      loaded.height,
      480,
      "thumb",
    );
    const bytes = new Uint8Array(await thumb.blob.arrayBuffer());
    return {
      dataBase64: bytesToBase64(bytes),
      mimeType: thumb.blob.type === "image/png" ? "image/png" : "image/jpeg",
      width: loaded.width,
      height: loaded.height,
    };
  } finally {
    loaded.cleanup();
  }
}

/* 记录再生：对话框删消息后只剩真原图的图片，在顶部记录打开
   时从真原图临时生成大图版（1600px）+压缩图（480px）回存
   缓存，第一次稍慢、之后和原来一样快；下载仍给真原图。
   生成规格与上传三版一致（encodeScaledImage 同一套）。 */
async function makeAttachmentDerived(url: string): Promise<{
  largeDataBase64: string;
  largeMimeType: "image/jpeg" | "image/png";
  thumbDataBase64: string;
  thumbMimeType: "image/webp" | "image/jpeg" | "image/png";
  width: number;
  height: number;
} | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  const blob = await response.blob();
  const loaded = await loadImageSource(blob);
  try {
    if (loaded.width <= 0 || loaded.height <= 0) return null;
    const [large, thumb] = await Promise.all([
      encodeScaledImage(loaded.source, loaded.width, loaded.height, 1600, "large"),
      encodeScaledImage(loaded.source, loaded.width, loaded.height, 480, "thumb"),
    ]);
    const [largeBytes, thumbBytes] = await Promise.all([
      large.blob.arrayBuffer().then((b) => new Uint8Array(b)),
      thumb.blob.arrayBuffer().then((b) => new Uint8Array(b)),
    ]);
    return {
      largeDataBase64: bytesToBase64(largeBytes),
      largeMimeType: large.blob.type === "image/png" ? "image/png" : "image/jpeg",
      thumbDataBase64: bytesToBase64(thumbBytes),
      thumbMimeType: thumb.blob.type === "image/png" ? "image/png" : "image/jpeg",
      width: loaded.width,
      height: loaded.height,
    };
  } finally {
    loaded.cleanup();
  }
}

/* ---------- @ 点名 ----------
   是否在线以群主在成员状态里选择的为准：状态为在线的成员
   （群主自己除外）都出现在 @ 名单中，手打 @名字+空格匹配在线
   成员即变蓝。邮箱式 xxx@yyy（@ 前是英文/数字等）不触发；卡片
   插入的 @名字 自带尾随空格，同样变蓝。@ 标签整块删除。
   状态在线不等于实际接入：真正接入的只有 CONNECTED_MEMBER_IDS
   （黄豆本人 + 火山方舟免费额度的 5 个模型：大肥鱼 DeepSeek
   经济版、豆包、GLM、Kimi、Character，接入新模型时把 id 加进来）。
   状态在线却未实际
   接入者被 @ 后，轮到他那段时聊天区显示「名字 离线中」并跳过，
   其他人照常按 @ 顺序回答；预览里提前标出离线中。
   分段规则（定版）：@ 永远在要回答的内容前面；连续 @ 为一组，回答
   组后文字直到下一组 @；@ 前的开头文字是公共背景，供被 @ 者参考、
   各自只答自己段；末尾只 @ 无内容则答公共背景。 */
type MentionName = { id: string; displayName: string };
type MentionToken = { start: number; end: number; memberId: string };
const CONNECTED_MEMBER_IDS = ["huangdou", "deepseek", "doubao", "glm", "kimi", "character"];
const MENTION_DELIMITER = /[\s，。！？、；：,.!?;:…—~～)）\]】」』"'“”‘’]/;

function mentionBoundaryBefore(text: string, at: number): boolean {
  if (at === 0) return true;
  const prev = text[at - 1] ?? "";
  return !/[A-Za-z0-9._%+\-@＠]/.test(prev);
}

function findMentionTokens(
  text: string,
  members: MentionName[],
  requireDelimiter: boolean,
): MentionToken[] {
  const sorted = [...members].sort((a, b) => b.displayName.length - a.displayName.length);
  const tokens: MentionToken[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if ((ch === "@" || ch === "＠") && mentionBoundaryBefore(text, i)) {
      let matched: MentionToken | null = null;
      for (const member of sorted) {
        const name = member.displayName;
        if (!name) continue;
        const slice = text.slice(i + 1, i + 1 + name.length);
        if (slice.toLowerCase() !== name.toLowerCase()) continue;
        const end = i + 1 + name.length;
        const after = text[end];
        const delimiterOk =
          after === undefined ? !requireDelimiter : MENTION_DELIMITER.test(after);
        if (delimiterOk) {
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

/* 光标前正在输入的 @ 查询：独立 @ 后跟无空格/标点的筛选文字。 */
function mentionTriggerAt(text: string, caret: number): { at: number; query: string } | null {
  const floor = Math.max(0, caret - 25);
  for (let i = caret - 1; i >= floor; i -= 1) {
    const ch = text[i] ?? "";
    if (ch === "@" || ch === "＠") {
      if (!mentionBoundaryBefore(text, i)) return null;
      const query = text.slice(i + 1, caret);
      if (/[\s，。！？、；：,.!?;:]/.test(query)) return null;
      return { at: i, query };
    }
    if (MENTION_DELIMITER.test(ch)) return null;
  }
  return null;
}

/* 把文本里的成功 @ 渲染成蓝色（输入框）或高亮（已发送气泡）。 */
function renderMentionText(
  text: string,
  members: MentionName[],
  variant: "input" | "bubble",
): ReactNode[] {
  const tokens = findMentionTokens(text, members, variant === "input");
  if (tokens.length === 0) return [text];
  const nodes: ReactNode[] = [];
  let pos = 0;
  tokens.forEach((token, idx) => {
    if (token.start > pos) nodes.push(text.slice(pos, token.start));
    nodes.push(
      <span
        key={`${token.start}-${idx}`}
        style={
          variant === "input"
            ? {
                color: "#38bdf8",
                background: "rgba(56,189,248,0.16)",
                borderRadius: 6,
                boxShadow: "0 0 10px rgba(56,189,248,0.35)",
              }
            : {
                color: "#ffffff",
                background: "rgba(255,255,255,0.3)",
                borderRadius: 6,
                fontWeight: 700,
              }
        }
      >
        {text.slice(token.start, token.end)}
      </span>,
    );
    pos = token.end;
  });
  if (pos < text.length) nodes.push(text.slice(pos));
  return nodes;
}

/* 分段解析（定版规则）：连续 @ 为一组，答组后文字直到下一组 @；
   第一个 @ 前的开头文字是公共背景；组后无内容则答公共背景。 */
type MentionAssignment = {
  memberId: string;
  displayName: string;
  label: string;
  offline: boolean;
};
function parseMentionPreview(
  text: string,
  members: MentionName[],
): { background: boolean; assignments: MentionAssignment[] } | null {
  const tokens = findMentionTokens(text, members, true);
  if (tokens.length === 0) return null;
  const nameOf = (id: string) =>
    members.find((m) => m.id === id)?.displayName ?? id;
  // 连续 @（中间只有空白/顿号/逗号）合并为一组。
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
  const background = text.slice(0, groups[0]!.start).trim().length > 0;
  // 预览严格按 @ 出现顺序逐段列出（同一个人被 @ 两次就出现两次），
  // 未实际接入者标离线中，发送后轮到他那段会显示离线中并跳过。
  const assignments: MentionAssignment[] = [];
  let segmentNo = 0;
  groups.forEach((group, idx) => {
    const nextStart = groups[idx + 1]?.start ?? text.length;
    const segment = text.slice(group.end, nextStart).trim();
    let label: string;
    if (segment.length > 0) {
      segmentNo += 1;
      label = `第${segmentNo}段`;
    } else {
      label = background ? "背景" : "点名";
    }
    for (const memberId of group.memberIds) {
      assignments.push({
        memberId,
        displayName: nameOf(memberId),
        label,
        offline: !CONNECTED_MEMBER_IDS.includes(memberId),
      });
    }
  });
  return { background, assignments };
}

function gradientOf(member: Member): Gradient {
  return GRADIENTS[member.avatarColor] ?? GRADIENTS.indigo!;
}

function avatarSrc(member: Member): string {
  return member.avatarUrl ?? DEFAULT_AVATARS[member.id] ?? DEFAULT_AVATARS[member.avatarColor] ?? avatarExtraViolet;
}

const glassPanel: CSSProperties = {
  background: "linear-gradient(155deg, rgba(30,42,78,0.9), rgba(12,18,42,0.92))",
  border: "1px solid var(--border)",
  boxShadow: "0 20px 46px rgba(1,3,14,0.45), inset 0 1px 0 rgba(255,255,255,0.09)",
};

/* 电脑端（≥640px）插队绕圈光层。CSS 动画在 Windows 客户端
   被 prefers-reduced-motion 冻结过（光弧固定不动），故再用
   WAAPI 驱动同一旋转：不受 reduced-motion 的 CSS 规则影响，
   周期 1.8s 与手机端一致，phaseMs 按席位错开相位、不同步。
   手机端不启动（靠 ::after 的 @property 动画，完全不动），
   取消插队 active=false 即停、光层随 beam-card 类消失。 */
function BeamOrbit({ active, phaseMs }: { active: boolean; phaseMs: number }) {
  const innerRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = innerRef.current;
    if (!el || !active) return;
    const mq = window.matchMedia("(min-width: 640px)");
    let anim: Animation | null = null;
    const start = () => {
      anim?.cancel();
      anim = null;
      if (!mq.matches) return;
      try {
        anim = el.animate(
          [
            { transform: "translate(-50%, -50%) rotate(0deg)" },
            { transform: "translate(-50%, -50%) rotate(360deg)" },
          ],
          { duration: 1800, iterations: Infinity, delay: -phaseMs, easing: "linear" },
        );
      } catch {
        anim = null; // WAAPI 不可用时 CSS 动画仍在跑
      }
    };
    start();
    mq.addEventListener("change", start);
    return () => {
      mq.removeEventListener("change", start);
      anim?.cancel();
    };
  }, [active, phaseMs]);
  return (
    <span aria-hidden className="beam-orbit absolute">
      <span ref={innerRef} aria-hidden className="beam-orbit-inner" />
    </span>
  );
}

function Avatar({ member, size = 88, ring = true, beam = false }: { member: Member; size?: number | string; ring?: boolean; beam?: boolean }) {
  const g = gradientOf(member);
  const dimmed = member.status === "not_connected";
  // 头像加载失败先退回默认图并重试一次真头像，不再破图挂着。
  const wantedSrc = avatarSrc(member);
  const defaultSrc =
    DEFAULT_AVATARS[member.id] ?? DEFAULT_AVATARS[member.avatarColor] ?? avatarExtraViolet;
  const [src, setSrc] = useState(wantedSrc);
  const retriedRef = useRef(false);
  useEffect(() => {
    retriedRef.current = false;
    setSrc(wantedSrc);
  }, [wantedSrc]);
  const onImgError = () => {
    if (src !== defaultSrc) setSrc(defaultSrc);
    if (!retriedRef.current && wantedSrc !== defaultSrc) {
      retriedRef.current = true;
      window.setTimeout(() => setSrc(wantedSrc), 1500);
    }
  };
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      <span
        aria-hidden
        className={`avatar-ring block h-full w-full rounded-full ${beam && !dimmed ? "beam-ring" : ""}`}
        style={
          {
            padding: ring ? (beam && !dimmed ? "4.5%" : "3.5%") : 0,
            background: `linear-gradient(145deg, ${g.from}, ${g.to})`,
            "--ring-glow": dimmed ? "rgba(90,110,160,0.25)" : g.glow,
            "--beam-a": g.from,
            "--beam-b": g.to,
            opacity: dimmed ? 0.78 : 1,
          } as CSSProperties
        }
      >
        <img
          src={src}
          alt=""
          decoding="async"
          onError={onImgError}
          className="h-full w-full rounded-full object-cover"
          style={{ filter: dimmed ? "saturate(0.55) brightness(0.82)" : undefined }}
          draggable={false}
        />
      </span>
      <span
        aria-hidden
        className={`absolute rounded-full ${member.status === "online" ? "dot-online" : ""}`}
        style={{
          width: "clamp(10px, 17%, 18px)",
          height: "clamp(10px, 17%, 18px)",
          right: "4.5%",
          bottom: "4.5%",
          background: STATUS_DOT[member.status],
          border: "2.5px solid #0a0f26",
        }}
      />
    </span>
  );
}

/* 群聊头像标记：顶部左边与总设置群聊名称卡共用同一张图；
   没上传过显示默认星标（原顶部图标），上传后整块换成图片。 */
function GroupAvatarMark({
  url,
  className,
}: {
  url: string | null;
  className: string;
}) {
  return (
    <span
      aria-hidden
      className={`relative flex shrink-0 items-center justify-center overflow-hidden ${className}`}
      style={{
        background: "linear-gradient(140deg,#7c6cff,#22d3ee)",
        boxShadow:
          "0 8px 22px rgba(124,108,255,0.5), inset 0 1px 0 rgba(255,255,255,0.45)",
      }}
    >
      {url ? (
        <img
          src={url}
          alt=""
          decoding="async"
          draggable={false}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <svg viewBox="0 0 24 24" fill="none" aria-hidden className="h-[62%] w-[62%]">
          <path d="M12 3l1.7 4.6L18 9l-4.3 1.4L12 15l-1.7-4.6L6 9l4.3-1.4L12 3Z" fill="#fff" />
          <path d="M18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" fill="#dff6ff" />
          <circle cx="6" cy="17.5" r="1.6" fill="#ffe9b0" />
        </svg>
      )}
    </span>
  );
}

/* Count Up：数字递增到真实总数 */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(0);
  const fromRef = useRef(0);
  useEffect(() => {
    const from = fromRef.current;
    if (from === value) {
      setShown(value);
      return;
    }
    // A single new reply (+1) must not run a 60fps rAF loop that repaints
    // the header on every frame while the message lands; only the initial
    // count-up from 0 animates. 大幅变化（含清空倒数）两端都逐帧走：
    // Windows 客户端报告 prefers-reduced-motion: reduce 时也不跳过，
    // 否则电脑端清空会直接归零、和手机端倒数不一致（与插队光圈、
    // 打字机同一豁免口径，只豁免这一处数字动画）。
    if (Math.abs(value - from) <= 2) {
      fromRef.current = value;
      setShown(value);
      return;
    }
    let start: number | null = null;
    const duration = Math.min(1500, 750 + Math.abs(value - from) * 70);
    let raf = 0;
    const tick = (now: number) => {
      if (start === null) start = now;
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      const current = Math.round(from + (value - from) * eased);
      setShown(current);
      if (t < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className="tabular-nums">{shown}</span>;
}

/* Typewriter：真实成员新消息逐字呈现。全文先以不可见文本占位预留高度，
   逐字只改覆盖层文本节点——气泡高度/滚动位置全程不变，不逐字重排整区。
   桌面与手机同一条路径、同一速度：不按宽度/指针/系统动效偏好区分——
   群主明确要求两端都逐字，Windows 客户端若开了“减少动画”也不能把
   回复变成整段跳出。打完后回调 onDone，把这条记为已播完。 */
function TypewriterText({
  text,
  animate,
  onDone,
}: {
  text: string;
  animate: boolean;
  onDone?: () => void;
}) {
  const [count, setCount] = useState(animate ? 0 : text.length);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  useEffect(() => {
    if (!animate) {
      setCount(text.length);
      return;
    }
    setCount(0);
    if (text.length === 0) {
      onDoneRef.current?.();
      return;
    }
    let shown = 0;
    const timer = window.setInterval(() => {
      shown += 1;
      setCount(shown);
      if (shown >= text.length) {
        window.clearInterval(timer);
        onDoneRef.current?.();
      }
    }, 34);
    return () => window.clearInterval(timer);
  }, [text, animate]);
  if (!animate || count >= text.length) return <>{text}</>;
  return (
    <span className="relative block">
      <span aria-hidden className="invisible">{text}</span>
      <span className="absolute inset-0">
        {text.slice(0, count)}
        <span aria-hidden className="typewriter-caret" />
      </span>
    </span>
  );
}

function spotlightMove(event: ReactPointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse") return;
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  el.style.setProperty("--mx", `${event.clientX - rect.left}px`);
  el.style.setProperty("--my", `${event.clientY - rect.top}px`);
}

function magneticMove(event: ReactPointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse") return;
  const el = event.currentTarget;
  const rect = el.getBoundingClientRect();
  const dx = (event.clientX - (rect.left + rect.width / 2)) / rect.width;
  const dy = (event.clientY - (rect.top + rect.height / 2)) / rect.height;
  el.style.setProperty("--mag-x", `${Math.max(-5, Math.min(5, dx * 10))}px`);
  el.style.setProperty("--mag-y", `${Math.max(-3, Math.min(3, dy * 6))}px`);
}
function magneticReset(event: ReactPointerEvent<HTMLElement>) {
  event.currentTarget.style.setProperty("--mag-x", "0px");
  event.currentTarget.style.setProperty("--mag-y", "0px");
}

function formatClock(iso: string) {
  return new Date(iso).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}
function formatDayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return `${sameDay ? "今天" : d.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })} ${formatClock(iso)}`;
}

/* 一条消息的纯文字版：复制整条、引用都用它。附件只带名称，
   地图卡带标题与数据行，系统胶囊就是它的文字。 */
function messagePlainText(msg: Message): string {
  if (msg.authorId === "map" && msg.mapCard) {
    return [msg.mapCard.title, ...msg.mapCard.lines].join("\n");
  }
  const parts = [msg.text, ...(msg.attachments ?? []).map((a) => a.name)]
    .map((t) => t.trim())
    .filter(Boolean);
  return parts.join("\n");
}
function messageAuthorName(msg: Message, author: Member): string {
  if (msg.authorId === "map") return "高德地图";
  if (msg.authorId === "system") return "系统";
  return author.displayName;
}

function Sparkline({ messages }: { messages: Message[] }) {
  const buckets = new Array<number>(7).fill(0);
  const now = Date.now();
  for (const m of messages) {
    const ageDays = Math.floor((now - new Date(m.createdAt).getTime()) / 86400000);
    if (ageDays >= 0 && ageDays < 7) buckets[6 - ageDays] = (buckets[6 - ageDays] ?? 0) + 1;
  }
  const max = Math.max(1, ...buckets);
  const points = buckets
    .map((v, i) => `${(i / 6) * 72},${16 - (v / max) * 12}`)
    .join(" ");
  const lastY = 16 - ((buckets[6] ?? 0) / max) * 12;
  return (
    <svg width="72" height="22" viewBox="0 0 72 22" aria-hidden className="mt-0.5">
      <defs>
        <linearGradient id="spark" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#7c6cff" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <polygon points={`0,21 ${points} 72,21`} fill="rgba(99,140,255,0.18)" />
      <polyline className="spark-line" points={points} fill="none" stroke="url(#spark)" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx="72" cy={lastY} r="2.6" fill="#7dd3fc" />
    </svg>
  );
}


/* ---------- 附件下载（单个直下 / 批量打包 zip） ----------
   批量逐个触发下载会被浏览器拦（只下第一个），所以多选下载
   打包成一个 zip 一次下完，手机电脑同一套。zip 用 store
   （不压缩）格式本地拼装，图片/文件本身已压缩，不再压一遍。 */
type DownloadableItem = {
  name: string;
  url: string;
  originalUrl?: string | null;
  originalName?: string | null;
};

/* 下载给真原图（未压缩原始文件、原文件名）；旧图片无真原图
   回退大图版，不报错。放大查看仍是大图版，不走这里。 */
function downloadTarget(item: DownloadableItem): { name: string; url: string } {
  return {
    name: item.originalName || item.name,
    url: item.originalUrl || item.url,
  };
}

function dedupeDownloadName(name: string, usedNames: Set<string>): string {
  let candidate = name || "下载文件";
  if (usedNames.has(candidate)) {
    const dot = candidate.lastIndexOf(".");
    let n = 2;
    const make = (k: number) =>
      dot > 0
        ? `${candidate.slice(0, dot)} (${k})${candidate.slice(dot)}`
        : `${candidate} (${k})`;
    while (usedNames.has(make(n))) n += 1;
    candidate = make(n);
  }
  usedNames.add(candidate);
  return candidate;
}

function triggerBrowserDownload(blob: Blob, name: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
}

/* 单个下载到本地：取回原件字节再触发浏览器下载，文件名去重；
   取字节失败时退回直链下载。 */
async function downloadOneAttachment(
  item: DownloadableItem,
  usedNames: Set<string>,
): Promise<void> {
  const target = downloadTarget(item);
  const name = dedupeDownloadName(target.name, usedNames);
  try {
    const res = await fetch(target.url);
    if (!res.ok) throw new Error(`download ${res.status}`);
    triggerBrowserDownload(await res.blob(), name);
  } catch {
    const a = document.createElement("a");
    a.href = target.url;
    a.download = name;
    a.target = "_blank";
    a.rel = "noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = (CRC32_TABLE[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBlob(entries: { name: string; bytes: Uint8Array }[]): Blob {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    (now.getHours() << 11) |
    (now.getMinutes() << 5) |
    Math.floor(now.getSeconds() / 2);
  const dosDate =
    ((Math.max(1980, now.getFullYear()) - 1980) << 9) |
    ((now.getMonth() + 1) << 5) |
    now.getDate();
  const chunks: BlobPart[] = [];
  const central: BlobPart[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, entry.bytes.length, true);
    local.setUint32(22, entry.bytes.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    chunks.push(local.buffer, nameBytes, entry.bytes);
    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 20, true);
    header.setUint16(8, 0x0800, true);
    header.setUint16(10, 0, true);
    header.setUint16(12, dosTime, true);
    header.setUint16(14, dosDate, true);
    header.setUint32(16, crc, true);
    header.setUint32(20, entry.bytes.length, true);
    header.setUint32(24, entry.bytes.length, true);
    header.setUint16(28, nameBytes.length, true);
    header.setUint32(42, offset, true);
    central.push(header.buffer, nameBytes);
    offset += 30 + nameBytes.length + entry.bytes.length;
  }
  const centralSize = central.reduce(
    (sum, part) =>
      sum +
      (part instanceof ArrayBuffer
        ? part.byteLength
        : (part as Uint8Array).length),
    0,
  );
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, end.buffer], {
    type: "application/zip",
  });
}

/* 批量下载：全部选中打包成一个 zip 一次下完。返回成功打包个数。 */
async function downloadAttachmentsAsZip(
  items: DownloadableItem[],
  zipName: string,
): Promise<number> {
  const usedNames = new Set<string>();
  const entries: { name: string; bytes: Uint8Array }[] = [];
  for (const item of items) {
    const target = downloadTarget(item);
    try {
      const res = await fetch(target.url);
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      entries.push({ name: dedupeDownloadName(target.name, usedNames), bytes });
    } catch {
      /* 单个取不到不拦其他，最后统一报数 */
    }
  }
  if (entries.length === 0) return 0;
  triggerBrowserDownload(buildZipBlob(entries), zipName);
  return entries.length;
}

function zipDownloadName(kindLabel: string): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `群聊${kindLabel}-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.zip`;
}

/* ---------- 聊天框图片与大图查看 ----------
   聊天框显示压缩图（thumbUrl，最长边 480px）秒出图，按原图
   比例预留位置，加载中是占位底色不显示破图文件名，上传/描述
   还没就绪（pending）带上传中角标，加载失败点按重试；点图片
   放大看大图版（1600px，底部下载真原图+关闭并排，点空白
   不关；长图拖动上下滑动、滚轮/双指缩放），不再跳新窗口。 */
type ChatAttachment = Message["attachments"][number];

/* 聊天框点文件先出文件信息（与记录同一张卡），不直接下载；
   已在聊天里，底部下载+关闭并排，不要删除/定位，
   点空白不关、只能点关闭（对话框删除不是这个逻辑）。
   发送者/时间/所在消息取自所在消息行。 */
type ChatFileInfo = {
  attachment: ChatAttachment;
  authorName: string;
  createdAt: string;
  messageText: string;
};

function ChatImage({
  attachment,
  onOpen,
}: {
  attachment: ChatAttachment;
  onOpen: (attachment: ChatAttachment) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  // 压缩图没存上/丢了时自动切大图版显示，不破图、不卡在加载中。
  const [useOriginal, setUseOriginal] = useState(false);
  const src = useOriginal ? attachment.url : (attachment.thumbUrl ?? attachment.url);
  const ratio =
    attachment.width && attachment.height
      ? attachment.width / attachment.height
      : 4 / 3;
  const displayWidth = Math.round(Math.min(288, 288 * ratio));
  return (
    <button
      type="button"
      aria-label={
        failed
          ? `图片 ${attachment.name} 没加载出来，点按重试`
          : `放大查看图片 ${attachment.name}`
      }
      onClick={() => {
        if (failed) {
          setFailed(false);
          setLoaded(false);
          setUseOriginal(false);
          setRetryKey((k) => k + 1);
        } else {
          onOpen(attachment);
        }
      }}
      className="relative block overflow-hidden rounded-3xl rounded-tr-md text-left transition-transform active:scale-[0.99]"
      style={{
        width: `min(${displayWidth}px, 100%)`,
        aspectRatio: `${ratio}`,
        background:
          "linear-gradient(150deg, rgba(99,102,241,0.28), rgba(14,22,50,0.78))",
        border: "1px solid rgba(150,168,255,0.35)",
        boxShadow: "0 12px 30px rgba(1,3,14,0.45)",
      }}
    >
      {!failed && (
        <img
          key={`${src}-${retryKey}`}
          src={src}
          alt=""
          loading="lazy"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (!useOriginal && attachment.thumbUrl && attachment.thumbUrl !== attachment.url) {
              setUseOriginal(true);
            } else {
              setFailed(true);
            }
          }}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300"
          style={{ opacity: loaded ? 1 : 0 }}
        />
      )}
      {!loaded && (
        <span className="absolute inset-0 flex items-center justify-center px-3 text-center text-xs font-semibold text-[var(--dim)]">
          {failed ? "图片没加载出来，点按重试" : "图片加载中…"}
        </span>
      )}
      {attachment.status === "pending" && (
        <span className="absolute bottom-2 left-2 rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ background: "rgba(8,13,34,0.72)", border: "1px solid rgba(150,168,255,0.45)" }}>
          上传中…
        </span>
      )}
    </button>
  );
}

/* 大图查看器：聊天框与记录共用同一外壳，行为分开定版——
   聊天框（gestures=true、closeOnBackdrop=false、无右上 X）：
   底部下载+关闭并排（children 传入），点空白不关、只能点
   关闭按钮（Esc 保留）；拖动方向与按住移动方向相同且
   1:1 跟手（向左拖图向左、向右拖图向右、向上拖图向上、
   向下拖图向下，手机手指与电脑鼠标一致），电脑滚轮上滚
   放大/下滚缩小（以鼠标位置为中心），手机双指张开放大/
   贴近缩小（以双指中心为锚），放大后拖动平移。
   稳定性按主流看图器做法：手势中只改 transform 并直接
   写 DOM、不经 React 重渲染、不加过渡动画；移动阈值防抖；
   指针捕获防丢；速度用最近约 100ms 采样平滑，松手惯性
   距离≈速度×0.16s 并钳制；越界橡皮筋阻尼、松手回弹；
   缩放倍率钳制 1–5，缩回最小时就地落稳、不跳位。
   记录（gestures=false、closeOnBackdrop=true、右上 X）：
   保持原样，下载/定位/删除经 children 传入，点空白关闭。
   三个开关必填、每处明写，不设默认值：电脑/手机同一套
   渲染，任何一处都不能靠默认分支把行为带偏。 */
function ImageViewer({
  name,
  url,
  meta,
  onClose,
  showCloseButton,
  closeOnBackdrop,
  gestures,
  children,
}: {
  name: string;
  url: string;
  meta?: string;
  onClose: () => void;
  showCloseButton: boolean;
  closeOnBackdrop: boolean;
  gestures: boolean;
  children?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  /* 状态只作手势结束时的同步触发，数值真相在 transformRef。 */
  const [, setTransform] = useState({ scale: 1, x: 0, y: 0 });
  const transformRef = useRef({ scale: 1, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const pointersRef = useRef(
    new Map<number, { x: number; y: number; type: string }>(),
  );
  const dragRef = useRef<{
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    pointerType: string;
    activated: boolean;
    samples: { t: number; x: number; y: number }[];
  } | null>(null);
  const pinchRef = useRef<{
    ids: [number, number];
    startDist: number;
    startScale: number;
    startMidX: number;
    startMidY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const animRef = useRef<number | null>(null);
  const wheelSyncRef = useRef<number | null>(null);
  const initializedRef = useRef(false);

  /* 基础尺寸：普通图完整放入舞台；长图（按舞台宽显示时高度
     超出舞台 1.2 倍以上）按宽显示、上下滑动看，初始对齐顶部。 */
  const stageW = stageSize.w;
  const stageH = stageSize.h;
  let baseW = 0;
  let baseH = 0;
  let isLong = false;
  if (natural && stageW > 0 && stageH > 0) {
    const widthFitH = (stageW * natural.h) / natural.w;
    isLong = gestures && widthFitH > stageH * 1.2;
    baseW = isLong ? stageW : Math.min(stageW, (stageH * natural.w) / natural.h);
    baseH = (baseW * natural.h) / natural.w;
  }
  const initialY = isLong ? (baseH - stageH) / 2 : 0;
  const layoutRef = useRef({ baseW, baseH, stageW, stageH, initialY });
  layoutRef.current = { baseW, baseH, stageW, stageH, initialY };

  const clampTransform = (t: { scale: number; x: number; y: number }) => {
    const layout = layoutRef.current;
    const scale = Math.min(5, Math.max(1, t.scale));
    const maxX = Math.max(0, (layout.baseW * scale - layout.stageW) / 2);
    const maxY = Math.max(0, (layout.baseH * scale - layout.stageH) / 2);
    return {
      scale,
      x: Math.min(maxX, Math.max(-maxX, t.x)),
      y: Math.min(maxY, Math.max(-maxY, t.y)),
    };
  };
  /* 越界橡皮筋：只对可滚动的轴生效（不可滚动的轴锁死在 0，
     长图横向不乱晃）；超出越多阻尼越大，显示偏移封顶，
     松手由 springBack 弹回边界内。 */
  const rubberTransform = (t: { scale: number; x: number; y: number }) => {
    const layout = layoutRef.current;
    const scale = Math.min(5, Math.max(1, t.scale));
    const axis = (value: number, max: number) => {
      if (max <= 0) return 0;
      if (value > max) {
        const excess = value - max;
        return max + (1 - 1 / ((excess * 0.55) / 90 + 1)) * 90;
      }
      if (value < -max) {
        const excess = -max - value;
        return -max - (1 - 1 / ((excess * 0.55) / 90 + 1)) * 90;
      }
      return value;
    };
    return {
      scale,
      x: axis(t.x, Math.max(0, (layout.baseW * scale - layout.stageW) / 2)),
      y: axis(t.y, Math.max(0, (layout.baseH * scale - layout.stageH) / 2)),
    };
  };
  /* 手势中只写 DOM transform、不 setState：每帧重渲染是
     跟手迟滞和抖动的主因。transformRef 是唯一真相，渲染
     时也读它，轮询等外部重渲染不会把图打回旧位置；
     data 属性同步写 DOM，状态只在手势结束时同步一次。 */
  const paintTransform = (next: { scale: number; x: number; y: number }) => {
    transformRef.current = next;
    const img = imgRef.current;
    if (img) {
      img.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    }
    const stage = stageRef.current;
    if (stage) {
      stage.dataset.viewerScale = next.scale.toFixed(3);
      stage.dataset.viewerX = String(Math.round(next.x));
      stage.dataset.viewerY = String(Math.round(next.y));
    }
    return next;
  };
  const applyTransform = (
    t: { scale: number; x: number; y: number },
    opts?: { rubber?: boolean; sync?: boolean },
  ) => {
    const next = paintTransform(
      opts?.rubber ? rubberTransform(t) : clampTransform(t),
    );
    if (opts?.sync) setTransform(next);
    return next;
  };
  const stopAnim = () => {
    if (animRef.current !== null) {
      cancelAnimationFrame(animRef.current);
      animRef.current = null;
    }
  };
  /* 松手惯性：指数衰减时间常数 160ms，总距离≈速度×0.16s，
     速度封顶防乱跑；撞到边界该轴停住，结束同步状态。 */
  const startInertia = (vx: number, vy: number) => {
    stopAnim();
    const speed = Math.hypot(vx, vy);
    const cap = speed > 2.4 ? 2.4 / speed : 1;
    let velX = vx * cap;
    let velY = vy * cap;
    if (Math.hypot(velX, velY) < 0.05) {
      setTransform(transformRef.current);
      return;
    }
    let lastT = performance.now();
    const step = (now: number) => {
      const dt = Math.min(50, now - lastT);
      lastT = now;
      const cur = transformRef.current;
      const next = applyTransform({
        scale: cur.scale,
        x: cur.x + velX * dt,
        y: cur.y + velY * dt,
      });
      if (next.x === cur.x) velX = 0;
      if (next.y === cur.y) velY = 0;
      const decay = Math.exp(-dt / 160);
      velX *= decay;
      velY *= decay;
      if (Math.hypot(velX, velY) < 0.015) {
        animRef.current = null;
        setTransform(transformRef.current);
        return;
      }
      animRef.current = requestAnimationFrame(step);
    };
    animRef.current = requestAnimationFrame(step);
  };
  /* 越界松手回弹：260ms easeOut 落回钳制位置，不带速度
     冲过头；距离很小时直接落稳。 */
  const springBack = () => {
    stopAnim();
    const from = transformRef.current;
    const to = clampTransform(from);
    if (Math.hypot(to.x - from.x, to.y - from.y) < 0.5) {
      applyTransform(to, { sync: true });
      return;
    }
    const startT = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - startT) / 260);
      const eased = 1 - Math.pow(1 - p, 3);
      paintTransform({
        scale: from.scale,
        x: from.x + (to.x - from.x) * eased,
        y: from.y + (to.y - from.y) * eased,
      });
      if (p >= 1) {
        animRef.current = null;
        setTransform(transformRef.current);
        return;
      }
      animRef.current = requestAnimationFrame(step);
    };
    animRef.current = requestAnimationFrame(step);
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    stopAnim();
    pointersRef.current.clear();
    dragRef.current = null;
    pinchRef.current = null;
    setDragging(false);
    setNatural(null);
    setFailed(false);
    initializedRef.current = false;
    transformRef.current = { scale: 1, x: 0, y: 0 };
    setTransform({ scale: 1, x: 0, y: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => {
      setStageSize({ w: stage.clientWidth, h: stage.clientHeight });
    });
    observer.observe(stage);
    setStageSize({ w: stage.clientWidth, h: stage.clientHeight });
    return () => observer.disconnect();
  }, []);

  /* 尺寸就绪后落到初始位置（长图顶部/普通图居中）；
     之后舞台尺寸变化只把当前位置夹回可见范围。 */
  useEffect(() => {
    if (!gestures || !natural || stageW === 0 || stageH === 0) return;
    if (!initializedRef.current) {
      initializedRef.current = true;
      applyTransform(
        { scale: 1, x: 0, y: layoutRef.current.initialY },
        { sync: true },
      );
    } else if (pointersRef.current.size === 0) {
      /* 手势进行中舞台尺寸变化不打断跟手，只在空闲时夹回。 */
      applyTransform(transformRef.current, { sync: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gestures, natural, stageW, stageH]);

  /* 电脑滚轮：上滚放大、下滚缩小，以鼠标位置为锚点
     （锚点下图片内容不动）；deltaMode 统一换算（行/页），
     触控板捏合（ctrl+wheel）用更高灵敏度，单次倍率变化
     封顶防跳；缩回最小就地钳制落稳，不跳回顶部。
     非 passive 才能拦住页面滚动。 */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !gestures) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (layoutRef.current.baseW === 0) return;
      stopAnim();
      const rect = stage.getBoundingClientRect();
      const mx = e.clientX - rect.left - rect.width / 2;
      const my = e.clientY - rect.top - rect.height / 2;
      const cur = transformRef.current;
      const delta =
        e.deltaMode === 1
          ? e.deltaY * 33
          : e.deltaMode === 2
            ? e.deltaY * rect.height
            : e.deltaY;
      const factor = e.ctrlKey ? 0.01 : 0.0016;
      const exponent = Math.max(-0.4, Math.min(0.4, -delta * factor));
      const nextScale = Math.min(5, Math.max(1, cur.scale * Math.exp(exponent)));
      if (nextScale === cur.scale) return;
      const ratio = nextScale / cur.scale;
      applyTransform({
        scale: nextScale,
        x: mx - (mx - cur.x) * ratio,
        y: my - (my - cur.y) * ratio,
      });
      if (wheelSyncRef.current !== null) {
        window.clearTimeout(wheelSyncRef.current);
      }
      wheelSyncRef.current = window.setTimeout(() => {
        wheelSyncRef.current = null;
        setTransform(transformRef.current);
      }, 140);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gestures]);

  useEffect(
    () => () => {
      stopAnim();
      if (wheelSyncRef.current !== null) {
        window.clearTimeout(wheelSyncRef.current);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const beginDrag = (
    x: number,
    y: number,
    pointerType: string,
    activated = false,
  ) => {
    const cur = transformRef.current;
    dragRef.current = {
      startX: x,
      startY: y,
      baseX: cur.x,
      baseY: cur.y,
      pointerType,
      activated,
      samples: activated
        ? [{ t: performance.now(), x: cur.x, y: cur.y }]
        : [],
    };
  };
  /* 双指锚定：以双指中心为锚、起始距离为基准；起始距离
     按至少 40px 计，两指靠太近时倍率不被噪声放大。
     第二指落下即停单指拖动，两者不打架。 */
  const beginPinch = () => {
    const entries = [...pointersRef.current.entries()].slice(0, 2);
    const rect = stageRef.current?.getBoundingClientRect();
    const first = entries[0];
    const second = entries[1];
    if (!first || !second || !rect) return;
    const [idA, a] = first;
    const [idB, b] = second;
    const cur = transformRef.current;
    pinchRef.current = {
      ids: [idA, idB],
      startDist: Math.max(40, Math.hypot(b.x - a.x, b.y - a.y)),
      startScale: cur.scale,
      startMidX: (a.x + b.x) / 2 - rect.left - rect.width / 2,
      startMidY: (a.y + b.y) / 2 - rect.top - rect.height / 2,
      baseX: cur.x,
      baseY: cur.y,
    };
    dragRef.current = null;
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!gestures) return;
    /* 只认主键/主触点：右键、中键不拖图。 */
    if (e.pointerType !== "touch" && e.button !== 0) return;
    if (pointersRef.current.has(e.pointerId)) return;
    e.preventDefault();
    stopAnim();
    try {
      stageRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* 捕获失败时靠舞台上的 move/up 继续，不中断手势。 */
    }
    pointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      type: e.pointerType,
    });
    setDragging(true);
    if (pointersRef.current.size === 1) {
      beginDrag(e.clientX, e.clientY, e.pointerType);
    } else if (pointersRef.current.size === 2) {
      beginPinch();
    }
    /* 第三指落下不改变当前双指锚定，忽略即可。 */
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!gestures || !pointersRef.current.has(e.pointerId)) return;
    /* 鼠标已松开却没收到 up（切窗等）：就地结束，不粘手。 */
    if (e.pointerType !== "touch" && e.buttons === 0) {
      endPointer(e, true);
      return;
    }
    pointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      type: e.pointerType,
    });
    const pinch = pinchRef.current;
    if (pinch && pointersRef.current.size >= 2) {
      if (!pinch.ids.includes(e.pointerId)) return;
      const a = pointersRef.current.get(pinch.ids[0]);
      const b = pointersRef.current.get(pinch.ids[1]);
      const rect = stageRef.current?.getBoundingClientRect();
      if (!a || !b || !rect) return;
      const dist = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y));
      const midX = (a.x + b.x) / 2 - rect.left - rect.width / 2;
      const midY = (a.y + b.y) / 2 - rect.top - rect.height / 2;
      const nextScale = Math.min(
        5,
        Math.max(1, (pinch.startScale * dist) / pinch.startDist),
      );
      /* 缩回最小时也走同一锚定公式就地钳制落稳，不跳位；
         倍率到 1 时双指平移仍可滑长图，不冻结。 */
      const ratio = nextScale / pinch.startScale;
      applyTransform({
        scale: nextScale,
        x: midX - (pinch.startMidX - pinch.baseX) * ratio,
        y: midY - (pinch.startMidY - pinch.baseY) * ratio,
      });
      return;
    }
    const drag = dragRef.current;
    if (!drag) return;
    if (!drag.activated) {
      /* 移动阈值防抖：鼠标 3px、手指 7px 内不挪图；
         越过阈值以当前位置为新锚点，之后严格 1:1，
         激活瞬间不跳一截。 */
      const threshold = drag.pointerType === "touch" ? 7 : 3;
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (dist < threshold) return;
      drag.activated = true;
      drag.startX = e.clientX;
      drag.startY = e.clientY;
      const cur = transformRef.current;
      drag.baseX = cur.x;
      drag.baseY = cur.y;
      drag.samples = [{ t: performance.now(), x: cur.x, y: cur.y }];
      return;
    }
    /* 定版方向：位移与按住移动方向相同、1:1 跟手——
       向左拖图向左、向右拖图向右、向上拖图向上、
       向下拖图向下，手机手指与电脑鼠标一致。 */
    const next = applyTransform(
      {
        scale: transformRef.current.scale,
        x: drag.baseX + (e.clientX - drag.startX),
        y: drag.baseY + (e.clientY - drag.startY),
      },
      { rubber: true },
    );
    const now = performance.now();
    drag.samples.push({ t: now, x: next.x, y: next.y });
    while (drag.samples.length > 2 && now - (drag.samples[0]?.t ?? now) > 120) {
      drag.samples.shift();
    }
  };
  const endPointer = (
    e: ReactPointerEvent<HTMLDivElement>,
    cancelled = false,
  ) => {
    if (!gestures) return;
    const wasPinching = pinchRef.current !== null;
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size >= 2 && wasPinching) {
      /* 三指松一指：以剩下两指重新锚定，不跳位。 */
      beginPinch();
      return;
    }
    if (pointersRef.current.size === 1 && wasPinching) {
      /* 双指松开一指：以剩下那指为新锚点继续拖，
         已激活状态延续，不跳位、不重新过阈值。 */
      pinchRef.current = null;
      const [rest] = [...pointersRef.current.values()];
      if (rest) beginDrag(rest.x, rest.y, rest.type, true);
      return;
    }
    if (pointersRef.current.size === 0) {
      pinchRef.current = null;
      const drag = dragRef.current;
      dragRef.current = null;
      setDragging(false);
      const cur = transformRef.current;
      const clamped = clampTransform(cur);
      if (Math.hypot(clamped.x - cur.x, clamped.y - cur.y) > 0.5) {
        springBack();
        return;
      }
      if (!cancelled && drag?.activated && drag.samples.length >= 2) {
        /* 速度取最近约 100ms 采样首尾差平滑单帧噪声；
           按住停稳再松手（末采样太旧）不甩惯性。 */
        const last = drag.samples[drag.samples.length - 1];
        const first = drag.samples[0];
        const now = performance.now();
        if (last && first && now - last.t < 60 && last.t - first.t >= 30) {
          startInertia(
            (last.x - first.x) / (last.t - first.t),
            (last.y - first.y) / (last.t - first.t),
          );
          return;
        }
      }
      setTransform(transformRef.current);
    }
  };

  return createPortal(
    <div
      className="fade-in fixed inset-0 z-[70] flex flex-col bg-black/85 p-4 pb-safe-offset-4"
      role="dialog"
      aria-modal="true"
      aria-label={`图片 ${name}`}
      onClick={closeOnBackdrop ? onClose : undefined}
    >
      <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <p className="min-w-0 flex-1 truncate text-sm font-bold text-white">{name}</p>
        {showCloseButton && (
        <button
          type="button"
          aria-label="关闭大图"
          onClick={onClose}
          className="viewer-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition-transform active:scale-90"
          style={{ background: "rgba(255,255,255,0.14)" }}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
        )}
      </div>
      <div
        ref={stageRef}
        data-viewer-scale={transformRef.current.scale.toFixed(3)}
        data-viewer-x={Math.round(transformRef.current.x)}
        data-viewer-y={Math.round(transformRef.current.y)}
        className={
          gestures
            ? "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
            : "flex min-h-0 flex-1 items-center justify-center py-3"
        }
        style={
          gestures
            ? {
                touchAction: "none",
                overscrollBehavior: "contain",
                userSelect: "none",
                WebkitUserSelect: "none",
                cursor: dragging ? "grabbing" : "grab",
              }
            : undefined
        }
        onPointerDown={gestures ? onPointerDown : undefined}
        onPointerMove={gestures ? onPointerMove : undefined}
        onPointerUp={gestures ? (e) => endPointer(e) : undefined}
        onPointerCancel={gestures ? (e) => endPointer(e, true) : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        {failed ? (
          <p className="text-sm font-semibold text-white/80">
            大图没加载出来，关掉再点一次试试
          </p>
        ) : gestures ? (
          <img
            ref={imgRef}
            src={url}
            alt={name}
            draggable={false}
            onLoad={(e) =>
              setNatural({
                w: e.currentTarget.naturalWidth,
                h: e.currentTarget.naturalHeight,
              })
            }
            onError={() => setFailed(true)}
            className="shrink-0 select-none rounded-2xl"
            style={{
              width: baseW > 0 ? baseW : undefined,
              height: baseH > 0 ? baseH : undefined,
              maxWidth: baseW > 0 ? "none" : "100%",
              maxHeight: baseH > 0 ? "none" : "100%",
              visibility: baseW > 0 ? "visible" : "hidden",
              transform: `translate(${transformRef.current.x}px, ${transformRef.current.y}px) scale(${transformRef.current.scale})`,
              transformOrigin: "center",
              willChange: "transform",
              WebkitUserDrag: "none",
            } as CSSProperties}
          />
        ) : (
          <img
            src={url}
            alt={name}
            draggable={false}
            className="max-h-full max-w-full rounded-2xl object-contain"
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <div onClick={(e) => e.stopPropagation()}>
        {meta && <p className="text-center text-xs text-white/70">{meta}</p>}
        {children && <div className="mt-3 flex gap-2">{children}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* One message row, memoized on its own data: a poll that only appends a new
   黄豆 reply leaves every existing row's DOM untouched. */
const MessageRow = memo(
  function MessageRow({
    msg,
    author,
    mentionMembers,
    highlighted,
    typewriter,
    isNew,
    onAvatar,
    onMenu,
    multiMode,
    selected,
    onToggleSelect,
    suppressClickUntilRef,
    onTypewriterDone,
    onOpenImage,
    onOpenFile,
  }: {
    msg: Message;
    author: Member;
    mentionMembers: MentionName[];
    highlighted: boolean;
    typewriter: boolean;
    isNew: boolean;
    onAvatar: (member: Member) => void;
    // 电脑右键 / 手机长按弹菜单（复制/引用/删除/多选）；多选时点整行勾选。
    onMenu: (msg: Message, author: Member, x: number, y: number) => void;
    multiMode: boolean;
    selected: boolean;
    onToggleSelect: (msg: Message) => void;
    // 长按弹菜单后松手的那一下点击要吞掉，不误开图片/文件。
    suppressClickUntilRef: { current: number };
    onTypewriterDone: (id: number) => void;
    onOpenImage: (attachment: ChatAttachment) => void;
    onOpenFile: (info: ChatFileInfo) => void;
  }) {
    const g = gradientOf(author);
    // 手机长按（约 500ms，原地不动）弹菜单；滑动取消，不误触滚动。
    const longPressRef = useRef<{
      timer: number;
      x: number;
      y: number;
    } | null>(null);
    const clearLongPress = () => {
      if (longPressRef.current) {
        window.clearTimeout(longPressRef.current.timer);
        longPressRef.current = null;
      }
    };
    const rowHandlers = {
      onContextMenu: (e: ReactMouseEvent) => {
        e.preventDefault();
        if (!multiMode) onMenu(msg, author, e.clientX, e.clientY);
      },
      onPointerDown: (e: ReactPointerEvent) => {
        if (multiMode || e.pointerType === "mouse") return;
        clearLongPress();
        const x = e.clientX;
        const y = e.clientY;
        longPressRef.current = {
          x,
          y,
          timer: window.setTimeout(() => {
            longPressRef.current = null;
            try {
              navigator.vibrate?.(12);
            } catch {
              /* ignore */
            }
            onMenu(msg, author, x, y);
          }, 500),
        };
      },
      onPointerMove: (e: ReactPointerEvent) => {
        const lp = longPressRef.current;
        if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) {
          clearLongPress();
        }
      },
      onPointerUp: clearLongPress,
      onPointerCancel: clearLongPress,
      onClickCapture: (e: ReactMouseEvent) => {
        if (Date.now() < suppressClickUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // 多选时点整行只勾选，不打开图片/文件、不点头像插队。
        if (!multiMode) return;
        e.preventDefault();
        e.stopPropagation();
        onToggleSelect(msg);
      },
    };
    const rowClass = `msg-row relative ${isNew ? "message-in" : ""} ${
      multiMode ? "pl-9" : ""
    }`;
    const selectCircle = multiMode ? (
      <span
        aria-hidden
        className="absolute left-0 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full transition-all"
        style={
          selected
            ? {
                background: "linear-gradient(135deg,#8b5cf6,#06b6d4)",
                boxShadow: "0 4px 14px rgba(99,102,241,0.55)",
                border: "1.5px solid rgba(255,255,255,0.65)",
              }
            : {
                background: "rgba(10,16,38,0.5)",
                border: "1.5px solid rgba(167,180,212,0.55)",
              }
        }
      >
        {selected && (
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M4.5 12.5 9.5 17.5 19.5 6.5"
              stroke="#fff"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
    ) : null;
    if (msg.authorId === "map" && msg.mapCard) {
      const failed = msg.mapCard.status === "failed";
      return (
        <li id={`msg-${msg.id}`} className={rowClass} {...rowHandlers}>
          {selectCircle}
          <div className="flex justify-center">
            <div
              role="status"
              aria-label={`高德地图数据卡片：${msg.mapCard.title}`}
              className="w-full max-w-md rounded-3xl px-4 py-3"
              style={{
                background: failed
                  ? "linear-gradient(150deg, rgba(244,63,94,0.16), rgba(14,22,50,0.72))"
                  : "linear-gradient(150deg, rgba(52,230,160,0.18), rgba(14,22,50,0.72))",
                border: `1px solid ${failed ? "rgba(244,63,94,0.45)" : "rgba(52,230,160,0.45)"}`,
                boxShadow: "0 12px 30px rgba(1,3,14,0.42)",
              }}
            >
              <p className="flex items-center gap-2 text-sm font-bold">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                  <path d="M12 21s-7-5.6-7-11a7 7 0 1 1 14 0c0 5.4-7 11-7 11Z" stroke={failed ? "#fda4af" : "#34e6a0"} strokeWidth="1.9" />
                  <circle cx="12" cy="10" r="2.6" fill={failed ? "#fda4af" : "#34e6a0"} />
                </svg>
                <span className="min-w-0 flex-1">{msg.mapCard.title}</span>
                <span className="shrink-0 text-[11px] font-semibold text-[var(--dim)]">高德地图</span>
              </p>
              {msg.mapCard.lines.length > 0 && (
                <ul className="mt-1.5 flex flex-col gap-0.5 text-[13px] leading-relaxed text-[var(--dim)]">
                  {msg.mapCard.lines.map((line, index) => (
                    <li key={index}>{line}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </li>
      );
    }
    if (msg.authorId === "system") {
      return (
        <li id={`msg-${msg.id}`} className={rowClass} {...rowHandlers}>
          {selectCircle}
          <p className="flex justify-center">
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs text-[var(--dim)]"
              style={{
                background: "rgba(12,20,46,0.6)",
                border: "1px solid rgba(140,160,220,0.16)",
              }}
            >
              <span
                aria-hidden
                className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                style={{
                  background: msg.text.includes("待命中")
                    ? "#f5b84c"
                    : "#5f6f8f",
                }}
              />
              {msg.text}
            </span>
          </p>
        </li>
      );
    }
    if (msg.authorId === "owner") {
      return (
        <li id={`msg-${msg.id}`} className={rowClass} {...rowHandlers}>
            {selectCircle}
            <div className="flex items-start justify-end gap-2.5">
              <div className="flex max-w-[82%] flex-col items-end gap-1 sm:max-w-[66%]">
                {msg.text && (
                <p
                  className="whitespace-pre-wrap break-words rounded-3xl rounded-tr-md px-4 py-2.5 text-[15px] leading-relaxed"
                  style={{
                    background: "linear-gradient(130deg,#8b5cf6,#6366f1 55%,#0ea5e9)",
                    color: "#fff",
                    boxShadow: highlighted
                      ? "0 0 0 2px #fff, 0 12px 30px rgba(99,102,241,0.55)"
                      : "0 10px 26px rgba(99,102,241,0.42), inset 0 1px 0 rgba(255,255,255,0.3)",
                  }}
                >
                  {msg.isInterjection
                    ? msg.text
                    : renderMentionText(msg.text, mentionMembers, "bubble")}
                </p>
                )}
                {(msg.attachments ?? []).map((attachment) =>
                  attachment.kind === "image" ? (
                    <figure key={attachment.id} className="flex w-full flex-col items-end gap-1">
                      <ChatImage attachment={attachment} onOpen={onOpenImage} />
                      {attachment.status === "failed" && (
                        <figcaption className="text-xs text-[#fda4af]">
                          图片描述没生成，成员看不到图的内容
                        </figcaption>
                      )}
                    </figure>
                  ) : (
                    <button
                      key={attachment.id}
                      type="button"
                      aria-label={`查看文件信息 ${attachment.name}`}
                      onClick={() =>
                        onOpenFile({
                          attachment,
                          authorName: author.displayName,
                          createdAt: msg.createdAt,
                          messageText: msg.text,
                        })
                      }
                      className="flex max-w-full items-center gap-3 rounded-3xl rounded-tr-md px-4 py-3 text-left transition-transform active:scale-[0.98]"
                      style={{
                        background: "linear-gradient(150deg, rgba(99,102,241,0.32), rgba(14,22,50,0.78))",
                        border: "1px solid rgba(150,168,255,0.4)",
                        boxShadow: "0 12px 30px rgba(1,3,14,0.42)",
                      }}
                    >
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                        <path d="M7 3h7l4 4v14H7z" stroke="#a5b4fc" strokeWidth="1.8" strokeLinejoin="round" />
                        <path d="M14 3v4h4" stroke="#a5b4fc" strokeWidth="1.8" strokeLinejoin="round" />
                      </svg>
                      <span className="min-w-0">
                        <span className="block max-w-[13rem] truncate text-sm font-bold">{attachment.name}</span>
                        <span className="block text-xs text-[var(--dim)]">
                          {formatBytes(attachment.size)}
                        </span>
                      </span>
                    </button>
                  ),
                )}
                <p className="flex items-center gap-1.5 pr-1 text-xs text-[var(--dim)]">
                  {msg.isInterjection && (
                    <span
                      className="rounded-full px-1.5 py-px text-[11px] font-semibold text-[#fdba74]"
                      style={{
                        background: "rgba(249,115,22,0.16)",
                        border: "1px solid rgba(249,115,22,0.4)",
                      }}
                    >
                      插话
                    </span>
                  )}
                  <span>
                    {author.displayName} · {author.role} · {formatClock(msg.createdAt)}
                  </span>
                </p>
              </div>
              <Avatar member={author} size={40} />
            </div>
        </li>
      );
    }
    return (
      <li id={`msg-${msg.id}`} className={rowClass} {...rowHandlers}>
          {selectCircle}
          <div className="flex items-start gap-2.5">
            <button
              type="button"
              aria-label={`点击${author.displayName}头像，加入或移出插队队列`}
              onClick={() => onAvatar(author)}
              className="rounded-full transition-transform active:scale-95"
            >
              <Avatar member={author} size={42} />
            </button>
            <div className="flex max-w-[82%] flex-col items-start gap-1 sm:max-w-[66%]">
              <p className="flex flex-wrap items-center gap-1.5 pl-1 text-[13px]">
                <span className="font-bold" style={{ color: g.from }}>
                  {author.displayName}
                </span>
                <span
                  className="max-w-[9rem] truncate rounded-full px-1.5 py-px text-[11px] font-semibold"
                  style={
                    author.id === "huangdou"
                      ? { background: "rgba(251,191,36,0.18)", color: "#fcd34d" }
                      : { background: `${g.from}2e`, color: "#eef1ff" }
                  }
                >
                  {author.role}
                </span>
                <span className="text-xs text-[var(--dim)]">{formatClock(msg.createdAt)}</span>
              </p>
              <p
                className="whitespace-pre-wrap break-words rounded-3xl rounded-tl-md px-4 py-2.5 text-[15px] leading-relaxed"
                style={{
                  background: `linear-gradient(150deg, ${g.from}26, rgba(14,22,50,0.72))`,
                  border: `1px solid ${highlighted ? "#fff" : `${g.from}55`}`,
                  boxShadow: `0 10px 26px rgba(1,3,14,0.4), 0 0 18px ${g.glow.replace(/[\d.]+\)$/, "0.16)")}`,
                }}
              >
                <TypewriterText text={msg.text} animate={typewriter} onDone={() => onTypewriterDone(msg.id)} />
              </p>
            </div>
          </div>
      </li>
    );
  },
  (prev, next) =>
    prev.msg === next.msg &&
    prev.author === next.author &&
    prev.mentionMembers === next.mentionMembers &&
    prev.highlighted === next.highlighted &&
    prev.typewriter === next.typewriter &&
    prev.multiMode === next.multiMode &&
    prev.selected === next.selected &&
    prev.isNew === next.isNew,
);

/* Structural sharing: polling returns fresh objects every 3s. Reusing the
   previous object graph for unchanged members/messages/settings means an
   unchanged poll re-renders nothing, and a new 黄豆 reply only mounts its
   own row instead of repainting the whole chat (the black-flash fix). */
function sameMember(a: Member, b: Member): boolean {
  return (
    a.id === b.id &&
    a.displayName === b.displayName &&
    a.role === b.role &&
    a.status === b.status &&
    a.avatarColor === b.avatarColor &&
    a.avatarUrl === b.avatarUrl &&
    a.avatarOptimized === b.avatarOptimized &&
    a.tone === b.tone &&
    a.toneInstruction === b.toneInstruction &&
    a.sortOrder === b.sortOrder
  );
}
function sameMessage(a: Message, b: Message): boolean {
  return (
    a.id === b.id &&
    a.authorId === b.authorId &&
    a.text === b.text &&
    a.isInterjection === b.isInterjection &&
    a.createdAt === b.createdAt &&
    a.attachments.length === b.attachments.length &&
    a.attachments.every(
      (x, i) =>
        x.id === b.attachments[i]?.id &&
        x.url === b.attachments[i]?.url &&
        x.thumbUrl === b.attachments[i]?.thumbUrl &&
        x.originalUrl === b.attachments[i]?.originalUrl &&
        x.sourceOnly === b.attachments[i]?.sourceOnly &&
        x.status === b.attachments[i]?.status,
    ) &&
    (a.mapCard?.title ?? "") === (b.mapCard?.title ?? "") &&
    (a.mapCard?.lines.join("\n") ?? "") === (b.mapCard?.lines.join("\n") ?? "")
  );
}
function sameSettings(a: State["settings"], b: State["settings"]): boolean {
  return (
    a.discussionMethod === b.discussionMethod &&
    a.priorityMemberId === b.priorityMemberId &&
    a.priorityQueue.join(",") === b.priorityQueue.join(",") &&
    a.priorityRequestedAt === b.priorityRequestedAt &&
    a.replyState === b.replyState &&
    a.conversationActive === b.conversationActive &&
    a.replyMemberId === b.replyMemberId &&
    a.replyTargetMessageId === b.replyTargetMessageId &&
    a.groupId === b.groupId &&
    a.groupTitle === b.groupTitle &&
    a.groupRemark === b.groupRemark &&
    a.groupAvatarUrl === b.groupAvatarUrl &&
    a.deleteButtonLabel === b.deleteButtonLabel &&
    JSON.stringify(a.discussionConfigs) === JSON.stringify(b.discussionConfigs)
  );
}
function mergeMembers(prev: Member[], next: Member[]): Member[] {
  if (prev.length === next.length && prev.every((m, i) => next[i] && sameMember(m, next[i]))) {
    return prev;
  }
  return next.map((m) => {
    const old = prev.find((x) => x.id === m.id);
    return old && sameMember(old, m) ? old : m;
  });
}
function mergeMessageLists(prev: Message[], incoming: Message[]): Message[] {
  if (incoming.length === 0) return prev;
  const byId = new Map(prev.map((m) => [m.id, m]));
  let changed = false;
  for (const m of incoming) {
    const old = byId.get(m.id);
    if (!old || !sameMessage(old, m)) {
      byId.set(m.id, m);
      changed = true;
    }
  }
  if (!changed) return prev;
  return [...byId.values()].sort((a, b) => a.id - b.id);
}
function sameStats(a: State["stats"], b: State["stats"]): boolean {
  return (
    a.totalMessages === b.totalMessages &&
    a.recentMessages === b.recentMessages &&
    JSON.stringify(a.authorCounts ?? []) ===
      JSON.stringify(b.authorCounts ?? [])
  );
}
function mergeState(prev: State | undefined, next: State): State {
  if (!prev) return next;
  // 清空/换库：最新 id 变小就整体替换；否则 next 只是最新窗口，
  // 与本地已加载的更早消息合并，不丢上滑加载的历史。
  // 切到另一个群聊（独立空间）或清空/换库：整体替换消息，
  // 绝不把两个群聊的消息合并到一起。
  const reset =
    next.settings.groupId !== prev.settings.groupId ||
    next.sync.latestMessageId < prev.sync.latestMessageId;
  const members = mergeMembers(prev.members, next.members);
  const messages = reset ? next.messages : mergeMessageLists(prev.messages, next.messages);
  const settings = sameSettings(prev.settings, next.settings) ? prev.settings : next.settings;
  const stats = sameStats(prev.stats, next.stats) ? prev.stats : next.stats;
  const sync = {
    ...next.sync,
    oldestMessageId: messages[0]?.id ?? next.sync.oldestMessageId,
    hasOlder: next.sync.totalMessages > messages.length,
  };
  if (
    members === prev.members &&
    messages === prev.messages &&
    settings === prev.settings &&
    stats === prev.stats &&
    prev.sync.membersVersion === sync.membersVersion &&
    prev.sync.settingsVersion === sync.settingsVersion &&
    prev.sync.latestMessageId === sync.latestMessageId &&
    prev.sync.totalMessages === sync.totalMessages &&
    prev.sync.hasOlder === sync.hasOlder &&
    prev.sync.recordsVersion === sync.recordsVersion
  ) {
    return prev;
  }
  return { members, messages, settings, stats, sync };
}
function mergePoll(prev: State, poll: PollState): State {
  const members = poll.members ? mergeMembers(prev.members, poll.members) : prev.members;
  const settings =
    poll.settings && !sameSettings(prev.settings, poll.settings)
      ? poll.settings
      : prev.settings;
  const messages = poll.reset
    ? poll.messages
    : mergeMessageLists(prev.messages, poll.messages);
  const stats = sameStats(prev.stats, poll.stats) ? prev.stats : poll.stats;
  const sync = {
    ...poll.sync,
    oldestMessageId: messages[0]?.id ?? poll.sync.oldestMessageId,
    hasOlder: poll.sync.totalMessages > messages.length,
  };
  if (
    members === prev.members &&
    messages === prev.messages &&
    settings === prev.settings &&
    stats === prev.stats &&
    prev.sync.membersVersion === sync.membersVersion &&
    prev.sync.settingsVersion === sync.settingsVersion &&
    prev.sync.latestMessageId === sync.latestMessageId &&
    prev.sync.totalMessages === sync.totalMessages &&
    prev.sync.hasOlder === sync.hasOlder &&
    prev.sync.recordsVersion === sync.recordsVersion
  ) {
    return prev;
  }
  return { members, messages, settings, stats, sync };
}

/* Last-good snapshot persisted in sessionStorage. The whole-page
   "群聊没打开" error can only render when this mount has never loaded
   data — which is exactly what happens if the shell remounts/reloads
   the page as 黄豆's reply lands and the first getState then fails.
   Painting the snapshot first means a reload never shows a black
   error page; fresh data replaces it when the fetch succeeds. */
const SNAPSHOT_KEY = "aiqun-liao:last-good-state";
const DRAFT_KEY = "aiqun-liao:draft";
function readSnapshot(): State | undefined {
  try {
    const raw = window.sessionStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as State;
    if (!Array.isArray(parsed.members) || !Array.isArray(parsed.messages) || !parsed.settings) return undefined;
    // 旧版本快照没有插队队列/讨论设置，补默认值免得渲染崩掉。
    // 旧快照没有群聊标识/备注：默认第一个群聊、备注为空。
    if (typeof parsed.settings.groupId !== "number") {
      parsed.settings.groupId = 1;
    }
    if (typeof parsed.settings.groupRemark !== "string") {
      parsed.settings.groupRemark = "";
    }
    if (typeof parsed.settings.conversationActive !== "boolean") {
      parsed.settings.conversationActive = parsed.settings.replyState === "pending";
    }
    for (const m of parsed.messages) {
      if (typeof m.isInterjection !== "boolean") m.isInterjection = false;
      if (!Array.isArray(m.attachments)) m.attachments = [];
      if (!m.mapCard) m.mapCard = null;
    }
    if (!Array.isArray(parsed.settings.priorityQueue)) {
      parsed.settings.priorityQueue = parsed.settings.priorityMemberId
        ? [parsed.settings.priorityMemberId]
        : [];
    }
    if (!parsed.settings.discussionConfigs) {
      parsed.settings.discussionConfigs = {
        逐句讨论: { ...DEFAULT_DISCUSSION_CONFIG },
        轮流讨论: { ...DEFAULT_DISCUSSION_CONFIG },
        混乱讨论: { ...DEFAULT_DISCUSSION_CONFIG },
      };
    } else {
      // 旧快照缺新字段（再议轮次等）时补默认值，免得设计框读到 undefined。
      for (const name of ["逐句讨论", "轮流讨论", "混乱讨论"] as const) {
        parsed.settings.discussionConfigs[name] = {
          ...DEFAULT_DISCUSSION_CONFIG,
          ...parsed.settings.discussionConfigs[name],
        };
      }
    }
    if (!parsed.sync) {
      const latest = parsed.messages.reduce((max, m) => Math.max(max, m.id), 0);
      parsed.sync = {
        membersVersion: "",
        settingsVersion: "",
        latestMessageId: latest,
        oldestMessageId: parsed.messages[0]?.id ?? 0,
        totalMessages: parsed.stats?.totalMessages ?? parsed.messages.length,
        hasOlder: false,
        recordsVersion: 0,
      };
    }
    if (typeof parsed.sync.recordsVersion !== "number") {
      parsed.sync.recordsVersion = 0;
    }
    // 旧快照没有每位作者条数（清空对话按成员勾选用），补空数组。
    if (!parsed.stats) {
      parsed.stats = {
        totalMessages: parsed.messages.length,
        recentMessages: 0,
        authorCounts: [],
      };
    } else if (!Array.isArray(parsed.stats.authorCounts)) {
      parsed.stats.authorCounts = [];
    }
    return parsed;
  } catch { return undefined; }
}
function writeSnapshot(data: State) {
  try {
    // 快照保留真头像地址：重开直接显示真头像，不再先默认图后替换；
    // 地址失效时 Avatar 组件退回默认并重试。
    window.sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(data));
  } catch { /* storage unavailable: in-memory last-good still applies */ }
}

/* Which messages count as "new this session" (typewriter) vs history
   (full text immediately). This must survive the desktop shell reloading
   the page as a reply lands: the snapshot already contains the reply's
   full text, so deriving the watermark from the snapshot misclassifies
   that reply as history and it pops in whole — exactly what happened on
   desktop while the phone (no reload) typed it out. Instead the history
   watermark is fixed once per tab session (first load) and persisted,
   and a reply is only marked done after its typewriter actually
   finishes. A reload mid-reply therefore replays it from the first
   character instead of showing the full text; a reload after it
   finished shows full text without replaying. */
const WATERMARK_KEY = "aiqun-liao:history-watermark";
const DONE_KEY = "aiqun-liao:typewriter-done";
function readWatermark(): number | null {
  try {
    const raw = window.sessionStorage.getItem(WATERMARK_KEY);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch { return null; }
}
function writeWatermark(value: number) {
  try { window.sessionStorage.setItem(WATERMARK_KEY, String(value)); } catch { /* ignore */ }
}
function readDoneIds(): number[] {
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(DONE_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((v): v is number => typeof v === "number") : [];
  } catch { return []; }
}
function writeDoneIds(ids: number[]) {
  // No truncation: dropping an id that is still above the history
  // watermark would replay that reply after a reload. Ids are tiny and
  // the record only lives for this tab session.
  try { window.sessionStorage.setItem(DONE_KEY, JSON.stringify(ids)); } catch { /* ignore */ }
}

export function App() {
  const queryClient = useQueryClient();
  const snapshotRef = useRef<State | undefined>(undefined);
  if (snapshotRef.current === undefined) snapshotRef.current = readSnapshot();
  // Light polling so 黄豆's bridged replies appear without a manual refresh.
  // Local draft / dropdown / editor state lives outside this query, so a
  // refetch never interrupts typing or an open editor.
  const state = useQuery({
    queryKey: ["state"],
    queryFn: async () => {
      const prev =
        queryClient.getQueryData<State>(["state"]) ?? snapshotRef.current;
      if (!prev) return api.getState({});
      // 增量轮询：只带回新增消息与变化的成员/设置，无变化极小包。
      const poll = await api.pollState({
        groupId: prev.settings.groupId,
        sinceMessageId: prev.sync.latestMessageId,
        membersVersion: prev.sync.membersVersion,
        settingsVersion: prev.sync.settingsVersion,
        recordsVersion: prev.sync.recordsVersion ?? 0,
      });
      return mergePoll(prev, poll);
    },
    // 对话中约 1 秒跟上回复/头像，空闲放宽到 2 秒。
    refetchInterval: (query) =>
      query.state.data?.settings.conversationActive ? 1000 : 2000,
    refetchIntervalInBackground: false,
    // Fetch-status toggles every poll must not re-render the whole tree;
    // only an actual data/error change does.
    notifyOnChangeProps: ["data", "error"],
  });
  const [draft, setDraft] = useState(() => { try { return window.sessionStorage.getItem(DRAFT_KEY) ?? ""; } catch { return ""; } });
  useEffect(() => { try { window.sessionStorage.setItem(DRAFT_KEY, draft); } catch { /* ignore */ } }, [draft]);
  const [draftError, setDraftError] = useState("");
  // @ 点名：光标位置决定成员卡是否弹出；勾选进入多选；Esc/点空白收起。
  const [caret, setCaret] = useState(0);
  const [mentionSelectedIds, setMentionSelectedIds] = useState<string[]>([]);
  const [mentionHighlight, setMentionHighlight] = useState(0);
  const [mentionDismissedAt, setMentionDismissedAt] = useState<number | null>(null);
  const mentionCardRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState("");
  // 头像乐观显示：点保存立即换上新图，失败回滚到已存头像。
  const [optimisticAvatars, setOptimisticAvatars] = useState<
    Record<string, string | null>
  >({});
  // 群聊头像乐观显示：总设置里选好图立即换上（顶部与卡里同步），
  // 上传失败回滚到已存头像；null 表示没有进行中的乐观图。
  const [optimisticGroupAvatar, setOptimisticGroupAvatar] = useState<
    string | null
  >(null);
  // 编辑框两种打开方式：点席位名字（或顶部群主头像）是基本版
  // （头像/名称/角色/状态/渐变色，无语气/指令/移除）；成员面板
  // 点「编辑」是全能版（语气/指令也能改，底部同样无移除）。
  const [editing, setEditing] = useState<{
    id: string;
    mode: "basic" | "full";
  } | null>(null);
  // 新增席位草稿：点“增加席位”只打开草稿弹窗，不写库；保存才真正
  // 创建，取消/关闭/点空白不新增、不留空席位（手机电脑同一逻辑）。
  const [draftSeat, setDraftSeat] = useState<Member | null>(null);
  const [toneId, setToneId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [topDesignOpen, setTopDesignOpen] = useState(false);
  // 讨论方法设计框：只从顶部总设置打开，只存规则、不启用
  // （选启用在 +号群聊设置点胶囊）。首界面顶部模式胶囊只读
  // 提醒，点开只显示有几种模式，不能选择/切换、不打开设置。
  const [methodEditor, setMethodEditor] = useState<DiscussionMethod | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  // 本轮地图查询开关与待发附件：只对接下来发送的这一轮有效，
  // 发送成功后自动清除；没点开地图时任何成员不得调用高德。
  const [mapEnabled, setMapEnabled] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  // 发送乐观消息：点发送立刻在聊天框显示本地小图/文字，不等
  // 服务端提取描述回包；成功换正式消息，失败撤下（草稿保留）。
  const [optimisticMessages, setOptimisticMessages] = useState<Message[]>([]);
  const optimisticSeqRef = useRef(0);
  // 聊天框点图片放大（底部下载+关闭并排，点空白不关，可拖动/缩放）。
  const [chatViewer, setChatViewer] = useState<ChatAttachment | null>(null);
  const [chatDownloading, setChatDownloading] = useState(false);
  const openChatImage = useCallback((attachment: ChatAttachment) => {
    setChatViewer(attachment);
  }, []);
  // 聊天框点文件：先出文件信息卡，底部下载+关闭并排，
  // 不要删除/定位，点空白不关。
  const [chatFileInfo, setChatFileInfo] = useState<ChatFileInfo | null>(null);
  const openChatFile = useCallback((info: ChatFileInfo) => {
    setChatFileInfo(info);
  }, []);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 输入框自适应：随行数长高，超过三行出现放大按钮，点开占对话
  // 区约一半高；删到三行以内自动缩回、按钮消失。
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [composerLines, setComposerLines] = useState(1);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const [pressedSeat, setPressedSeat] = useState<string | null>(null);
  // 右键（电脑）/长按（手机）已存在席位时弹出的移除浮层
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleteStage, setDeleteStage] = useState<"menu" | "confirm">("menu");
  const suppressClickRef = useRef<{ id: string; until: number } | null>(null);
  // 席位拖动换位（方案二）：长按浮起后拖过阈值＝换位，原地松手＝滚犊子。
  // dragUi 只在阶段/目标位变化时更新（不逐帧重渲染整页）；被拖席位的
  // 位移直接写 CSS 变量，其他席位靠 --shift-x 平滑让位。
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);
  const [dragUi, setDragUi] = useState<{
    id: string;
    phase: "lift" | "drag" | "land";
    placeholder: { left: number; top: number; width: number; height: number } | null;
  } | null>(null);
  const seatListRef = useRef<HTMLUListElement>(null);
  const seatCardRefs = useRef(new Map<string, HTMLDivElement>());
  const gestureRef = useRef<SeatGesture | null>(null);
  // 电脑端（≥640px）拖空白处横滑整排席位的手势；手机触摸走原生横滑，不用它。
  const seatPanRef = useRef<{
    pointerId: number;
    startX: number;
    startScrollLeft: number;
    detach: (() => void) | null;
  } | null>(null);
  // 电脑端滚犊子浮层打开时程序把席位滚进可视区，这次滚动不触发
  // 「滚动关闭浮层」；用户自己滚轮/拖空白滚动仍照常关闭。
  const suppressSeatScrollCloseRef = useRef(0);
  // 电脑端滚轮横滑：鼠标在席位区上下滚轮＝席位左右滑（触控板横滑
  // 原生支持，deltaX 占优时不拦截）。React 的 onWheel 是被动监听，
  // preventDefault 无效，所以用回调 ref 挂原生非被动监听。
  const seatWheelCleanupRef = useRef<(() => void) | null>(null);
  const seatListCallbackRef = useCallback((ul: HTMLUListElement | null) => {
    seatWheelCleanupRef.current?.();
    seatWheelCleanupRef.current = null;
    seatListRef.current = ul;
    if (!ul) return;
    const onWheel = (e: WheelEvent) => {
      if (!window.matchMedia("(min-width: 640px)").matches) return;
      if (e.ctrlKey) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (ul.scrollWidth <= ul.clientWidth) return;
      const unit =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? ul.clientWidth : 1;
      const max = ul.scrollWidth - ul.clientWidth;
      const next = Math.max(0, Math.min(max, ul.scrollLeft + e.deltaY * unit));
      if (next === ul.scrollLeft) return;
      e.preventDefault();
      ul.scrollLeft = next;
    };
    ul.addEventListener("wheel", onWheel, { passive: false });
    seatWheelCleanupRef.current = () =>
      ul.removeEventListener("wheel", onWheel);
  }, []);
  // 三区自动排序的 FLIP 滑动：记录上一帧每个席位的布局位置
  // （li.offsetLeft，不受 transform/入场动画影响），顺序变化时
  // 先把席位反向偏移回旧位置，再弹性滑到新位置——改状态滑到
  // 新区最后一位、其他席位让位，都是这一套。拖动落下已有自己
  // 的落位动画，用 flipSkipRef 跳过一次，避免双重动画。
  const seatPosRef = useRef(new Map<string, number>());
  const seatSigRef = useRef("");
  const flipSkipRef = useRef(false);
  const [highlightId, setHighlightId] = useState<number | null>(null);
  // 对话框消息菜单（电脑右键/手机长按）：只有复制、引用、删除、多选。
  const [msgMenu, setMsgMenu] = useState<{
    msg: Message;
    author: Member;
    x: number;
    y: number;
  } | null>(null);
  const suppressMsgClickRef = useRef(0);
  // 多选删除：勾选圈 + 底部栏（已选 N 条 · 取消 · 删除）。
  const [msgMultiMode, setMsgMultiMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  // 删除确认：只一句「确认删除？」+ 取消/确认（单条多选同一套）。
  const [confirmDeleteMsgIds, setConfirmDeleteMsgIds] = useState<
    number[] | null
  >(null);
  // 引用：输入框上方虚化一行（尾巴渐隐不全展开），可取消，发送带上。
  const [quote, setQuote] = useState<{
    authorName: string;
    text: string;
  } | null>(null);
  // Esc 关菜单/删除确认（电脑端）。
  useEffect(() => {
    if (!msgMenu && !confirmDeleteMsgIds) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMsgMenu(null);
      setConfirmDeleteMsgIds(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [msgMenu, confirmDeleteMsgIds]);
  // History watermark: fixed once per tab session and persisted, so a
  // desktop reload as a reply lands does not reclassify that reply as
  // history (see WATERMARK_KEY note). Messages beyond it are "new" and
  // type out once; doneIds remembers which ones already finished.
  const watermarkRef = useRef<number | null>(readWatermark());
  const [doneIds, setDoneIds] = useState<ReadonlySet<number>>(() => new Set(readDoneIds()));
  const doneIdsRef = useRef(doneIds);
  const markTypewriterDone = useCallback((id: number) => {
    if (doneIdsRef.current.has(id)) return;
    const next = new Set(doneIdsRef.current);
    next.add(id);
    doneIdsRef.current = next;
    writeDoneIds([...next]);
    setDoneIds(next);
  }, []);
  // 已发送消息里的 @ 高亮与输入框一致：状态在线的成员（群主除外）
  // 都认；状态不是在线时手打 @名字 仍是普通文字，不误示成功。
  const mentionMembersAll = useMemo<MentionName[]>(
    () =>
      (state.data ?? snapshotRef.current)?.members
        .filter((m) => m.id !== "owner" && m.status === "online")
        .map((m) => ({ id: m.id, displayName: m.displayName })) ?? [],
    // snapshotRef is fixed for the session; state.data drives updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.data],
  );
  const [isNarrow, setIsNarrow] = useState(() => window.matchMedia("(max-width: 639px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const onChange = () => setIsNarrow(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const forceScrollRef = useRef(false);
  const didInitialScrollRef = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // 打开群聊保持静默：聊天输入框不自动聚焦（不弹键盘），
  // 用户点击输入框才开始输入；打字途中的回焦（@插入、表情、
  // 引用、附件等）发生在点击/按键之后，不受影响。
  useEffect(() => {
    let interacted = false;
    const mark = () => {
      interacted = true;
    };
    const onFocusIn = (e: FocusEvent) => {
      if (interacted) return;
      if (e.target === inputRef.current) inputRef.current?.blur();
    };
    document.addEventListener("pointerdown", mark, true);
    document.addEventListener("keydown", mark, true);
    document.addEventListener("focusin", onFocusIn, true);
    if (document.activeElement === inputRef.current) {
      inputRef.current?.blur();
    }
    return () => {
      document.removeEventListener("pointerdown", mark, true);
      document.removeEventListener("keydown", mark, true);
      document.removeEventListener("focusin", onFocusIn, true);
    };
  }, []);

  // 输入框随文字行数同步长高（行高 24px、上下内边距共 16px）：
  // 正常最多长到 5 行再内部滚动；超过三行出现放大按钮，点开
  // 展开到对话区约一半高；内容删到三行以内自动缩回正常大小、
  // 放大按钮消失。单行时 +/表情/停止/发送上下正居中，多行长高
  // 后恢复 items-end 底部对齐、位置不变。
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const lines = Math.max(1, Math.ceil((el.scrollHeight - 16) / 24));
    setComposerLines((cur) => (cur === lines ? cur : lines));
    if (lines <= 3 && composerExpanded) {
      setComposerExpanded(false);
      el.style.height = `${Math.min(lines, 5) * 24 + 16}px`;
      return;
    }
    if (composerExpanded) {
      const panelHeight = composerFormRef.current?.parentElement?.clientHeight ?? 0;
      const target = Math.max(
        180,
        Math.min(panelHeight * 0.5, window.innerHeight * 0.55),
      );
      el.style.height = `${target}px`;
    } else {
      el.style.height = `${Math.min(lines, 5) * 24 + 16}px`;
    }
    const backdrop = backdropRef.current;
    if (backdrop) {
      backdrop.scrollTop = el.scrollTop;
      backdrop.scrollLeft = el.scrollLeft;
    }
  }, [draft, composerExpanded, isNarrow]);

  const applyState = (data: State) =>
    queryClient.setQueryData<State>(["state"], (prev) => mergeState(prev, data));
  /* 创建/切换群聊：整页换成该群聊自己的（席位/消息/模式/统计
     全在返回状态里），本地草稿、待发附件、地图开关、乐观消息
     与乐观头像一并清掉，不把上一个群聊的东西带过去。 */
  const applyGroupState = (next: State, notice: string) => {
    setDraft("");
    setDraftError("");
    setPendingAttachments([]);
    setMapEnabled(false);
    setMentionSelectedIds([]);
    setOptimisticMessages([]);
    setOptimisticAvatars({});
    setOptimisticGroupAvatar(null);
    setLocalOrder(null);
    setEditing(null);
    setToneId(null);
    applyState(next);
    setPanel(null);
    setNotice(notice);
  };
  const fail = (error: unknown) =>
    setNotice(error instanceof Error ? error.message : "操作失败，再试一次");

  const send = useMutation({
    mutationFn: (vars: {
      text: string;
      mapEnabled: boolean;
      attachments: PendingAttachment[];
      optimisticId: number;
    }) =>
      api.sendMessage({
        text: vars.text,
        mapEnabled: vars.mapEnabled,
        attachments: vars.attachments.map((a) => ({
          kind: a.kind,
          name: a.name,
          mimeType: a.mimeType,
          size: a.size,
          dataBase64: a.dataBase64,
          ...(a.thumbDataBase64 && a.thumbMimeType
            ? {
                thumbDataBase64: a.thumbDataBase64,
                thumbMimeType: a.thumbMimeType,
              }
            : {}),
          ...(a.originalDataBase64
            ? {
                originalName: a.originalName,
                originalMimeType: a.originalMimeType,
                originalSize: a.originalSize,
                originalDataBase64: a.originalDataBase64,
              }
            : {}),
          ...(a.width && a.height ? { width: a.width, height: a.height } : {}),
        })),
      }),
    onMutate: (vars) => {
      // 乐观显示：本地小图立刻进聊天框，服务端提取描述期间
      // 不再盯着破图文件名等。正式消息回来后撤下这一条。
      const optimistic: Message = {
        id: vars.optimisticId,
        authorId: "owner",
        text: vars.text,
        isInterjection: Boolean(state.data?.settings.conversationActive),
        attachments: vars.attachments.map((a, index) => ({
          id: vars.optimisticId * 100 - index,
          kind: a.kind,
          name: a.name,
          mimeType: a.mimeType,
          size: a.size,
          url: a.previewUrl ?? "",
          thumbUrl: a.previewUrl,
          originalUrl: null,
          sourceOnly: false,
          originalName: a.originalName ?? null,
          originalSize: a.originalSize ?? null,
          width: a.width ?? null,
          height: a.height ?? null,
          status: "pending" as const,
          error: "",
        })),
        mapCard: null,
        createdAt: new Date().toISOString(),
      };
      setOptimisticMessages((cur) => [...cur, optimistic]);
      forceScrollRef.current = true;
      // 点发送立刻进对话：输入框/附件标签/地图开关当场清空，
      // 不等原图上传与描述回包；失败再原样恢复（见 onError）。
      setDraft("");
      setQuote(null);
      setCaret(0);
      setMentionSelectedIds([]);
      setMentionDismissedAt(null);
      setDraftError("");
      setMapEnabled(false);
      setPendingAttachments([]);
      setComposerExpanded(false);
    },
    onSuccess: (data, vars) => {
      applyState(data);
      setOptimisticMessages((cur) => cur.filter((m) => m.id !== vars.optimisticId));
      forceScrollRef.current = true;
      // 输入框已在点发送时清空；这里只回收本轮预览图，
      // 上传期间新选的附件标签不动。
      for (const a of vars.attachments) {
        if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      }
    },
    onError: (error, vars) => {
      setOptimisticMessages((cur) => cur.filter((m) => m.id !== vars.optimisticId));
      // 发送失败把文字/附件/地图开关恢复回输入框，不丢东西。
      setDraft(vars.text);
      setPendingAttachments(vars.attachments);
      setMapEnabled(vars.mapEnabled);
      setDraftError(error instanceof Error ? error.message : "发送失败，再试一次");
    },
  });
  const requestPriority = useMutation({
    mutationFn: (memberId: string | null) => api.requestPriority({ memberId }),
    onSuccess: applyState,
    onError: fail,
  });
  const stopConversation = useMutation({
    mutationFn: () => api.stopConversation({}),
    onSuccess: (data) => {
      applyState(data);
      setNotice("已停止本轮对话，后面排队的不再发言");
    },
    onError: fail,
  });
  const deleteSeat = useMutation({
    mutationFn: (vars: { id: string; name: string }) => api.deleteMember({ id: vars.id }),
    onSuccess: (data, vars) => {
      applyState(data);
      setDeleteTargetId(null);
      setDeleteStage("menu");
      setNotice(`${vars.name} 的席位已移除，历史消息保留`);
    },
    onError: fail,
  });
  const reorderSeats = useMutation({
    mutationFn: (orderedIds: string[]) => api.reorderMembers({ orderedIds }),
    onSuccess: (data) => {
      applyState(data);
      setLocalOrder(null);
    },
    onError: (e) => {
      setLocalOrder(null);
      fail(e);
    },
  });
  // +号群聊设置选启用模式：只切换、不改规则。乐观更新当前模式，
  // 顶部只读提醒、总设置卡片高亮与这里的胶囊读同一字段，
  // 立刻三边同步；失败回滚到服务端状态。
  const selectMethod = useMutation({
    mutationFn: (method: DiscussionMethod) =>
      api.setDiscussionMethod({ discussionMethod: method }),
    onMutate: (method) => {
      const prev = queryClient.getQueryData<State>(["state"]);
      if (prev && prev.settings.discussionMethod !== method) {
        queryClient.setQueryData<State>(["state"], {
          ...prev,
          settings: { ...prev.settings, discussionMethod: method },
        });
      }
      return { prev };
    },
    onSuccess: (data, method) => {
      applyState(data);
      setNotice(`已启用${method}`);
    },
    onError: (error, _method, context) => {
      if (context?.prev) {
        queryClient.setQueryData<State>(["state"], context.prev);
      }
      fail(error);
    },
  });
  // 清空对话：authorIds=null 全部清空，数组只清勾选成员。只删
  // 对话，图片/文件保留在顶部记录。返回的是清空后最新窗口，
  // 整体替换本地窗口（不与旧窗口合并，清掉的旧消息不残留）；
  // 另一端靠 recordsVersion 轮询 reset 同步。
  const clearMessages = useMutation({
    mutationFn: (vars: { authorIds: string[] | null; label: string }) =>
      api.clearMessages({ authorIds: vars.authorIds }),
    onSuccess: (result, vars) => {
      const { clearedCount, ...next } = result;
      queryClient.setQueryData<State>(["state"], next);
      setNotice(
        clearedCount > 0
          ? `已清空${vars.label}共 ${clearedCount} 条对话，图片和文件保留在记录中`
          : "没有可清空的对话",
      );
    },
    onError: fail,
  });

  const deleteMessages = useMutation({
    mutationFn: (ids: number[]) => api.deleteMessages({ ids }),
    onSuccess: (result) => {
      // 本端立刻消失；recordsVersion 已递增，轮询会 reset 窗口
      // 与服务端对齐，另一端同样同步消失。
      const gone = new Set(result.deletedIds);
      queryClient.setQueryData<State>(["state"], (prev) =>
        prev
          ? {
              ...prev,
              messages: prev.messages.filter((m) => !gone.has(m.id)),
              stats: {
                ...prev.stats,
                totalMessages: Math.max(
                  0,
                  prev.stats.totalMessages - result.deletedIds.length,
                ),
                authorCounts: (prev.stats.authorCounts ?? []).map((row) => ({
                  ...row,
                  count: Math.max(
                    0,
                    row.count -
                      prev.messages.filter(
                        (m) => gone.has(m.id) && m.authorId === row.authorId,
                      ).length,
                  ),
                })),
              },
              sync: {
                ...prev.sync,
                totalMessages: Math.max(
                  0,
                  prev.sync.totalMessages - result.deletedIds.length,
                ),
              },
            }
          : prev,
      );
      setConfirmDeleteMsgIds(null);
      setMsgMultiMode(false);
      setSelectedMsgIds(new Set());
      setNotice(
        result.deletedIds.length > 0
          ? `已删除 ${result.deletedIds.length} 条消息`
          : "这条消息已经删掉了",
      );
    },
    onError: (error) => {
      setConfirmDeleteMsgIds(null);
      fail(error);
    },
  });

  const loadOlder = useMutation({
    mutationFn: (beforeMessageId: number) =>
      api.loadOlderMessages({ beforeMessageId }),
    onSuccess: (page) => {
      const el = scrollRef.current;
      const prevHeight = el?.scrollHeight ?? 0;
      const prevTop = el?.scrollTop ?? 0;
      queryClient.setQueryData<State>(["state"], (prev) =>
        prev
          ? {
              ...prev,
              messages: mergeMessageLists(prev.messages, page.messages),
              sync: {
                ...prev.sync,
                totalMessages: page.totalMessages,
                hasOlder: page.hasOlder,
                oldestMessageId:
                  page.messages[0]?.id ?? prev.sync.oldestMessageId,
              },
            }
          : prev,
      );
      // prepend 后保持阅读位置不跳。
      window.requestAnimationFrame(() => {
        const node = scrollRef.current;
        if (node) node.scrollTop = prevTop + (node.scrollHeight - prevHeight);
      });
    },
    onError: fail,
  });

  // Last successfully loaded state. A single failed 3s poll must never
  // replace the whole chat with the "群聊没打开" screen (that was the
  // black-flash: error screen for one poll cycle, then back). We keep
  // rendering the last good frame and let polling recover in background.
  const lastGoodRef = useRef<State | undefined>(snapshotRef.current);
  useEffect(() => {
    if (state.data) {
      lastGoodRef.current = state.data;
      writeSnapshot(state.data);
    }
  }, [state.data]);
  // Once the chat has opened (this mount or a previous one in this tab
  // session), `data` is never undefined again: a failed/timed-out poll,
  // a cleared query cache, or a remount all keep rendering the last
  // good frame while polling retries in the background.
  const data = state.data ?? lastGoodRef.current ?? snapshotRef.current;
  // 乐观消息与真实消息去重：三版落库后轮询先把真实消息同步
  // 回来（压缩图+上传中状态），描述还没完发送请求未回包；
  // 认出同一条就撤下乐观条，不重复显示两条。
  useEffect(() => {
    const real = state.data?.messages ?? [];
    if (real.length === 0) return;
    setOptimisticMessages((cur) => {
      if (cur.length === 0) return cur;
      const next = cur.filter(
        (opt) =>
          !real.some(
            (m) =>
              m.id > 0 &&
              m.authorId === "owner" &&
              m.text === opt.text &&
              m.attachments.length === opt.attachments.length &&
              m.attachments.every(
                (a, i) => a.name === opt.attachments[i]?.name,
              ) &&
              Math.abs(
                new Date(m.createdAt).getTime() -
                  new Date(opt.createdAt).getTime(),
              ) <
                5 * 60 * 1000,
          ),
      );
      return next.length === cur.length ? cur : next;
    });
  }, [state.data]);
  const reconnecting = Boolean(state.error && data);
  // 对话进行中：群主发言是插话、点头像是中途插队；停止按钮弹性
  // 弹出，离线提示淡出收起，对话结束两者反向恢复。
  const conversationActive =
    data?.settings.conversationActive ?? data?.settings.replyState === "pending";
  const [stopMounted, setStopMounted] = useState(false);
  useEffect(() => {
    if (conversationActive) {
      setStopMounted(true);
      return;
    }
    const t = window.setTimeout(() => setStopMounted(false), 360);
    return () => window.clearTimeout(t);
  }, [conversationActive]);
  // 对话结束离线提示在消息末尾展开：原本贴着底部看的人自动跟到
  // 底部看见它恢复；正在翻历史的人不被拽走。
  const prevActiveRef = useRef(conversationActive);
  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = conversationActive;
    if (!wasActive || conversationActive || !nearBottomRef.current) return;
    const t = window.setTimeout(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, 520);
    return () => window.clearTimeout(t);
  }, [conversationActive]);
  const messageCount =
    (data?.messages.length ?? 0) + optimisticMessages.length;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || messageCount === 0) return;
    if (!didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (forceScrollRef.current || nearBottomRef.current) {
      forceScrollRef.current = false;
      el.scrollTop = el.scrollHeight;
    }
  }, [messageCount]);

  // Fix the history watermark once per tab session: everything already
  // here at first load is history (full text, no replay); anything that
  // arrives afterwards types out once, even across a desktop reload.
  useEffect(() => {
    if (watermarkRef.current !== null) return;
    const base = snapshotRef.current ?? state.data;
    if (!base) return;
    watermarkRef.current = base.messages.reduce((max, m) => Math.max(max, m.id), 0);
    writeWatermark(watermarkRef.current);
  }, [state.data]);

  // 存量自定义头像没有显示版时，打开页面自动生成 256px 显示版
  // 回存（原图保留），之后两端都只加载小图。每张只试一次。
  const avatarOptimizeTriedRef = useRef(new Set<string>());
  useEffect(() => {
    const targets = (state.data?.members ?? []).filter(
      (m) => m.avatarUrl && m.avatarOptimized === false,
    );
    for (const member of targets) {
      const key = `${member.id}:${member.avatarUrl}`;
      if (avatarOptimizeTriedRef.current.has(key)) continue;
      avatarOptimizeTriedRef.current.add(key);
      void (async () => {
        try {
          const response = await fetch(member.avatarUrl as string);
          if (!response.ok) return;
          const blob = await response.blob();
          const file = new File([blob], "avatar", {
            type: blob.type || "image/jpeg",
          });
          const compressed = await compressAvatar(file);
          URL.revokeObjectURL(compressed.previewUrl);
          if (
            compressed.mimeType !== "image/webp" &&
            compressed.mimeType !== "image/jpeg"
          ) {
            return;
          }
          const next = await api.setAvatarDisplay({
            id: member.id,
            dataBase64: compressed.dataBase64,
            mimeType: compressed.mimeType,
          });
          applyState(next);
        } catch {
          // 优化失败不影响使用，仍显示原图；下次打开再试。
        }
      })();
    }
    // applyState is stable enough for this one-shot optimization.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data]);

  // 存量聊天图片没有显示版小图时，打开页面自动生成 480px
  // 小图回存（原图保留，与头像显示版同一逻辑），之后聊天框/
  // 记录网格只加载小图秒出图。每张只试一次，串行补不抢带宽。
  const thumbBackfillTriedRef = useRef(new Set<number>());
  useEffect(() => {
    const targets = (state.data?.messages ?? []).flatMap((m) =>
      m.attachments.filter((a) => a.kind === "image" && !a.thumbUrl && a.url),
    );
    const fresh = targets.filter((a) => !thumbBackfillTriedRef.current.has(a.id));
    if (fresh.length === 0) return;
    for (const a of fresh) thumbBackfillTriedRef.current.add(a.id);
    void (async () => {
      for (const attachment of fresh) {
        try {
          const thumb = await makeAttachmentThumb(attachment.url);
          if (!thumb) continue;
          const next = await api.saveAttachmentThumb({
            id: attachment.id,
            ...thumb,
          });
          applyState(next);
        } catch {
          // 补生成失败不影响使用，仍显示原图；下次打开再试。
        }
      }
    })();
    // applyState is stable enough for this one-shot backfill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Cold-open failure (never loaded yet): keep retrying on our own so the
  // user is not stuck on "重新加载" / told to re-enter the space.
  const neverLoaded = !data && Boolean(state.error);
  useEffect(() => {
    if (!neverLoaded) return;
    const t = window.setTimeout(() => void state.refetch(), 3000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neverLoaded, state.error]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        // 讨论模式设置只能点「‹ 返回设置」或保存退出：Esc 也不关，
        // 防设置一半误触作废（与点空白不关闭同一规则）。
        if (methodEditor) {
          return;
        }
        setPlusOpen(false);
        setEmojiOpen(false);
        setToneId(null);
        setPanel(null);
        setDeleteTargetId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [methodEditor]);

  // 点浮层外任意处收回移除浮层（不拦截那一下点击本身）
  useEffect(() => {
    if (!deleteTargetId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-delete-pop]")) return;
      if (target?.closest(`[data-seat-id="${deleteTargetId}"]`)) return;
      setDeleteTargetId(null);
      setDeleteStage("menu");
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [deleteTargetId]);

  // + 菜单 / 表情面板：点面板与触发图标之外的任意空白处自动收起
  // （不拦截那一下点击）；点触发图标仍靠 onClick 开关，点面板内
  // 选项照常执行。pointerdown 阶段先排除触发图标，避免刚收起又被
  // click 重新打开、要连点两次。
  useEffect(() => {
    if (!plusOpen && !emojiOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-composer-pop]")) return;
      if (target?.closest("[data-composer-pop-trigger]")) return;
      setPlusOpen(false);
      setEmojiOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [plusOpen, emojiOpen]);

  // @ 成员卡：光标前是独立 @（可带筛选文字）时弹出；Esc/点空白收起，
  // 删掉 @ 或打空格确认后自动关闭并清掉多选勾选。
  const rawMentionTrigger = mentionTriggerAt(draft, caret);
  // 对话进行中发送统一是插话，@ 不点名：不弹成员卡、不做分段预览。
  const mentionTrigger =
    !conversationActive &&
    rawMentionTrigger &&
    mentionDismissedAt !== rawMentionTrigger.at
      ? rawMentionTrigger
      : null;
  const mentionAt = rawMentionTrigger?.at ?? null;
  const mentionQuery = rawMentionTrigger?.query ?? "";
  useEffect(() => {
    setMentionHighlight(0);
  }, [mentionAt, mentionQuery]);
  useEffect(() => {
    if (mentionAt === null) {
      if (mentionSelectedIds.length > 0) setMentionSelectedIds([]);
      if (mentionDismissedAt !== null) setMentionDismissedAt(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentionAt]);
  useEffect(() => {
    if (!mentionTrigger) return;
    const at = mentionTrigger.at;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && mentionCardRef.current?.contains(target)) return;
      if (target && inputRef.current?.contains(target)) return;
      setMentionDismissedAt(at);
      setMentionSelectedIds([]);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentionTrigger?.at]);

  // 三区排序 FLIP 滑动（见 seatPosRef 注释）：顺序签名变化时，
  // 每个席位从旧布局位置弹性滑到新位置，与拖动落位同一弹性感。
  // 首帧只记录基准（入场 stagger 照常）；顺序没变只刷新基准；
  // 拖动落下跳过一次；减动效时直接到位。手机横滑区里滑出
  // 可视范围的席位，容器平滑跟过去让它露出来。
  useLayoutEffect(() => {
    const ul = seatListRef.current;
    if (!ul || !data) return;
    const movable = data.members.filter((m) => m.id !== "owner");
    const orderedIds = localOrder
      ? [
          "owner",
          ...localOrder.filter((id) => movable.some((m) => m.id === id)),
          ...movable.filter((m) => !localOrder.includes(m.id)).map((m) => m.id),
        ]
      : data.members.map((m) => m.id);
    const positions = new Map<string, number>();
    for (const id of orderedIds) {
      const li = seatCardRefs.current.get(id)?.parentElement;
      if (li) positions.set(id, li.offsetLeft);
    }
    const prev = seatPosRef.current;
    const prevSig = seatSigRef.current;
    const sig = orderedIds.join(",");
    seatPosRef.current = positions;
    seatSigRef.current = sig;
    if (!prevSig || prevSig === sig) return;
    if (flipSkipRef.current) {
      flipSkipRef.current = false;
      return;
    }
    if (gestureRef.current?.lifted) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const flipped: { id: string; card: HTMLDivElement; dx: number }[] = [];
    for (const id of orderedIds) {
      const before = prev.get(id);
      const now = positions.get(id);
      const card = seatCardRefs.current.get(id);
      if (before === undefined || now === undefined || !card) continue;
      const dx = before - now;
      if (Math.abs(dx) < 2) continue;
      card.classList.add("flip-invert");
      card.style.setProperty("--flip-x", `${dx}px`);
      flipped.push({ id, card, dx });
    }
    if (flipped.length === 0) return;
    void ul.offsetWidth;
    window.requestAnimationFrame(() => {
      for (const { card } of flipped) {
        card.classList.remove("flip-invert");
        card.classList.add("is-flipping");
        card.style.setProperty("--flip-x", "0px");
      }
    });
    window.setTimeout(() => {
      for (const { card } of flipped) {
        card.classList.remove("is-flipping");
        card.style.removeProperty("--flip-x");
      }
    }, 620);
    if (ul.scrollWidth > ul.clientWidth) {
      const moved = [...flipped].sort(
        (a, b) => Math.abs(b.dx) - Math.abs(a.dx),
      )[0];
      const li = moved
        ? seatCardRefs.current.get(moved.id)?.parentElement
        : undefined;
      if (
        li &&
        (li.offsetLeft < ul.scrollLeft ||
          li.offsetLeft + li.offsetWidth > ul.scrollLeft + ul.clientWidth)
      ) {
        ul.scrollTo({
          left: li.offsetLeft - (ul.clientWidth - li.offsetWidth) / 2,
          behavior: "smooth",
        });
      }
    }
  }, [data, localOrder]);

  if (!data && !state.error) {
    return (
      <div className="starfield flex min-h-dvh items-center justify-center text-[var(--dim)]">
        <p>正在进群…</p>
      </div>
    );
  }
  // Full-screen error only when nothing has ever loaded. With data on
  // screen, a failed poll just shows the reconnecting hint instead.
  if (!data) {
    return (
      <div className="starfield flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-[var(--text)]">群聊没打开，正在自动重试…</p>
        <button
          type="button"
          onClick={() => state.refetch()}
          className="rounded-full px-5 py-2 text-sm text-[var(--text)]"
          style={glassPanel}
        >
          重新加载
        </button>
      </div>
    );
  }

  const owner = data.members.find((m) => m.id === "owner") ?? data.members[0]!;
  const host = data.members.find((m) => m.id === "huangdou");
  const replyingMember =
    data.members.find((m) => m.id === data.settings.replyMemberId) ?? host;
  const priorityQueueMembers = data.settings.priorityQueue
    .map((id) => data.members.find((m) => m.id === id))
    .filter((m): m is Member => Boolean(m));
  const waiting = data.members.filter((m) => m.id !== "owner" && m.status === "not_connected");
  const editingMember = data.members.find((m) => m.id === editing?.id) ?? null;
  const toneMember = data.members.find((m) => m.id === toneId) ?? null;
  const effectiveMembers = data.members.map((m) =>
    m.id in optimisticAvatars
      ? { ...m, avatarUrl: optimisticAvatars[m.id] ?? null }
      : m,
  );
  const memberById = new Map(effectiveMembers.map((m) => [m.id, m]));
  const groupTitle = data.settings.groupTitle || "AI 群聊";
  const groupAvatarUrl =
    optimisticGroupAvatar ?? data.settings.groupAvatarUrl ?? null;
  const deleteLabel = data.settings.deleteButtonLabel || "滚犊子";
  // 席位上方区域：正常紧凑不留大空白；只有右键（电脑）/长按原地
  // 松手（手机）弹出滚犊子或系统身份提示时才上滑展开到统一高度
  // （以图1跳出高度为准，见 theme.css .seat-list.has-delete-pop），
  // 两种浮层同高同位，手机电脑一致；关闭后收回紧凑。
  // 显示顺序：服务端三区顺序（群主固定第一位，在线区前、待命区中、
  // 离线区后）；拖动落下后先本地乐观排序，服务端确认后以服务端
  // 顺序为准（两者一致，无跳动）。改状态后顺序变化走 FLIP 滑动。
  const displayMembers = (() => {
    const movable = effectiveMembers.filter((m) => m.id !== "owner");
    const effectiveOwner =
      effectiveMembers.find((m) => m.id === "owner") ?? owner;
    if (!localOrder) return [effectiveOwner, ...movable];
    const byId = new Map(movable.map((m) => [m.id, m]));
    const ordered = localOrder
      .map((id) => byId.get(id))
      .filter((m): m is Member => Boolean(m));
    const rest = movable.filter((m) => !localOrder.includes(m.id));
    return [effectiveOwner, ...ordered, ...rest];
  })();

  // 打开新增席位草稿：只在本地组一份默认值（不重名的建议名、未用过
  // 的渐变色），不调用 addMember；保存时才由编辑器真正创建。
  const openAddSeat = () => {
    const names = new Set(data.members.map((m) => m.displayName));
    let n = 1;
    while (names.has(`新成员${n}`)) n += 1;
    const usedColors = new Set(data.members.map((m) => m.avatarColor));
    const color =
      GRADIENT_KEYS.find((key) => !usedColors.has(key)) ??
      GRADIENT_KEYS[data.members.length % GRADIENT_KEYS.length] ??
      "indigo";
    setDraftSeat({
      id: "__draft_seat__",
      displayName: `新成员${n}`,
      role: "成员",
      status: "not_connected",
      avatarColor: color,
      avatarUrl: null,
    avatarOptimized: true,
      tone: "平和",
      toneInstruction: "",
      sortOrder: data.members.length,
    });
  };

  // @ 名单以状态中选择的在线为准：状态在线的都出现（群主自己
  // 不出现）；未实际接入者被 @ 后轮到时显示离线中并跳过。
  const mentionable = data.members.filter(
    (m) => m.id !== "owner" && m.status === "online",
  );
  const mentionFiltered = mentionTrigger
    ? mentionable.filter((m) =>
        m.displayName.toLowerCase().includes(mentionTrigger.query.toLowerCase()),
      )
    : [];
  const mentionHighlightIndex =
    mentionFiltered.length > 0
      ? Math.min(mentionHighlight, mentionFiltered.length - 1)
      : 0;
  const mentionMultiMode = mentionSelectedIds.length > 0;
  const mentionPreview = conversationActive
    ? null
    : parseMentionPreview(draft, mentionable);

  const insertMentions = (members: Member[]) => {
    if (!mentionTrigger || members.length === 0) return;
    const insertText = `${members.map((m) => `@${m.displayName}`).join(" ")} `;
    const nextDraft = draft.slice(0, mentionTrigger.at) + insertText + draft.slice(caret);
    const nextCaret = mentionTrigger.at + insertText.length;
    setDraft(nextDraft);
    setCaret(nextCaret);
    setMentionSelectedIds([]);
    setMentionDismissedAt(null);
    if (draftError) setDraftError("");
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    });
  };
  const toggleMentionSelect = (id: string) => {
    setMentionSelectedIds((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );
  };
  const insertSelectedMentions = () => {
    const members = mentionSelectedIds
      .map((id) => mentionable.find((m) => m.id === id))
      .filter((m): m is Member => Boolean(m));
    insertMentions(members);
  };

  const submitDraft = () => {
    const body = draft.trim();
    // 引用随发送带上：引用行在开头，正文在后；只引用不打字也能发。
    const text = quote
      ? `引用 ${quote.authorName}：「${quote.text.slice(0, 200)}」${body ? `\n${body}` : ""}`
      : body;
    if (!text && pendingAttachments.length === 0) {
      setDraftError("先写点什么再发送");
      return;
    }
    if (mapEnabled && !body) {
      setDraftError("地图查询要配一句问题再发送");
      return;
    }
    // 对话进行中也能插入地图/图片/文件：随插话发送真执行，资料
    // 追加进本轮喂给还没发言的成员，不新增轮次。
    optimisticSeqRef.current -= 1;
    send.mutate({
      text,
      mapEnabled,
      attachments: pendingAttachments,
      optimisticId: optimisticSeqRef.current,
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    submitDraft();
  };
  /* 批量选附件：图片/文件都可一次多选，各至多 10 个（已选的
     算在内），单个不超过 20MB；逐个标签可取消，只喂本轮不变。
     超限/读不出的单独报，不拦其他能用的。 */
  const pickAttachments = async (
    kind: "image" | "file",
    fileList: FileList | null,
  ) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;
    const kindLabel = kind === "image" ? "图片" : "文件";
    const existing = pendingAttachments.filter((a) => a.kind === kind).length;
    const room = MAX_ATTACHMENTS_PER_KIND - existing;
    if (room <= 0) {
      setDraftError(
        `${kindLabel}一次最多带 ${MAX_ATTACHMENTS_PER_KIND} 个，先取消几个再选`,
      );
      return;
    }
    const accepted = files.slice(0, room);
    const problems: string[] = [];
    if (files.length > room) {
      problems.push(
        `${kindLabel}一次最多 ${MAX_ATTACHMENTS_PER_KIND} 个，多选的 ${files.length - room} 个没带上`,
      );
    }
    const ready: PendingAttachment[] = [];
    for (const file of accepted) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        problems.push(`「${file.name}」超过 20MB，没带上`);
        continue;
      }
      try {
        ready.push(
          kind === "image"
            ? await compressImage(file)
            : await (async (): Promise<PendingAttachment> => {
                const { dataBase64, mimeType } = await fileToBase64(file);
                return {
                  id: nextPendingId(),
                  kind: "file",
                  name: file.name,
                  mimeType: mimeType || file.type || "application/octet-stream",
                  size: file.size,
                  dataBase64,
                  previewUrl: null,
                };
              })(),
        );
      } catch (error) {
        problems.push(
          `「${file.name}」${error instanceof Error ? error.message : "读不出来"}`,
        );
      }
    }
    if (ready.length > 0) {
      setPendingAttachments((cur) => [...cur, ...ready]);
    }
    setDraftError(problems.join("；"));
    inputRef.current?.focus();
  };
  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // 成员卡打开时：上下键选人、回车插入（多选时插入已勾选）、Esc 收起。
    if (mentionTrigger) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionDismissedAt(mentionTrigger.at);
        setMentionSelectedIds([]);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (mentionFiltered.length > 0) {
          const delta = event.key === "ArrowDown" ? 1 : -1;
          setMentionHighlight(
            (mentionHighlightIndex + delta + mentionFiltered.length) %
              mentionFiltered.length,
          );
        }
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        if (mentionMultiMode) {
          insertSelectedMentions();
        } else {
          const member = mentionFiltered[mentionHighlightIndex];
          if (member) insertMentions([member]);
        }
        return;
      }
    }
    // @ 标签整块删除：光标在标签内/紧贴标签时退格或 Delete 一次删整块。
    if (event.key === "Backspace" || event.key === "Delete") {
      const el = event.currentTarget;
      const start = el.selectionStart ?? caret;
      const end = el.selectionEnd ?? caret;
      if (start === end) {
        const tokens = findMentionTokens(draft, mentionable, true);
        const token = tokens.find((t) =>
          event.key === "Backspace"
            ? start > t.start &&
              (start <= t.end || (start === t.end + 1 && draft[t.end] === " "))
            : start >= t.start && start < t.end,
        );
        if (token) {
          event.preventDefault();
          const deleteEnd = draft[token.end] === " " ? token.end + 1 : token.end;
          setDraft(draft.slice(0, token.start) + draft.slice(deleteEnd));
          setCaret(token.start);
          window.requestAnimationFrame(() => {
            const input = inputRef.current;
            if (!input) return;
            input.focus();
            input.setSelectionRange(token.start, token.start);
          });
          return;
        }
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitDraft();
    }
  };

  const clickAvatar = (member: Member) => {
    setPressedSeat(member.id);
    window.setTimeout(() => setPressedSeat((cur) => (cur === member.id ? null : cur)), 1100);
    if (member.id === "owner") {
      setNotice(`你是${member.role}，直接在下方发言即可`);
      return;
    }
    if (member.status === "not_connected") {
      setNotice(`${member.displayName} 离线，不能插队发言。点名字可改名字、角色和状态。`);
      return;
    }
    // 插队开关：无对话时排开始前顺序；对话进行中是中途插队，
    // 当前发言人说完后立刻额外发言、不计轮次。再点一次取消。
    const queued = data.settings.priorityQueue.includes(member.id);
    requestPriority.mutate(member.id, {
      onSuccess: () => {
        if (queued) {
          setNotice(
            conversationActive
              ? `已取消 ${member.displayName} 的中途插队`
              : `已取消 ${member.displayName} 的插队，后面自动补位`,
          );
        }
      },
    });
  };

  /* ---------- 席位长按拖动换位（方案二） ----------
     轻点头像＝插队；左键/手指长按（电脑约250ms、手机约350ms）席位浮起；
     浮起后移动超过 14px＝拖动换位（其他席位让位、虚线占位、松手保存）；
     浮起后原地松手：手机跳出滚犊子，电脑不删也不插队（删除走右键）。
     长按触发前滑动＝正常横滑席位区。群主固定第一位，不可移动。 */
  const openDeletePopFor = (member: Member) => {
    setDeleteTargetId(member.id);
    setDeleteStage("menu");
    suppressClickRef.current = { id: member.id, until: Date.now() + 900 };
    try { navigator.vibrate?.(12); } catch { /* ignore */ }
    // 电脑端席位区是横滑容器：浮层比席位宽，席位贴着可视区边缘时
    // 浮层会被容器裁掉。打开时把席位连同浮层余量平滑滚进可视区；
    // 手机端保持原样，不做这一步。
    if (window.matchMedia("(min-width: 640px)").matches) {
      window.requestAnimationFrame(() => {
        const ul = seatListRef.current;
        const li = seatCardRefs.current.get(member.id)?.parentElement;
        if (!ul || !li || ul.scrollWidth <= ul.clientWidth) return;
        const margin = 56;
        let next = ul.scrollLeft;
        if (li.offsetLeft - margin < next) next = li.offsetLeft - margin;
        if (li.offsetLeft + li.offsetWidth + margin > next + ul.clientWidth) {
          next = li.offsetLeft + li.offsetWidth + margin - ul.clientWidth;
        }
        next = Math.max(0, Math.min(ul.scrollWidth - ul.clientWidth, next));
        if (Math.abs(next - ul.scrollLeft) > 1) {
          suppressSeatScrollCloseRef.current = Date.now() + 700;
          ul.scrollTo({ left: next, behavior: "smooth" });
        }
      });
    }
  };

  const clearSeatDragVars = () => {
    for (const card of seatCardRefs.current.values()) {
      card.classList.remove("flip-invert", "is-flipping");
      card.style.removeProperty("--flip-x");
      card.style.removeProperty("--drag-x");
      card.style.removeProperty("--drag-y");
      card.style.removeProperty("--shift-x");
      card.style.removeProperty("--mag-x");
      card.style.removeProperty("--mag-y");
    }
  };

  const applySeatShifts = (g: SeatGesture) => {
    g.orderIds.forEach((id, idx) => {
      if (id === g.id) return;
      const card = seatCardRefs.current.get(id);
      if (!card) return;
      let shift = 0;
      if (g.targetIndex > g.originIndex && idx > g.originIndex && idx <= g.targetIndex) {
        shift = -(g.slotLefts[g.originIndex + 1]! - g.slotLefts[g.originIndex]!);
      } else if (g.targetIndex < g.originIndex && idx >= g.targetIndex && idx < g.originIndex) {
        shift = g.slotLefts[g.originIndex]! - g.slotLefts[g.originIndex - 1]!;
      }
      card.style.setProperty("--shift-x", `${shift}px`);
    });
  };

  const updateDragPosition = (g: SeatGesture) => {
    const ul = seatListRef.current;
    const card = seatCardRefs.current.get(g.id);
    if (!ul || !card) return;
    const dx = g.lastX - g.startX + (ul.scrollLeft - g.startScrollLeft);
    const dy = Math.max(-28, Math.min(28, (g.lastY - g.startY) * 0.4));
    card.style.setProperty("--drag-x", `${dx}px`);
    card.style.setProperty("--drag-y", `${dy}px`);
    const draggedCenter = (g.centers[g.originIndex] ?? 0) + dx;
    let target = 1;
    g.centers.forEach((center, idx) => {
      if (idx === 0 || idx === g.originIndex) return;
      if (center < draggedCenter) target += 1;
    });
    target = Math.max(g.zoneMin, Math.min(g.zoneMax, target));
    if (target !== g.targetIndex) {
      g.targetIndex = target;
      applySeatShifts(g);
      setDragUi({
        id: g.id,
        phase: "drag",
        placeholder: {
          left: g.slotLefts[target] ?? 0,
          top: g.slotTops[target] ?? 0,
          width: g.slotWidths[target] ?? 96,
          height: g.slotHeights[target] ?? 120,
        },
      });
    }
  };

  const autoScrollTick = (g: SeatGesture) => {
    if (gestureRef.current !== g || !g.dragging) return;
    const ul = seatListRef.current;
    if (ul && ul.scrollWidth > ul.clientWidth) {
      const rect = ul.getBoundingClientRect();
      const edge = 52;
      let v = 0;
      if (g.lastX < rect.left + edge) v = -Math.ceil((rect.left + edge - g.lastX) / 4);
      else if (g.lastX > rect.right - edge) v = Math.ceil((g.lastX - (rect.right - edge)) / 4);
      if (v !== 0) {
        const before = ul.scrollLeft;
        ul.scrollLeft += Math.max(-16, Math.min(16, v));
        if (ul.scrollLeft !== before) updateDragPosition(g);
      }
    }
    g.raf = window.requestAnimationFrame(() => autoScrollTick(g));
  };

  const liftSeat = (g: SeatGesture) => {
    g.timer = null;
    const member = displayMembers.find((m) => m.id === g.id);
    if (!member) return;
    g.longPressed = true;
    if (member.id === "owner") {
      // 群主固定第一位：长按只弹系统身份提示，不进入拖动。
      openDeletePopFor(member);
      return;
    }
    g.lifted = true;
    try { navigator.vibrate?.(12); } catch { /* ignore */ }
    setDeleteTargetId(null);
    setDeleteStage("menu");
    suppressClickRef.current = { id: g.id, until: Date.now() + 60000 };
    // 量出每个席位槽位（内容坐标，含横向滚动偏移），拖动中不再重测。
    const ul = seatListRef.current;
    g.orderIds = displayMembers.map((m) => m.id);
    g.originIndex = g.orderIds.indexOf(g.id);
    g.targetIndex = g.originIndex;
    // 三区边界：拖动只在自己状态区内调位（群主不参与），
    // 拖过区界占位框停在区边，松手落回区内；换区靠改状态。
    const rank = STATUS_RANK[member.status];
    const zoneIndices = displayMembers
      .map((m, i) => (m.id !== "owner" && STATUS_RANK[m.status] === rank ? i : -1))
      .filter((i) => i >= 0);
    g.zoneMin = Math.min(...zoneIndices, g.originIndex);
    g.zoneMax = Math.max(...zoneIndices, g.originIndex);
    g.startScrollLeft = ul?.scrollLeft ?? 0;
    g.centers = [];
    g.slotLefts = [];
    g.slotTops = [];
    g.slotWidths = [];
    g.slotHeights = [];
    for (const id of g.orderIds) {
      const card = seatCardRefs.current.get(id);
      const li = card?.parentElement;
      if (!li || !ul) {
        g.centers.push(0);
        g.slotLefts.push(0);
        g.slotTops.push(0);
        g.slotWidths.push(96);
        g.slotHeights.push(120);
        continue;
      }
      g.slotLefts.push(li.offsetLeft);
      g.slotTops.push(li.offsetTop);
      g.slotWidths.push(li.offsetWidth);
      g.slotHeights.push(li.offsetHeight);
      g.centers.push(li.offsetLeft + li.offsetWidth / 2);
    }
    clearSeatDragVars();
    const card = seatCardRefs.current.get(g.id);
    try { card?.setPointerCapture(g.pointerId); } catch { /* ignore */ }
    // 浮起后锁定横向滚动：拦截 touchmove 的默认滚动，手势全程归拖动。
    g.blockTouchMove = (e: TouchEvent) => e.preventDefault();
    document.addEventListener("touchmove", g.blockTouchMove, { passive: false });
    setDragUi({ id: g.id, phase: "lift", placeholder: null });
  };

  const finishGesture = (g: SeatGesture) => {
    if (g.timer !== null) window.clearTimeout(g.timer);
    if (g.raf !== null) window.cancelAnimationFrame(g.raf);
    if (g.blockTouchMove) document.removeEventListener("touchmove", g.blockTouchMove);
    if (g.detach) g.detach();
    if (gestureRef.current === g) gestureRef.current = null;
  };

  /* 电脑端拖空白处滑动：按住席位间空白（间隙、席位卡背景、面板
     内边距）左右拖，整排席位跟着滑；按住头像/名字/角色/语气按钮
     仍是拖席位换位，两者严格区分。手机触摸不走这里，原生横滑不变。 */
  const seatPanPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    if (!window.matchMedia("(min-width: 640px)").matches) return;
    if (gestureRef.current?.lifted || seatPanRef.current) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, input, form, a, [data-delete-pop]")) return;
    const ul = seatListRef.current;
    if (!ul || ul.scrollWidth <= ul.clientWidth) return;
    e.preventDefault();
    const panel = e.currentTarget;
    const pan: {
      pointerId: number;
      startX: number;
      startScrollLeft: number;
      detach: (() => void) | null;
    } = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startScrollLeft: ul.scrollLeft,
      detach: null,
    };
    seatPanRef.current = pan;
    panel.classList.add("is-panning");
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pan.pointerId) return;
      ul.scrollLeft = pan.startScrollLeft - (ev.clientX - pan.startX);
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pan.pointerId) return;
      pan.detach?.();
      if (seatPanRef.current === pan) seatPanRef.current = null;
      panel.classList.remove("is-panning");
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    pan.detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  };

  const seatPointerDown = (member: Member, e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-delete-pop]")) return;
    if (e.button !== 0) return;
    // 电脑端按住席位卡空白处＝拖整排横滑（seatPanPointerDown 接管），
    // 不启动拖席位手势；按住卡内按钮（头像等）才拖席位。手机触摸
    // 保持原样：整卡长按浮起。
    if (
      e.pointerType !== "touch" &&
      window.matchMedia("(min-width: 640px)").matches &&
      !(e.target as HTMLElement).closest("button")
    ) {
      return;
    }
    const existing = gestureRef.current;
    if (existing) {
      // 已浮起/拖动中的手势不被第二根手指/第二次按下打断；未浮起的
      // 残留手势（例如上次在卡片外松手没收到 pointerup）直接清掉自愈，
      // 否则它会永久挡住之后所有长按——桌面拖不动就是这么来的。
      if (existing.lifted) return;
      finishGesture(existing);
    }
    const g: SeatGesture = {
      id: member.id,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      timer: null,
      lifted: false,
      dragging: false,
      movedFar: false,
      longPressed: false,
      detach: null,
      originIndex: 0,
      targetIndex: 0,
      zoneMin: 1,
      zoneMax: 1,
      orderIds: [],
      centers: [],
      slotLefts: [],
      slotTops: [],
      slotWidths: [],
      slotHeights: [],
      startScrollLeft: 0,
      raf: null,
      blockTouchMove: null,
    };
    gestureRef.current = g;
    // 鼠标没有触摸的隐式指针捕获：按下后移出卡片，卡片上的
    // pointermove/pointerup 就收不到了。所以手势全程在 window 上
    // 监听移动与松手，移出卡片拖动、卡片外松手都能正确收尾。
    const toLike = (ev: PointerEvent) => ({
      clientX: ev.clientX,
      clientY: ev.clientY,
      pointerId: ev.pointerId,
      pointerType: ev.pointerType,
      buttons: ev.buttons,
    });
    const onWindowMove = (ev: PointerEvent) => {
      if (ev.pointerId === g.pointerId) seatPointerMove(member, toLike(ev));
    };
    const onWindowUp = (ev: PointerEvent) => {
      if (ev.pointerId === g.pointerId) seatPointerEnd(member, toLike(ev), false);
    };
    const onWindowCancel = (ev: PointerEvent) => {
      if (ev.pointerId === g.pointerId) seatPointerEnd(member, toLike(ev), true);
    };
    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", onWindowUp);
    window.addEventListener("pointercancel", onWindowCancel);
    g.detach = () => {
      window.removeEventListener("pointermove", onWindowMove);
      window.removeEventListener("pointerup", onWindowUp);
      window.removeEventListener("pointercancel", onWindowCancel);
    };
    g.timer = window.setTimeout(
      () => liftSeat(g),
      member.id === "owner" ? 550 : e.pointerType === "touch" ? 350 : 250,
    );
  };

  type SeatPointerLike = {
    clientX: number;
    clientY: number;
    pointerId: number;
    pointerType: string;
    buttons?: number;
    currentTarget?: HTMLDivElement | null;
  };

  const seatPointerMove = (member: Member, e: SeatPointerLike) => {
    const g = gestureRef.current;
    if (!g || g.id !== member.id || g.pointerId !== e.pointerId) {
      if (e.currentTarget) {
        spotlightMove(e as ReactPointerEvent<HTMLDivElement>);
        magneticMove(e as ReactPointerEvent<HTMLDivElement>);
      }
      return;
    }
    // 已松手进入落下动画时，window 上无按键的 pointermove 不再带走席位。
    if (g.lifted && g.dragging && e.buttons === 0) return;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    if (!g.lifted) {
      const dist = Math.hypot(e.clientX - g.startX, e.clientY - g.startY);
      if (g.pointerType !== "touch" && member.id !== "owner" && dist > 14) {
        // 电脑左键按下直接拖：不等长按计时，越过阈值立即浮起进入
        // 拖动（桌面拖拽的自然手感）；原地按住约250ms同样浮起。
        if (g.timer !== null) {
          window.clearTimeout(g.timer);
          g.timer = null;
        }
        liftSeat(g);
      } else {
        // 手机长按触发前滑动：取消长按，席位区正常横滑，不误触
        // 拖动/删除。群主席位同理，拖走就不弹系统身份提示。
        const slop = g.pointerType === "touch" ? 12 : 8;
        if (dist > slop) {
          g.movedFar = true;
          if (g.timer !== null) {
            window.clearTimeout(g.timer);
            g.timer = null;
          }
        }
        if (e.currentTarget) {
          spotlightMove(e as ReactPointerEvent<HTMLDivElement>);
          magneticMove(e as ReactPointerEvent<HTMLDivElement>);
        }
        return;
      }
    }
    if (!g.dragging) {
      if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) <= 14) return;
      g.dragging = true;
      setDragUi({
        id: g.id,
        phase: "drag",
        placeholder: {
          left: g.slotLefts[g.originIndex] ?? 0,
          top: g.slotTops[g.originIndex] ?? 0,
          width: g.slotWidths[g.originIndex] ?? 96,
          height: g.slotHeights[g.originIndex] ?? 120,
        },
      });
      g.raf = window.requestAnimationFrame(() => autoScrollTick(g));
    }
    updateDragPosition(g);
  };

  const seatPointerEnd = (member: Member, e: SeatPointerLike, cancelled: boolean) => {
    const g = gestureRef.current;
    if (!g || g.id !== member.id || g.pointerId !== e.pointerId) return;
    if (!g.lifted) {
      // 轻点或长按前滑动：轻点走原点击（插队/改名），滑动与已触发
      // 的长按（群主提示）不误触点击。
      if ((g.movedFar || g.longPressed) && !cancelled) {
        suppressClickRef.current = { id: g.id, until: Date.now() + 900 };
      }
      finishGesture(g);
      return;
    }
    suppressClickRef.current = { id: g.id, until: Date.now() + 900 };
    if (!g.dragging) {
      // 浮起后原地松手：手机出滚犊子；电脑不删不插队，席位落回。
      finishGesture(g);
      clearSeatDragVars();
      setDragUi(null);
      if (!cancelled && g.pointerType === "touch") openDeletePopFor(member);
      return;
    }
    // 拖动松手：先弹性落到目标槽位，再提交新顺序（视觉与最终一致）。
    const card = seatCardRefs.current.get(g.id);
    const slotDelta = cancelled
      ? 0
      : (g.slotLefts[g.targetIndex] ?? 0) - (g.slotLefts[g.originIndex] ?? 0);
    if (cancelled) {
      for (const c of seatCardRefs.current.values()) c.style.removeProperty("--shift-x");
    }
    setDragUi({ id: g.id, phase: "land", placeholder: null });
    card?.style.setProperty("--drag-x", `${slotDelta}px`);
    card?.style.setProperty("--drag-y", "0px");
    // 电脑端落位加强：560ms 内先落到槽位再下压回弹（theme.css
    // .is-landing 桌面动画），有重量感；手机端保持 320ms 原样。
    const landMs = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? 0
      : window.matchMedia("(min-width: 640px)").matches
        ? 560
        : 320;
    window.setTimeout(() => {
      const changed = !cancelled && g.targetIndex !== g.originIndex;
      if (changed) {
        const nextIds = [...g.orderIds];
        nextIds.splice(g.originIndex, 1);
        nextIds.splice(g.targetIndex, 0, g.id);
        const movableIds = nextIds.filter((id) => id !== "owner");
        clearSeatDragVars();
        setDragUi(null);
        finishGesture(g);
        // 落位动画已演完，本地乐观排序不再触发 FLIP 滑动。
        flipSkipRef.current = true;
        setLocalOrder(movableIds);
        reorderSeats.mutate(movableIds);
        setNotice("席位顺序已保存");
      } else {
        clearSeatDragVars();
        setDragUi(null);
        finishGesture(g);
      }
    }, landMs);
  };

  const copyMessage = async (msg: Message) => {
    try {
      await navigator.clipboard.writeText(messagePlainText(msg));
      setNotice("已复制这条消息");
    } catch {
      setNotice("复制失败，再试一次");
    }
  };
  const quoteMessage = (msg: Message, author: Member) => {
    // 引用只在输入框上方虚化一行显示，不塞进输入框正文。
    setQuote({
      authorName: messageAuthorName(msg, author),
      text: messagePlainText(msg).replace(/\s+/g, " "),
    });
    inputRef.current?.focus();
  };
  const openMsgMenu = (msg: Message, author: Member, x: number, y: number) => {
    // 刚发送还没落库的乐观消息不弹菜单（没有服务端 id 可删）。
    if (!data.messages.some((m) => m.id === msg.id)) return;
    setMsgMenu({ msg, author, x, y });
    suppressMsgClickRef.current = Date.now() + 700;
  };
  // 注意：这里在 data 早返回之后，不能用 hooks（会触发 React #310）。
  const toggleSelectMsg = (msg: Message) => {
    setSelectedMsgIds((cur) => {
      const next = new Set(cur);
      if (next.has(msg.id)) next.delete(msg.id);
      else next.add(msg.id);
      return next;
    });
  };
  const jumpToMessage = (id: number) => {
    setPanel(null);
    const scrollTo = () => {
      document
        .getElementById(`msg-${id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightId(id);
      window.setTimeout(() => setHighlightId(null), 1800);
    };
    if (data.messages.some((m) => m.id === id)) {
      window.setTimeout(scrollTo, 60);
      return;
    }
    // 记录里的消息还没加载进窗口：先把那一页拉进来再定位。
    void api
      .loadOlderMessages({ beforeMessageId: id + 1 })
      .then((page) => {
        queryClient.setQueryData<State>(["state"], (prev) =>
          prev
            ? {
                ...prev,
                messages: mergeMessageLists(prev.messages, page.messages),
                sync: { ...prev.sync, hasOlder: page.hasOlder },
              }
            : prev,
        );
        window.setTimeout(scrollTo, 80);
      })
      .catch(() => setNotice("定位失败，再试一次"));
  };

  /* 四项纯文字胶囊，不带彩色小圆图标，成员后面也不带绿点。 */
  const navItems: {
    key: Exclude<Panel, null>;
    label: string;
  }[] = [
    { key: "groups", label: "群聊" },
    { key: "members", label: "成员" },
    { key: "topRecords", label: "记录" },
    { key: "settings", label: "设置" },
  ];

  /* 顶部第二行 6 个等宽位置：规则设计 / 群聊 / 成员 / 记录 /
     设置 / 当前模式牌，整行居中、间距一致、左右空白一样。
     没展开时只有规则设计与模式牌常在中间，两者之间留明显
     空隙（--top-spread 把它们向两边撑开，不贴在一起）；
     点规则设计展开：规则设计推到最左、模式牌推到最右，
     中间四项从正中间冒出填满 6 位；展开后一直都在，点空白
     不缩回，再点规则设计才缩回中间。 */
  const topSlotWidth = "calc((100% - 5 * var(--top-gap)) / 6)";
  const topSlotLeft = (i: number) =>
    `calc(${i} * ((100% - 5 * var(--top-gap)) / 6 + var(--top-gap)))`;
  /* 中间四项整体比规则设计/模式牌小一些：宽为槽位的 84%，
     在槽位内水平居中（左右各让 8%），高度与字号在按钮
     className 里同步缩小，垂直居中对齐。6 位等距居中与
     展开/缩回逻辑不变。 */
  const topSmallWidth = "calc(((100% - 5 * var(--top-gap)) / 6) * 0.84)";
  const topSmallLeft = (i: number) =>
    `calc(${i} * ((100% - 5 * var(--top-gap)) / 6 + var(--top-gap)) + ((100% - 5 * var(--top-gap)) / 6) * 0.08)`;
  const topSmallCenterLeft = `calc(50% - ((100% - 5 * var(--top-gap)) / 6) * 0.42)`;

  return (
    <div className="starfield mx-auto flex h-dvh w-full max-w-[1600px] flex-col px-3 pb-safe-offset-2 text-[var(--text)] sm:px-5 lg:px-7">
      <SafeAreaTopScrim backgroundColor="transparent" />

      {/* ---------- 顶部栏 ----------
          第一行：左群头像+群名+备注，右上角总对话统计
          （放大镜与右上自己头像已去掉，搜索走「记录」，
          群主编辑走席位）。第二行 6 个等宽位置见 navItems
          上方注释。 */}
      <header className="pt-2 sm:pt-3 lg:pt-4">
        <div className="flex items-center gap-3 sm:gap-4">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <GroupAvatarMark
              url={groupAvatarUrl}
              className="h-8 w-8 rounded-xl sm:h-11 sm:w-11 sm:rounded-2xl"
            />
            <div className="relative min-w-0">
              {/* 群聊名称只能在顶部「设置」里改，这里只展示、不再点开改名 */}
              <h1 className="max-w-[44vw] truncate text-lg font-extrabold leading-tight tracking-tight sm:max-w-none sm:text-2xl lg:text-[26px]">
                {groupTitle}
              </h1>
              <p className="max-w-[44vw] truncate text-xs text-[var(--dim)] sm:max-w-none lg:text-[13px]">
                {data.settings.groupRemark
                  ? data.settings.groupRemark
                  : `${owner.role} ${owner.displayName}`}
              </p>
            </div>
          </div>

          {/* 总对话卡：右上角 */}
          <div
            className="shimmer-card ml-auto flex shrink-0 items-center gap-2 rounded-2xl px-2.5 py-1 sm:gap-3 sm:px-4 sm:py-2"
            style={glassPanel}
            aria-label={`总对话 ${data.stats.totalMessages} 次`}
          >
            <div className="leading-tight">
              <p className="text-[10px] text-[var(--dim)] sm:text-[11px]">总对话</p>
              <p className="text-lg font-extrabold leading-none sm:text-[26px]">
                <span className="count-pop inline-block">
                  <CountUp value={data.stats.totalMessages} />
                </span>
                <span className="ml-1 text-xs font-semibold text-[var(--dim)]">次</span>
              </p>
            </div>
            <div className="leading-tight">
              <p className="whitespace-nowrap text-[10px] font-semibold sm:text-[11px]" style={{ color: "#34e6a0" }}>
                {`↗ +${data.stats.recentMessages} 近7天`}
              </p>
              <div className="hidden min-[480px]:block">
                <Sparkline messages={data.messages} />
              </div>
            </div>
          </div>
        </div>

        {/* 第二行：6 个等宽位置整体居中。没展开时规则设计与
            模式牌在中间、中间留空隙；点规则设计展开四项，
            再点规则设计缩回，点空白不缩回。不用闪框/亮框。 */}
        <nav
          aria-label="群聊导航"
          className="top-design-row relative mx-auto mt-2 h-11 w-full max-w-[780px] sm:mt-2.5 sm:h-12"
        >
          <button
            type="button"
            aria-expanded={topDesignOpen}
            aria-label={topDesignOpen ? "规则设计，点击收起" : "规则设计，点击展开群聊、成员、记录、设置"}
            onClick={() => setTopDesignOpen((o) => !o)}
            className="top-pill absolute top-0 flex h-full flex-row items-center justify-center rounded-full px-1 text-[11px] font-bold text-white sm:px-2 sm:text-sm"
            style={{
              left: topDesignOpen ? topSlotLeft(0) : topSlotLeft(2),
              /* 手机端槽位窄：没展开时胶囊向左加宽 --rule-extra
                 容纳字前图标，右边缘不动、中间空隙保留；
                 展开后图标消失、宽度回到槽位。电脑端加宽为 0。 */
              width: topDesignOpen
                ? topSlotWidth
                : `calc(${topSlotWidth} + var(--rule-extra, 0px))`,
              transform: topDesignOpen
                ? "translateX(0)"
                : "translateX(calc(-1 * var(--top-spread) - var(--rule-extra, 0px)))",
              background: "linear-gradient(120deg,#7c6cff,#22a8ee)",
              border: "1px solid rgba(190,200,255,0.45)",
              boxShadow:
                "0 10px 26px rgba(80,90,255,0.42), inset 0 1px 0 rgba(255,255,255,0.4)",
            }}
          >
            {/* 透明线条图标（与 + 菜单图标同风格：无底色圆、
                currentColor 描边），放在字前面，手机电脑一致；
                没展开时显示，展开后收起消失只剩文字，
                缩回时图标回来。 */}
            <span
              aria-hidden
              className="top-rule-icon mr-[3px] flex w-[14px] shrink-0 items-center justify-center overflow-hidden sm:mr-1.5 sm:w-4"
              style={{
                width: topDesignOpen ? 0 : undefined,
                marginRight: topDesignOpen ? 0 : undefined,
                opacity: topDesignOpen ? 0 : 1,
                transform: topDesignOpen ? "scale(0.5)" : "scale(1)",
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden
                className="h-[14px] w-[14px] shrink-0 sm:h-4 sm:w-4"
              >
                <path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                <circle cx="16" cy="7" r="2.2" stroke="currentColor" strokeWidth="1.9" />
                <circle cx="10" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.9" />
                <circle cx="18" cy="17" r="2.2" stroke="currentColor" strokeWidth="1.9" />
              </svg>
            </span>
            <span className="whitespace-nowrap leading-none">规则设计</span>
          </button>

          {navItems.map((item, idx) => {
            // 群聊不再常亮：与其他三项一样暗，点击亮起跳独立小页面。
            const active = panel === item.key;
            const slot = idx + 1;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? "page" : undefined}
                aria-hidden={!topDesignOpen}
                tabIndex={topDesignOpen ? 0 : -1}
                onClick={() => setPanel(item.key)}
                className="top-pill absolute top-[5px] flex h-[34px] items-center justify-center gap-1 rounded-full px-1 text-[10px] font-semibold sm:top-[5px] sm:h-[38px] sm:px-2 sm:text-[13px]"
                style={{
                  left: topDesignOpen ? topSmallLeft(slot) : topSmallCenterLeft,
                  width: topSmallWidth,
                  transform: topDesignOpen ? "scale(1)" : "scale(0.55)",
                  opacity: topDesignOpen ? 1 : 0,
                  pointerEvents: topDesignOpen ? "auto" : "none",
                  transitionDelay: topDesignOpen
                    ? `${Math.abs(slot - 2.5) > 1 ? 110 : 40}ms`
                    : "0ms",
                  color: active ? "#fff" : "#c7d2f2",
                  background: active
                    ? "linear-gradient(120deg,#06b6d4,#3b82f6)"
                    : "linear-gradient(160deg, rgba(52,66,112,0.62), rgba(24,34,66,0.62))",
                  border: active
                    ? "1px solid rgba(150,225,255,0.55)"
                    : "1px solid rgba(151,168,255,0.24)",
                  boxShadow: active
                    ? "0 8px 20px rgba(20,150,230,0.42), inset 0 1px 0 rgba(255,255,255,0.38)"
                    : "inset 0 1px 0 rgba(255,255,255,0.1)",
                }}
              >
                <span className="whitespace-nowrap leading-none">{item.label}</span>
              </button>
            );
          })}

          {/* 当前模式提示牌：只显示模式名，不能点、无箭头、
              不写「当前模式」；切换模式仍在 +号群聊设置。 */}
          <div
            aria-label={`当前讨论模式：${data.settings.discussionMethod}`}
            className="top-pill absolute top-0 flex h-full items-center justify-center rounded-full px-1 text-[11px] font-semibold sm:px-2 sm:text-sm"
            style={{
              left: topDesignOpen ? topSlotLeft(5) : topSlotLeft(3),
              width: topSlotWidth,
              transform: topDesignOpen
                ? "translateX(0)"
                : "translateX(var(--top-spread))",
              color: "#5eead4",
              background: "rgba(20,184,166,0.13)",
              border: "1.5px dashed rgba(45,212,191,0.65)",
            }}
          >
            <span className="whitespace-nowrap leading-none">
              {data.settings.discussionMethod}
            </span>
          </div>
        </nav>
      </header>

      {/* ---------- 成员席位 ---------- */}
      <section
        aria-label="成员席位"
        onPointerMove={spotlightMove}
        onPointerDown={seatPanPointerDown}
        className="seat-panel spotlight mt-3 shrink-0 rounded-[26px] py-2 pl-1.5 pr-3 sm:py-2.5 sm:pl-5 sm:pr-4 lg:mt-3.5 lg:pl-5 lg:pr-5"
      >
        <ul
          ref={seatListCallbackRef}
          onScroll={() => {
            if (
              deleteTargetId &&
              Date.now() > suppressSeatScrollCloseRef.current
            ) {
              setDeleteTargetId(null);
              setDeleteStage("menu");
            }
          }}
          className={`no-scrollbar seat-list relative flex gap-1 overflow-x-auto pb-0.5 pl-0 pr-0.5 sm:gap-2 sm:overflow-x-auto sm:pb-1 sm:pl-0 sm:pr-1.5 lg:gap-3 ${deleteTargetId ? "has-delete-pop" : ""}`}
        >
          {dragUi?.placeholder && (
            <li
              aria-hidden
              className="seat-placeholder"
              style={{
                left: dragUi.placeholder.left,
                top: dragUi.placeholder.top,
                width: dragUi.placeholder.width,
                height: dragUi.placeholder.height,
              }}
            />
          )}
          {/* 最左位置手机电脑各定各的，不同步：手机首席位卡左缘
              距面板左缘 6px、头像左缘约 33px（群主已确认可以，
              不动）；电脑端整排右移约 12px，卡左缘距面板左缘
              20px、头像左缘约 45px（面板 sm/lg 左内边距 20px）。
              theme.css 边缘渐隐 4px 随席位行一起右移，首席位
              整卡在渐隐区之外，卡/头像/名字/胶囊完整清晰不被
              淡掉；末尾 20px 占位不变，增加席位横滑到头完整露出。 */}
          {displayMembers.map((member, index) => {
            const g = gradientOf(member);
            const isOnline = member.status === "online";
            const queueIndex = data.settings.priorityQueue.indexOf(member.id);
            const isPriority = queueIndex >= 0;
            const lifted = isPriority || pressedSeat === member.id;
            const isDeleteTarget = deleteTargetId === member.id;
            const protectedSeat = PROTECTED_SEAT_IDS.includes(member.id);
            const dragPhase = dragUi?.id === member.id ? dragUi.phase : null;
            return (
              <li
                key={member.id}
                className={`stagger-in relative flex w-[96px] shrink-0 sm:w-[112px] sm:flex-none ${dragPhase ? "z-50" : isDeleteTarget ? "z-40" : ""}`}
                style={{ animationDelay: `${index * 140}ms` }}
              >
                <div
                  data-seat-id={member.id}
                  ref={(el) => {
                    if (el) seatCardRefs.current.set(member.id, el);
                    else seatCardRefs.current.delete(member.id);
                  }}
                  onPointerMove={(e) => seatPointerMove(member, e)}
                  onPointerDown={(e) => seatPointerDown(member, e)}
                  onPointerUp={(e) => seatPointerEnd(member, e, false)}
                  onPointerCancel={(e) => seatPointerEnd(member, e, true)}
                  onPointerLeave={(e) => {
                    if (!gestureRef.current?.lifted) magneticReset(e);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if ((e.target as HTMLElement).closest("[data-delete-pop]")) return;
                    // 手机长按会先触发 contextmenu：手势进行中时不弹，
                    // 等原地松手再由方案二分流弹滚犊子；电脑右键直接弹。
                    const gesture = gestureRef.current;
                    if (gesture && gesture.pointerType === "touch") return;
                    if (gesture) {
                      finishGesture(gesture);
                      clearSeatDragVars();
                      setDragUi(null);
                    }
                    openDeletePopFor(member);
                  }}
                  onClickCapture={(e) => {
                    const suppress = suppressClickRef.current;
                    if (
                      suppress?.id === member.id &&
                      Date.now() < suppress.until &&
                      !(e.target as HTMLElement).closest("[data-delete-pop]")
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      suppressClickRef.current = null;
                    }
                  }}
                  className={`seat-card seat-open spotlight relative flex h-full min-h-[122px] w-full select-none flex-col items-center justify-start rounded-[22px] px-1 pb-1.5 pt-1 [-webkit-touch-callout:none] sm:min-h-[calc(clamp(50px,8vh,68px)+84px)] sm:px-2 sm:pb-2 sm:pt-1 ${
                    lifted || isDeleteTarget ? "is-priority is-active" : ""
                  } ${isDeleteTarget ? "seat-wiggle" : ""} ${
                    lifted && isOnline ? "beam-card" : ""
                  } ${dragPhase ? "is-drag-lift is-active" : ""} ${
                    dragPhase === "drag" ? "is-dragging" : ""
                  } ${dragPhase === "land" ? "is-landing" : ""}`}
                  style={
                    {
                      "--beam-a": g.from,
                      "--beam-b": "#ffffff",
                      "--seat-glow": g.glow,
                      // 电脑端绕圈光相位按席位错开：多人插队光圈
                      // 各自独立、不同步（负延迟，刷新后也不齐步）
                      "--beam-delay": `${-(index * 0.43)}s`,
                    } as CSSProperties
                  }
                >
                  {/* 电脑端（≥640px）绕圈光层：手机端靠 @property
                      动画 --beam-angle，电脑端引擎不插值该属性、
                      光弧静止；此层用 transform 旋转同色光弧，
                      手机端 display:none 完全不动 */}
                  <BeamOrbit active={lifted && isOnline} phaseMs={index * 430} />
                  {isDeleteTarget && (
                    <div
                      data-delete-pop
                      role="menu"
                      aria-label={`移除${member.displayName}的席位`}
                      className={`delete-pop absolute left-1/2 z-[60] w-max max-w-[200px] ${index === 0 ? "delete-pop-edge-start" : ""}`}
                    >
                      <div
                        className="delete-pop-inner relative flex flex-col items-center justify-center gap-1.5 rounded-[20px] px-2.5 py-2 text-center backdrop-blur-md"
                        style={{
                          background:
                            "linear-gradient(160deg, rgba(88,28,52,0.92), rgba(24,18,48,0.94))",
                          border: "1px solid rgba(253,164,175,0.55)",
                          boxShadow:
                            "0 18px 40px rgba(0,0,0,0.55), 0 0 26px rgba(244,63,94,0.4), inset 0 1px 0 rgba(255,255,255,0.22)",
                        }}
                      >
                        {protectedSeat ? (
                          <>
                            <p className="max-w-[184px] truncate whitespace-nowrap px-1 text-[11px] font-semibold leading-snug text-rose-50 sm:text-xs">
                              {member.id === "owner"
                                ? "你是群主，这个席位不能移除"
                                : `${member.displayName}是系统身份，不能移除`}
                            </p>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteTargetId(null);
                                  setDeleteStage("menu");
                                }}
                                className="rounded-full px-3.5 py-1.5 text-xs font-bold text-white transition-transform active:scale-95"
                                style={{ background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)" }}
                              >
                                知道了
                              </button>
                            </div>
                          </>
                        ) : deleteStage === "confirm" ? (
                          <>
                            <p className="max-w-[164px] px-1 text-xs font-semibold leading-snug text-rose-50">
                              让{member.displayName}
                              {deleteLabel}？历史消息会保留
                            </p>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                aria-label={`确认移除${member.displayName}的席位`}
                                disabled={deleteSeat.isPending}
                                onClick={() => deleteSeat.mutate({ id: member.id, name: member.displayName })}
                                className="rounded-full px-4 py-1.5 text-sm font-extrabold text-white transition-transform active:scale-95 disabled:opacity-50"
                                style={{
                                  background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                                  boxShadow: "0 8px 22px rgba(225,29,72,0.55), inset 0 1px 0 rgba(255,255,255,0.45)",
                                }}
                              >
                                {deleteSeat.isPending ? "移除中…" : deleteLabel}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteTargetId(null);
                                  setDeleteStage("menu");
                                }}
                                className="rounded-full px-3.5 py-1.5 text-sm font-semibold text-[var(--dim)] transition-transform active:scale-95"
                                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
                              >
                                留下
                              </button>
                            </div>
                          </>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-label={`移除${member.displayName}的席位`}
                              onClick={() => setDeleteStage("confirm")}
                              className="whitespace-nowrap rounded-full px-5 py-2 text-[15px] font-extrabold tracking-wide text-white transition-transform active:scale-95"
                              style={{
                                background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                                boxShadow:
                                  "0 10px 26px rgba(225,29,72,0.6), 0 0 18px rgba(244,63,94,0.45), inset 0 1px 0 rgba(255,255,255,0.5)",
                              }}
                            >
                              {deleteLabel}
                            </button>
                          </div>
                        )}
                        <span
                          aria-hidden
                          className="delete-pop-arrow absolute -bottom-[5px] left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45"
                          style={{
                            background: "rgba(24,18,48,0.94)",
                            borderRight: "1px solid rgba(253,164,175,0.55)",
                            borderBottom: "1px solid rgba(253,164,175,0.55)",
                          }}
                        />
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label={
                      member.id === "owner"
                        ? `${member.displayName}，${member.role}，席位固定`
                        : isPriority
                          ? conversationActive
                            ? `${member.displayName}在中途插队第${queueIndex + 1}位，点击取消中途插队；长按拖动可调整席位位置`
                            : `${member.displayName}在插队队列第${queueIndex + 1}位，点击移出队列；长按拖动可调整席位位置`
                          : conversationActive
                            ? `点击${member.displayName}头像中途插队，当前发言后额外发言不计轮次，当前${STATUS_LABEL[member.status]}；长按拖动可调整席位位置`
                            : `点击${member.displayName}头像，加入插队队列，当前${STATUS_LABEL[member.status]}；长按拖动可调整席位位置`
                    }
                    aria-pressed={isPriority}
                    title={
                      member.id === "owner"
                        ? "你的席位固定第一位"
                        : protectedSeat
                          ? "点头像插队 · 长按拖动换位 · 右键席位"
                          : `点头像插队 · 长按拖动换位 · 右键席位可${deleteLabel}`
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Delete" || e.key === "Backspace") {
                        e.preventDefault();
                        openDeletePopFor(member);
                      }
                    }}
                    onClick={() => clickAvatar(member)}
                    className="relative rounded-full transition-transform active:scale-95"
                  >
                    <Avatar member={member} size={isNarrow ? 42 : "clamp(46px, 7.2vh, 62px)"} beam={isOnline} />
                    {/* 状态不占行：在线只亮绿点；待命/离线小标签贴在
                        状态小点正下方偏上一点，不遮小点、不遮头像 */}
                    {member.status !== "online" && (
                      <span
                        aria-hidden
                        className="pointer-events-none absolute -right-1.5 top-[calc(100%-1px)] z-[7] whitespace-nowrap rounded-full px-1.5 py-0 text-[9px] font-bold leading-[13px]"
                        style={
                          member.status === "standby"
                            ? {
                                background: "linear-gradient(120deg,#fbbf24,#f59e0b)",
                                color: "#3a2403",
                                boxShadow: "0 3px 10px rgba(245,158,11,0.5), inset 0 1px 0 rgba(255,255,255,0.5)",
                              }
                            : {
                                background: "rgba(71,85,120,0.92)",
                                color: "#cbd5f5",
                                border: "1px solid rgba(148,163,205,0.45)",
                                boxShadow: "0 3px 10px rgba(1,3,14,0.45)",
                              }
                        }
                      >
                        {STATUS_LABEL[member.status]}
                      </span>
                    )}
                  </button>
                  {/* 名字贴近头像（小间隙，给小点下方标签留出不重叠的距离） */}
                  <button
                    type="button"
                    aria-label={`修改${member.displayName}的名字`}
                    title="点名字修改"
                    onClick={() => setEditing({ id: member.id, mode: "basic" })}
                    className="no-flash-btn mt-[13px] min-h-0 max-w-full truncate px-1 py-0 text-sm font-bold leading-tight sm:text-[15px]"
                  >
                    {member.displayName}
                  </button>
                  {/* 角色与语气胶囊并排一行、沉到框下部：mt-auto 把
                      名字到胶囊的距离拉开，明显大于头像到名字，
                      框内空间上下用满（框高与之前一致）。整排是一个
                      按钮：点角色或语气任意处都打开语气修改框
                      （自定义语气显示/修改逻辑不变）；改名字/角色/
                      状态走点名字的基本版编辑框。 */}
                  <button
                    type="button"
                    aria-label={`自定义${member.displayName}的语气，当前角色${member.role}，语气${member.tone}`}
                    title="点角色/语气修改语气"
                    onClick={() => setToneId(member.id)}
                    className="no-flash-btn mt-auto flex min-h-0 max-w-full items-center justify-center gap-1.5 pt-2"
                  >
                    <span
                      className="min-w-0 truncate whitespace-nowrap rounded-full px-[7px] py-[3px] text-[11px] font-semibold leading-tight sm:text-xs"
                      style={{
                        background: `linear-gradient(120deg, ${g.from}45, ${g.to}38)`,
                        color: "#eef1ff",
                        border: `1px solid ${g.from}55`,
                      }}
                    >
                      {member.role}
                    </span>
                    <span
                      className="min-w-0 truncate whitespace-nowrap rounded-full px-[7px] py-[3px] text-[11px] leading-tight text-[var(--dim)] sm:text-xs"
                      style={{ background: "rgba(10,16,38,0.45)", border: "1px solid rgba(140,160,220,0.18)" }}
                    >
                      {member.tone}
                    </span>
                  </button>
                  {isPriority && (
                    <span
                      className="absolute right-1 top-1 z-[6] whitespace-nowrap rounded-full px-1.5 py-0.5 text-[10px] font-extrabold sm:right-1.5 sm:top-1.5 sm:px-2 sm:text-[11px]"
                      style={{
                        background: "linear-gradient(120deg,#fb923c,#f97316 55%,#ea580c)",
                        color: "#fff",
                        boxShadow: "0 4px 14px rgba(249,115,22,0.55), inset 0 1px 0 rgba(255,255,255,0.45)",
                      }}
                    >
                      插队{queueIndex + 1}
                    </span>
                  )}
                </div>
              </li>
            );
          })}

          {/* 增加席位：位置仍在席位行末尾，整体等比例缩小——约成员
              席位 0.68 倍宽、明显矮一截（行高 68%）并垂直居中，
              加号圆与文字同步缩小；悬停上浮保留，手机电脑同一套。
              点击只打开草稿弹窗，保存才真正新增。 */}
          <li className="stagger-in flex w-[65px] shrink-0 items-center sm:w-[76px] sm:flex-none" style={{ animationDelay: `${data.members.length * 140}ms` }}>
            <button
              type="button"
              onClick={openAddSeat}
              aria-label="增加席位，添加新成员"
              onPointerMove={(e) => {
                spotlightMove(e);
                magneticMove(e);
              }}
              onPointerLeave={magneticReset}
              className="seat-card add-seat-card spotlight flex h-[68%] w-full flex-col items-center justify-center gap-1 rounded-[16px] px-1 py-2 sm:rounded-[18px]"
              style={{
                background: "linear-gradient(168deg, rgba(52,64,110,0.35), rgba(14,20,46,0.45))",
                border: "1.5px dashed rgba(150,168,230,0.45)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.07)",
              }}
            >
              <span
                aria-hidden
                className="flex h-7 w-7 items-center justify-center rounded-full sm:h-8 sm:w-8"
                style={{
                  border: "1.5px solid rgba(170,185,240,0.55)",
                  background: "rgba(30,42,80,0.5)",
                  boxShadow: "0 0 20px rgba(124,108,255,0.25)",
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path d="M12 4v16M4 12h16" stroke="#cdd8ff" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </span>
              <span className="whitespace-nowrap text-xs font-bold sm:text-[13px]">增加席位</span>
              <span className="whitespace-nowrap text-[10px] text-[var(--dim)] sm:text-[11px]">添加新成员</span>
            </button>
          </li>
          <li aria-hidden className="w-[20px] shrink-0" />
        </ul>
      </section>

      {/* ---------- 聊天区 ---------- */}
      <section
        aria-label="群聊消息"
        onPointerMove={spotlightMove}
        className="nebula-panel spotlight relative mt-3 flex min-h-0 flex-[2_1_0%] flex-col rounded-[26px] lg:mt-3.5"
      >
        {(priorityQueueMembers.length > 0 || notice || reconnecting || data.settings.replyState !== "idle") && (
          <div
            className="relative z-10 mx-3 mt-2 flex shrink-0 flex-col items-stretch gap-1 rounded-2xl px-3 py-1.5 sm:absolute sm:left-1/2 sm:top-2 sm:mx-0 sm:mt-0 sm:max-w-[94%] sm:-translate-x-1/2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-center sm:gap-x-3 sm:gap-y-1 sm:rounded-full sm:px-3.5"
            style={{
              background: "rgba(10,16,40,0.88)",
              border: "1px solid rgba(150,168,255,0.22)",
              boxShadow: "0 10px 26px rgba(1,3,14,0.45)",
            }}
          >
            {reconnecting && (
              <p role="status" className="fade-in flex min-w-0 items-center gap-1.5 text-xs text-[var(--dim)]">
                <span aria-hidden className="dot-online inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: "#f5b544", boxShadow: "0 0 8px rgba(245,181,68,0.9)" }} />
                <span className="min-w-0 max-sm:truncate">连接闪了一下，正在自动重连，消息不会丢</span>
              </p>
            )}
            {data.settings.replyState === "pending" && (
              <p role="status" className="fade-in flex min-w-0 items-center gap-1.5 text-xs text-[var(--dim)]">
                <span aria-hidden className="dot-online inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: "#f5b544", boxShadow: "0 0 8px rgba(245,181,68,0.9)" }} />
                <span className="min-w-0 max-sm:truncate">{replyingMember?.displayName ?? "黄豆"}正在回复…</span>
              </p>
            )}
            {data.settings.replyState === "failed" && (
              <p role="status" className="fade-in min-w-0 text-xs text-[var(--dim)] max-sm:truncate">
                {replyingMember?.displayName ?? "黄豆"}暂时没接上 · 发下一句或点{replyingMember?.displayName ?? "黄豆"}头像重试
              </p>
            )}
            {priorityQueueMembers.length > 0 && (
              <p
                role="status"
                className="fade-in flex min-w-0 items-center gap-1.5 text-xs text-[var(--dim)]"
              >
                <span aria-hidden className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: "#f97316", boxShadow: "0 0 8px rgba(249,115,22,0.9)" }} />
                <span className="min-w-0 flex-1 max-sm:truncate">
                  {conversationActive
                    ? `中途插队：${priorityQueueMembers.map((m, i) => `${i + 1}.${m.displayName}`).join(" → ")} · 当前发言后依次额外发言，不计轮次`
                    : `插队队列：${priorityQueueMembers.map((m, i) => `${i + 1}.${m.displayName}`).join(" → ")} · 发送后按此顺序先答，全员都答`}
                </span>
                <button
                  type="button"
                  aria-label="取消全部插队"
                  onClick={() => requestPriority.mutate(null)}
                  className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs text-[var(--dim)] transition-transform active:scale-90"
                  style={{ background: "rgba(10,16,38,0.55)" }}
                >
                  取消全部
                </button>
              </p>
            )}
            {notice && (
              <p
                role="status"
className="fade-in min-w-0 text-xs text-[var(--dim)] max-sm:truncate"
              >
                {notice}
              </p>
            )}
          </div>
        )}

        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
            // 上滑到顶分段加载更早消息。
            if (
              el.scrollTop < 80 &&
              data.sync.hasOlder &&
              !loadOlder.isPending &&
              data.messages[0]
            ) {
              loadOlder.mutate(data.messages[0].id);
            }
          }}
          className="chat-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4"
          aria-label="聊天消息"
        >
          {data.messages.length === 0 && optimisticMessages.length === 0 ? (
            <div className="stagger-in flex min-h-full flex-col items-center justify-center gap-2 px-2 py-3 text-center" style={{ animationDelay: "150ms" }}>
              <p aria-hidden className="text-lg" style={{ color: "#a78bfa", textShadow: "0 0 16px rgba(167,139,250,0.9)" }}>✦</p>
              <p className="text-sm font-semibold text-[var(--dim)]">群里还很安静</p>
              <p className="max-w-md text-[13px] leading-relaxed text-[var(--dim)] sm:text-sm">
                {waiting.length
                  ? isNarrow
                    ? `${waiting.map((m) => m.displayName).join("、")} 离线中，先发一句话吧。`
                    : `${waiting.map((m) => m.displayName).join("、")} 离线中。先发一句话，或点在线成员头像插队。`
                  : "发第一句话，或点成员头像插队发言。"}
              </p>
            </div>
          ) : (
            <>
              {data.sync.hasOlder && (
                <p className="mb-3 text-center">
                  <button
                    type="button"
                    disabled={loadOlder.isPending}
                    onClick={() =>
                      data.messages[0] && loadOlder.mutate(data.messages[0].id)
                    }
                    className="rounded-full px-3.5 py-1.5 text-xs font-semibold text-[var(--dim)] transition-transform active:scale-95 disabled:opacity-50"
                    style={{ background: "rgba(12,20,46,0.6)", border: "1px solid rgba(140,160,220,0.16)" }}
                  >
                    {loadOlder.isPending ? "加载中…" : "加载更早消息"}
                  </button>
                </p>
              )}
              <p className="mb-4 text-center">
                <span
                  className="inline-block rounded-full px-3 py-1 text-xs text-[var(--dim)]"
                  style={{ background: "rgba(12,20,46,0.6)", border: "1px solid rgba(140,160,220,0.16)" }}
                >
                  {formatDayLabel((data.messages[0] ?? optimisticMessages[0])!.createdAt)}
                </span>
              </p>
              <ul className="flex flex-col gap-5">
                {[...data.messages, ...optimisticMessages].map((msg) => (
                  <MessageRow
                    key={msg.id}
                    msg={msg}
                    author={
                      msg.authorId === "system"
                        ? systemAuthor()
                        : (memberById.get(msg.authorId) ?? removedAuthor(msg.authorId))
                    }
                    mentionMembers={mentionMembersAll}
                    highlighted={highlightId === msg.id}
                    typewriter={
                      msg.authorId !== "owner" &&
                      msg.authorId !== "system" &&
                      watermarkRef.current !== null &&
                      msg.id > watermarkRef.current &&
                      !doneIds.has(msg.id)
                    }
                    isNew={
                      watermarkRef.current !== null &&
                      msg.id > watermarkRef.current &&
                      !doneIds.has(msg.id)
                    }
                    onAvatar={clickAvatar}
                    onMenu={openMsgMenu}
                    multiMode={msgMultiMode}
                    selected={selectedMsgIds.has(msg.id)}
                    onToggleSelect={toggleSelectMsg}
                    suppressClickUntilRef={suppressMsgClickRef}
                    onTypewriterDone={markTypewriterDone}
                    onOpenImage={openChatImage}
                    onOpenFile={openChatFile}
                  />
                ))}
              </ul>
              {waiting.length > 0 && (
                /* 离线提示：无对话时显示；对话开始后淡出收起，
                   对话结束再展开出现（grid 行高过渡，手机电脑一致）。 */
                <div
                  aria-hidden={conversationActive}
                  className="grid transition-all duration-500"
                  style={{
                    gridTemplateRows: conversationActive ? "0fr" : "1fr",
                    opacity: conversationActive ? 0 : 1,
                    transform: conversationActive
                      ? "translateY(10px) scale(0.96)"
                      : "translateY(0) scale(1)",
                    transitionTimingFunction: "cubic-bezier(0.22, 1.2, 0.36, 1)",
                    pointerEvents: conversationActive ? "none" : undefined,
                  }}
                >
                  <div className="overflow-hidden">
                    <p className="mt-6 text-center">
                      <span
                        className="inline-block rounded-full px-3.5 py-1.5 text-xs text-[var(--dim)]"
                        style={{ background: "rgba(12,20,46,0.6)", border: "1px solid rgba(140,160,220,0.16)" }}
                      >
                        {waiting.map((m) => `${m.displayName} 离线`).join(" · ")}，暂无回复
                      </span>
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* 聊天框图片放大：底部下载+关闭并排，点空白不关，
            只能点关闭（Esc 保留）；长图拖动滑动、滚轮/双指缩放 */}
        {chatViewer && (
          <ImageViewer
            name={chatViewer.name}
            url={chatViewer.url}
            meta={formatBytes(chatViewer.originalSize ?? chatViewer.size)}
            onClose={() => setChatViewer(null)}
            showCloseButton={false}
            closeOnBackdrop={false}
            gestures
          >
            <button
              type="button"
              disabled={chatDownloading}
              onClick={() => {
                setChatDownloading(true);
                void downloadOneAttachment(chatViewer, new Set()).finally(() =>
                  setChatDownloading(false),
                );
              }}
              aria-label={`下载真原图 ${chatViewer.originalName ?? chatViewer.name} 到本地`}
              className="viewer-btn flex-1 rounded-full py-3 font-bold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
              style={{ background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)" }}
            >
              {chatDownloading ? "下载中…" : "下载"}
            </button>
            <button
              type="button"
              onClick={() => setChatViewer(null)}
              aria-label="关闭大图"
              className="viewer-btn flex-1 rounded-full py-3 font-bold text-white transition-transform active:scale-[0.98]"
              style={{ background: "rgba(255,255,255,0.14)", border: "1px solid rgba(255,255,255,0.25)" }}
            >
              关闭
            </button>
          </ImageViewer>
        )}

        {/* 聊天框文件信息：底部下载+关闭并排，不要删除/定位，
            点空白不关；刚发送还没落库的乐观文件暂不给下载 */}
        {chatFileInfo && (
          <FileInfoDialog
            info={{
              name: chatFileInfo.attachment.name,
              size: chatFileInfo.attachment.size,
              mimeType: chatFileInfo.attachment.mimeType,
              authorName: chatFileInfo.authorName,
              createdAt: chatFileInfo.createdAt,
              messageText: chatFileInfo.messageText,
              status: chatFileInfo.attachment.status,
              error: chatFileInfo.attachment.error,
            }}
            downloading={chatDownloading}
            showCloseButton={false}
            closeOnBackdrop={false}
            showBottomClose
            onDownload={
              chatFileInfo.attachment.url
                ? () => {
                    setChatDownloading(true);
                    void downloadOneAttachment(
                      chatFileInfo.attachment,
                      new Set(),
                    ).finally(() => setChatDownloading(false));
                  }
                : undefined
            }
            onClose={() => setChatFileInfo(null)}
          />
        )}
        {/* 多选底部栏：已选 N 条 · 取消 · 删除 */}
        {msgMultiMode && (
          <div
            aria-label="多选操作栏"
            className="fade-in mx-3 mb-1 flex shrink-0 items-center gap-2 rounded-full px-4 py-2 sm:mx-4"
            style={{
              background: "rgba(10,16,40,0.9)",
              border: "1px solid rgba(150,168,255,0.3)",
              boxShadow: "0 14px 34px rgba(1,3,14,0.5)",
            }}
          >
            <span className="flex-1 text-sm font-bold">
              已选 {selectedMsgIds.size} 条
            </span>
            <button
              type="button"
              aria-label="取消多选"
              onClick={() => {
                setMsgMultiMode(false);
                setSelectedMsgIds(new Set());
              }}
              className="msg-menu-btn rounded-full px-4 py-1.5 text-sm font-semibold text-[var(--dim)] transition-transform active:scale-95"
              style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
            >
              取消
            </button>
            <button
              type="button"
              aria-label={`删除选中的 ${selectedMsgIds.size} 条消息`}
              disabled={selectedMsgIds.size === 0}
              onClick={() => setConfirmDeleteMsgIds([...selectedMsgIds])}
              className="msg-menu-btn rounded-full px-4 py-1.5 text-sm font-extrabold text-white transition-transform active:scale-95 disabled:opacity-40"
              style={{
                background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                boxShadow: "0 8px 22px rgba(225,29,72,0.45)",
              }}
            >
              删除
            </button>
          </div>
        )}
        {/* 输入框 */}
        <form ref={composerFormRef} onSubmit={submit} className="relative px-3 pb-3 pt-1 sm:px-4 sm:pb-4">
          {/* 引用虚化一行：尾巴渐隐不全展开，可取消，发送带上 */}
          {quote && (
            <div
              aria-label={`引用 ${quote.authorName} 的消息`}
              className="fade-in mb-2 flex items-center gap-2 rounded-2xl py-1.5 pl-3 pr-1.5"
              style={{
                background: "rgba(99,102,241,0.14)",
                border: "1px solid rgba(150,168,255,0.35)",
              }}
            >
              <span className="quote-fade min-w-0 flex-1 truncate text-[13px] text-[var(--dim)]">
                <span className="font-bold text-[#a5b4fc]">{quote.authorName}</span>
                {"："}
                {quote.text}
              </span>
              <button
                type="button"
                aria-label="取消引用"
                onClick={() => setQuote(null)}
                className="msg-menu-btn flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm leading-none text-[var(--dim)] transition-transform active:scale-90"
                style={{ background: "rgba(10,16,38,0.55)" }}
              >
                ×
              </button>
            </div>
          )}
          {(mapEnabled || pendingAttachments.length > 0) && (
            <div className="fade-in flex flex-wrap items-center gap-2 pb-2 pl-1" aria-label="本轮地图与附件">
              {mapEnabled && (
                <span
                  className="inline-flex items-center gap-1.5 rounded-full py-1 pl-3 pr-1.5 text-xs font-bold text-[#6ee7b7]"
                  style={{
                    background: "rgba(52,230,160,0.14)",
                    border: "1px solid rgba(52,230,160,0.5)",
                    boxShadow: "0 6px 18px rgba(52,230,160,0.18)",
                  }}
                >
                  {conversationActive
                    ? "地图查询已开启 · 插入本轮"
                    : "地图查询已开启 · 本轮有效"}
                  <button
                    type="button"
                    aria-label="取消地图查询"
                    onClick={() => setMapEnabled(false)}
                    className="flex h-5 w-5 items-center justify-center rounded-full text-sm leading-none transition-transform active:scale-90"
                    style={{ background: "rgba(10,16,38,0.55)" }}
                  >
                    ×
                  </button>
                </span>
              )}
              {pendingAttachments.map((attachment) => (
                <span
                  key={attachment.id}
                  className="inline-flex max-w-full items-center gap-2 rounded-2xl py-1 pl-1.5 pr-1.5 text-xs font-semibold"
                  style={{
                    background: "rgba(99,102,241,0.16)",
                    border: "1px solid rgba(150,168,255,0.45)",
                  }}
                >
                  {attachment.previewUrl ? (
                    <img src={attachment.previewUrl} alt="" className="h-8 w-8 shrink-0 rounded-xl object-cover" />
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                      <path d="M7 3h7l4 4v14H7z" stroke="#a5b4fc" strokeWidth="1.8" strokeLinejoin="round" />
                      <path d="M14 3v4h4" stroke="#a5b4fc" strokeWidth="1.8" strokeLinejoin="round" />
                    </svg>
                  )}
                  <span className="min-w-0">
                    <span className="block max-w-[10rem] truncate">{attachment.name}</span>
                    <span className="block text-[11px] font-normal text-[var(--dim)]">
                      {formatBytes(attachment.size)} · {conversationActive ? "插入本轮" : "本轮有效"}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`取消附件 ${attachment.name}`}
                    onClick={() =>
                      setPendingAttachments((cur) => {
                        const target = cur.find((a) => a.id === attachment.id);
                        if (target?.previewUrl) {
                          URL.revokeObjectURL(target.previewUrl);
                        }
                        return cur.filter((a) => a.id !== attachment.id);
                      })
                    }
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-sm leading-none transition-transform active:scale-90"
                    style={{ background: "rgba(10,16,38,0.55)" }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {draftError && (
            <p role="alert" className="pb-1.5 pl-2 text-sm text-[#fda4af]">
              {draftError}
            </p>
          )}
          {conversationActive && (draft.trim() || mapEnabled || pendingAttachments.length > 0) && (
            <p
              role="status"
              className="fade-in pb-1.5 pl-2 text-xs leading-relaxed text-[#fdba74]"
            >
              {mapEnabled || pendingAttachments.length > 0
                ? "对话进行中插入：不新增轮次，当前发言人不打断，还没发言的成员会带上这份资料"
                : "对话进行中，发送是插话：只作补充背景，不新增轮次"}
            </p>
          )}
          {mentionPreview && (
            <p
              role="status"
              className="fade-in pb-1.5 pl-2 text-xs leading-relaxed text-[#7dd3fc]"
            >
              {mentionPreview.background ? "开头作背景 · " : ""}
              {mentionPreview.assignments
                .map((a) =>
                  a.offline
                    ? `${a.displayName}离线中`
                    : `${a.displayName}答${a.label}`,
                )
                .join(" · ")}
              {(() => {
                const mentioned = new Set(
                  mentionPreview.assignments.map((a) => a.memberId),
                );
                const afterQueue = priorityQueueMembers.filter(
                  (m) => !mentioned.has(m.id),
                );
                return afterQueue.length > 0
                  ? ` · 之后插队补答：${afterQueue.map((m) => m.displayName).join(" → ")}`
                  : "";
              })()}
            </p>
          )}
          {!conversationActive && !mentionPreview && draft.trim() && priorityQueueMembers.length > 0 && (
            <p
              role="status"
              className="fade-in pb-1.5 pl-2 text-xs leading-relaxed text-[#fdba74]"
            >
              插队顺序：{priorityQueueMembers.map((m) => m.displayName).join(" → ")} 先答，其余按席位跟随，全员都答
            </p>
          )}
          {mentionTrigger && (
            <div
              ref={mentionCardRef}
              className="mention-in absolute bottom-full left-3 z-30 mb-2 w-[min(350px,calc(100%-1.5rem))] rounded-3xl p-2 sm:left-4"
              style={{
                background:
                  "radial-gradient(420px 200px at 18% 0%, rgba(124,108,255,0.32), transparent 62%), radial-gradient(380px 200px at 88% 12%, rgba(56,170,230,0.2), transparent 62%), linear-gradient(160deg, rgba(34,46,86,0.97), rgba(14,20,46,0.98))",
                border: "1px solid rgba(151,168,255,0.34)",
                boxShadow:
                  "0 24px 54px rgba(0,0,0,0.58), 0 0 36px rgba(99,102,241,0.28), inset 0 1px 0 rgba(255,255,255,0.12)",
              }}
              role="listbox"
              aria-label="在线成员点名"
              onPointerDown={(e) => {
                // 电脑端点卡片不抢输入框焦点，光标位置保持不变。
                if (e.pointerType === "mouse") e.preventDefault();
              }}
            >
              <div className="flex items-center justify-between px-2.5 pb-1.5 pt-1">
                <span className="text-xs font-bold tracking-wide text-[var(--dim)]">
                  在线成员
                </span>
                <span className="text-[11px] text-[var(--dim)]">
                  点整行单选 · 点圆圈多选
                </span>
              </div>
              {mentionFiltered.length === 0 ? (
                <p className="px-2.5 py-3 text-sm text-[var(--dim)]">
                  {mentionable.length === 0
                    ? "暂无在线成员"
                    : "没有匹配的在线成员"}
                </p>
              ) : (
                <ul className="max-h-60 overflow-y-auto">
                  {mentionFiltered.map((member, idx) => {
                    const selected = mentionSelectedIds.includes(member.id);
                    const highlighted = idx === mentionHighlightIndex;
                    const g = gradientOf(member);
                    return (
                      <li
                        key={member.id}
                        className="flex items-center gap-1 rounded-2xl px-1.5 py-1 transition-colors"
                        style={{
                          background: selected
                            ? `linear-gradient(120deg, ${g.from}38, ${g.to}26)`
                            : highlighted
                              ? "rgba(255,255,255,0.07)"
                              : "transparent",
                          boxShadow: selected
                            ? `inset 0 0 0 1px ${g.from}88, 0 0 18px ${g.glow.replace(/[\d.]+\)$/, "0.22)")}`
                            : undefined,
                        }}
                        onMouseEnter={() => setMentionHighlight(idx)}
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          aria-label={
                            mentionMultiMode
                              ? `${selected ? "取消勾选" : "勾选"} ${member.displayName}`
                              : `点名 ${member.displayName} 回答`
                          }
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-1.5 py-1 text-left transition-transform active:scale-[0.98]"
                          onClick={() => {
                            if (mentionMultiMode) toggleMentionSelect(member.id);
                            else insertMentions([member]);
                          }}
                        >
                          <Avatar member={member} size={40} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[15px] font-bold leading-tight">
                              {member.displayName}
                            </span>
                            <span className="block truncate text-xs leading-tight text-[var(--dim)]">
                              {member.tone}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`多选勾选 ${member.displayName}`}
                          aria-pressed={selected}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-90"
                          onClick={() => toggleMentionSelect(member.id)}
                        >
                          <span
                            aria-hidden
                            className="flex h-6 w-6 items-center justify-center rounded-full transition-all"
                            style={
                              selected
                                ? {
                                    background: `linear-gradient(135deg, ${g.from}, ${g.to})`,
                                    boxShadow: `0 4px 14px ${g.glow}`,
                                    border: "1.5px solid rgba(255,255,255,0.65)",
                                  }
                                : {
                                    background: "rgba(10,16,38,0.5)",
                                    border: "1.5px solid rgba(167,180,212,0.55)",
                                  }
                            }
                          >
                            {selected && (
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                                <path
                                  d="M4.5 12.5 9.5 17.5 19.5 6.5"
                                  stroke="#fff"
                                  strokeWidth="3"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              {mentionMultiMode && (
                <div className="fade-in mt-1.5 flex items-center gap-2 border-t border-white/10 px-2.5 pb-1 pt-2.5">
                  <span className="flex-1 text-sm font-semibold">
                    已选 {mentionSelectedIds.length} 人
                  </span>
                  <button
                    type="button"
                    className="rounded-full px-3 py-1.5 text-sm text-[var(--dim)] transition-transform active:scale-95"
                    style={{ background: "rgba(10,16,38,0.55)" }}
                    onClick={() => setMentionSelectedIds([])}
                  >
                    清空
                  </button>
                  <button
                    type="button"
                    className="rounded-full px-4 py-1.5 text-sm font-bold text-white transition-transform active:scale-95"
                    style={{
                      background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
                      boxShadow: "0 8px 22px rgba(99,102,241,0.5)",
                    }}
                    onClick={insertSelectedMentions}
                  >
                    插入
                  </button>
                </div>
              )}
            </div>
          )}
          {plusOpen && (
            <div
              data-composer-pop="plus"
              className="dropdown-in absolute bottom-full left-3 z-20 mb-2 max-h-[min(70dvh,26rem)] w-56 overflow-y-auto rounded-3xl p-2 sm:left-4"
              style={{
                background: "linear-gradient(160deg, rgba(34,46,86,0.97), rgba(14,20,46,0.98))",
                border: "1px solid var(--border)",
                boxShadow: "0 24px 50px rgba(0,0,0,0.55)",
              }}
              role="menu"
              aria-label="快捷操作"
            >
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={mapEnabled}
                className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-white/5"
                style={
                  mapEnabled
                    ? {
                        background: "rgba(52,230,160,0.16)",
                        boxShadow: "inset 0 0 0 1px rgba(52,230,160,0.55)",
                        color: "#6ee7b7",
                      }
                    : undefined
                }
                onClick={() => {
                  setMapEnabled((cur) => !cur);
                  setPlusOpen(false);
                  inputRef.current?.focus();
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                  <path d="M12 21s-7-5.6-7-11a7 7 0 1 1 14 0c0 5.4-7 11-7 11Z" stroke="currentColor" strokeWidth="1.9" />
                  <circle cx="12" cy="10" r="2.6" fill="currentColor" />
                </svg>
                <span className="flex-1">地图查询</span>
                {mapEnabled && <span aria-hidden>✓</span>}
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-white/5"
                onClick={() => {
                  // 先在同一次点击手势里触发选图，再关菜单：
                  // 手机 WebView 对手势链更敏感，顺序反了可能不弹选择器。
                  imageInputRef.current?.click();
                  setPlusOpen(false);
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                  <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.9" />
                  <circle cx="8.5" cy="10" r="1.6" fill="currentColor" />
                  <path d="m5 17 4.5-4.5 3 3L16 12l3 3" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                </svg>
                上传图片
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-white/5"
                onClick={() => {
                  fileInputRef.current?.click();
                  setPlusOpen(false);
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                  <path d="M7 3h7l4 4v14H7z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                  <path d="M14 3v4h4" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                </svg>
                上传文件
              </button>
              {conversationActive && (
                <p className="px-3 pb-1 pt-0.5 text-[11px] leading-relaxed text-[var(--dim)]">
                  对话进行中插入：不打断当前发言人，还没发言的成员会带上
                </p>
              )}
              <div className="mx-2 my-1.5 border-t border-white/10" aria-hidden />
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-white/5"
                onClick={() => {
                  setPlusOpen(false);
                  setPanel("records");
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                  <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
                聊天记录
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-white/5"
                onClick={() => {
                  setPlusOpen(false);
                  setPanel("groupSwitch");
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                  <path d="M4 8h13M13 4l4 4-4 4M20 16H7M11 12l-4 4 4 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                群聊切换
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-white/5"
                onClick={() => {
                  setPlusOpen(false);
                  setPanel("groupSettings");
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                  <path
                    d="M10.3 4.6a2 2 0 0 1 3.4 0l.4.7a7.4 7.4 0 0 0 1.9 1.1l.8-.2a2 2 0 0 1 2.4 2.4l-.2.8a7.4 7.4 0 0 0 0 2.2l.2.8a2 2 0 0 1-2.4 2.4l-.8-.2a7.4 7.4 0 0 0-1.9 1.1l-.4.7a2 2 0 0 1-3.4 0l-.4-.7a7.4 7.4 0 0 0-1.9-1.1l-.8.2a2 2 0 0 1-2.4-2.4l.2-.8a7.4 7.4 0 0 0 0-2.2l-.2-.8a2 2 0 0 1 2.4-2.4l.8.2a7.4 7.4 0 0 0 1.9-1.1l.4-.7Z"
                    stroke="currentColor"
                    strokeWidth="1.9"
                    strokeLinejoin="round"
                  />
                  <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.9" />
                </svg>
                群聊设置
              </button>
            </div>
          )}
          {emojiOpen && (
            <div
              data-composer-pop="emoji"
              className="dropdown-in absolute bottom-full right-3 z-20 mb-2 grid w-64 grid-cols-8 gap-1 rounded-3xl p-3 sm:right-4"
              style={{
                background: "linear-gradient(160deg, rgba(34,46,86,0.97), rgba(14,20,46,0.98))",
                border: "1px solid var(--border)",
                boxShadow: "0 24px 50px rgba(0,0,0,0.55)",
              }}
              aria-label="表情"
            >
              {EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={`插入表情 ${emoji}`}
                  className="flex h-8 w-8 items-center justify-center rounded-xl text-lg transition-transform active:scale-90"
                  onClick={() => {
                    setDraft((cur) => cur + emoji);
                    inputRef.current?.focus();
                  }}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          {/* 文件框不能 display:none：手机 WebView 里程序点击
              display:none 的 file input 经常不弹选择器（点了像没了）。
              改成真实存在但不可见（1px + 透明 + 不挡点击）。 */}
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            aria-label="选择要上传的图片，可多选"
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              void pickAttachments("image", e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.markdown,.csv,.json,.log,.xml,.pdf,.docx,.xlsx"
            multiple
            aria-label="选择要上传的文件，可多选"
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              void pickAttachments("file", e.target.files);
              e.target.value = "";
            }}
          />
          <div
            className={`composer-shell flex gap-1 p-1.5 transition-[box-shadow,border-radius] duration-200 sm:gap-2 ${
              composerLines > 1 || composerExpanded
                ? "items-end rounded-[28px]"
                : "items-center rounded-full"
            }`}
            style={{
              background: "rgba(10,16,40,0.72)",
              border: "1px solid rgba(150,168,255,0.24)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.07)",
            }}
          >
            {/* 左侧竖列拉满输入框高度：放大按钮贴左上角、随输入框
                长高一起上升，+ 号固定左下角（space-between）；
                未超三行时只有 + 号：单行上下正居中，多行沉在左下。
                放大按钮整体小一号，不和 + 号一样大。 */}
            <div
              className={`flex shrink-0 flex-col items-center gap-2 self-stretch ${
                composerLines > 3
                  ? "justify-between"
                  : composerLines > 1 || composerExpanded
                    ? "justify-end"
                    : "justify-center"
              }`}
            >
              {composerLines > 3 && (
                <button
                  type="button"
                  aria-label={composerExpanded ? "收回输入框" : "放大输入框"}
                  aria-expanded={composerExpanded}
                  onClick={() => {
                    setComposerExpanded((cur) => !cur);
                    inputRef.current?.focus();
                  }}
                  className="mention-in flex h-8 w-8 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90"
                  style={{
                    background: "rgba(10,16,38,0.65)",
                    border: "1px solid rgba(150,168,255,0.35)",
                  }}
                >
                  {composerExpanded ? (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              )}
              <button
                type="button"
                data-composer-pop-trigger="plus"
                aria-label="快捷操作"
                aria-expanded={plusOpen}
                onClick={() => {
                  setPlusOpen((o) => !o);
                  setEmojiOpen(false);
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90"
                style={{ border: "1px solid rgba(150,168,255,0.3)" }}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path d="M12 4v16M4 12h16" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            <label htmlFor="group-message" className="sr-only">
              以{owner.role}身份发消息
            </label>
            {/* 高亮层与输入框同字号同行高叠放：输入框文字透明、只留光标，
                成功 @ 的名字在高亮层显示蓝色；两层滚动同步。 */}
            <div className="relative min-w-0 flex-1">
              <div
                ref={backdropRef}
                aria-hidden
                className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words py-2 pl-2 pr-0.5 text-[15px] leading-6 text-[var(--text)] sm:pr-2"
              >
                {conversationActive
                  ? draft
                  : renderMentionText(draft, mentionable, "input")}
                {draft.endsWith("\n") ? " " : null}
              </div>
              <textarea
                id="group-message"
                ref={inputRef}
                {...FIELDS.sendMessage.text}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setCaret(e.target.selectionStart ?? e.target.value.length);
                  if (draftError) setDraftError("");
                }}
                onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
                onScroll={(e) => {
                  const backdrop = backdropRef.current;
                  if (backdrop) {
                    backdrop.scrollTop = e.currentTarget.scrollTop;
                    backdrop.scrollLeft = e.currentTarget.scrollLeft;
                  }
                }}
                onKeyDown={onInputKeyDown}
                rows={1}
                placeholder={
                  conversationActive
                    ? isNarrow
                      ? "插话…"
                      : "插话一句…（不新增轮次）"
                    : isNarrow
                      ? "输入消息…"
                      : "输入消息，可多点头像排插队队列…"
                }
                className="composer-textarea relative min-h-10 w-full resize-none bg-transparent py-2 pl-2 pr-0.5 text-[15px] leading-6 text-transparent sm:pr-2 caret-[#f2f5ff] outline-none selection:bg-[rgba(124,108,255,0.45)] selection:text-transparent placeholder:text-[var(--dim)]"
              />
            </div>
            <button
              type="button"
              data-composer-pop-trigger="emoji"
              aria-label="插入表情"
              aria-expanded={emojiOpen}
              onClick={() => {
                setEmojiOpen((o) => !o);
                setPlusOpen(false);
              }}
              className={`h-10 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90 sm:w-10 ${
                conversationActive && isNarrow ? "hidden" : "flex"
              }`}
            >
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden>
                <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
                <circle cx="8.5" cy="10" r="1.15" fill="currentColor" />
                <circle cx="15.5" cy="10" r="1.15" fill="currentColor" />
                <path d="M8 14.5c1 1.4 2.4 2.1 4 2.1s3-.7 4-2.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
            {/* 停止按钮：无对话不显示；对话开始后在发送旁弹性弹出
                （红色渐变 ■ 停止），结束缩回消失。点击立即中断本轮：
                排队的不再发言，正在生成的未回填作废。 */}
            {stopMounted && (
              /* 外层靠宽度动画让发送按钮滑开，但 overflow 裁切会把
                 按钮的红色光晕切成明显的四角形框。给外层加 24px
                 内边距、等量负外边距抵消：按钮位置与占位不变，
                 光晕有空间自然淡出，和发送按钮一样干净。外层不
                 挡点击，只有按钮本身可点。 */
              <div
                className="pointer-events-none shrink-0 overflow-hidden transition-all duration-300"
                style={{
                  width: conversationActive ? (isNarrow ? 72 : 92) + 48 : 48,
                  padding: 24,
                  margin: -24,
                  opacity: conversationActive ? 1 : 0,
                  transitionTimingFunction: "cubic-bezier(0.34, 1.45, 0.64, 1)",
                }}
              >
                <button
                  type="button"
                  aria-label="停止本轮对话"
                  disabled={!conversationActive || stopConversation.isPending}
                  onClick={() => stopConversation.mutate()}
                  className={`${conversationActive ? "stop-pop" : "stop-shrink"} pointer-events-auto flex w-[72px] items-center justify-center gap-1 whitespace-nowrap rounded-full px-2 py-2 text-sm font-bold text-white transition-transform duration-150 active:scale-95 disabled:opacity-60 sm:w-[92px] sm:gap-1.5 sm:px-4 sm:py-2.5 sm:text-base`}
                  style={{
                    background:
                      "linear-gradient(120deg,#f43f5e,#e11d48 55%,#f97316)",
                    boxShadow:
                      "0 8px 24px rgba(225,29,72,0.5), inset 0 1px 0 rgba(255,255,255,0.4)",
                  }}
                >
                  <span
                    aria-hidden
                    className="inline-block h-2 w-2 shrink-0 rounded-[2px] bg-white sm:h-2.5 sm:w-2.5"
                    style={{ boxShadow: "0 0 8px rgba(255,255,255,0.8)" }}
                  />
                  {stopConversation.isPending ? "停止中" : "停止"}
                </button>
              </div>
            )}
            <button
              type="submit"
              disabled={send.isPending}
              className="flex shrink-0 items-center gap-1 rounded-full px-3 py-2 text-sm font-bold text-white transition-transform duration-150 active:scale-95 disabled:opacity-50 sm:gap-1.5 sm:px-6 sm:py-2.5 sm:text-base"
              style={{
                background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
                boxShadow: "0 8px 24px rgba(99,102,241,0.5), inset 0 1px 0 rgba(255,255,255,0.4)",
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4 12 20 4l-4.5 16-3.8-6.2L4 12Z M11.7 13.8 20 4"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {send.isPending ? "发送中" : "发送"}
            </button>
          </div>
        </form>
      </section>

      {/* 对话框消息菜单：只有复制、引用、删除、多选四个 */}
      {msgMenu &&
        createPortal(
          <div
            className="fixed inset-0 z-[70]"
            role="presentation"
            onClick={() => setMsgMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMsgMenu(null);
            }}
          >
            <div
              role="menu"
              aria-label="消息操作"
              className="msg-menu-in absolute w-[176px] rounded-3xl p-1.5"
              style={{
                left: Math.max(
                  8,
                  Math.min(msgMenu.x, window.innerWidth - 184),
                ),
                top: Math.max(
                  8,
                  Math.min(msgMenu.y, window.innerHeight - 216),
                ),
                background:
                  "linear-gradient(160deg, rgba(34,46,86,0.97), rgba(14,20,46,0.98))",
                border: "1px solid rgba(151,168,255,0.34)",
                boxShadow:
                  "0 24px 54px rgba(0,0,0,0.58), inset 0 1px 0 rgba(255,255,255,0.12)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {(
                [
                  {
                    label: "复制",
                    danger: false,
                    run: () => void copyMessage(msgMenu.msg),
                  },
                  {
                    label: "引用",
                    danger: false,
                    run: () => quoteMessage(msgMenu.msg, msgMenu.author),
                  },
                  {
                    label: "删除",
                    danger: true,
                    run: () => setConfirmDeleteMsgIds([msgMenu.msg.id]),
                  },
                  {
                    label: "多选",
                    danger: false,
                    run: () => {
                      setMsgMultiMode(true);
                      setSelectedMsgIds(new Set([msgMenu.msg.id]));
                    },
                  },
                ] as const
              ).map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  aria-label={`${item.label}这条消息`}
                  onClick={() => {
                    setMsgMenu(null);
                    item.run();
                  }}
                  className="msg-menu-btn flex w-full items-center rounded-2xl px-3.5 py-2.5 text-left text-[15px] font-semibold transition-colors hover:bg-white/5 active:bg-white/10"
                  style={item.danger ? { color: "#fda4af" } : undefined}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
      {/* 删除确认：只一句「确认删除？」+ 取消/确认，确认彩色 */}
      {confirmDeleteMsgIds &&
        createPortal(
          <div
            className="fade-in fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-3 pb-safe-offset-3 sm:items-center"
            role="dialog"
            aria-modal="true"
            aria-label="确认删除"
            onClick={() => setConfirmDeleteMsgIds(null)}
          >
            <div
              className="modal-in w-full max-w-xs rounded-[26px] p-5 text-center"
              style={overlayPanel}
              onClick={(e) => e.stopPropagation()}
            >
              <p className="text-base font-extrabold">确认删除？</p>
              <div className="mt-5 flex gap-2">
                <button
                  type="button"
                  aria-label="取消删除"
                  disabled={deleteMessages.isPending}
                  onClick={() => setConfirmDeleteMsgIds(null)}
                  className="msg-menu-btn flex-1 rounded-full py-3 font-bold text-[var(--dim)] transition-transform active:scale-[0.98] disabled:opacity-50"
                  style={{
                    background: "rgba(10,16,38,0.55)",
                    border: "1px solid rgba(140,160,220,0.25)",
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  aria-label="确认删除消息"
                  disabled={deleteMessages.isPending}
                  onClick={() => deleteMessages.mutate(confirmDeleteMsgIds)}
                  className="msg-menu-btn flex-1 rounded-full py-3 font-extrabold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
                  style={{
                    background:
                      "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                    boxShadow: "0 8px 24px rgba(225,29,72,0.45)",
                  }}
                >
                  {deleteMessages.isPending ? "删除中…" : "确认"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* ---------- 浮层 ---------- */}
      {toneMember && (
        <ToneEditor
          key={toneMember.id}
          member={toneMember}
          onClose={() => setToneId(null)}
          onSaved={(next) => {
            applyState(next);
            setToneId(null);
            setNotice(`已保存 ${toneMember.displayName} 的语气`);
          }}
        />
      )}
      {editingMember && editing && (
        <EditMember
          key={`${editingMember.id}-${editing.mode}`}
          member={editingMember}
          mode={editing.mode}
          onClose={() => setEditing(null)}
          onOptimisticAvatar={(id, url) =>
            setOptimisticAvatars((cur) => ({ ...cur, [id]: url }))
          }
          onOptimisticDone={(id) =>
            setOptimisticAvatars((cur) => {
              const next = { ...cur };
              delete next[id];
              return next;
            })
          }
          onSaved={(next) => {
            applyState(next);
            setOptimisticAvatars({});
            setEditing(null);
            setNotice("成员设置已保存");
          }}
        />
      )}
      {draftSeat && (
        <EditMember
          key="draft-seat"
          member={draftSeat}
          isNew
          existingIds={data.members.map((m) => m.id)}
          onClose={() => setDraftSeat(null)}
          onSaved={(next) => {
            applyState(next);
            setDraftSeat(null);
            setNotice("新席位已增加");
          }}
        />
      )}
      {panel === "groups" && (
        <GroupsPanel
          members={displayMembers}
          onClose={() => setPanel(null)}
          onCreated={(next) =>
            applyGroupState(next, `已创建并切换到「${next.settings.groupTitle}」`)
          }
        />
      )}
      {panel === "groupSwitch" && (
        <GroupSwitchPanel
          onClose={() => setPanel(null)}
          onSwitched={(next) =>
            applyGroupState(next, `已切换到「${next.settings.groupTitle}」`)
          }
        />
      )}
      {panel === "members" && (
        <MembersPanel
          members={displayMembers}
          priorityQueue={data.settings.priorityQueue}
          deleteLabel={deleteLabel}
          onClose={() => setPanel(null)}
          onEdit={(id) => {
            setPanel(null);
            setEditing({ id, mode: "full" });
          }}
          onAdd={() => {
            setPanel(null);
            openAddSeat();
          }}
          onState={(next, notice) => {
            applyState(next);
            if (notice) setNotice(notice);
          }}
        />
      )}
      {panel === "records" && (
        <RecordsPanel
          messages={data.messages}
          totalMessages={data.stats.totalMessages}
          memberById={memberById}
          onClose={() => setPanel(null)}
          onJump={jumpToMessage}
        />
      )}
      {panel === "topRecords" && (
        <TopRecordsPanel
          memberById={memberById}
          onClose={() => setPanel(null)}
          onJump={jumpToMessage}
        />
      )}
      {panel === "settings" && (
        <GeneralSettingsPanel
          data={data}
          groupTitle={groupTitle}
          groupAvatarUrl={groupAvatarUrl}
          deleteLabel={deleteLabel}
          onClose={() => setPanel(null)}
          onMethod={(method) => setMethodEditor(method)}
          onSaved={(next) => applyState(next)}
          onOptimisticGroupAvatar={setOptimisticGroupAvatar}
        />
      )}
      {panel === "groupSettings" && (
        <SettingsPanel
          data={data}
          onClose={() => setPanel(null)}
          onSelectMethod={(method) => selectMethod.mutate(method)}
          onClear={(authorIds, label) =>
            clearMessages.mutate({ authorIds, label })
          }
          clearPending={clearMessages.isPending}
        />
      )}
      {methodEditor && (
        <DiscussionMethodEditor
          key={methodEditor}
          method={methodEditor}
          config={data.settings.discussionConfigs[methodEditor]}
          members={displayMembers}
          activateOnSave={false}
          onClose={() => setMethodEditor(null)}
          onSaved={(next) => {
            applyState(next);
            setMethodEditor(null);
            setNotice(`已保存${methodEditor}规则`);
          }}
        />
      )}
    </div>
  );
}

/* ---------- 浮层组件 ---------- */

const overlayPanel: CSSProperties = {
  background: "linear-gradient(160deg, rgba(34,46,86,0.96), rgba(13,19,44,0.97))",
  border: "1px solid var(--border)",
  boxShadow: "0 30px 64px rgba(0,0,0,0.58), inset 0 1px 0 rgba(255,255,255,0.1)",
};

const fieldStyle: CSSProperties = {
  background: "rgba(8,13,34,0.65)",
  border: "1px solid rgba(150,168,255,0.28)",
};

/* 文件信息卡：记录与聊天框共用同一张（名称/大小/后缀/发送者/
   时间/类型/所在消息）。记录里保留关闭 X + 下载/定位/删除，
   点空白关闭；聊天框里底部下载+关闭并排（无 X、不传定位/
   删除），点空白不关、只能点关闭（Esc 保留）。下载不传就
   不显示（刚发送还没落库的乐观文件），关闭照常显示。
   点开不打开文件本身。三个开关必填、每处明写，不设默认值：
   电脑/手机同一套渲染，任何一处都不能靠默认分支把 X 带回来。 */
type FileInfoData = {
  name: string;
  size: number;
  mimeType: string;
  authorName: string;
  createdAt: string;
  messageText?: string;
  status: "pending" | "done" | "failed";
  error: string;
};

function FileInfoDialog({
  info,
  downloading,
  error,
  onDownload,
  onJump,
  onDelete,
  onClose,
  showCloseButton,
  closeOnBackdrop,
  showBottomClose,
}: {
  info: FileInfoData;
  downloading: boolean;
  error?: string;
  onDownload?: () => void;
  onJump?: () => void;
  onDelete?: () => void;
  onClose: () => void;
  showCloseButton: boolean;
  closeOnBackdrop: boolean;
  showBottomClose: boolean;
}) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div
      className="fade-in fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-3 pb-safe-offset-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={`文件信息 ${info.name}`}
      onClick={closeOnBackdrop ? onClose : undefined}
    >
      <div
        className="modal-in w-full max-w-md rounded-[26px] p-5"
        style={overlayPanel}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-3xl"
            style={{
              background: "linear-gradient(150deg, rgba(99,102,241,0.4), rgba(14,22,50,0.85))",
              border: "1px solid rgba(150,168,255,0.4)",
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M7 3h7l4 4v14H7z" stroke="#a5b4fc" strokeWidth="1.8" strokeLinejoin="round" />
              <path d="M14 3v4h4" stroke="#a5b4fc" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
            <span className="mt-0.5 max-w-full truncate px-1 text-[9px] font-extrabold text-[#c7d2fe]">
              {fileExtension(info.name)}
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="break-all text-base font-extrabold leading-snug">
              {info.name}
            </h3>
            <p className="mt-1 text-xs text-[var(--dim)]">文件信息</p>
          </div>
          {showCloseButton && (
          <button
            type="button"
            aria-label="关闭文件信息"
            onClick={onClose}
            className="viewer-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90"
            style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.2)" }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
          )}
        </div>
        <dl className="mt-4 flex flex-col gap-2.5 text-sm">
          {[
            ["大小", formatBytes(info.size)],
            ["后缀", fileExtension(info.name)],
            ["发送者", info.authorName],
            ["时间", formatRecordDateTime(info.createdAt)],
            ["类型", info.mimeType || "未知"],
          ].map(([label, value]) => (
            <div key={label} className="flex items-baseline gap-3">
              <dt className="w-14 shrink-0 font-semibold text-[var(--dim)]">{label}</dt>
              <dd className="min-w-0 flex-1 break-all font-semibold">{value}</dd>
            </div>
          ))}
          {info.messageText?.trim() && (
            <div className="flex items-baseline gap-3">
              <dt className="w-14 shrink-0 font-semibold text-[var(--dim)]">所在消息</dt>
              <dd className="min-w-0 flex-1 break-words text-[var(--dim)]">
                {info.messageText}
              </dd>
            </div>
          )}
          {info.status === "failed" && (
            <p className="text-xs text-[#fda4af]">
              文字提取失败{info.error ? `：${info.error}` : ""}，文件本身照常能下载
            </p>
          )}
          {error && <p className="text-xs text-[#fda4af]">{error}</p>}
        </dl>
        {(onDownload || onJump || onDelete || showBottomClose) && (
          <div className="mt-5 flex gap-2">
            {onDownload && (
              <button
                type="button"
                disabled={downloading}
                onClick={onDownload}
                aria-label={`下载文件 ${info.name} 到本地`}
                className="viewer-btn flex-1 rounded-full py-3 font-bold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
                style={{ background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)" }}
              >
                {downloading ? "下载中…" : "下载"}
              </button>
            )}
            {showBottomClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭文件信息"
                className="viewer-btn flex-1 rounded-full py-3 font-bold transition-transform active:scale-[0.98]"
                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
              >
                关闭
              </button>
            )}
            {onJump && (
              <button
                type="button"
                onClick={onJump}
                aria-label="定位到这个文件所在的聊天"
                className="viewer-btn flex-1 rounded-full py-3 font-bold transition-transform active:scale-[0.98]"
                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
              >
                定位到聊天
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={onDelete}
                aria-label={`删除文件 ${info.name}`}
                className="viewer-btn flex-1 rounded-full py-3 font-bold text-[#fda4af] transition-transform active:scale-[0.98]"
                style={{ background: "rgba(120,30,55,0.45)", border: "1px solid rgba(253,164,175,0.4)" }}
              >
                删除
              </button>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* 静默打开：任何面板/弹窗打开时不自动聚焦输入框（不弹键盘、
   不出现光标），用户点击输入框或用键盘 Tab 进去才聚焦编辑。
   客户端/WebView 有时会在弹窗出现时自动把焦点落到第一个
   输入框，这里统一拦截：打开后未经点击/按键就落到输入框的
   焦点立即失焦；用户第一次点击或按键后守卫自动解除，
   正常聚焦与聚焦光圈不受影响。 */
function useSilentOpen<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let interacted = false;
    // 只认用户亲自点输入框（或它的标签）、或按 Tab 键进入；
    // 点模式卡片、展开按钮等非输入元素不解除守卫，二级页面
    // 打开后仍保持静默，直到用户点击输入框才聚焦。
    const markPointer = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && root.contains(t) && t.closest("input, textarea, select, label")) {
        interacted = true;
      }
    };
    const markKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Tab") interacted = true;
    };
    const onFocusIn = (e: FocusEvent) => {
      if (interacted) return;
      const t = e.target as HTMLElement | null;
      if (t && root.contains(t) && t.matches("input, textarea, select")) {
        t.blur();
      }
    };
    document.addEventListener("pointerdown", markPointer, true);
    document.addEventListener("keydown", markKey, true);
    document.addEventListener("focusin", onFocusIn, true);
    const active = document.activeElement as HTMLElement | null;
    if (
      active &&
      root.contains(active) &&
      active.matches("input, textarea, select")
    ) {
      active.blur();
    }
    return () => {
      document.removeEventListener("pointerdown", markPointer, true);
      document.removeEventListener("keydown", markKey, true);
      document.removeEventListener("focusin", onFocusIn, true);
    };
  }, []);
  return ref;
}

function ModalShell({
  label,
  onClose,
  children,
  wide = false,
  closeOnBackdrop = true,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  // false 时点遮罩/空白不关闭，只能走面板自己的返回/保存按钮
  // （三种讨论模式设置防误点作废，手机电脑都一样）。
  closeOnBackdrop?: boolean;
}) {
  const silentRef = useSilentOpen<HTMLDivElement>();
  return (
    <div
      ref={silentRef}
      className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={closeOnBackdrop ? onClose : undefined}
    >
      <div
        className={`modal-in max-h-[92dvh] w-full overflow-y-auto rounded-t-[26px] p-5 pb-safe-offset-4 text-[var(--text)] sm:rounded-[26px] ${
          wide ? "max-w-lg" : "max-w-md"
        }`}
        style={overlayPanel}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

function PanelHeader({
  title,
  subtitle,
  onClose,
  action,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  // 标题行右上、关闭按钮左边的额外按钮（成员面板的批量移除）。
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-extrabold">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-[var(--dim)]">{subtitle}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {action}
        <button
        type="button"
        aria-label={`关闭${title}`}
        onClick={onClose}
        className="viewer-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90"
        style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.2)" }}
      >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}

function ToneEditor({
  member,
  onClose,
  onSaved,
}: {
  member: Member;
  onClose: () => void;
  onSaved: (state: State) => void;
}) {
  const [tone, setTone] = useState(member.tone);
  const [instruction, setInstruction] = useState(member.toneInstruction);
  const [error, setError] = useState("");
  const g = gradientOf(member);
  const save = useMutation({
    mutationFn: () => api.updateTone({ id: member.id, tone: tone.trim(), toneInstruction: instruction.trim() }),
    onSuccess: onSaved,
    onError: (e) => setError(e instanceof Error ? e.message : "保存失败，再试一次"),
  });
  const reset = () => {
    const fallback = DEFAULT_TONES[member.id] ?? { tone: "平和", instruction: "" };
    setTone(fallback.tone);
    setInstruction(fallback.instruction);
    setError("");
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!tone.trim()) {
      setError("语气不能为空");
      return;
    }
    save.mutate();
  };
  const silentRef = useSilentOpen<HTMLDivElement>();
  return (
    <div
      ref={silentRef}
      className="fade-in fixed inset-0 z-50 bg-black/35 sm:bg-transparent"
      role="dialog"
      aria-modal="true"
      aria-label={`自定义${member.displayName}的语气`}
      onClick={onClose}
    >
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="modal-in absolute inset-x-3 bottom-3 rounded-[24px] p-4 pb-safe-offset-3 text-[var(--text)] sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[348px] sm:p-5"
        style={overlayPanel}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 font-extrabold">
            <span aria-hidden style={{ color: g.from }}>✦</span>
            自定义语气
            <span className="text-sm font-semibold text-[var(--dim)]">{member.displayName}</span>
          </h2>
          <span
            className="rounded-full px-2.5 py-0.5 text-xs font-semibold"
            style={{ background: `linear-gradient(120deg, ${g.from}40, ${g.to}30)`, border: `1px solid ${g.from}66` }}
          >
            编辑中
          </span>
        </div>

        <label htmlFor="tone-name" className="mt-4 block text-sm font-semibold text-[var(--dim)]">
          语气
        </label>
        <input
          {...FIELDS.updateTone.tone}
          id="tone-name"
          aria-label="语气"
          value={tone}
          onChange={(e) => setTone(e.target.value)}
          placeholder="例如：温柔"
          className="mt-1.5 w-full rounded-2xl px-4 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
          style={fieldStyle}
        />

        <label htmlFor="tone-instruction" className="mt-4 block text-sm font-semibold text-[var(--dim)]">
          指令
        </label>
        <textarea
          {...FIELDS.updateTone.toneInstruction}
          id="tone-instruction"
          aria-label="指令"
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="例如：说话温和，但观点要明确"
          rows={3}
          className="mt-1.5 w-full resize-none rounded-2xl px-4 py-2.5 leading-relaxed outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
          style={fieldStyle}
        />

        {error && (
          <p role="alert" className="mt-2.5 text-sm text-[#fda4af]">
            {error}
          </p>
        )}

        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={reset}
            className="flex-1 rounded-full py-2.5 font-semibold text-[var(--dim)] transition-transform active:scale-95"
            style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
          >
            重置
          </button>
          <button
            type="submit"
            disabled={save.isPending}
            className="flex-[1.4] rounded-full py-2.5 font-bold text-white transition-transform active:scale-95 disabled:opacity-50"
            style={{
              background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
              boxShadow: "0 8px 24px rgba(99,102,241,0.5), inset 0 1px 0 rgba(255,255,255,0.4)",
            }}
          >
            {save.isPending ? "保存中" : "保存语气"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------- 讨论方法设计框 ----------
   点任意一种方法打开，与语气框同风格玻璃框、弹性弹出。
   每种方法各自保存设置。只从顶部总设置打开，按钮只「保存」、
   只存规则不启用（总设置不能选模式，选启用在 +号群聊设置
   点胶囊），总设置垫在下面，返回/保存都退回总设置且不关闭
   它。退出只能点左上
   「‹ 返回设置」或保存：点空白/遮罩/Esc 都不关闭，防设置
   一半误点作废。设置真生效于编排：参与成员、
   轮数、顺序、态度、回复长度（方舟 API 成员指令 + max_tokens
   上限约 800/1500/3000 覆盖思考 token，黄豆按指令软控制）、
   上下文、混乱上限都写进入队快照。 */
function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-wrap gap-1.5"
    >
      {options.map((option) => {
        const active = option === value;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${label}：${option}`}
            onClick={() => onChange(option)}
            className="rounded-full px-3.5 py-2 text-sm font-semibold transition-transform active:scale-95"
            style={
              active
                ? {
                    background:
                      "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
                    color: "#fff",
                    boxShadow:
                      "0 6px 18px rgba(99,102,241,0.45), inset 0 1px 0 rgba(255,255,255,0.4)",
                  }
                : {
                    background: "rgba(10,16,38,0.55)",
                    border: "1px solid rgba(140,160,220,0.25)",
                    color: "var(--dim)",
                  }
            }
          >
            {option}
          </button>
        );
      })}
    </div>
  );
}

function DiscussionMethodEditor({
  method,
  config,
  members,
  activateOnSave,
  onClose,
  onSaved,
}: {
  method: DiscussionMethod;
  config: DiscussionConfig;
  members: Member[];
  // false=只保存规则（顶部总设置，不能在这里选择启用哪种
  // 模式；选启用在 +号群聊设置）。
  activateOnSave: boolean;
  onClose: () => void;
  onSaved: (state: State) => void;
}) {
  // 参与成员：所有已增加席位都可勾（在线/待命/离线），不列群主。
  // 胶囊直接读当前成员数据，名称/头像/状态小点与外面席位实时同步，
  // 不写状态文字；保存只存成员 id。默认勾选真接入者。
  const seats = members.filter((m) => m.id !== "owner");
  const connected = seats.filter((m) =>
    CONNECTED_MEMBER_IDS.includes(m.id),
  );
  const [participants, setParticipants] = useState<string[]>(
    config.participants.filter((id) => seats.some((m) => m.id === id)),
  );
  const [roundsText, setRoundsText] = useState(String(config.rounds));
  const [replyLength, setReplyLength] =
    useState<DiscussionConfig["replyLength"]>(config.replyLength);
  const [contextMode, setContextMode] = useState<string>(
    config.contextLimit === null
      ? "不设上限"
      : [10, 30, 50].includes(config.contextLimit)
        ? String(config.contextLimit)
        : "自定义",
  );
  const [contextCustomText, setContextCustomText] = useState(
    config.contextLimit !== null &&
      ![10, 30, 50].includes(config.contextLimit)
      ? String(config.contextLimit)
      : "",
  );
  const [order, setOrder] = useState<DiscussionConfig["order"]>(config.order);
  const [attitude, setAttitude] =
    useState<DiscussionConfig["attitude"]>(config.attitude);
  const [reDiscuss, setReDiscuss] = useState(config.reDiscuss);
  const [reDiscussRoundsText, setReDiscussRoundsText] = useState(
    String(config.reDiscussRounds ?? 1),
  );
  const [displayOrder, setDisplayOrder] =
    useState<DiscussionConfig["displayOrder"]>(config.displayOrder);
  const [perPersonMode, setPerPersonMode] = useState<string>(
    [1, 3, 5].includes(config.perPersonMax)
      ? String(config.perPersonMax)
      : "自定义",
  );
  const [perPersonCustomText, setPerPersonCustomText] = useState(
    [1, 3, 5].includes(config.perPersonMax)
      ? ""
      : String(config.perPersonMax),
  );
  const [totalMaxMode, setTotalMaxMode] = useState<string>(
    config.totalMax === null ? "最高档" : String(config.totalMax),
  );
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: (next: DiscussionConfig) =>
      api.saveDiscussionConfig({
        discussionMethod: method,
        activate: activateOnSave,
        config: next,
      }),
    onSuccess: onSaved,
    onError: (e) =>
      setError(e instanceof Error ? e.message : "保存失败，再试一次"),
  });

  const reset = () => {
    setParticipants(connected.map((m) => m.id));
    setRoundsText("1");
    setReplyLength("正常");
    setContextMode("30");
    setContextCustomText("");
    setOrder("席位顺序");
    setAttitude("可以反驳");
    setReDiscuss(false);
    setReDiscussRoundsText("1");
    setDisplayOrder("按席位");
    setPerPersonMode("3");
    setPerPersonCustomText("");
    setTotalMaxMode("10");
    setError("");
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (participants.length === 0) {
      setError("至少勾选一位参与成员");
      return;
    }
    if (
      method === "逐句讨论" &&
      (!/^\d+$/.test(roundsText.trim()) || Number(roundsText) < 1)
    ) {
      setError("回答轮数必须填写整数，至少 1 轮");
      return;
    }
    if (
      method === "轮流讨论" &&
      reDiscuss &&
      (!/^\d+$/.test(reDiscussRoundsText.trim()) ||
        Number(reDiscussRoundsText) < 1)
    ) {
      setError("再议轮次必须填写整数，至少 1 轮");
      return;
    }
    let perPersonMax = 3;
    if (method === "混乱讨论") {
      if (perPersonMode === "自定义") {
        if (
          !/^\d+$/.test(perPersonCustomText.trim()) ||
          Number(perPersonCustomText) < 1
        ) {
          setError("每人最多发言必须填写整数，至少 1 次");
          return;
        }
        perPersonMax = Number(perPersonCustomText);
      } else {
        perPersonMax = Number(perPersonMode);
      }
    }
    let contextLimit: number | null;
    if (contextMode === "不设上限") {
      contextLimit = null;
    } else if (contextMode === "自定义") {
      if (
        !/^\d+$/.test(contextCustomText.trim()) ||
        Number(contextCustomText) < 1
      ) {
        setError("上下文条数必须填写整数，至少 1 条");
        return;
      }
      contextLimit = Number(contextCustomText);
    } else {
      contextLimit = Number(contextMode);
    }
    setError("");
    save.mutate({
      participants,
      rounds: /^\d+$/.test(roundsText.trim()) ? Number(roundsText) : 1,
      replyLength,
      contextLimit,
      order,
      attitude,
      reDiscuss,
      reDiscussRounds: /^\d+$/.test(reDiscussRoundsText.trim())
        ? Number(reDiscussRoundsText)
        : 1,
      displayOrder,
      perPersonMax,
      totalMax: totalMaxMode === "最高档" ? null : Number(totalMaxMode),
    });
  };

  const toggleParticipant = (id: string) =>
    setParticipants((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );

  const sectionLabel = "mt-5 block text-sm font-bold";
  const hint = "mt-1 text-[13px] leading-relaxed text-[var(--dim)]";

  return (
    <ModalShell label={`设计${method}`} onClose={onClose} wide closeOnBackdrop={false}>
      <form
        onSubmit={submit}
        aria-label={`设计${method}`}
        className="discussion-method-editor"
      >
        {/* 左上「‹ 返回设置」胶囊（设计图样式），不再用右上角 X */}
        <div className="mb-4">
          <button
            type="button"
            aria-label="返回设置"
            onClick={onClose}
            className="settings-slide inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-sm font-semibold text-[#c7d2fe] hover:-translate-x-0.5 hover:brightness-125 active:scale-95"
            style={{
              background: "rgba(124,108,255,0.16)",
              border: "1px solid rgba(150,140,255,0.45)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.12)",
            }}
          >
            <span aria-hidden className="text-base leading-none">
              ‹
            </span>
            返回设置
          </button>
          <h2 className="mt-3 text-lg font-extrabold">{method}</h2>
          <p className="mt-0.5 text-sm text-[var(--dim)]">
            {DISCUSSION_METHODS.find((m) => m.name === method)?.description}
          </p>
        </div>

        <p className={sectionLabel} style={{ marginTop: 0 }}>
          参与成员
        </p>
        <p className={hint}>所有席位都可勾选，勾选谁谁参加讨论。</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {seats.map((member) => {
            const active = participants.includes(member.id);
            const g = gradientOf(member);
            return (
              <button
                key={member.id}
                type="button"
                aria-pressed={active}
                aria-label={`${active ? "取消勾选" : "勾选"}参与成员 ${member.displayName}`}
                onClick={() => toggleParticipant(member.id)}
                className="flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5 font-semibold transition-transform active:scale-95"
                style={
                  active
                    ? {
                        background: `linear-gradient(120deg, ${g.from}45, ${g.to}35)`,
                        border: `1px solid ${g.from}99`,
                        boxShadow: `0 0 16px ${g.glow.replace(/[\d.]+\)$/, "0.25)")}`,
                      }
                    : {
                        background: "rgba(10,16,38,0.55)",
                        border: "1px solid rgba(140,160,220,0.25)",
                        color: "var(--dim)",
                      }
                }
              >
                <Avatar member={member} size={30} ring={false} />
                {member.displayName}
                <span
                  aria-hidden
                  className="flex h-5 w-5 items-center justify-center rounded-full text-[11px]"
                  style={
                    active
                      ? {
                          background: `linear-gradient(135deg, ${g.from}, ${g.to})`,
                          color: "#fff",
                        }
                      : { border: "1.5px solid rgba(160,175,220,0.5)", color: "transparent" }
                  }
                >
                  ✓
                </span>
              </button>
            );
          })}
        </div>

        {/* 回答轮数与回复长度上下排（三种模式同一纵向节奏，不再左右挤） */}
        <div className="mt-5 grid grid-cols-1 gap-5">
          {method === "逐句讨论" && (
          <div>
            <label htmlFor="method-rounds" className="block text-sm font-bold">
              回答轮数
            </label>
            <p className={hint}>自填整数，不设上限。1 轮就是每人说一次停下等你。</p>
            <div className="mt-2 flex items-center gap-2">
              <input
                id="method-rounds"
                aria-label="回答轮数"
                inputMode="numeric"
                value={roundsText}
                onChange={(e) => setRoundsText(e.target.value)}
                className="w-24 rounded-2xl px-4 py-2.5 text-center outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
                style={fieldStyle}
              />
              <span className="text-sm text-[var(--dim)]">轮</span>
            </div>
          </div>
          )}
          <div>
            <p className="text-sm font-bold">回复长度</p>
            <p className={hint}>
              简短 1到3句话、正常、详细展开说清理由；方舟成员按档卡输出上限，黄豆按指令控制。
            </p>
            <div className="mt-2">
              <Segmented
                label="回复长度"
                options={["简短", "正常", "详细"] as const}
                value={replyLength}
                onChange={setReplyLength}
              />
            </div>
          </div>
        </div>

        <p className={sectionLabel}>上下文</p>
        <p className={hint}>
          回答时参考最近多少条群聊。不设上限会读全部记录，token 消耗特别大，慎选。
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Segmented
            label="上下文条数"
            options={["10", "30", "50", "不设上限", "自定义"] as const}
            value={contextMode}
            onChange={setContextMode}
          />
          {contextMode === "自定义" && (
            <span className="flex items-center gap-1.5">
              <input
                aria-label="自定义上下文条数"
                inputMode="numeric"
                value={contextCustomText}
                onChange={(e) => setContextCustomText(e.target.value)}
                placeholder="整数"
                className="w-24 rounded-2xl px-3 py-2 text-center outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
                style={fieldStyle}
              />
              <span className="text-sm text-[var(--dim)]">条</span>
            </span>
          )}
        </div>
        {contextMode === "不设上限" && (
          <p role="status" className="mt-2 text-[13px] font-semibold text-[#fbbf24]">
            不设上限档：每次回答都带全部群聊记录，消耗会明显变大。
          </p>
        )}

        {method === "逐句讨论" && (
          <>
            <p className={sectionLabel}>发言顺序</p>
            <p className={hint}>后面的人能看到前面刚说的话，插队队列仍排在最前。</p>
            <div className="mt-2">
              <Segmented
                label="发言顺序"
                options={["席位顺序", "随机"] as const}
                value={order}
                onChange={setOrder}
              />
            </div>
            <p className={sectionLabel}>态度</p>
            <div className="mt-2">
              <Segmented
                label="态度"
                options={["以补充为主", "可以反驳", "必须挑毛病"] as const}
                value={attitude}
                onChange={setAttitude}
              />
            </div>
          </>
        )}

        {method === "轮流讨论" && (
          <>
            <p className={sectionLabel}>公开后再议</p>
            <p className={hint}>
              所有参与者基于同一条消息盲答、互不可见，答完按展示顺序放出来。打开后，盲答公开了大家看完彼此再议。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Segmented
                label="公开后再议"
                options={["关", "开"] as const}
                value={reDiscuss ? "开" : "关"}
                onChange={(v) => setReDiscuss(v === "开")}
              />
              {reDiscuss && (
                <span className="flex items-center gap-1.5">
                  <span className="text-sm text-[var(--dim)]">再议</span>
                  <input
                    aria-label="再议轮次"
                    inputMode="numeric"
                    value={reDiscussRoundsText}
                    onChange={(e) => setReDiscussRoundsText(e.target.value)}
                    className="w-20 rounded-2xl px-3 py-2 text-center outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
                    style={fieldStyle}
                  />
                  <span className="text-sm text-[var(--dim)]">轮</span>
                </span>
              )}
            </div>
            <p className={sectionLabel}>展示顺序</p>
            <p className={hint}>
              按席位就是按席位顺序依次出现；按完成先后是同轮一起答，谁先答完谁先显示。
            </p>
            <div className="mt-2">
              <Segmented
                label="展示顺序"
                options={["按席位", "按完成先后"] as const}
                value={displayOrder}
                onChange={setDisplayOrder}
              />
            </div>
          </>
        )}

        {method === "混乱讨论" && (
          <>
            <p className={sectionLabel}>每人最多发言</p>
            <p className={hint}>
              不排顺序，谁先准备好谁先说；不许同一个人连说两条；对话中你插话只作背景，不重置每人最多与全场上限。
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Segmented
                label="每人最多发言次数"
                options={["1", "3", "5", "自定义"] as const}
                value={perPersonMode}
                onChange={setPerPersonMode}
              />
              {perPersonMode === "自定义" && (
                <span className="flex items-center gap-1.5">
                  <input
                    aria-label="自定义每人最多发言次数"
                    inputMode="numeric"
                    value={perPersonCustomText}
                    onChange={(e) => setPerPersonCustomText(e.target.value)}
                    placeholder="整数"
                    className="w-24 rounded-2xl px-3 py-2 text-center outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
                    style={fieldStyle}
                  />
                  <span className="text-sm text-[var(--dim)]">次</span>
                </span>
              )}
            </div>
            <p className={sectionLabel}>全场上限</p>
            <p className={hint}>
              这一轮总共最多说多少条，到顶停下等你。最高档 = 所选参与席位数 × 每人最多发言
              {(() => {
                const per =
                  perPersonMode === "自定义"
                    ? /^\d+$/.test(perPersonCustomText.trim())
                      ? Number(perPersonCustomText)
                      : null
                    : Number(perPersonMode);
                return per !== null && per >= 1
                  ? `，当前 ${participants.length} × ${per} = ${participants.length * per} 条`
                  : "";
              })()}
              。
            </p>
            <div className="mt-2">
              <Segmented
                label="全场上限条数"
                options={["5", "10", "20", "最高档"] as const}
                value={totalMaxMode}
                onChange={setTotalMaxMode}
              />
            </div>
          </>
        )}

        <p
          className="mt-5 rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed text-[var(--dim)]"
          style={{
            background: "rgba(10,16,38,0.5)",
            border: "1px solid rgba(140,160,220,0.16)",
          }}
        >
          @ 点名和点头像插队优先级最高，固定压过讨论方法：@ 只点名者答；插队只改顺序、全员都答。
        </p>

        {error && (
          <p role="alert" className="mt-3 text-sm text-[#fda4af]">
            {error}
          </p>
        )}

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={reset}
            className="flex-1 rounded-full py-3 font-semibold text-[var(--dim)] transition-transform active:scale-95"
            style={{
              background: "rgba(10,16,38,0.55)",
              border: "1px solid rgba(140,160,220,0.25)",
            }}
          >
            重置
          </button>
          <button
            type="submit"
            disabled={save.isPending}
            className="flex-[1.6] rounded-full py-3 font-bold text-white transition-transform active:scale-95 disabled:opacity-50"
            style={{
              background:
                "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
              boxShadow:
                "0 8px 24px rgba(99,102,241,0.5), inset 0 1px 0 rgba(255,255,255,0.4)",
            }}
          >
            {save.isPending
              ? "保存中"
              : activateOnSave
                ? "保存并启用"
                : "保存"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* 选图客户端压缩（性能第一档）：居中裁方、缩到约 256px、
   WebP/JPEG 约 30-60KB 再上传，手机保存快、电脑同步快。 */
async function compressAvatar(file: File): Promise<{
  dataBase64: string;
  mimeType: string;
  previewUrl: string;
}> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  let width = 0;
  let height = 0;
  let source: CanvasImageSource;
  let objectUrl: string | null = null;
  if (bitmap) {
    width = bitmap.width;
    height = bitmap.height;
    source = bitmap;
  } else {
    objectUrl = URL.createObjectURL(file);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("头像读取失败，再试一次"));
      img.src = objectUrl as string;
    });
    width = img.naturalWidth;
    height = img.naturalHeight;
    source = img;
  }
  try {
    const side = Math.min(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d || side <= 0) throw new Error("头像读取失败，再试一次");
    ctx2d.drawImage(
      source,
      (width - side) / 2,
      (height - side) / 2,
      side,
      side,
      0,
      0,
      256,
      256,
    );
    const blob =
      (await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", 0.82),
      )) ??
      (await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.85),
      ));
    if (!blob) throw new Error("头像压缩失败，再试一次");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      dataBase64: bytesToBase64(bytes),
      mimeType: blob.type || "image/jpeg",
      previewUrl: URL.createObjectURL(blob),
    };
  } finally {
    bitmap?.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function EditMember({
  member,
  isNew = false,
  existingIds,
  mode = "full",
  onClose,
  onSaved,
  onOptimisticAvatar,
  onOptimisticDone,
}: {
  member: Member;
  // basic＝点席位名字打开：头像/名称/角色/状态/渐变色，
  // 不显示语气/指令（保存原样带回）；full＝成员面板「编辑」
  // 的全能版，语气/指令也可改。两种底部都没有移除按钮——
  // 移除走席位右键/长按与成员面板批量移除。
  mode?: "basic" | "full";
  // 草稿模式（新增席位）：member 只是本地默认值，打开弹窗不写库，
  // 取消/关闭/点空白不新增；只有点保存才真正创建，并排到对应
  // 状态区最后一位。编辑已有成员同样暂存头像改动，取消不改动
  // 任何已存数据。existingIds 是保存前已有席位 id，靠它认出
  // 刚创建的席位（不一定在全场末尾，头像暂存上传要用）。
  isNew?: boolean;
  existingIds?: string[];
  onClose: () => void;
  onSaved: (state: State) => void;
  // 点保存乐观立即显示新头像；失败 onOptimisticDone 回滚。
  onOptimisticAvatar?: (id: string, url: string | null) => void;
  onOptimisticDone?: (id: string) => void;
}) {
  const [name, setName] = useState(member.displayName);
  const [role, setRole] = useState(member.role);
  const [status, setStatus] = useState<Status>(member.status);
  const [color, setColor] = useState<string>(
    (GRADIENT_KEYS as readonly string[]).includes(member.avatarColor) ? member.avatarColor : "indigo",
  );
  const [tone, setTone] = useState(member.tone);
  const [instruction, setInstruction] = useState(member.toneInstruction);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const toneEditable = isNew || mode === "full";
  const fileRef = useRef<HTMLInputElement>(null);
  // 头像改动先暂存本地，保存时才上传/移除：取消不改动已存头像，
  // 草稿模式下取消更不会留下任何席位。
  const [pendingAvatar, setPendingAvatar] = useState<{
    dataBase64: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  const [avatarRemoved, setAvatarRemoved] = useState(false);
  const pendingAvatarRef = useRef(pendingAvatar);
  pendingAvatarRef.current = pendingAvatar;
  useEffect(
    () => () => {
      if (pendingAvatarRef.current) URL.revokeObjectURL(pendingAvatarRef.current.previewUrl);
    },
    [],
  );
  // 草稿保存若已创建席位但头像上传失败，记住已创建 id，再点保存只
  // 更新它，不会重复新增一个。
  const createdIdRef = useRef<string | null>(null);

  const save = useMutation({
    mutationFn: async (): Promise<State> => {
      const fields = {
        displayName: name.trim(),
        role: role.trim(),
        status,
        avatarColor: color as (typeof GRADIENT_KEYS)[number],
        // basic 版不显示语气/指令，保存时原样带回不覆盖；
        // full 版与新增草稿可填，保存写新值。
        tone: toneEditable ? tone.trim() : member.tone,
        toneInstruction: toneEditable
          ? instruction.trim()
          : member.toneInstruction,
        // 字段与头像一趟保存，不再保存后第二趟上传。
        ...(pendingAvatar
          ? {
              avatar: {
                dataBase64: pendingAvatar.dataBase64,
                mimeType: pendingAvatar.mimeType,
              },
            }
          : {}),
      };
      if (isNew && !createdIdRef.current) {
        const next = await api.addMember(fields);
        const created =
          next.members.find((m) => !(existingIds ?? []).includes(m.id)) ??
          [...next.members].sort((a, b) => b.sortOrder - a.sortOrder)[0];
        if (created) createdIdRef.current = created.id;
        return next;
      }
      return api.updateMember({
        id: createdIdRef.current ?? member.id,
        ...fields,
        removeAvatar: !pendingAvatar && avatarRemoved && !isNew,
      });
    },
    onSuccess: onSaved,
    onError: (e) => {
      if (!isNew) onOptimisticDone?.(member.id);
      setError(e instanceof Error ? e.message : "保存失败，再试一次");
    },
  });
  // 保存进行中不关闭，避免关掉弹窗后又冒出一个席位让人困惑。
  const guardedClose = () => {
    if (!save.isPending) onClose();
  };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !save.isPending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, save.isPending]);

  const preview: Member = {
    ...member,
    displayName: name || member.displayName,
    role: role.trim() || member.role,
    status,
    avatarColor: color,
    tone: tone || member.tone,
    avatarUrl: pendingAvatar ? pendingAvatar.previewUrl : avatarRemoved ? null : member.avatarUrl,
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
      setError("只支持 JPG、PNG、WebP 或 GIF 头像");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError("头像图片太大了，请换一张小一点的");
      return;
    }
    setUploading(true);
    try {
      const compressed = await compressAvatar(file);
      setPendingAvatar((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return compressed;
      });
      setAvatarRemoved(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "头像读取失败，再试一次");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const restoreDefaultAvatar = () => {
    setPendingAvatar((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    if (member.avatarUrl) setAvatarRemoved(true);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("名称不能为空");
      return;
    }
    if (!role.trim()) {
      setError("角色不能为空");
      return;
    }
    if (toneEditable && !tone.trim()) {
      setError("语气不能为空");
      return;
    }
    // 点保存立即在席位上换新头像（乐观显示），失败回滚。
    if (!isNew && pendingAvatar) {
      onOptimisticAvatar?.(member.id, pendingAvatar.previewUrl);
    } else if (!isNew && avatarRemoved) {
      onOptimisticAvatar?.(member.id, null);
    }
    save.mutate();
  };

  const segmented = <T extends string>(
    label: string,
    value: T,
    options: { value: T; label: string; disabled?: boolean }[],
    onPick: (v: T) => void,
  ) => (
    <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label={label}>
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={option.disabled}
            onClick={() => onPick(option.value)}
            className="rounded-full py-2 text-sm transition-transform active:scale-95 disabled:opacity-40"
            style={{
              background: active
                ? "linear-gradient(120deg,#7c6cff,#38bdf8)"
                : "rgba(8,13,34,0.6)",
              color: active ? "#fff" : "var(--dim)",
              fontWeight: active ? 700 : 500,
              border: "1px solid rgba(150,168,255,0.25)",
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <ModalShell label={isNew ? "增加席位" : `编辑${member.displayName}的席位`} onClose={guardedClose}>
      <form onSubmit={submit}>
        <div className="flex items-center gap-4">
          <Avatar member={preview} size={72} />
          <div className="min-w-0">
            <p className="truncate text-lg font-extrabold">{name.trim() || member.displayName}</p>
            <p className="mt-0.5 truncate text-sm text-[var(--dim)]">
              {name.trim() || member.displayName} · {STATUS_LABEL[status]} · {tone.trim() || member.tone}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                className="rounded-full px-3.5 py-1.5 text-sm font-semibold text-white transition-transform active:scale-95 disabled:opacity-50"
                style={{ background: "linear-gradient(120deg,#8b5cf6,#06b6d4)" }}
              >
                {uploading ? "读取中…" : pendingAvatar ? "换一张头像" : "上传头像"}
              </button>
              {(pendingAvatar || (member.avatarUrl && !avatarRemoved)) && (
                <button
                  type="button"
                  onClick={restoreDefaultAvatar}
                  className="rounded-full px-3.5 py-1.5 text-sm font-semibold text-[var(--dim)] transition-transform active:scale-95"
                  style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
                >
                  恢复默认头像
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              aria-label="选择头像图片"
              className="sr-only"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
          </div>
        </div>

        <label htmlFor="member-name" className="mt-5 block text-sm font-semibold">
          显示名称
        </label>
        <input
          {...FIELDS.updateMember.displayName}
          id="member-name"
          aria-label="显示名称"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="给这个席位起个名字"
          className="mt-1.5 w-full rounded-2xl px-4 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
          style={fieldStyle}
        />

        <label htmlFor="member-role" className="mt-5 block text-sm font-semibold">
          角色
        </label>
        <input
          {...FIELDS.updateMember.role}
          id="member-role"
          aria-label="角色"
          value={role}
          onChange={(e) => setRole(e.target.value)}
          placeholder="例如：群主 / 主持 / 成员，可自由填写"
          className="mt-1.5 w-full rounded-2xl px-4 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
          style={fieldStyle}
        />
        <p className="mt-1.5 text-xs text-[var(--dim)]">只改显示的角色名称，不影响身份与接入。</p>

        <p className="mt-5 text-sm font-semibold">状态</p>
        {segmented<Status>(
          "状态",
          status,
          [
            { value: "online", label: "在线" },
            { value: "standby", label: "待命" },
            { value: "not_connected", label: "离线" },
          ],
          setStatus,
        )}
        <p className="mt-1.5 text-xs text-[var(--dim)]">只有在线席位带边缘流光；离线成员不能插队发言。改状态后席位自动排到新区最后一位。</p>

        <p className="mt-5 text-sm font-semibold">渐变色</p>
        <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="渐变色">
          {GRADIENT_KEYS.map((key) => {
            const g = GRADIENTS[key]!;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={color === key}
                aria-label={`渐变色 ${g.label}`}
                onClick={() => setColor(key)}
                className="h-10 w-10 rounded-full transition-transform active:scale-90"
                style={{
                  background: `linear-gradient(145deg, ${g.from}, ${g.to})`,
                  outline: color === key ? "2px solid #fff" : "2px solid transparent",
                  outlineOffset: 2,
                  transform: color === key ? "scale(1.1)" : undefined,
                  boxShadow: `0 6px 16px ${g.glow}`,
                }}
              />
            );
          })}
        </div>

        {toneEditable && (
        <div className="mt-5 grid grid-cols-[1fr_1.6fr] gap-3">
          <div>
            <label htmlFor="member-tone" className="block text-sm font-semibold">
              语气
            </label>
            <input
              {...FIELDS.updateMember.tone}
              id="member-tone"
              aria-label="语气"
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              className="mt-1.5 w-full rounded-2xl px-3.5 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
              style={fieldStyle}
            />
          </div>
          <div>
            <label htmlFor="member-instruction" className="block text-sm font-semibold">
              指令
            </label>
            <input
              {...FIELDS.updateMember.toneInstruction}
              id="member-instruction"
              aria-label="指令"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="说话温和，但观点要明确"
              className="mt-1.5 w-full rounded-2xl px-3.5 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
              style={fieldStyle}
            />
          </div>
        </div>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm text-[#fda4af]">
            {error}
          </p>
        )}

        <div className="mt-6 flex gap-2.5">
          <button
            type="button"
            onClick={guardedClose}
            disabled={save.isPending}
            className="flex-1 rounded-full py-3 font-semibold text-[var(--dim)] transition-transform active:scale-95 disabled:opacity-50"
            style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
          >
            取消
          </button>
          <button
            type="submit"
            disabled={save.isPending}
            className="flex-[1.4] rounded-full py-3 font-bold text-white transition-transform active:scale-95 disabled:opacity-50"
            style={{
              background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
              boxShadow: "0 8px 24px rgba(99,102,241,0.5), inset 0 1px 0 rgba(255,255,255,0.4)",
            }}
          >
            {save.isPending ? "保存中" : "保存"}
          </button>
        </div>

      </form>
    </ModalShell>
  );
}

/* 成员面板（集成设置点）：每行插队/状态/编辑（群主无插队、
   状态恒在线只显示）；点状态在行下展开在线/待命/离线选择
   （选中蓝色高亮+对勾，选完收起、真生效）；点插队在行下展开
   当前队列（数字+名字上下滚动，第一行不插队、点哪行插他
   前面、最后队尾，已插队按钮显示序号、可改位置/取消）；
   点编辑打开全能编辑框；移除按钮（叫法跟总设置「席位移除」
   同步）对齐席位行、进批量多选，群主黄豆不可选，底部确认
   真删。顶部插队队列区只在有人插队时滑下来出现（没人整块
   不显示）：「插队队列 · N人 ▾」点箭头展开完整队列上下
   滑动看，「取消全部插队」真清空、队列区滑上去消失。 */
const STATUS_PILL_STYLE: Record<Status, CSSProperties> = {
  online: {
    background: "rgba(52,230,160,0.14)",
    border: "1px solid rgba(52,230,160,0.55)",
    color: "#6ee7b7",
  },
  standby: {
    background: "rgba(245,184,76,0.14)",
    border: "1px solid rgba(245,184,76,0.55)",
    color: "#fcd34d",
  },
  not_connected: {
    background: "rgba(10,16,38,0.55)",
    border: "1px solid rgba(140,160,220,0.3)",
    color: "var(--dim)",
  },
};

function MembersPanel({
  members,
  priorityQueue,
  deleteLabel,
  onClose,
  onEdit,
  onAdd,
  onState,
}: {
  members: Member[];
  priorityQueue: string[];
  deleteLabel: string;
  onClose: () => void;
  onEdit: (id: string) => void;
  onAdd: () => void;
  onState: (state: State, notice?: string) => void;
}) {
  const [expanded, setExpanded] = useState<{
    id: string;
    kind: "status" | "priority";
  } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState("");
  const memberById = new Map(members.map((m) => [m.id, m]));
  const queueMembers = priorityQueue
    .map((id) => memberById.get(id))
    .filter((m): m is Member => Boolean(m));
  // 顶部插队队列区：有人插队才滑下来出现，没人整块不显示；
  // 取消全部后先滑上去再卸载，所以保留一份展示快照做退场。
  const [queueExpanded, setQueueExpanded] = useState(false);
  const [shownQueue, setShownQueue] = useState<Member[]>([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const queueKey = queueMembers
    .map((m) => `${m.id}:${m.displayName}`)
    .join(",");
  useEffect(() => {
    if (queueMembers.length > 0) {
      setShownQueue(queueMembers);
      const raf = window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() => setQueueOpen(true)),
      );
      return () => window.cancelAnimationFrame(raf);
    }
    setQueueOpen(false);
    setQueueExpanded(false);
    const t = window.setTimeout(() => setShownQueue([]), 360);
    return () => window.clearTimeout(t);
    // queueKey 涵盖队列成员与显示名变化；queueMembers 本身每帧新数组。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueKey]);

  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : "操作失败，再试一次");
  const setStatus = useMutation({
    mutationFn: (vars: { member: Member; status: Status }) =>
      api.setMemberStatus({ id: vars.member.id, status: vars.status }),
    onSuccess: (next, vars) => {
      onState(
        next,
        `${vars.member.displayName} 已改成${STATUS_LABEL[vars.status]}`,
      );
    },
    onError: fail,
  });
  const setPriority = useMutation({
    mutationFn: (vars: { member: Member; position: number | null }) =>
      api.setPriorityPosition({
        memberId: vars.member.id,
        position: vars.position,
      }),
    onSuccess: (next, vars) => {
      onState(
        next,
        vars.position === null
          ? `已取消 ${vars.member.displayName} 的插队`
          : `${vars.member.displayName} 插队到第 ${vars.position} 位`,
      );
    },
    onError: fail,
  });
  const batchDelete = useMutation({
    mutationFn: (ids: string[]) => api.deleteMembers({ ids }),
    onSuccess: (next, ids) => {
      onState(next, `已移除 ${ids.length} 个席位，历史消息保留`);
      setSelecting(false);
      setSelectedIds([]);
      setConfirmingDelete(false);
    },
    onError: fail,
  });
  const cancelAllPriority = useMutation({
    mutationFn: () => api.requestPriority({ memberId: null }),
    onSuccess: (next) => onState(next, "已取消全部插队"),
    onError: fail,
  });

  const toggleExpand = (id: string, kind: "status" | "priority") => {
    setError("");
    setExpanded((cur) =>
      cur?.id === id && cur.kind === kind ? null : { id, kind },
    );
  };
  const pickStatus = (member: Member, status: Status) => {
    setExpanded(null);
    if (status !== member.status) setStatus.mutate({ member, status });
  };
  // 点队列行 i（插他前面）换算成最终名次：自己不在队列里就是
  // i+1；自己在队列第 j 位且 i>j 时，抽走自己后后面顺延，
  // 最终名次是 i；点自己那行名次不变。
  const pickPriorityRow = (member: Member, rowIndex: number) => {
    const myIndex = priorityQueue.indexOf(member.id);
    const position =
      myIndex >= 0 && rowIndex > myIndex ? rowIndex : rowIndex + 1;
    setExpanded(null);
    if (position !== myIndex + 1) setPriority.mutate({ member, position });
  };
  const pickPriorityTail = (member: Member) => {
    const myIndex = priorityQueue.indexOf(member.id);
    const position =
      myIndex >= 0 ? priorityQueue.length : priorityQueue.length + 1;
    setExpanded(null);
    if (position !== myIndex + 1) setPriority.mutate({ member, position });
  };
  const pickNoPriority = (member: Member) => {
    setExpanded(null);
    if (priorityQueue.includes(member.id)) {
      setPriority.mutate({ member, position: null });
    }
  };
  const toggleSelected = (id: string) => {
    setConfirmingDelete(false);
    setSelectedIds((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );
  };
  const exitSelecting = () => {
    setSelecting(false);
    setSelectedIds([]);
    setConfirmingDelete(false);
  };

  const expandBox = (open: boolean, children: ReactNode) => (
    <div
      className="settings-expand grid"
      style={{
        gridTemplateRows: open ? "1fr" : "0fr",
        opacity: open ? 1 : 0,
      }}
      aria-hidden={!open}
    >
      <div className="min-h-0 overflow-hidden">{open ? children : null}</div>
    </div>
  );

  return (
    <ModalShell label="成员管理" onClose={onClose} wide>
      <div className="members-panel">
        {/* 顶部布局（定版）：「成员」与席位行之间空开，移除按钮
            对齐席位行，上下间距加大；关闭 X 留在标题行右上。 */}
        <div className="mb-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="pt-1 text-lg font-extrabold">成员</h2>
            <button
              type="button"
              aria-label="关闭成员"
              onClick={onClose}
              className="viewer-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90"
              style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.2)" }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="mt-3.5 flex items-center justify-between gap-3">
            <p className="text-sm text-[var(--dim)]">
              {members.length} 个席位 · {members.filter((m) => m.status === "online").length} 人在线
            </p>
            <button
              type="button"
              aria-label={
                selecting
                  ? "取消批量移除"
                  : `批量移除席位（${deleteLabel}）`
              }
              aria-pressed={selecting}
              onClick={() => {
                setError("");
                setExpanded(null);
                if (selecting) exitSelecting();
                else setSelecting(true);
              }}
              className="settings-slide shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-bold transition-transform active:scale-95"
              style={
                selecting
                  ? {
                      background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                      color: "#fff",
                      boxShadow: "0 8px 22px rgba(225,29,72,0.5)",
                    }
                  : {
                      background: "rgba(120,30,55,0.35)",
                      border: "1px solid rgba(253,164,175,0.5)",
                      color: "#fda4af",
                    }
              }
            >
              {selecting ? "取消" : deleteLabel}
            </button>
          </div>
        </div>

        {/* 插队队列区：只在有人插队时滑下来出现，没人整块不显示；
            一行「插队队列 · N人 ▾」+「取消全部插队」，点小箭头
            展开完整队列上下滑动看（数字+名字），不做横向小牌行。 */}
        {shownQueue.length > 0 && (
          <div
            className="settings-expand grid"
            style={{
              gridTemplateRows: queueOpen ? "1fr" : "0fr",
              opacity: queueOpen ? 1 : 0,
            }}
            aria-hidden={!queueOpen}
          >
            <div className="min-h-0 overflow-hidden">
              <div
                className="mb-5 rounded-3xl px-4 py-3.5"
                style={{
                  background: "rgba(120,53,15,0.28)",
                  border: "1px solid rgba(251,146,60,0.45)",
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    aria-label={`插队队列共 ${shownQueue.length} 人，点击${queueExpanded ? "收起" : "展开"}查看完整队列`}
                    aria-expanded={queueExpanded}
                    onClick={() => setQueueExpanded((cur) => !cur)}
                    className="no-flash-btn flex min-w-0 items-center gap-1.5 font-bold"
                  >
                    <span className="whitespace-nowrap">
                      插队队列 · {shownQueue.length} 人
                    </span>
                    <span
                      aria-hidden
                      className="settings-slide inline-flex shrink-0 text-[#fb923c]"
                      style={{
                        transform: queueExpanded
                          ? "rotate(180deg)"
                          : "rotate(0deg)",
                      }}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="取消全部插队"
                    onClick={() => cancelAllPriority.mutate()}
                    disabled={cancelAllPriority.isPending}
                    className="settings-slide shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-bold text-[#fdba74] transition-transform active:scale-95 disabled:opacity-50"
                    style={{
                      background: "rgba(120,53,15,0.4)",
                      border: "1px solid rgba(251,146,60,0.55)",
                    }}
                  >
                    {cancelAllPriority.isPending ? "取消中…" : "取消全部插队"}
                  </button>
                </div>
                {expandBox(
                  queueExpanded,
                  <ol
                    aria-label={`完整插队队列：${shownQueue.map((m, i) => `${i + 1}.${m.displayName}`).join("、")}`}
                    className="chat-scroll mt-3 max-h-52 overflow-y-auto rounded-2xl py-1"
                    style={{
                      background: "rgba(8,13,34,0.55)",
                      border: "1px solid rgba(251,146,60,0.3)",
                    }}
                  >
                    {shownQueue.map((queuedMember, i) => (
                      <li
                        key={queuedMember.id}
                        className="flex items-center gap-3 px-4 py-2.5 text-[15px]"
                      >
                        <span
                          aria-hidden
                          className="w-6 shrink-0 text-center font-extrabold text-[#fb923c]"
                        >
                          {i + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {queuedMember.displayName}
                        </span>
                      </li>
                    ))}
                  </ol>,
                )}
              </div>
            </div>
          </div>
        )}

        {selecting && (
          <p className="fade-in mb-4 text-[13px] text-[var(--dim)]">
            勾选要移除的席位，群主和黄豆不能选；历史消息会保留。
          </p>
        )}
        <ul className="flex flex-col gap-2">
          {members.map((member) => {
            const queueIndex = priorityQueue.indexOf(member.id);
            const queued = queueIndex >= 0;
            const protectedSeat = PROTECTED_SEAT_IDS.includes(member.id);
            const selected = selectedIds.includes(member.id);
            const statusOpen =
              expanded?.id === member.id && expanded.kind === "status";
            const priorityOpen =
              expanded?.id === member.id && expanded.kind === "priority";
            const rowInner = (
              <>
                <Avatar member={member} size={46} />
                <div className="min-w-0 flex-1 text-left">
                  <p className="truncate font-bold">
                    {member.displayName}
                    <span className="ml-2 text-xs font-semibold text-[var(--dim)]">
                      {member.role} · {STATUS_LABEL[member.status]}
                      {queued ? ` · 插队${queueIndex + 1}` : ""}
                    </span>
                  </p>
                  <p className="truncate text-[13px] text-[var(--dim)]">
                    语气：{member.tone}
                  </p>
                </div>
              </>
            );
            return (
              <li
                key={member.id}
                className="rounded-3xl px-3 py-2.5"
                style={{
                  background: selected
                    ? "rgba(120,30,55,0.28)"
                    : "rgba(10,16,38,0.5)",
                  border: selected
                    ? "1px solid rgba(253,164,175,0.55)"
                    : "1px solid rgba(140,160,220,0.16)",
                }}
              >
                <div className="flex items-center gap-3">
                  {selecting ? (
                    <button
                      type="button"
                      disabled={protectedSeat}
                      aria-label={
                        protectedSeat
                          ? `${member.displayName}是系统身份，不能移除`
                          : `${selected ? "取消勾选" : "勾选"}${member.displayName}的席位`
                      }
                      aria-pressed={selected}
                      onClick={() => toggleSelected(member.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-45"
                    >
                      <span
                        aria-hidden
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-extrabold text-white"
                        style={
                          selected
                            ? {
                                background:
                                  "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                                boxShadow: "0 4px 14px rgba(225,29,72,0.55)",
                              }
                            : {
                                background: "rgba(10,16,38,0.55)",
                                border: "1.5px solid rgba(150,168,255,0.4)",
                              }
                        }
                      >
                        {selected ? "✓" : ""}
                      </span>
                      {rowInner}
                      {protectedSeat && (
                        <span className="shrink-0 text-xs text-[var(--dim)]">
                          不能移除
                        </span>
                      )}
                    </button>
                  ) : (
                    <>
                      {rowInner}
                      <div className="flex shrink-0 gap-1">
                        {member.id !== "owner" && (
                          <button
                            type="button"
                            aria-label={
                              queued
                                ? `${member.displayName}在插队队列第${queueIndex + 1}位，点击改插队位置或取消`
                                : `让${member.displayName}插队，点击选择插队位置`
                            }
                            aria-expanded={priorityOpen}
                            onClick={() => toggleExpand(member.id, "priority")}
                            className="settings-slide whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13px] font-semibold transition-transform active:scale-95"
                            style={
                              queued
                                ? {
                                    background:
                                      "linear-gradient(120deg,#fb923c,#f97316 55%,#ea580c)",
                                    color: "#fff",
                                    boxShadow:
                                      "0 4px 14px rgba(249,115,22,0.5), inset 0 1px 0 rgba(255,255,255,0.45)",
                                  }
                                : {
                                    background: "rgba(124,108,255,0.25)",
                                    border: "1px solid rgba(150,140,255,0.45)",
                                  }
                            }
                          >
                            {queued ? `插队 ${queueIndex + 1}` : "插队"}
                          </button>
                        )}
                        {member.id === "owner" ? (
                          <span
                            aria-label="群主状态恒为在线"
                            className="whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13px] font-semibold"
                            style={STATUS_PILL_STYLE.online}
                          >
                            在线
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`修改${member.displayName}的状态，当前${STATUS_LABEL[member.status]}`}
                            aria-expanded={statusOpen}
                            onClick={() => toggleExpand(member.id, "status")}
                            className="settings-slide whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13px] font-semibold transition-transform active:scale-95"
                            style={STATUS_PILL_STYLE[member.status]}
                          >
                            {STATUS_LABEL[member.status]}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`编辑${member.displayName}的席位`}
                          onClick={() => onEdit(member.id)}
                          className="settings-slide whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13px] font-semibold text-[var(--dim)] transition-transform active:scale-95"
                          style={{
                            background: "rgba(10,16,38,0.55)",
                            border: "1px solid rgba(140,160,220,0.25)",
                          }}
                        >
                          编辑
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {!selecting &&
                  expandBox(
                    statusOpen,
                    <div
                      role="radiogroup"
                      aria-label={`${member.displayName}的状态`}
                      className="mt-2.5 overflow-hidden rounded-2xl"
                      style={{
                        background: "rgba(8,13,34,0.65)",
                        border: "1px solid rgba(150,168,255,0.28)",
                      }}
                    >
                      {(
                        ["online", "standby", "not_connected"] as Status[]
                      ).map((status) => {
                        const active = member.status === status;
                        return (
                          <button
                            key={status}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            aria-label={`把${member.displayName}改成${STATUS_LABEL[status]}`}
                            onClick={() => pickStatus(member, status)}
                            className="settings-slide flex w-full items-center justify-between px-4 py-2.5 text-left text-[15px] transition-transform active:scale-[0.99]"
                            style={
                              active
                                ? {
                                    background:
                                      "linear-gradient(120deg,#2b3a9e,#1d4ed8 60%,#2563eb)",
                                    color: "#fff",
                                    fontWeight: 700,
                                  }
                                : { color: "var(--text)" }
                            }
                          >
                            {STATUS_LABEL[status]}
                            {active && <span aria-hidden>✓</span>}
                          </button>
                        );
                      })}
                    </div>,
                  )}

                {!selecting &&
                  expandBox(
                    priorityOpen,
                    <div
                      className="mt-2.5 overflow-hidden rounded-2xl"
                      style={{
                        background: "rgba(8,13,34,0.65)",
                        border: "1px solid rgba(150,168,255,0.28)",
                      }}
                    >
                      {member.status === "not_connected" && (
                        <p className="px-4 pb-1 pt-2.5 text-[13px] text-[#fda4af]">
                          {member.displayName}{" "}
                          离线，不能插队发言；先把状态改成在线或待命。
                        </p>
                      )}
                      <div
                        role="listbox"
                        aria-label={`${member.displayName}的插队位置，当前队列${queueMembers.length > 0 ? queueMembers.map((m, i) => `${i + 1}.${m.displayName}`).join("、") : "为空"}`}
                        className="chat-scroll max-h-52 overflow-y-auto py-1"
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={!queued}
                          aria-label={`${member.displayName}不插队`}
                          onClick={() => pickNoPriority(member)}
                          className="settings-slide flex w-full items-center justify-between px-4 py-2.5 text-left text-[15px] transition-transform active:scale-[0.99]"
                          style={
                            !queued
                              ? {
                                  background:
                                    "linear-gradient(120deg,#2b3a9e,#1d4ed8 60%,#2563eb)",
                                  color: "#fff",
                                  fontWeight: 700,
                                }
                              : { color: "var(--text)" }
                          }
                        >
                          不插队
                          {!queued && <span aria-hidden>✓</span>}
                        </button>
                        {queueMembers.map((queuedMember, i) => {
                          const isMe = queuedMember.id === member.id;
                          return (
                            <button
                              key={queuedMember.id}
                              type="button"
                              role="option"
                              aria-selected={isMe}
                              disabled={
                                member.status === "not_connected" && !isMe
                              }
                              aria-label={
                                isMe
                                  ? `${member.displayName}现在就在第${i + 1}位`
                                  : `把${member.displayName}插到${queuedMember.displayName}前面，第${i + 1}位`
                              }
                              onClick={() => pickPriorityRow(member, i)}
                              className="settings-slide flex w-full items-center gap-3 px-4 py-2.5 text-left text-[15px] transition-transform active:scale-[0.99] disabled:opacity-40"
                              style={
                                isMe
                                  ? {
                                      background:
                                        "linear-gradient(120deg,#2b3a9e,#1d4ed8 60%,#2563eb)",
                                      color: "#fff",
                                      fontWeight: 700,
                                    }
                                  : { color: "var(--text)" }
                              }
                            >
                              <span
                                aria-hidden
                                className="w-6 shrink-0 text-center font-extrabold"
                                style={{
                                  color: isMe ? "#fff" : "#fb923c",
                                }}
                              >
                                {i + 1}
                              </span>
                              <span className="min-w-0 flex-1 truncate">
                                {queuedMember.displayName}
                              </span>
                              {isMe && <span aria-hidden>✓</span>}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          role="option"
                          aria-selected={
                            queued && queueIndex === priorityQueue.length - 1
                          }
                          disabled={member.status === "not_connected"}
                          aria-label={`把${member.displayName}插队到队尾`}
                          onClick={() => pickPriorityTail(member)}
                          className="settings-slide flex w-full items-center gap-3 px-4 py-2.5 text-left text-[15px] transition-transform active:scale-[0.99] disabled:opacity-40"
                          style={{ color: "var(--text)" }}
                        >
                          <span
                            aria-hidden
                            className="w-6 shrink-0 text-center font-extrabold"
                            style={{ color: "#fb923c" }}
                          >
                            {queued
                              ? priorityQueue.length
                              : priorityQueue.length + 1}
                          </span>
                          <span className="min-w-0 flex-1 truncate">队尾</span>
                        </button>
                      </div>
                    </div>,
                  )}
              </li>
            );
          })}
        </ul>

        {error && (
          <p role="alert" className="mt-3 text-sm text-[#fda4af]">
            {error}
          </p>
        )}

        {selecting ? (
          <div className="fade-in mt-4">
            {confirmingDelete ? (
              <>
                <p className="text-center text-sm text-[var(--dim)]">
                  让选中的 {selectedIds.length} 个席位{deleteLabel}
                  ？历史消息会保留。
                </p>
                <div className="mt-2.5 flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    disabled={batchDelete.isPending}
                    className="flex-1 rounded-full py-3 font-semibold text-[var(--dim)] transition-transform active:scale-95 disabled:opacity-50"
                    style={{
                      background: "rgba(10,16,38,0.55)",
                      border: "1px solid rgba(140,160,220,0.25)",
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    aria-label={`确认批量移除选中的 ${selectedIds.length} 个席位`}
                    onClick={() => batchDelete.mutate(selectedIds)}
                    disabled={batchDelete.isPending || selectedIds.length === 0}
                    className="flex-[1.4] rounded-full py-3 font-extrabold text-white transition-transform active:scale-95 disabled:opacity-50"
                    style={{
                      background:
                        "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                      boxShadow: "0 8px 24px rgba(225,29,72,0.5)",
                    }}
                  >
                    {batchDelete.isPending
                      ? "移除中…"
                      : `确认${deleteLabel}（${selectedIds.length}）`}
                  </button>
                </div>
              </>
            ) : (
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={exitSelecting}
                  className="flex-1 rounded-full py-3 font-semibold text-[var(--dim)] transition-transform active:scale-95"
                  style={{
                    background: "rgba(10,16,38,0.55)",
                    border: "1px solid rgba(140,160,220,0.25)",
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  aria-label={
                    selectedIds.length > 0
                      ? `批量移除选中的 ${selectedIds.length} 个席位`
                      : "先勾选要移除的席位"
                  }
                  onClick={() => setConfirmingDelete(true)}
                  disabled={selectedIds.length === 0}
                  className="flex-[1.4] rounded-full py-3 font-extrabold text-white transition-transform active:scale-95 disabled:opacity-50"
                  style={{
                    background:
                      "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                    boxShadow: "0 8px 24px rgba(225,29,72,0.5)",
                  }}
                >
                  {deleteLabel}（{selectedIds.length}）
                </button>
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onAdd}
            className="mt-4 w-full rounded-full py-3 font-bold text-white transition-transform active:scale-[0.98]"
            style={{
              background: "linear-gradient(120deg,#8b5cf6,#06b6d4)",
              boxShadow: "0 8px 24px rgba(99,102,241,0.45)",
            }}
          >
            ＋ 增加席位
          </button>
        )}
      </div>
    </ModalShell>
  );
}

/* ---------- 顶部「记录」面板（新版） ----------
   与 +号里的消息记录（RecordsPanel，旧版不动）和对话框分开：
   首页顶部搜索全部对话（关键词高亮、点一条定位回聊天高亮），
   下方分类格子日期/图片/文件（记忆未来占位灰色）。
   日期进来直接年月双滚轮（左年右月、只出有聊天记录的年月），
   确定左滑进日历：有聊天的日子亮色标条数、没聊天灰色不可点，
   选日期跳到那天最早一条聊天并高亮；顶部年月按钮右滑回滚轮。
   图片/文件列全部，可选按天/按周/按月/按年分组；图片点开放大
   （下载到本地/删除/定位），文件点开看信息（不打开文件本身，
   单个下载/删除）；两者长按（电脑右键）进多选批量下载/删除。
   删除先确认，这里是唯一真正删源文件的地方：压缩图/大图版/
   真原图（文件源文件）全删+附件记录，另一端轮询同步消失。
   对话框删消息/清空对话留下的源文件也在这里看与下载（无
   定位）；只剩真原图的图片打开时再生压缩图/大图版并缓存。
   静默打开不自动聚焦；除选中态外不用亮框。 */
type RecordAttachment =
  ApiResponse<typeof api, "listRecordAttachments">["items"][number];
type RecordView = "home" | "date" | "image" | "file";
type RecordGroupMode = "day" | "week" | "month" | "year";

const RECORD_GROUP_MODES: { key: RecordGroupMode; label: string }[] = [
  { key: "day", label: "按天" },
  { key: "week", label: "按周" },
  { key: "month", label: "按月" },
  { key: "year", label: "按年" },
];

function recordAuthor(memberById: Map<string, Member>, id: string): Member {
  if (id === "system") return systemAuthor();
  return memberById.get(id) ?? removedAuthor(id);
}

function highlightKeyword(text: string, keyword: string): ReactNode {
  const q = keyword.trim().toLowerCase();
  if (!q) return text;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  let hit = lower.indexOf(q, from);
  if (hit < 0) return text;
  let n = 0;
  while (hit >= 0) {
    if (hit > from) parts.push(text.slice(from, hit));
    parts.push(
      <mark
        key={n}
        className="rounded px-0.5 font-semibold text-white"
        style={{ background: "rgba(245,184,76,0.45)" }}
      >
        {text.slice(hit, hit + q.length)}
      </mark>,
    );
    n += 1;
    from = hit + q.length;
    hit = lower.indexOf(q, from);
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}

function searchSnippet(text: string, keyword: string): string {
  if (text.length <= 100) return text;
  const idx = text.toLowerCase().indexOf(keyword.trim().toLowerCase());
  if (idx < 0) return `${text.slice(0, 100)}…`;
  const start = Math.max(0, idx - 35);
  const end = Math.min(text.length, idx + keyword.trim().length + 60);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "文件";
  return name.slice(dot + 1).toUpperCase();
}

function formatRecordDateTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function recordGroupOf(
  iso: string,
  mode: RecordGroupMode,
): { key: string; label: string } {
  const d = new Date(iso);
  const now = new Date();
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  const day = d.getDate();
  if (mode === "year") {
    return { key: `${y}`, label: y === now.getFullYear() ? "今年" : `${y}年` };
  }
  if (mode === "month") {
    const isThis = y === now.getFullYear() && m === now.getMonth() + 1;
    return { key: `${y}-${m}`, label: isThis ? "本月" : `${y}年${m}月` };
  }
  if (mode === "week") {
    const monday = new Date(y, d.getMonth(), day - ((d.getDay() + 6) % 7));
    const sunday = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + 6,
    );
    const thisMonday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - ((now.getDay() + 6) % 7),
    );
    const diffWeeks = Math.round(
      (thisMonday.getTime() - monday.getTime()) / (7 * 86400000),
    );
    const range = `${monday.getMonth() + 1}月${monday.getDate()}日–${sunday.getMonth() + 1}月${sunday.getDate()}日`;
    return {
      key: `${monday.getFullYear()}-${monday.getMonth() + 1}-${monday.getDate()}`,
      label:
        diffWeeks === 0
          ? "本周"
          : diffWeeks === 1
            ? "上周"
            : monday.getFullYear() === now.getFullYear()
              ? range
              : `${monday.getFullYear()}年${range}`,
    };
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const that = new Date(y, d.getMonth(), day);
  const diffDays = Math.round((today.getTime() - that.getTime()) / 86400000);
  return {
    key: `${y}-${m}-${day}`,
    label:
      diffDays === 0
        ? "今天"
        : diffDays === 1
          ? "昨天"
          : y === now.getFullYear()
            ? `${m}月${day}日`
            : `${y}年${m}月${day}日`,
  };
}

function groupRecordAttachments(
  items: RecordAttachment[],
  mode: RecordGroupMode,
): { key: string; label: string; items: RecordAttachment[] }[] {
  const groups: { key: string; label: string; items: RecordAttachment[] }[] =
    [];
  const byKey = new Map<string, (typeof groups)[number]>();
  for (const item of items) {
    const { key, label } = recordGroupOf(item.createdAt, mode);
    let group = byKey.get(key);
    if (!group) {
      group = { key, label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

/* 年月双滚轮的一列：上下滑动、松手吸附到中间选中项，
   中间放大加粗、上下渐隐；点任意一项也能直接选。
   只喂有聊天记录的年/月（从记录现算，不写死）。
   手机触摸走原生滚动+scroll-snap 吸附（丝滑，不动）；
   电脑鼠标滚轮/触控板改连续跟随：滚轮增量累积成目标位置，
   rAF 逐帧缓动追赶（滚动过程连续、选中高亮跟随最近一项），
   停滚约 90ms 后目标吸附到最近一项、缓动落准中间，
   不再一格一跳。动画期间关掉 scroll-snap 防吸附打架，
   落准后恢复。JS 驱动不受 Windows 减少动态效果冻结
   （群主明确要电脑端顺滑，与插队绕圈光同一处理）。
   点击/滚动不闪框：wheel-item-btn 清掉 hover/active/focus
   底色描边与 tap 高亮（群主定版：除非要求尽量不用亮框）。 */
function WheelColumn({
  label,
  items,
  selectedValue,
  onSelect,
}: {
  label: string;
  items: { value: number; text: string }[];
  selectedValue: number;
  onSelect: (value: number) => void;
}) {
  const ITEM_H = 46;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(false);
  const selectedIndex = Math.max(
    0,
    items.findIndex((i) => i.value === selectedValue),
  );
  // 正在程序滚动到的目标（像素/下标/截止时间）；滚动途中
  // handleScroll 不改选，到达或超时后才恢复。
  const programRef = useRef<{
    top: number;
    index: number;
    until: number;
  } | null>(null);
  // 电脑滚轮连续跟随动画：target 是滚轮累积出的目标位置，
  // 当前位置逐帧缓动追赶；停滚后 snapped 把目标吸附到
  // 最近一项再落准。
  const wheelAnimRef = useRef<{
    target: number;
    raf: number;
    lastWheelAt: number;
    snapped: boolean;
  } | null>(null);
  const stateRef = useRef({ items, selectedIndex, onSelect });
  stateRef.current = { items, selectedIndex, onSelect };
  const stopWheelAnim = (restoreSnap = true) => {
    const anim = wheelAnimRef.current;
    if (anim) cancelAnimationFrame(anim.raf);
    wheelAnimRef.current = null;
    if (restoreSnap && scrollRef.current) {
      scrollRef.current.style.scrollSnapType = "y mandatory";
    }
  };
  useEffect(
    () => () => {
      if (wheelAnimRef.current) {
        cancelAnimationFrame(wheelAnimRef.current.raf);
        wheelAnimRef.current = null;
      }
    },
    [],
  );
  const scrollToIndex = (index: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const top = index * ITEM_H;
    programRef.current = { top, index, until: Date.now() + 650 };
    el.scrollTo({ top, behavior: "smooth" });
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const target = selectedIndex * ITEM_H;
    if (!mountedRef.current) {
      mountedRef.current = true;
      el.scrollTop = target;
      return;
    }
    // 程序滚动/滚轮动画进行中不抢滚动（滚轮动画自己逐帧
    // 落位，点选已直接 scrollToIndex），免得两边打架发飘。
    const program = programRef.current;
    if (program && Date.now() < program.until) {
      return;
    }
    // 用户自己滑动时选中项随滚动更新，差值不超过半格，不抢滚动；
    // 外部变化（换年刷新月份）才平滑滚过去。
    if (Math.abs(el.scrollTop - target) > ITEM_H / 2 + 1) {
      scrollToIndex(selectedIndex);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndex]);
  // 鼠标滚轮/触控板连续跟随（原生监听才能 preventDefault，
  // React 的 onWheel 是被动监听）：增量累积成目标位置，
  // 逐帧缓动追赶，停滚后吸附最近一项落准中间。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxTop = () =>
      Math.max(0, (stateRef.current.items.length - 1) * ITEM_H);
    const step = () => {
      const anim = wheelAnimRef.current;
      if (!anim) return;
      anim.target = Math.min(maxTop(), Math.max(0, anim.target));
      if (!anim.snapped && performance.now() - anim.lastWheelAt > 90) {
        anim.target = Math.min(
          maxTop(),
          Math.max(0, Math.round(anim.target / ITEM_H) * ITEM_H),
        );
        anim.snapped = true;
      }
      const diff = anim.target - el.scrollTop;
      if (anim.snapped && Math.abs(diff) < 0.6) {
        el.scrollTop = anim.target;
        const idx = Math.round(anim.target / ITEM_H);
        const item = stateRef.current.items[idx];
        stopWheelAnim();
        programRef.current = null;
        if (item && idx !== stateRef.current.selectedIndex) {
          stateRef.current.onSelect(item.value);
        }
        return;
      }
      el.scrollTop += diff * 0.24;
      anim.raf = requestAnimationFrame(step);
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || !e.deltaY) return;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (stateRef.current.items.length <= 1) return;
      // 增量换算成像素距离：鼠标一格 delta 约 100~120px，
      // 乘 0.42 正好约一项（46px）；触控板小增量同比例
      // 连续跟随；按行模式一格 3 行、每行 16px 约一项；
      // 按页模式一页走三项。
      const deltaPx =
        e.deltaMode === 1
          ? e.deltaY * 16
          : e.deltaMode === 2
            ? e.deltaY * ITEM_H * 3
            : e.deltaY * 0.42;
      let anim = wheelAnimRef.current;
      if (!anim) {
        el.style.scrollSnapType = "none";
        anim = {
          target: el.scrollTop,
          raf: 0,
          lastWheelAt: 0,
          snapped: false,
        };
        wheelAnimRef.current = anim;
        anim.raf = requestAnimationFrame(step);
      }
      anim.target = Math.min(maxTop(), Math.max(0, anim.target + deltaPx));
      anim.lastWheelAt = performance.now();
      anim.snapped = false;
      programRef.current = {
        top: anim.target,
        index: Math.round(anim.target / ITEM_H),
        until: Date.now() + 100000,
      };
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const { items: curItems, selectedIndex: curSel } = stateRef.current;
    const idx = Math.min(
      curItems.length - 1,
      Math.max(0, Math.round(el.scrollTop / ITEM_H)),
    );
    if (wheelAnimRef.current) {
      // 滚轮动画途中：选中高亮跟随最近一项连续变化，
      // 落位由动画自己完成，不在这里吸附。
      if (idx !== curSel) {
        const item = curItems[idx];
        if (item) stateRef.current.onSelect(item.value);
      }
      return;
    }
    const program = programRef.current;
    if (program) {
      if (Math.abs(el.scrollTop - program.top) <= 1) {
        programRef.current = null;
      } else if (Date.now() < program.until) {
        // 程序滚动途中：不拿中间位置改选中项，
        // 选中项只在点选那一刻变一次，不闪。
        return;
      } else {
        programRef.current = null;
      }
    }
    if (idx !== curSel) {
      const item = curItems[idx];
      if (item) stateRef.current.onSelect(item.value);
    }
  };
  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1 select-none text-center text-xs font-bold tracking-[0.35em] text-[var(--dim)]">
        {label}
      </p>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="group"
        aria-label={`滑动选择${label}`}
        className="wheel-scroll wheel-fade no-scrollbar h-[230px] select-none overflow-y-auto overscroll-contain"
        style={{
          scrollSnapType: "y mandatory",
          paddingTop: ITEM_H * 2,
          paddingBottom: ITEM_H * 2,
        }}
      >
        {items.map((item, i) => {
          const dist = Math.abs(i - selectedIndex);
          const selected = dist === 0;
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={selected}
              aria-label={`选择${item.text}`}
              onClick={() => {
                stopWheelAnim();
                onSelect(item.value);
                scrollToIndex(i);
              }}
              className="wheel-item-btn num-font flex w-full select-none items-center justify-center"
              style={{
                height: ITEM_H,
                scrollSnapAlign: "center",
                fontSize: selected ? 23 : dist === 1 ? 17 : 15,
                fontWeight: selected ? 800 : dist === 1 ? 600 : 500,
                color: selected
                  ? "#ffffff"
                  : dist === 1
                    ? "rgba(199,210,254,0.75)"
                    : "rgba(167,180,212,0.42)",
                transform: `scale(${selected ? 1 : dist === 1 ? 0.94 : 0.88})`,
                transition:
                  "font-size 180ms ease-out, color 180ms ease-out, transform 180ms ease-out",
              }}
            >
              {item.text}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TopRecordsPanel({
  memberById,
  onClose,
  onJump,
}: {
  memberById: Map<string, Member>;
  onClose: () => void;
  onJump: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<RecordView>("home");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [imageGroup, setImageGroup] = useState<RecordGroupMode>("day");
  const [fileGroup, setFileGroup] = useState<RecordGroupMode>("day");
  const [multiKind, setMultiKind] = useState<"image" | "file" | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [viewer, setViewer] = useState<RecordAttachment | null>(null);
  const [fileInfo, setFileInfo] = useState<RecordAttachment | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    ids: number[];
    kind: "image" | "file";
  } | null>(null);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [monthCursor, setMonthCursor] = useState<{ y: number; m: number } | null>(
    null,
  );
  // 日期两页：进来直接年月双滚轮，确定左滑进日历，
  // 日历顶部年月按钮右滑回滚轮；取消不改。
  const [datePage, setDatePage] = useState<"wheel" | "calendar">("wheel");
  const [dateDir, setDateDir] = useState<"forward" | "back" | "none">("none");
  const [wheelDraft, setWheelDraft] = useState<{ y: number; m: number } | null>(
    null,
  );
  const [dateVisitedCalendar, setDateVisitedCalendar] = useState(false);
  const pressTimerRef = useRef<number | null>(null);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  // 只剩真原图/缺压缩图的记录图片再生只试一次（串行，不抢
  // 带宽）；失败不报错，网格/放大仍直接看源文件，下次打开再试。
  const regenTriedRef = useRef(new Set<number>());

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(t);
  }, [query]);

  const overview = useQuery({
    queryKey: ["record-overview"],
    queryFn: () => api.getRecordOverview({}),
    staleTime: 5000,
  });
  const search = useQuery({
    queryKey: ["record-search", debouncedQuery],
    queryFn: () => api.searchMessages({ query: debouncedQuery }),
    enabled: view === "home" && debouncedQuery.length > 0,
    staleTime: 5000,
  });
  const images = useQuery({
    queryKey: ["record-attachments", "image"],
    queryFn: () => api.listRecordAttachments({ kind: "image" }),
    enabled: view === "image",
    staleTime: 5000,
  });
  const files = useQuery({
    queryKey: ["record-attachments", "file"],
    queryFn: () => api.listRecordAttachments({ kind: "file" }),
    enabled: view === "file",
    staleTime: 5000,
  });

  /* 记录再生预览：对话框删消息后只剩真原图的图片（sourceOnly，
     网格/放大先直接看真原图、第一次稍慢），打开记录图片页就
     从真原图生成大图版+压缩图回存缓存，之后恢复快显；旧图
     无真原图只缺压缩图的，补生成压缩图。串行跑、每张只试
     一次，再生成功刷新列表换上缓存版。 */
  useEffect(() => {
    if (view !== "image") return;
    const targets = (images.data?.items ?? []).filter(
      (item) => item.sourceOnly || !item.thumbUrl,
    );
    const fresh = targets.filter((item) => !regenTriedRef.current.has(item.id));
    if (fresh.length === 0) return;
    for (const item of fresh) regenTriedRef.current.add(item.id);
    void (async () => {
      for (const item of fresh) {
        try {
          if (item.sourceOnly) {
            const derived = await makeAttachmentDerived(
              item.originalUrl ?? item.url,
            );
            if (!derived) continue;
            const result = await api.saveAttachmentDerived({
              id: item.id,
              ...derived,
            });
            if (!result.regenerated) continue;
          } else {
            const thumb = await makeAttachmentThumb(item.url);
            if (!thumb) continue;
            await api.saveAttachmentThumb({ id: item.id, ...thumb });
          }
          void queryClient.invalidateQueries({
            queryKey: ["record-attachments", "image"],
          });
        } catch {
          // 再生失败不影响看图：仍直接看源文件，下次打开再试。
        }
      }
    })();
  }, [view, images.data, queryClient]);

  const today = new Date();
  const latestDate = overview.data?.latestMessageAt
    ? new Date(overview.data.latestMessageAt)
    : today;
  const cursor = monthCursor ?? {
    y: latestDate.getFullYear(),
    m: latestDate.getMonth(),
  };
  const month = useQuery({
    queryKey: ["record-month", cursor.y, cursor.m],
    queryFn: () =>
      api.getRecordMonth({
        fromMs: new Date(cursor.y, cursor.m, 1).getTime(),
        toMs: new Date(cursor.y, cursor.m + 1, 1).getTime(),
        utcOffsetMinutes: -new Date(cursor.y, cursor.m, 15).getTimezoneOffset(),
      }),
    enabled: view === "date" && !overview.isPending,
    staleTime: 5000,
  });
  const chatMonths = useQuery({
    queryKey: ["record-months"],
    queryFn: () =>
      api.getRecordMonths({
        utcOffsetMinutes: -new Date().getTimezoneOffset(),
      }),
    enabled: view === "date",
    staleTime: 5000,
  });

  const deleteMutation = useMutation({
    mutationFn: (ids: number[]) => api.deleteRecordAttachments({ ids }),
    onSuccess: (result, ids) => {
      setConfirmDelete(null);
      if (viewer && ids.includes(viewer.id)) setViewer(null);
      if (fileInfo && ids.includes(fileInfo.id)) setFileInfo(null);
      setSelectedIds([]);
      setMultiKind(null);
      setError("");
      setFeedback(
        result.deletedIds.length > 0
          ? `已删除 ${result.deletedIds.length} 个，云端原件同步删除`
          : "已经删过了，不用重复删",
      );
      void queryClient.invalidateQueries({ queryKey: ["record-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["record-attachments"] });
      void queryClient.invalidateQueries({ queryKey: ["record-search"] });
      void queryClient.invalidateQueries({ queryKey: ["record-month"] });
      void queryClient.invalidateQueries({ queryKey: ["record-months"] });
      // 聊天区同步：轮询发现 recordsVersion 变化会重置消息窗口。
      void queryClient.invalidateQueries({ queryKey: ["state"] });
    },
    onError: (e) => {
      setConfirmDelete(null);
      setError(e instanceof Error ? e.message : "删除失败，再试一次");
    },
  });

  /* 清除演示数据：只删带【演示】标记的虚构记录与演示附件，
     真实记录不动；删完总览计数归零，按钮自己消失。 */
  const clearDemoMutation = useMutation({
    mutationFn: () => api.clearDemoRecords({}),
    onSuccess: (result) => {
      setConfirmClearDemo(false);
      setError("");
      setFeedback(
        result.deletedMessageCount > 0
          ? `演示数据已清除（${result.deletedMessageCount} 条消息、${result.deletedAttachmentCount} 个附件），真实记录没动`
          : "演示数据已经清过了",
      );
      void queryClient.invalidateQueries({ queryKey: ["record-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["record-attachments"] });
      void queryClient.invalidateQueries({ queryKey: ["record-search"] });
      void queryClient.invalidateQueries({ queryKey: ["record-month"] });
      void queryClient.invalidateQueries({ queryKey: ["record-months"] });
      void queryClient.invalidateQueries({ queryKey: ["state"] });
    },
    onError: (e) => {
      setConfirmClearDemo(false);
      setError(e instanceof Error ? e.message : "清除失败，再试一次");
    },
  });

  const clearPress = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pressStartRef.current = null;
  };
  const enterMulti = (kind: "image" | "file", id: number) => {
    setMultiKind(kind);
    setSelectedIds([id]);
    setFeedback("");
    setError("");
  };
  const exitMulti = () => {
    setMultiKind(null);
    setSelectedIds([]);
  };
  const toggleSelected = (id: number) =>
    setSelectedIds((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id],
    );
  /* 长按（手机）/右键（电脑）进多选并选中它；多选里点按只勾选。
     长按后松手的那次 click 要吞掉，不能又打开大图/信息。 */
  const pressProps = (kind: "image" | "file", item: RecordAttachment) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      if (multiKind === kind) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      pressStartRef.current = { x: e.clientX, y: e.clientY };
      clearPressTimerOnly();
      pressTimerRef.current = window.setTimeout(() => {
        pressTimerRef.current = null;
        suppressClickUntilRef.current = Date.now() + 700;
        enterMulti(kind, item.id);
      }, 520);
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const start = pressStartRef.current;
      if (
        start &&
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > 12
      ) {
        clearPress();
      }
    },
    onPointerUp: clearPress,
    onPointerCancel: clearPress,
    onPointerLeave: clearPress,
    onContextMenu: (e: { preventDefault: () => void }) => {
      e.preventDefault();
      if (multiKind !== kind) {
        suppressClickUntilRef.current = Date.now() + 700;
        enterMulti(kind, item.id);
      }
    },
  });
  const clearPressTimerOnly = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };
  const itemClick = (kind: "image" | "file", item: RecordAttachment) => {
    if (Date.now() < suppressClickUntilRef.current) return;
    if (multiKind === kind) {
      toggleSelected(item.id);
      return;
    }
    setFeedback("");
    setError("");
    if (kind === "image") setViewer(item);
    else setFileInfo(item);
  };

  /* 下载：单个直下原文件；多个打包成一个 zip 一次下完
     （逐个触发会被浏览器拦到只剩第一个，手机电脑都一样）。 */
  const runDownload = async (items: RecordAttachment[]) => {
    if (items.length === 0 || downloading) return;
    setDownloading(true);
    setError("");
    try {
      if (items.length === 1) {
        const item = items[0]!;
        setFeedback(`正在下载 ${item.name}…`);
        await downloadOneAttachment(item, new Set());
        setFeedback(`已开始下载 ${item.name}，到本地下载里看`);
      } else {
        const kindLabel = items[0]?.kind === "image" ? "图片" : "文件";
        setFeedback(`正在打包 ${items.length} 个${kindLabel}…`);
        const done = await downloadAttachmentsAsZip(
          items,
          zipDownloadName(kindLabel),
        );
        if (done === items.length) {
          setFeedback(
            `已打包下载 ${done} 个${kindLabel}（一个 zip 包），到本地下载里看`,
          );
        } else if (done > 0) {
          setError(`打包了 ${done}/${items.length} 个，没下完的再选一次试试`);
        } else {
          setError("下载没成功，再试一次");
        }
      }
    } catch {
      setError("下载没成功，再试一次");
    } finally {
      setDownloading(false);
    }
  };

  const openView = (next: RecordView) => {
    if (next === "date") {
      setDatePage("wheel");
      setDateDir("none");
      setDateVisitedCalendar(false);
      setWheelDraft(
        monthCursor ? { y: monthCursor.y, m: monthCursor.m + 1 } : null,
      );
    }
    exitMulti();
    setViewer(null);
    setFileInfo(null);
    setFeedback("");
    setError("");
    setView(next);
  };

  const groupSelector = (
    kind: "image" | "file",
    mode: RecordGroupMode,
    setMode: (m: RecordGroupMode) => void,
  ) => (
    <div
      className="flex rounded-full p-1"
      style={{ background: "rgba(8,13,34,0.65)", border: "1px solid rgba(140,160,220,0.18)" }}
      role="group"
      aria-label={`${kind === "image" ? "图片" : "文件"}按时间分组方式`}
    >
      {RECORD_GROUP_MODES.map((m) => {
        const active = mode === m.key;
        return (
          <button
            key={m.key}
            type="button"
            aria-pressed={active}
            aria-label={`${m.label}分组`}
            onClick={() => setMode(m.key)}
            className="flex-1 rounded-full py-1.5 text-sm font-semibold transition-transform active:scale-95"
            style={
              active
                ? {
                    background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
                    color: "#fff",
                  }
                : { color: "var(--dim)" }
            }
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );

  const multiBar = (kind: "image" | "file", items: RecordAttachment[]) => {
    if (multiKind !== kind) return null;
    const chosen = items.filter((i) => selectedIds.includes(i.id));
    return (
      <div
        className="sticky bottom-2 z-10 mt-4 flex items-center gap-2 rounded-full px-3 py-2"
        style={{
          background: "linear-gradient(160deg, rgba(34,46,86,0.97), rgba(13,19,44,0.98))",
          border: "1px solid rgba(150,168,255,0.3)",
          boxShadow: "0 18px 40px rgba(0,0,0,0.55)",
        }}
        aria-label="多选操作栏"
      >
        <span className="min-w-0 flex-1 truncate pl-1 text-sm font-bold">
          已选 {chosen.length} 个
        </span>
        <button
          type="button"
          onClick={exitMulti}
          className="shrink-0 rounded-full px-3.5 py-2 text-sm font-semibold text-[var(--dim)] transition-transform active:scale-95"
          style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
        >
          取消
        </button>
        <button
          type="button"
          disabled={chosen.length === 0 || downloading}
          onClick={() => void runDownload(chosen)}
          aria-label={`批量下载选中的 ${chosen.length} 个${kind === "image" ? "图片" : "文件"}`}
          className="shrink-0 rounded-full px-4 py-2 text-sm font-bold text-white transition-transform active:scale-95 disabled:opacity-40"
          style={{ background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)" }}
        >
          {downloading ? "下载中…" : "下载"}
        </button>
        <button
          type="button"
          disabled={chosen.length === 0 || deleteMutation.isPending}
          onClick={() =>
            setConfirmDelete({ ids: chosen.map((i) => i.id), kind })
          }
          aria-label={`批量删除选中的 ${chosen.length} 个${kind === "image" ? "图片" : "文件"}`}
          className="shrink-0 rounded-full px-4 py-2 text-sm font-bold text-[#fda4af] transition-transform active:scale-95 disabled:opacity-40"
          style={{ background: "rgba(120,30,55,0.45)", border: "1px solid rgba(253,164,175,0.4)" }}
        >
          删除
        </button>
      </div>
    );
  };

  const selectedCheck = (selected: boolean) => (
    <span
      aria-hidden
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] font-extrabold"
      style={
        selected
          ? {
              background: "linear-gradient(130deg,#8b5cf6,#06b6d4)",
              color: "#fff",
              boxShadow: "0 4px 14px rgba(99,102,241,0.55)",
            }
          : {
              background: "rgba(8,13,34,0.55)",
              border: "1.5px solid rgba(200,212,255,0.55)",
              color: "transparent",
            }
      }
    >
      ✓
    </span>
  );

  const renderAttachments = (kind: "image" | "file") => {
    const result = kind === "image" ? images : files;
    const mode = kind === "image" ? imageGroup : fileGroup;
    const setMode = kind === "image" ? setImageGroup : setFileGroup;
    const items = result.data?.items ?? [];
    return (
      <div>
        {groupSelector(kind, mode, setMode)}
        {multiKind !== kind && items.length > 0 && (
          <p className="mt-2 text-xs text-[var(--dim)]">
            长按{kind === "image" ? "图片" : "文件"}（电脑右键）可多选，批量下载或删除
          </p>
        )}
        {result.isPending ? (
          <p className="py-10 text-center text-sm text-[var(--dim)]">
            正在加载{kind === "image" ? "图片" : "文件"}…
          </p>
        ) : result.isError ? (
          <div className="py-10 text-center">
            <p className="text-sm text-[#fda4af]">
              {kind === "image" ? "图片" : "文件"}没加载出来
            </p>
            <button
              type="button"
              onClick={() => void result.refetch()}
              className="mt-3 rounded-full px-4 py-2 text-sm font-bold text-white transition-transform active:scale-95"
              style={{ background: "linear-gradient(120deg,#8b5cf6,#06b6d4)" }}
            >
              重新加载
            </button>
          </div>
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-sm text-[var(--dim)]">
            还没有{kind === "image" ? "图片" : "文件"}，群里上传后会出现在这里
          </p>
        ) : (
          groupRecordAttachments(items, mode).map((group) => (
            <section key={group.key} aria-label={`${group.label}的${kind === "image" ? "图片" : "文件"}`}>
              <h3 className="mb-2 mt-4 text-sm font-extrabold">
                {group.label}
                <span className="ml-2 text-xs font-semibold text-[var(--dim)]">
                  {group.items.length} 个
                </span>
              </h3>
              {kind === "image" ? (
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {group.items.map((item) => {
                    const selected = selectedIds.includes(item.id);
                    const inMulti = multiKind === "image";
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          {...pressProps("image", item)}
                          onClick={() => itemClick("image", item)}
                          aria-pressed={inMulti ? selected : undefined}
                          aria-label={
                            inMulti
                              ? `${selected ? "取消选择" : "选择"}图片 ${item.name}`
                              : `放大查看图片 ${item.name}`
                          }
                          className="relative block aspect-square w-full select-none overflow-hidden rounded-2xl text-left [-webkit-touch-callout:none] transition-transform active:scale-[0.98]"
                          style={{
                            background: "rgba(10,16,38,0.55)",
                            boxShadow: selected
                              ? "inset 0 0 0 2px rgba(167,139,250,0.9)"
                              : "inset 0 0 0 1px rgba(140,160,220,0.18)",
                          }}
                        >
                          <img
                            src={item.thumbUrl ?? item.url}
                            alt=""
                            draggable={false}
                            loading="lazy"
                            onError={(e) => {
                              const el = e.currentTarget;
                              if (item.thumbUrl && !el.src.endsWith(item.url.replace("./", "/"))) {
                                el.src = item.url;
                              }
                            }}
                            className="h-full w-full object-cover"
                          />
                          <span
                            aria-hidden
                            className="absolute inset-x-0 bottom-0 truncate px-2 pb-1.5 pt-5 text-[11px] font-semibold text-white"
                            style={{
                              background:
                                "linear-gradient(transparent, rgba(3,6,20,0.82))",
                            }}
                          >
                            {item.name}
                          </span>
                          {inMulti && (
                            <span className="absolute right-1.5 top-1.5">
                              {selectedCheck(selected)}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <ul className="flex flex-col gap-2">
                  {group.items.map((item) => {
                    const selected = selectedIds.includes(item.id);
                    const inMulti = multiKind === "file";
                    const author = recordAuthor(memberById, item.authorId);
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          {...pressProps("file", item)}
                          onClick={() => itemClick("file", item)}
                          aria-pressed={inMulti ? selected : undefined}
                          aria-label={
                            inMulti
                              ? `${selected ? "取消选择" : "选择"}文件 ${item.name}`
                              : `查看文件信息 ${item.name}`
                          }
                          className="flex w-full select-none items-center gap-3 rounded-3xl px-3.5 py-3 text-left [-webkit-touch-callout:none] transition-transform active:scale-[0.99]"
                          style={{
                            background: "rgba(10,16,38,0.5)",
                            border: selected
                              ? "1px solid rgba(167,139,250,0.75)"
                              : "1px solid rgba(140,160,220,0.16)",
                          }}
                        >
                          <span
                            aria-hidden
                            className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-2xl"
                            style={{
                              background:
                                "linear-gradient(150deg, rgba(99,102,241,0.35), rgba(14,22,50,0.8))",
                              border: "1px solid rgba(150,168,255,0.35)",
                            }}
                          >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
                              <path d="M7 3h7l4 4v14H7z" stroke="#a5b4fc" strokeWidth="1.8" strokeLinejoin="round" />
                              <path d="M14 3v4h4" stroke="#a5b4fc" strokeWidth="1.8" strokeLinejoin="round" />
                            </svg>
                            <span className="mt-0.5 max-w-full truncate px-0.5 text-[8px] font-extrabold text-[#c7d2fe]">
                              {fileExtension(item.name)}
                            </span>
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-bold">
                              {item.name}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-[var(--dim)]">
                              {author.displayName} · {formatDayLabel(item.createdAt)} · {formatBytes(item.size)}
                            </span>
                          </span>
                          {inMulti ? (
                            selectedCheck(selected)
                          ) : (
                            <span aria-hidden className="shrink-0 text-[var(--dim)]">
                              ›
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))
        )}
        {multiBar(kind, items)}
      </div>
    );
  };

  /* 日期两页：进来直接年月双滚轮（左年右月，只出现有聊天记录的
     年和月，从记录现算；月份不显示条数），没有「选择年月」按钮；
     确定整页左滑进日历，有聊天的日子标条数并逐个淡入亮起；
     日历顶部只一个「YYYY年M月 ▾」按钮（标题与切换合并），
     点它右滑回滚轮；取消不改。左右翻月箭头已去掉。 */
  const renderDate = () => {
    const monthsData = chatMonths.data?.months ?? [];
    const years = Array.from(new Set(monthsData.map((m) => m.year))).sort(
      (a, b) => a - b,
    );
    const latest = monthsData[monthsData.length - 1];
    const draftValid =
      wheelDraft !== null &&
      monthsData.some(
        (m) => m.year === wheelDraft.y && m.month === wheelDraft.m,
      );
    const sel = draftValid
      ? wheelDraft
      : latest
        ? { y: latest.year, m: latest.month }
        : null;
    const pageClass =
      dateDir === "forward"
        ? "date-page-forward"
        : dateDir === "back"
          ? "date-page-back"
          : "fade-in";

    if (datePage === "wheel") {
      if (chatMonths.isPending) {
        return (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            正在加载日期…
          </p>
        );
      }
      if (chatMonths.isError) {
        return (
          <div className="py-12 text-center">
            <p className="text-sm text-[#fda4af]">日期没加载出来</p>
            <button
              type="button"
              onClick={() => void chatMonths.refetch()}
              className="date-btn mt-3 rounded-full px-4 py-2 text-sm font-bold text-white transition-transform active:scale-95"
              style={{ background: "linear-gradient(120deg,#8b5cf6,#06b6d4)" }}
            >
              重新加载
            </button>
          </div>
        );
      }
      if (!sel) {
        return (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            还没有聊天记录，聊过之后这里会出现可以选的年月
          </p>
        );
      }
      const monthsOfYear = monthsData
        .filter((m) => m.year === sel.y)
        .map((m) => m.month);
      const pickYear = (y: number) => {
        const months = monthsData
          .filter((m) => m.year === y)
          .map((m) => m.month);
        if (months.length === 0) return;
        // 换年后右边月份刷新：原来选的月在新年份有聊天就保留，
        // 没有就自动落到离它最近的有聊天月份。
        const keep = months.includes(sel.m)
          ? sel.m
          : months.reduce((best, m) =>
              Math.abs(m - sel.m) < Math.abs(best - sel.m) ? m : best,
            );
        setWheelDraft({ y, m: keep });
      };
      return (
        <div key="wheel" className={pageClass}>
          <div
            className="relative select-none rounded-[26px] px-3 pb-2 pt-3"
            style={{
              background: "rgba(10,16,38,0.5)",
              border: "1px solid rgba(140,160,220,0.16)",
            }}
          >
            {/* 中间选中带：横跨年/月两列，只有柔和渐变底，
                不描边框——滚动时不闪框（群主定版） */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-3 top-1/2 h-[46px] -translate-y-[calc(50%-12px)] rounded-2xl"
              style={{
                background:
                  "linear-gradient(120deg, rgba(139,92,246,0.34), rgba(99,102,241,0.26) 55%, rgba(6,182,212,0.26))",
                boxShadow: "0 8px 24px rgba(99,102,241,0.28)",
              }}
            />
            <div className="relative flex gap-2">
              <WheelColumn
                label="年"
                items={years.map((y) => ({ value: y, text: `${y}年` }))}
                selectedValue={sel.y}
                onSelect={pickYear}
              />
              <WheelColumn
                label="月"
                items={monthsOfYear.map((m) => ({
                  value: m,
                  text: `${m}月`,
                }))}
                selectedValue={sel.m}
                onSelect={(m) => setWheelDraft({ y: sel.y, m })}
              />
            </div>
          </div>
          <p className="mt-3 text-center text-xs text-[var(--dim)]">
            上下滑动选择，只显示有聊天记录的年月
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              aria-label="取消选择年月，不做改动"
              onClick={() => {
                if (dateVisitedCalendar) {
                  setWheelDraft(null);
                  setDateDir("back");
                  setDatePage("calendar");
                } else {
                  openView("home");
                }
              }}
              className="date-btn flex-1 select-none rounded-full py-3 font-bold text-[var(--dim)] transition-transform active:scale-[0.98]"
              style={{
                background: "rgba(10,16,38,0.55)",
                border: "1px solid rgba(140,160,220,0.25)",
              }}
            >
              取消
            </button>
            <button
              type="button"
              aria-label={`确定，查看${sel.y}年${sel.m}月的日历`}
              onClick={() => {
                setMonthCursor({ y: sel.y, m: sel.m - 1 });
                setDateVisitedCalendar(true);
                setDateDir("forward");
                setDatePage("calendar");
              }}
              className="date-btn num-font flex-1 select-none rounded-full py-3 font-extrabold text-white transition-transform active:scale-[0.98]"
              style={{
                background:
                  "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
                boxShadow: "0 10px 28px rgba(99,102,241,0.45)",
              }}
            >
              确定
            </button>
          </div>
        </div>
      );
    }

    const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
    const firstWeekday = (new Date(cursor.y, cursor.m, 1).getDay() + 6) % 7;
    const byDay = new Map<number, { firstMessageId: number; count: number }>();
    for (const d of month.data?.days ?? []) {
      const date = new Date(d.dayIndex * 86400000);
      if (date.getUTCFullYear() === cursor.y && date.getUTCMonth() === cursor.m) {
        byDay.set(date.getUTCDate(), {
          firstMessageId: d.firstMessageId,
          count: d.count,
        });
      }
    }
    const isCurrentMonth =
      cursor.y === today.getFullYear() && cursor.m === today.getMonth();
    const chatDayOrder = new Map<number, number>();
    Array.from(byDay.keys())
      .sort((a, b) => a - b)
      .forEach((day, i) => chatDayOrder.set(day, i));
    return (
      <div key={`calendar-${cursor.y}-${cursor.m}`} className={pageClass}>
        <div className="flex justify-center">
          <button
            type="button"
            aria-label={`当前 ${cursor.y}年${cursor.m + 1}月，点按回到年月选择`}
            onClick={() => {
              setWheelDraft({ y: cursor.y, m: cursor.m + 1 });
              setDateDir("back");
              setDatePage("wheel");
            }}
            className="date-btn num-font flex select-none items-center gap-1.5 rounded-full px-5 py-2 text-[17px] font-extrabold text-white transition-transform active:scale-95"
            style={{
              background: "rgba(10,16,38,0.55)",
              border: "1px solid rgba(140,160,220,0.28)",
              boxShadow: "0 8px 22px rgba(1,3,14,0.4)",
            }}
          >
            <span aria-live="polite">
              {cursor.y}年{cursor.m + 1}月
            </span>
            <span aria-hidden className="text-[11px] text-[var(--dim)]">
              ▾
            </span>
          </button>
        </div>
        <div
          className="mt-4 grid grid-cols-7 gap-1.5 text-center text-xs font-bold"
          aria-hidden
        >
          {["一", "二", "三", "四", "五", "六", "日"].map((w, i) => (
            <span
              key={w}
              className="py-1"
              style={{
                color:
                  i >= 5
                    ? "rgba(196,181,253,0.85)"
                    : "rgba(167,180,212,0.8)",
              }}
            >
              {w}
            </span>
          ))}
        </div>
        {month.isPending || overview.isPending ? (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            正在加载日历…
          </p>
        ) : month.isError ? (
          <div className="py-12 text-center">
            <p className="text-sm text-[#fda4af]">日历没加载出来</p>
            <button
              type="button"
              onClick={() => void month.refetch()}
              className="date-btn mt-3 rounded-full px-4 py-2 text-sm font-bold text-white transition-transform active:scale-95"
              style={{ background: "linear-gradient(120deg,#8b5cf6,#06b6d4)" }}
            >
              重新加载
            </button>
          </div>
        ) : (
          <>
            <div
              className="grid grid-cols-7 gap-1.5"
              role="group"
              aria-label={`${cursor.y}年${cursor.m + 1}月日历`}
            >
              {Array.from({ length: firstWeekday }, (_, i) => (
                <span key={`blank-${i}`} aria-hidden />
              ))}
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map(
                (day) => {
                  const info = byDay.get(day);
                  const isToday = isCurrentMonth && day === today.getDate();
                  const order = chatDayOrder.get(day) ?? 0;
                  return (
                    <button
                      key={day}
                      type="button"
                      disabled={!info}
                      onClick={() => info && onJump(info.firstMessageId)}
                      aria-label={
                        info
                          ? `${cursor.y}年${cursor.m + 1}月${day}日，有 ${info.count} 条聊天，定位到当天最早一条`
                          : `${cursor.y}年${cursor.m + 1}月${day}日，没有聊天`
                      }
                      className={`date-btn num-font flex aspect-[0.92] select-none flex-col items-center justify-center rounded-[18px] transition-transform enabled:active:scale-90 disabled:cursor-default ${
                        info ? "cal-day-in" : ""
                      }`}
                      style={
                        info
                          ? {
                              background:
                                "linear-gradient(150deg, rgba(139,92,246,0.42), rgba(79,70,229,0.3) 55%, rgba(14,22,50,0.7))",
                              border: "1px solid rgba(167,139,250,0.35)",
                              boxShadow:
                                "0 6px 18px rgba(76,29,149,0.35), inset 0 1px 0 rgba(255,255,255,0.14)",
                              color: "#fff",
                              animationDelay: `${Math.min(order * 55, 660)}ms`,
                            }
                          : { color: "rgba(167,180,212,0.36)" }
                      }
                    >
                      <span
                        className="leading-none"
                        style={{
                          fontSize: info ? 17 : 15,
                          fontWeight: info ? 800 : 500,
                        }}
                      >
                        {day}
                      </span>
                      <span className="mt-1.5 flex h-3 items-center text-[10px] font-semibold leading-none">
                        {info ? (
                          <span style={{ color: "#c7d2fe" }}>
                            {info.count} 条
                          </span>
                        ) : isToday ? (
                          <span style={{ color: "rgba(196,181,253,0.75)" }}>
                            今天
                          </span>
                        ) : (
                          ""
                        )}
                      </span>
                    </button>
                  );
                },
              )}
            </div>
            <p className="mt-4 text-center text-xs text-[var(--dim)]">
              {byDay.size > 0
                ? "亮色的日子有聊天，点一下跳到那天最早一条并高亮；灰色日子没有聊天"
                : "这个月没有聊天记录，点上面的年月换一个月"}
            </p>
          </>
        )}
      </div>
    );
  };

  const renderHome = () => {
    const q = debouncedQuery;
    const tiles: {
      view: RecordView;
      label: string;
      sub: string;
      icon: ReactNode;
    }[] = [
      {
        view: "date",
        label: "日期",
        sub: "按天找聊天",
        icon: (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect x="3" y="5" width="18" height="16" rx="3" stroke="currentColor" strokeWidth="1.9" />
            <path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        ),
      },
      {
        view: "image",
        label: "图片",
        sub: overview.data ? `${overview.data.imageCount} 张` : "全部图片",
        icon: (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
            <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.9" />
            <circle cx="8.5" cy="10" r="1.6" fill="currentColor" />
            <path d="m5 17 4.5-4.5 3 3L16 12l3 3" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
          </svg>
        ),
      },
      {
        view: "file",
        label: "文件",
        sub: overview.data ? `${overview.data.fileCount} 个` : "全部文件",
        icon: (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path d="M7 3h7l4 4v14H7z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
            <path d="M14 3v4h4" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
          </svg>
        ),
      },
    ];
    return (
      <div>
        <div className="relative">
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden
            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--dim)]"
          >
            <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
            <path d="m20 20-3.8-3.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <label htmlFor="top-record-search" className="sr-only">
            搜索全部对话
          </label>
          <input
            {...FIELDS.searchMessages.query}
            id="top-record-search"
            aria-label="搜索全部对话"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索全部对话…"
            className="w-full rounded-full py-2.5 pl-11 pr-11 outline-none"
            style={fieldStyle}
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90"
              style={{ background: "rgba(140,160,220,0.14)" }}
            >
              ×
            </button>
          )}
        </div>

        {q ? (
          search.isPending ? (
            <p className="py-10 text-center text-sm text-[var(--dim)]">搜索中…</p>
          ) : search.isError ? (
            <div className="py-10 text-center">
              <p className="text-sm text-[#fda4af]">搜索没成功</p>
              <button
                type="button"
                onClick={() => void search.refetch()}
                className="mt-3 rounded-full px-4 py-2 text-sm font-bold text-white transition-transform active:scale-95"
                style={{ background: "linear-gradient(120deg,#8b5cf6,#06b6d4)" }}
              >
                重新搜索
              </button>
            </div>
          ) : (search.data?.messages.length ?? 0) === 0 ? (
            <p className="py-10 text-center text-sm text-[var(--dim)]">
              没有找到含「{q}」的对话
            </p>
          ) : (
            <div>
              <p className="mt-3 text-xs font-semibold text-[var(--dim)]" aria-live="polite">
                含「{q}」的对话共 {search.data?.total ?? 0} 条
                {(search.data?.total ?? 0) > (search.data?.messages.length ?? 0)
                  ? `，先显示最近 ${search.data?.messages.length ?? 0} 条`
                  : ""}
                ，点一条定位回聊天
              </p>
              <ul className="mt-2 flex flex-col gap-2">
                {[...(search.data?.messages ?? [])].reverse().map((msg) => {
                  const author = recordAuthor(memberById, msg.authorId);
                  return (
                    <li key={msg.id}>
                      <button
                        type="button"
                        onClick={() => onJump(msg.id)}
                        aria-label={`定位到${author.displayName}的消息：${msg.text.slice(0, 30) || "附件消息"}`}
                        className="flex w-full items-start gap-3 rounded-3xl px-3.5 py-2.5 text-left transition-transform active:scale-[0.99]"
                        style={{
                          background: "rgba(10,16,38,0.5)",
                          border: "1px solid rgba(140,160,220,0.16)",
                        }}
                      >
                        <Avatar member={author} size={38} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] font-bold">
                            {highlightKeyword(author.displayName, q)}
                            <span className="ml-2 font-normal text-[var(--dim)]">
                              {formatDayLabel(msg.createdAt)}
                            </span>
                          </span>
                          {msg.text && (
                            <span className="mt-0.5 block break-words text-sm leading-relaxed text-[var(--dim)]">
                              {highlightKeyword(searchSnippet(msg.text, q), q)}
                            </span>
                          )}
                          {msg.attachments.length > 0 && (
                            <span className="mt-1.5 flex flex-wrap gap-1.5">
                              {msg.attachments.map((att) =>
                                att.kind === "image" ? (
                                  <img
                                    key={att.id}
                                    src={att.thumbUrl ?? att.url}
                                    alt=""
                                    loading="lazy"
                                    onError={(e) => {
                                      const el = e.currentTarget;
                                      if (att.thumbUrl && !el.src.endsWith(att.url.replace("./", "/"))) {
                                        el.src = att.url;
                                      }
                                    }}
                                    className="h-11 w-11 rounded-xl object-cover"
                                    style={{ border: "1px solid rgba(150,168,255,0.3)" }}
                                  />
                                ) : (
                                  <span
                                    key={att.id}
                                    className="inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-[#c7d2fe]"
                                    style={{
                                      background: "rgba(99,102,241,0.22)",
                                      border: "1px solid rgba(150,168,255,0.3)",
                                    }}
                                  >
                                    <span className="max-w-[10rem] truncate">{att.name}</span>
                                    <span className="shrink-0 text-[var(--dim)]">
                                      {formatBytes(att.size)}
                                    </span>
                                  </span>
                                ),
                              )}
                            </span>
                          )}
                        </span>
                        <span aria-hidden className="shrink-0 pt-1 text-xs font-semibold text-[var(--dim)]">
                          定位 ›
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        ) : (
          <div>
            <p className="mt-4 text-center text-xs font-semibold tracking-wide text-[var(--dim)]">
              搜索指定内容
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {tiles.map((tile) => (
                <button
                  key={tile.view}
                  type="button"
                  onClick={() => openView(tile.view)}
                  aria-label={`打开${tile.label}记录`}
                  className="flex flex-col items-center gap-1.5 rounded-3xl px-3 py-4 text-[#c7d2fe] transition-transform active:scale-[0.97]"
                  style={{
                    background: "rgba(10,16,38,0.5)",
                    border: "1px solid rgba(140,160,220,0.16)",
                  }}
                >
                  {tile.icon}
                  <span className="text-[15px] font-bold text-[var(--text)]">
                    {tile.label}
                  </span>
                  <span className="text-xs text-[var(--dim)]">{tile.sub}</span>
                </button>
              ))}
              <button
                type="button"
                disabled
                aria-label="记忆，未来加入"
                className="flex cursor-default flex-col items-center gap-1.5 rounded-3xl px-3 py-4 opacity-45"
                style={{
                  background: "rgba(10,16,38,0.35)",
                  border: "1px solid rgba(140,160,220,0.1)",
                  color: "var(--dim)",
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path d="M5 4h11l3 3v13H5z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                  <path d="M9 9h6M9 13h6M9 17h4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
                <span className="text-[15px] font-bold">记忆</span>
                <span className="text-xs">未来加入</span>
              </button>
            </div>
            {overview.isError && (
              <p className="mt-3 text-center text-xs text-[#fda4af]">
                计数没加载出来，分类照常能打开
              </p>
            )}
            {(overview.data?.demoMessageCount ?? 0) > 0 && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  aria-label={`清除演示数据，共 ${overview.data?.demoMessageCount ?? 0} 条演示消息`}
                  onClick={() => setConfirmClearDemo(true)}
                  className="rounded-full px-4 py-2 text-[13px] font-bold text-[#fda4af] transition-transform active:scale-95"
                  style={{
                    background: "rgba(244,63,94,0.1)",
                    border: "1px solid rgba(244,63,94,0.32)",
                  }}
                >
                  清除演示数据（{overview.data?.demoMessageCount ?? 0} 条）
                </button>
                <p className="mt-1.5 text-xs text-[var(--dim)]">
                  带【演示】标记的是虚构记录，测完清除，真实记录不动
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const subTitle =
    view === "date"
      ? "日期"
      : view === "image"
        ? `图片${images.data ? ` · ${images.data.total} 张` : ""}`
        : view === "file"
          ? `文件${files.data ? ` · ${files.data.total} 个` : ""}`
          : "记录";

  return (
    <ModalShell label="记录" onClose={onClose} wide>
      {view === "home" ? (
        <PanelHeader
          title="记录"
          subtitle={
            overview.data
              ? `共 ${overview.data.totalMessages} 条对话 · 图片 ${overview.data.imageCount} · 文件 ${overview.data.fileCount}`
              : "搜索全部对话，或按分类查找"
          }
          onClose={onClose}
        />
      ) : (
        <div className="mb-4 flex items-center gap-2">
          <button
            type="button"
            aria-label="返回记录首页"
            onClick={() => openView("home")}
            className="flex shrink-0 items-center gap-0.5 rounded-full py-1.5 pl-2 pr-3 text-sm font-bold text-[var(--dim)] transition-transform active:scale-95"
            style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.2)" }}
          >
            <span aria-hidden className="text-base leading-none">‹</span> 返回
          </button>
          <h2 className="min-w-0 flex-1 truncate text-lg font-extrabold">
            {subTitle}
          </h2>
          {(view === "image" || view === "file") && (
            <button
              type="button"
              aria-pressed={multiKind === view}
              onClick={() =>
                multiKind === view ? exitMulti() : (setMultiKind(view), setSelectedIds([]))
              }
              className="shrink-0 rounded-full px-3.5 py-1.5 text-sm font-bold transition-transform active:scale-95"
              style={
                multiKind === view
                  ? {
                      background: "linear-gradient(120deg,#8b5cf6,#06b6d4)",
                      color: "#fff",
                    }
                  : {
                      background: "rgba(10,16,38,0.55)",
                      border: "1px solid rgba(140,160,220,0.2)",
                      color: "var(--dim)",
                    }
              }
            >
              {multiKind === view ? "取消多选" : "多选"}
            </button>
          )}
          <button
            type="button"
            aria-label="关闭记录"
            onClick={onClose}
            className="viewer-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90"
            style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.2)" }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}

      {feedback && (
        <p
          role="status"
          className="mb-3 rounded-2xl px-3.5 py-2 text-sm font-semibold text-[#6ee7b7]"
          style={{ background: "rgba(52,230,160,0.12)", border: "1px solid rgba(52,230,160,0.3)" }}
        >
          {feedback}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="mb-3 rounded-2xl px-3.5 py-2 text-sm font-semibold text-[#fda4af]"
          style={{ background: "rgba(244,63,94,0.12)", border: "1px solid rgba(244,63,94,0.32)" }}
        >
          {error}
        </p>
      )}

      {view === "home" && renderHome()}
      {view === "date" && renderDate()}
      {view === "image" && renderAttachments("image")}
      {view === "file" && renderAttachments("file")}

      {/* 图片放大：与聊天框同一查看器，下载到本地 / 删除 / 定位到聊天 */}
      {viewer && (
        <ImageViewer
          name={viewer.name}
          url={viewer.url}
          meta={`${recordAuthor(memberById, viewer.authorId).displayName} · ${formatRecordDateTime(viewer.createdAt)} · ${formatBytes(viewer.originalSize ?? viewer.size)}`}
          onClose={() => setViewer(null)}
          showCloseButton
          closeOnBackdrop
          gestures={false}
        >
          <button
            type="button"
            disabled={downloading}
            onClick={() => void runDownload([viewer])}
            aria-label={`下载真原图 ${viewer.originalName ?? viewer.name} 到本地`}
            className="flex-1 rounded-full py-3 font-bold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
            style={{ background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)" }}
          >
            {downloading ? "下载中…" : "下载"}
          </button>
          {/* 清空对话保留的图片所在消息已删，不给定位（点了也找不到） */}
          {viewer.messageExists && (
            <button
              type="button"
              onClick={() => onJump(viewer.messageId)}
              aria-label="定位到这张图片所在的聊天"
              className="flex-1 rounded-full py-3 font-bold text-white transition-transform active:scale-[0.98]"
              style={{ background: "rgba(255,255,255,0.14)", border: "1px solid rgba(255,255,255,0.25)" }}
            >
              定位到聊天
            </button>
          )}
          <button
            type="button"
            onClick={() => setConfirmDelete({ ids: [viewer.id], kind: "image" })}
            aria-label={`删除图片 ${viewer.name}`}
            className="flex-1 rounded-full py-3 font-bold text-[#fda4af] transition-transform active:scale-[0.98]"
            style={{ background: "rgba(120,30,55,0.55)", border: "1px solid rgba(253,164,175,0.45)" }}
          >
            删除
          </button>
        </ImageViewer>
      )}

      {/* 文件信息：与聊天框同一张卡，记录里多一个定位到聊天 */}
      {fileInfo && (
        <FileInfoDialog
          info={{
            name: fileInfo.name,
            size: fileInfo.size,
            mimeType: fileInfo.mimeType,
            authorName: recordAuthor(memberById, fileInfo.authorId).displayName,
            createdAt: fileInfo.createdAt,
            messageText: fileInfo.messageText,
            status: fileInfo.status,
            error: fileInfo.error,
          }}
          downloading={downloading}
          onDownload={() => void runDownload([fileInfo])}
          onJump={
            fileInfo.messageExists
              ? () => onJump(fileInfo.messageId)
              : undefined
          }
          onDelete={() => setConfirmDelete({ ids: [fileInfo.id], kind: "file" })}
          onClose={() => setFileInfo(null)}
          showCloseButton
          closeOnBackdrop
          showBottomClose={false}
        />
      )}

      {/* 删除确认：单个/批量同一套 */}
      {confirmDelete &&
        createPortal(
        <div
          className="fade-in fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-3 pb-safe-offset-3 sm:items-center"
          role="alertdialog"
          aria-modal="true"
          aria-label="确认删除"
          onClick={() => !deleteMutation.isPending && setConfirmDelete(null)}
        >
          <div
            className="modal-in w-full max-w-sm rounded-[26px] p-5 text-center"
            style={overlayPanel}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-extrabold">
              删除这{confirmDelete.ids.length > 1 ? ` ${confirmDelete.ids.length} 个` : "个"}
              {confirmDelete.kind === "image" ? "图片" : "文件"}？
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              云端原件同步删除，聊天里也会消失，另一端同步。
              所在消息没文字时，整条消息一并删掉。
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => setConfirmDelete(null)}
                className="flex-1 rounded-full py-3 font-bold text-[var(--dim)] transition-transform active:scale-[0.98] disabled:opacity-50"
                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(confirmDelete.ids)}
                aria-label={`确认删除 ${confirmDelete.ids.length} 个${confirmDelete.kind === "image" ? "图片" : "文件"}`}
                className="flex-1 rounded-full py-3 font-extrabold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
                style={{
                  background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                  boxShadow: "0 8px 24px rgba(225,29,72,0.45)",
                }}
              >
                {deleteMutation.isPending ? "删除中…" : "确认删除"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
        )}

      {/* 清除演示数据确认：只删演示，真实记录不动 */}
      {confirmClearDemo &&
        createPortal(
        <div
          className="fade-in fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-3 pb-safe-offset-3 sm:items-center"
          role="alertdialog"
          aria-modal="true"
          aria-label="确认清除演示数据"
          onClick={() => !clearDemoMutation.isPending && setConfirmClearDemo(false)}
        >
          <div
            className="modal-in w-full max-w-sm rounded-[26px] p-5 text-center"
            style={overlayPanel}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-extrabold">清除全部演示数据？</h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              只删带【演示】标记的 {overview.data?.demoMessageCount ?? 0} 条虚构消息和{" "}
              {overview.data?.demoAttachmentCount ?? 0} 个演示图片/文件（含云端原件），
              真实聊天记录和真实附件不动，另一端同步消失。
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                disabled={clearDemoMutation.isPending}
                onClick={() => setConfirmClearDemo(false)}
                className="flex-1 rounded-full py-3 font-bold text-[var(--dim)] transition-transform active:scale-[0.98] disabled:opacity-50"
                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
              >
                取消
              </button>
              <button
                type="button"
                disabled={clearDemoMutation.isPending}
                onClick={() => clearDemoMutation.mutate()}
                aria-label="确认清除演示数据"
                className="flex-1 rounded-full py-3 font-extrabold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
                style={{
                  background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                  boxShadow: "0 8px 24px rgba(225,29,72,0.45)",
                }}
              >
                {clearDemoMutation.isPending ? "清除中…" : "确认清除"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
        )}
    </ModalShell>
  );
}

/* +号「聊天记录」：只一个搜索框搜文字（不分图片/文件页），
   搜出含该词的对话及图片名/文件名相同的对话，关键词高亮；
   列表显示全部对话，带图片/文件的消息只显示名称、不显示
   图片本身；不做定位按钮/标签，点对话直接定位回聊天高亮。
   只查找定位，不删除不下载（那归顶部「记录」）。 */
function HighlightText({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: ReactNode[] = [];
  let at = 0;
  let key = 0;
  for (;;) {
    const hit = lower.indexOf(needle, at);
    if (hit < 0) break;
    if (hit > at) parts.push(text.slice(at, hit));
    parts.push(
      <mark
        key={key++}
        className="rounded px-0.5 font-bold text-white"
        style={{ background: "linear-gradient(120deg,#8b5cf6,#06b6d4)" }}
      >
        {text.slice(hit, hit + needle.length)}
      </mark>,
    );
    at = hit + needle.length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts.length > 0 ? parts : text}</>;
}

function RecordsPanel({
  messages,
  totalMessages,
  memberById,
  onClose,
  onJump,
}: {
  messages: Message[];
  totalMessages: number;
  memberById: Map<string, Member>;
  onClose: () => void;
  onJump: (id: number) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim();
  // 搜索查全部历史（服务端）：正文、成员名、图片名/文件名都算
  // 文字匹配；空搜索返回全部对话，不只已加载窗口。
  const search = useQuery({
    queryKey: ["chat-record-search", q],
    queryFn: () => api.searchMessages({ query: q }),
    staleTime: 5_000,
  });
  const filtered = search.data?.messages ?? (q ? [] : messages);
  const shownTotal = search.data?.total ?? totalMessages;
  return (
    <ModalShell label="聊天记录" onClose={onClose} wide>
      <PanelHeader
        title="聊天记录"
        subtitle={`共 ${shownTotal} 条消息`}
        onClose={onClose}
      />
      <label htmlFor="chat-record-search" className="sr-only">
        搜索聊天记录
      </label>
      <input
        {...FIELDS.searchMessages.query}
        id="chat-record-search"
        aria-label="搜索聊天记录"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="搜索文字…"
        className="w-full rounded-full px-4 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
        style={fieldStyle}
      />
      {search.isPending && !search.data ? (
        <p className="py-10 text-center text-sm text-[var(--dim)]">搜索中…</p>
      ) : filtered.length === 0 ? (
        <p className="py-10 text-center text-sm text-[var(--dim)]">
          {totalMessages === 0 ? "还没有聊天记录" : "没有找到匹配的对话"}
        </p>
      ) : (
        <ul className="mt-3 flex max-h-[52dvh] flex-col gap-2 overflow-y-auto pr-1">
          {[...filtered].reverse().map((msg) => {
            const author =
              msg.authorId === "system"
                ? systemAuthor()
                : msg.authorId === "map"
                  ? { ...systemAuthor(), id: "map", displayName: "高德地图" }
                  : (memberById.get(msg.authorId) ??
                    removedAuthor(msg.authorId));
            const bodyText =
              msg.authorId === "map" && msg.mapCard
                ? msg.mapCard.title
                : msg.text;
            return (
              <li key={msg.id}>
                <button
                  type="button"
                  onClick={() => onJump(msg.id)}
                  aria-label={`${author.displayName}的消息：${(bodyText || (msg.attachments[0]?.name ?? "")).slice(0, 30)}`}
                  className="msg-menu-btn flex w-full items-start gap-3 rounded-3xl px-3.5 py-2.5 text-left transition-transform active:scale-[0.99]"
                  style={{
                    background: "rgba(10,16,38,0.5)",
                    border: "1px solid rgba(140,160,220,0.16)",
                  }}
                >
                  <Avatar member={author} size={38} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-bold">
                      <HighlightText text={author.displayName} query={q} />
                      <span className="ml-2 font-normal text-[var(--dim)]">
                        {formatDayLabel(msg.createdAt)}
                      </span>
                    </span>
                    {bodyText && (
                      <span className="mt-0.5 block truncate text-sm text-[var(--dim)]">
                        <HighlightText text={bodyText} query={q} />
                      </span>
                    )}
                    {/* 带图片/文件的消息只显示名称，不显示图片本身 */}
                    {(msg.attachments ?? []).map((attachment) => (
                      <span
                        key={attachment.id}
                        className="mt-0.5 flex items-center gap-1.5 truncate text-sm text-[var(--dim)]"
                      >
                        {attachment.kind === "image" ? (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                            <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.9" />
                            <circle cx="8.5" cy="10" r="1.6" fill="currentColor" />
                            <path d="m5 17 4.5-4.5 3 3L16 12l3 3" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                          </svg>
                        ) : (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                            <path d="M7 3h7l4 4v14H7z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                            <path d="M14 3v4h4" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                          </svg>
                        )}
                        <span className="min-w-0 truncate">
                          <HighlightText text={attachment.name} query={q} />
                        </span>
                      </span>
                    ))}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </ModalShell>
  );
}

/* ---------- +号群聊设置 ----------
   只剩两块（胶囊卡片风，与顶部总设置同一套）：
   讨论模式——点胶囊选择启用哪种模式，只选择、不改规则
   （规则在顶部总设置改）；切换后顶部只读讨论模式提醒与
   总设置讨论模式卡片高亮同步显示同一当前模式（三边同源，
   同一 discussionMethod 字段）。
   消息——总对话条数 + 清空对话：点开展开选择，全部清空
   一键全选或按成员勾选（每人标条数），确认后连云端对话
   一起清，图片和文件保留在顶部记录。
   群聊标题、移除按钮文字已迁顶部总设置，插队队列在成员
   面板，这里都不再出现。 */
function SettingsPanel({
  data,
  onClose,
  onSelectMethod,
  onClear,
  clearPending,
}: {
  data: State;
  onClose: () => void;
  onSelectMethod: (method: DiscussionMethod) => void;
  onClear: (authorIds: string[] | null, label: string) => void;
  clearPending: boolean;
}) {
  const [clearOpen, setClearOpen] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const wasClearingRef = useRef(false);
  // 清空请求结束后收起选择区并清掉勾选（成功失败都收，
  // 结果由顶部提示说明，条数已按服务端最新状态刷新）。
  useEffect(() => {
    if (clearPending) {
      wasClearingRef.current = true;
      return;
    }
    if (wasClearingRef.current) {
      wasClearingRef.current = false;
      setConfirmClear(false);
      setClearOpen(false);
      setSelectedKeys(new Set());
    }
  }, [clearPending]);
  useEffect(() => {
    if (!confirmClear) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setConfirmClear(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [confirmClear]);

  const currentMethod =
    DISCUSSION_METHODS.find(
      (m) => m.name === data.settings.discussionMethod,
    ) ?? DISCUSSION_METHODS[0];
  const total = data.stats.totalMessages;

  // 按成员勾选的行：席位按席位顺序，只列有对话的；系统提示/
  // 高德地图/已移除成员等非席位作者有对话时也各成一行
  // （已移除的多个作者合并一行），全部清空才真的全清。
  type ClearRow = {
    key: string;
    label: string;
    authorIds: string[];
    count: number;
    member: Member | null;
  };
  const countByAuthor = new Map(
    (data.stats.authorCounts ?? []).map((row) => [row.authorId, row.count]),
  );
  const clearRows: ClearRow[] = [];
  for (const member of data.members) {
    const count = countByAuthor.get(member.id) ?? 0;
    if (count > 0) {
      clearRows.push({
        key: member.id,
        label: member.displayName,
        authorIds: [member.id],
        count,
        member,
      });
      countByAuthor.delete(member.id);
    }
  }
  const removedIds: string[] = [];
  let removedCount = 0;
  for (const [authorId, count] of countByAuthor) {
    if (count <= 0) continue;
    if (authorId === "system" || authorId === "map") {
      clearRows.push({
        key: authorId,
        label: authorId === "system" ? "系统提示" : "高德地图",
        authorIds: [authorId],
        count,
        member: null,
      });
    } else {
      removedIds.push(authorId);
      removedCount += count;
    }
  }
  if (removedCount > 0) {
    clearRows.push({
      key: "__removed__",
      label: "已移除成员",
      authorIds: removedIds,
      count: removedCount,
      member: null,
    });
  }
  const selectedRows = clearRows.filter((row) => selectedKeys.has(row.key));
  const selectedCount = selectedRows.reduce((sum, row) => sum + row.count, 0);
  const allSelected =
    clearRows.length > 0 && selectedRows.length === clearRows.length;
  const toggleRow = (key: string) =>
    setSelectedKeys((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const toggleAll = () =>
    setSelectedKeys(
      allSelected ? new Set() : new Set(clearRows.map((row) => row.key)),
    );
  const confirmLabel = allSelected
    ? "全部对话"
    : `${selectedRows.map((row) => row.label).join("、")}的对话`;

  const cardClass =
    "settings-slide flex flex-col rounded-3xl border border-[rgba(140,160,220,0.18)] p-4 hover:border-[rgba(150,140,255,0.5)]";
  const cardStyle: CSSProperties = {
    background:
      "linear-gradient(155deg, rgba(38,52,98,0.55), rgba(13,19,44,0.6))",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08)",
  };
  const checkBox = (checked: boolean, partial = false) => (
    <span
      aria-hidden
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-all"
      style={
        checked || partial
          ? {
              background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
              border: "1px solid rgba(253,164,175,0.7)",
              boxShadow: "0 4px 12px rgba(225,29,72,0.45)",
            }
          : {
              background: "rgba(10,16,38,0.55)",
              border: "1.5px solid rgba(140,160,220,0.4)",
            }
      }
    >
      {checked ? (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path
            d="m5 13 4 4L19 7"
            stroke="#fff"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : partial ? (
        <span className="h-[2.5px] w-3 rounded-full bg-white" />
      ) : null}
    </span>
  );

  return (
    <ModalShell label="群聊设置" onClose={onClose}>
      <div className="general-settings">
        <PanelHeader title="群聊设置" onClose={onClose} />

        {/* 讨论模式：胶囊三选一，点哪个启用哪个，只选择不改规则 */}
        <section aria-label="讨论模式" className={cardClass} style={cardStyle}>
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-white"
              style={{
                background: "linear-gradient(140deg,#22d3ee,#3b82f6)",
                boxShadow:
                  "0 6px 16px rgba(56,150,248,0.45), inset 0 1px 0 rgba(255,255,255,0.45)",
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4 6h16M4 12h10M4 18h13"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <p className="text-[15px] font-bold">讨论模式</p>
          </div>
          <p className="mt-2 text-xs text-[var(--dim)] sm:text-[13px]">
            点胶囊选择启用哪种模式，规则在顶部设置里改
          </p>
          <div
            className="mt-3 flex gap-2"
            role="radiogroup"
            aria-label="选择启用讨论模式"
          >
            {DISCUSSION_METHODS.map((method) => {
              const active = data.settings.discussionMethod === method.name;
              return (
                <button
                  key={method.name}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={`启用${method.name}`}
                  onClick={() => {
                    if (!active) onSelectMethod(method.name);
                  }}
                  className="msg-menu-btn settings-slide flex-1 rounded-full py-2.5 text-sm font-bold transition-transform active:scale-95"
                  style={
                    active
                      ? {
                          background: "linear-gradient(120deg,#06b6d4,#3b82f6)",
                          color: "#fff",
                          border: "1px solid rgba(125,211,252,0.7)",
                          boxShadow:
                            "0 6px 16px rgba(56,150,248,0.5), inset 0 1px 0 rgba(255,255,255,0.45)",
                        }
                      : {
                          background: "rgba(10,16,38,0.5)",
                          color: "var(--dim)",
                          border: "1px solid rgba(140,160,220,0.18)",
                        }
                  }
                >
                  {method.name.replace("讨论", "")}
                </button>
              );
            })}
          </div>
          <p className="mt-2.5 text-[13px] leading-snug text-[var(--dim)]">
            {currentMethod?.description}
          </p>
        </section>

        {/* 消息：总对话条数 + 清空对话（全部或按成员勾选） */}
        <section
          aria-label="消息"
          className={`${cardClass} mt-3`}
          style={cardStyle}
        >
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-white"
              style={{
                background: "linear-gradient(140deg,#f472b6,#a855f7)",
                boxShadow:
                  "0 6px 16px rgba(217,70,239,0.45), inset 0 1px 0 rgba(255,255,255,0.45)",
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4 7h16M9 7V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v2m3 0-0.8 12.2A2 2 0 0 1 15.2 21H8.8a2 2 0 0 1-2-1.8L6 7"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <div className="min-w-0">
              <p className="text-[15px] font-bold leading-tight">消息</p>
              <p className="text-xs text-[var(--dim)]">总对话 {total} 次</p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="min-w-0 text-[13px] leading-snug text-[var(--dim)]">
              清空对话连云端对话一起清，图片和文件保留在记录中
            </p>
            <button
              type="button"
              aria-expanded={clearOpen}
              aria-label={clearOpen ? "收起清空对话选择" : "清空对话"}
              onClick={() => setClearOpen((open) => !open)}
              disabled={total === 0 || clearPending}
              className="msg-menu-btn settings-slide shrink-0 rounded-full px-4 py-2 text-sm font-bold text-[#fda4af] transition-transform active:scale-95 disabled:opacity-40"
              style={{
                background: "rgba(120,30,55,0.3)",
                border: "1px solid rgba(253,164,175,0.45)",
              }}
            >
              {clearOpen ? "收起" : "清空对话"}
            </button>
          </div>

          {/* 展开选择：全部清空一键全选，或按成员勾选 */}
          <div
            className="settings-expand grid"
            style={{
              gridTemplateRows: clearOpen ? "1fr" : "0fr",
              opacity: clearOpen ? 1 : 0,
            }}
            aria-hidden={!clearOpen}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="pt-3">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={allSelected}
                  aria-label={`全部清空，共 ${total} 条`}
                  tabIndex={clearOpen ? 0 : -1}
                  onClick={toggleAll}
                  className="msg-menu-btn flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-transform active:scale-[0.99]"
                  style={{
                    background: "rgba(120,30,55,0.28)",
                    border: "1px solid rgba(253,164,175,0.35)",
                  }}
                >
                  {checkBox(allSelected, !allSelected && selectedRows.length > 0)}
                  <span className="flex-1 font-bold">全部清空</span>
                  <span className="text-sm text-[var(--dim)]">共 {total} 条</span>
                </button>
                <ul
                  aria-label="按成员选择要清空的对话"
                  className="chat-scroll mt-2 flex max-h-[38dvh] flex-col gap-1.5 overflow-y-auto pr-1"
                >
                  {clearRows.map((row) => {
                    const checked = selectedKeys.has(row.key);
                    return (
                      <li key={row.key}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          aria-label={`清空${row.label}的对话，共 ${row.count} 条`}
                          tabIndex={clearOpen ? 0 : -1}
                          onClick={() => toggleRow(row.key)}
                          className="msg-menu-btn flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition-transform active:scale-[0.99]"
                          style={{
                            background: checked
                              ? "rgba(120,30,55,0.32)"
                              : "rgba(10,16,38,0.5)",
                            border: `1px solid ${checked ? "rgba(253,164,175,0.45)" : "rgba(140,160,220,0.16)"}`,
                          }}
                        >
                          {checkBox(checked)}
                          {row.member ? (
                            <Avatar member={row.member} size={30} ring={false} />
                          ) : (
                            <span
                              aria-hidden
                              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-[var(--dim)]"
                              style={{
                                background: "rgba(35,48,86,0.8)",
                                border: "1px solid rgba(140,160,220,0.25)",
                              }}
                            >
                              {row.label.slice(0, 1)}
                            </span>
                          )}
                          <span className="min-w-0 flex-1 truncate font-semibold">
                            {row.label}
                          </span>
                          <span className="shrink-0 text-sm text-[var(--dim)]">
                            {row.count} 条
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-3 flex items-center gap-2">
                  <p className="min-w-0 flex-1 truncate text-[13px] text-[var(--dim)]">
                    {selectedRows.length > 0
                      ? `已选 ${selectedRows.length} 位 · 共 ${selectedCount} 条`
                      : "勾选要清空的成员"}
                  </p>
                  <button
                    type="button"
                    aria-label="取消清空选择"
                    tabIndex={clearOpen ? 0 : -1}
                    onClick={() => {
                      setClearOpen(false);
                      setSelectedKeys(new Set());
                    }}
                    className="msg-menu-btn shrink-0 rounded-full px-4 py-2 text-sm font-semibold text-[var(--dim)] transition-transform active:scale-95"
                    style={{
                      background: "rgba(10,16,38,0.55)",
                      border: "1px solid rgba(140,160,220,0.25)",
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    aria-label={`清空已选对话，共 ${selectedCount} 条`}
                    tabIndex={clearOpen ? 0 : -1}
                    onClick={() => setConfirmClear(true)}
                    disabled={selectedCount === 0 || clearPending}
                    className="msg-menu-btn shrink-0 rounded-full px-4 py-2 text-sm font-bold text-white transition-transform active:scale-95 disabled:opacity-40"
                    style={{
                      background:
                        "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                      boxShadow: "0 8px 20px rgba(225,29,72,0.45)",
                    }}
                  >
                    清空{selectedCount > 0 ? ` ${selectedCount} 条` : ""}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* 清空确认：写清清谁的多少条，图片文件保留 */}
      {confirmClear &&
        createPortal(
          <div
            className="fade-in fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-3 pb-safe-offset-3 sm:items-center"
            role="dialog"
            aria-modal="true"
            aria-label="确认清空对话"
            onClick={() => setConfirmClear(false)}
          >
            <div
              className="modal-in w-full max-w-sm rounded-[26px] p-5 text-center"
              style={overlayPanel}
              onClick={(e) => e.stopPropagation()}
            >
              <p className="text-base font-extrabold">确认清空？</p>
              <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
                将清空{confirmLabel}共 {selectedCount}{" "}
                条，连云端对话一起清；图片和文件保留在记录中。
              </p>
              <div className="mt-5 flex gap-2">
                <button
                  type="button"
                  aria-label="取消清空"
                  onClick={() => setConfirmClear(false)}
                  disabled={clearPending}
                  className="msg-menu-btn flex-1 rounded-full py-3 font-semibold text-[var(--dim)] transition-transform active:scale-[0.98] disabled:opacity-50"
                  style={{
                    background: "rgba(10,16,38,0.55)",
                    border: "1px solid rgba(140,160,220,0.25)",
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  aria-label={`确认清空${confirmLabel}共 ${selectedCount} 条`}
                  onClick={() =>
                    onClear(
                      allSelected
                        ? null
                        : selectedRows.flatMap((row) => row.authorIds),
                      confirmLabel,
                    )
                  }
                  disabled={clearPending || selectedCount === 0}
                  className="msg-menu-btn flex-1 rounded-full py-3 font-extrabold text-white transition-transform active:scale-[0.98] disabled:opacity-50"
                  style={{
                    background:
                      "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                    boxShadow: "0 8px 24px rgba(225,29,72,0.45)",
                  }}
                >
                  {clearPending ? "清空中…" : "确认清空"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </ModalShell>
  );
}

/* ---------- 规则设计「群聊」小页面 ----------
   上：已存在群聊只展示（头像/名称/备注/对话数/当前标记），
   不可点改（修改在设置里），限高上下滑，20 个不撑爆页面。
   下：创建新群聊五项——头像（小相机角标）、名称行、备注行、
   席位移除行（标签对输入框一行），携带席位放最下面。
   备注输入框固定大小：单行输入，打字内容向左缩进滚动，
   输入框绝不跟着变大。新建只带席位本身与模型接入，头像/
   角色/语气/状态重新设置，聊天/设置/模式全空白，创建后
   直接切换；每个群聊独立空间，互不串联。 */
function GroupListRows({
  groups,
  onPick,
}: {
  groups: GroupSummary[];
  // 不传 = 只展示（已存在群聊）；传了 = 可点切换（+号群聊切换）。
  onPick?: (group: GroupSummary) => void;
}) {
  return (
    <ul
      aria-label={onPick ? "可切换的群聊" : "已存在群聊"}
      className="chat-scroll mt-2 max-h-56 overflow-y-auto pr-0.5"
    >
      {groups.map((group) => {
        const inner = (
          <>
            <GroupAvatarMark
              url={group.avatarUrl}
              className="h-11 w-11 rounded-2xl"
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate text-[15px] font-bold">
                  {group.title}
                </span>
                {group.isActive && (
                  <span
                    className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold text-white"
                    style={{
                      background: "linear-gradient(120deg,#06b6d4,#3b82f6)",
                    }}
                  >
                    当前
                  </span>
                )}
              </span>
              <span className="mt-0.5 block truncate text-xs text-[var(--dim)]">
                {group.remark || "暂无备注"}
              </span>
            </span>
            <span className="shrink-0 text-right text-xs text-[var(--dim)]">
              {group.messageCount} 条对话
            </span>
          </>
        );
        const rowClass =
          "flex w-full items-center gap-3 rounded-3xl px-3 py-2.5 text-left";
        const rowStyle: CSSProperties = {
          background: group.isActive
            ? "linear-gradient(130deg, rgba(124,108,255,0.34), rgba(56,120,246,0.24))"
            : "rgba(10,16,38,0.5)",
          border: group.isActive
            ? "1px solid rgba(150,140,255,0.55)"
            : "1px solid rgba(140,160,220,0.16)",
        };
        return (
          <li key={group.id} className="mb-2 last:mb-0">
            {onPick ? (
              <button
                type="button"
                aria-label={`切换到群聊 ${group.title}`}
                aria-current={group.isActive ? "true" : undefined}
                onClick={() => onPick(group)}
                className={`${rowClass} viewer-btn transition-transform active:scale-[0.99]`}
                style={rowStyle}
              >
                {inner}
              </button>
            ) : (
              <div className={rowClass} style={rowStyle}>
                {inner}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function GroupsPanel({
  members,
  onClose,
  onCreated,
}: {
  members: Member[];
  onClose: () => void;
  onCreated: (state: State) => void;
}) {
  const groupsQuery = useQuery({
    queryKey: ["groups"],
    queryFn: () => api.listGroups({}),
  });
  const [title, setTitle] = useState("");
  const [remark, setRemark] = useState("");
  const [deleteLabel, setDeleteLabel] = useState("滚犊子");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [avatar, setAvatar] = useState<{
    dataBase64: string;
    mimeType: string;
    previewUrl: string;
  } | null>(null);
  const [formError, setFormError] = useState("");
  const avatarFileRef = useRef<HTMLInputElement>(null);
  const carryMembers = members.filter((m) => m.id !== "owner");

  const create = useMutation({
    mutationFn: () =>
      api.createGroup({
        groupTitle: title.trim(),
        groupRemark: remark.trim(),
        deleteButtonLabel: deleteLabel.trim(),
        memberIds: selectedIds,
        ...(avatar
          ? {
              avatar: {
                dataBase64: avatar.dataBase64,
                mimeType: avatar.mimeType,
              },
            }
          : {}),
      }),
    onSuccess: (next) => {
      if (avatar) URL.revokeObjectURL(avatar.previewUrl);
      onCreated(next);
    },
    onError: (e) =>
      setFormError(e instanceof Error ? e.message : "创建失败，再试一次"),
  });

  const onAvatarFile = async (file: File | undefined) => {
    if (!file) return;
    setFormError("");
    if (
      !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(
        file.type,
      )
    ) {
      setFormError("只支持 JPG、PNG、WebP 或 GIF 头像");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setFormError("头像图片太大了，请换一张小一点的");
      return;
    }
    try {
      const compressed = await compressAvatar(file);
      setAvatar((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return compressed;
      });
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "头像读取失败，再试一次");
    } finally {
      if (avatarFileRef.current) avatarFileRef.current.value = "";
    }
  };

  const labelClass =
    "w-[4.5rem] shrink-0 text-right text-sm font-bold text-[var(--dim)]";
  const inputClass =
    "settings-slide h-11 min-w-0 flex-1 rounded-full px-4 py-0 outline-none focus:shadow-[0_0_0_2px_rgba(124,108,255,0.65),0_0_18px_rgba(124,108,255,0.35)]";

  return (
    <ModalShell label="群聊" onClose={onClose}>
      <PanelHeader title="群聊" onClose={onClose} />

      <p className="text-[15px] font-bold">已存在群聊</p>
      {groupsQuery.isPending ? (
        <p className="mt-2 text-sm text-[var(--dim)]">正在读取群聊…</p>
      ) : groupsQuery.isError ? (
        <p role="alert" className="mt-2 text-sm text-[#fda4af]">
          群聊列表没读出来，关掉再打开试试
        </p>
      ) : (
        <GroupListRows groups={groupsQuery.data.groups} />
      )}

      <form
        aria-label="创建新群聊"
        className="mt-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setFormError("名称不能为空");
            return;
          }
          if (!deleteLabel.trim()) {
            setFormError("席位移除名称不能为空");
            return;
          }
          setFormError("");
          create.mutate();
        }}
      >
        <p className="text-[15px] font-bold">创建新群聊</p>

        {/* 名称行：标签对输入框一行，头像在标签与输入框之间，
            小相机角标提示可上传；三者同高对齐。 */}
        <div className="mt-3 flex items-center gap-2">
          <label htmlFor="new-group-title" className={labelClass}>
            名称
          </label>
          <button
            type="button"
            aria-label={avatar ? "更换新群聊头像" : "上传新群聊头像"}
            onClick={() => avatarFileRef.current?.click()}
            className="viewer-btn relative h-11 w-11 shrink-0 rounded-2xl transition-transform active:scale-95"
          >
            <GroupAvatarMark
              url={avatar?.previewUrl ?? null}
              className="h-11 w-11 rounded-2xl"
            />
            <span
              aria-hidden
              className="absolute right-0 bottom-0 flex h-[19px] w-[19px] items-center justify-center rounded-full text-white"
              style={{
                background: "linear-gradient(140deg,#8b5cf6,#06b6d4)",
                border: "2px solid #101736",
                boxShadow: "0 4px 10px rgba(2,4,18,0.5)",
              }}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="13" r="3.2" stroke="currentColor" strokeWidth="2.1" />
              </svg>
            </span>
          </button>
          <input
            ref={avatarFileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            aria-label="选择新群聊头像图片"
            className="sr-only"
            onChange={(e) => void onAvatarFile(e.target.files?.[0])}
          />
          <input
            {...FIELDS.createGroup.groupTitle}
            id="new-group-title"
            aria-label="新群聊名称"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (formError) setFormError("");
            }}
            placeholder="给新群聊起个名字"
            className={inputClass}
            style={fieldStyle}
          />
        </div>

        {/* 备注行：输入框固定大小（h-11、flex-1 定宽），单行
            打字内容向左缩进滚动，绝不撑大输入框；灰色提示词
            点击输入即消失（原生 placeholder）。 */}
        <div className="mt-2.5 flex items-center gap-2">
          <label htmlFor="new-group-remark" className={labelClass}>
            备注
          </label>
          <input
            {...FIELDS.createGroup.groupRemark}
            id="new-group-remark"
            type="text"
            aria-label="新群聊备注"
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            placeholder="写在群名下面那行，可不填"
            className={`${inputClass} overflow-hidden whitespace-nowrap`}
            style={fieldStyle}
          />
        </div>

        {/* 席位移除行：标签对输入框一行。 */}
        <div className="mt-2.5 flex items-center gap-2">
          <label htmlFor="new-group-delete-label" className={labelClass}>
            席位移除
          </label>
          <input
            {...FIELDS.createGroup.deleteButtonLabel}
            id="new-group-delete-label"
            type="text"
            aria-label="新群聊席位移除名称"
            value={deleteLabel}
            onChange={(e) => {
              setDeleteLabel(e.target.value);
              if (formError) setFormError("");
            }}
            placeholder="滚犊子"
            className={`${inputClass} overflow-hidden whitespace-nowrap`}
            style={fieldStyle}
          />
        </div>

        {/* 携带席位放最下面：只带席位本身与模型接入，头像/
            角色/语气/状态在新群聊重新设置。 */}
        <p className="mt-4 text-sm font-bold text-[var(--dim)]">携带席位</p>
        <div
          role="group"
          aria-label="携带席位"
          className="mt-2 flex flex-wrap gap-2"
        >
          {carryMembers.map((member) => {
            const selected = selectedIds.includes(member.id);
            return (
              <button
                key={member.id}
                type="button"
                aria-pressed={selected}
                aria-label={`携带席位 ${member.displayName}`}
                onClick={() =>
                  setSelectedIds((prev) =>
                    prev.includes(member.id)
                      ? prev.filter((id) => id !== member.id)
                      : [...prev, member.id],
                  )
                }
                className="viewer-btn flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-sm font-semibold transition-transform active:scale-95"
                style={
                  selected
                    ? {
                        background:
                          "linear-gradient(120deg, rgba(124,108,255,0.55), rgba(56,150,248,0.45))",
                        border: "1px solid rgba(170,160,255,0.75)",
                        color: "#fff",
                        boxShadow:
                          "0 6px 16px rgba(80,70,220,0.4), inset 0 1px 0 rgba(255,255,255,0.3)",
                      }
                    : {
                        background: "rgba(10,16,38,0.5)",
                        border: "1px solid rgba(140,160,220,0.2)",
                        color: "var(--dim)",
                      }
                }
              >
                <Avatar member={member} size={28} ring={false} />
                <span className="max-w-[7rem] truncate">
                  {member.displayName}
                </span>
                {selected && <span aria-hidden>✓</span>}
              </button>
            );
          })}
        </div>

        {formError && (
          <p role="alert" className="mt-3 text-sm text-[#fda4af]">
            {formError}
          </p>
        )}
        <button
          type="submit"
          disabled={create.isPending}
          className="settings-slide mt-4 w-full rounded-full py-3 text-[15px] font-bold text-white transition-transform hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
          style={{
            background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
            boxShadow:
              "0 10px 24px rgba(99,102,241,0.5), inset 0 1px 0 rgba(255,255,255,0.4)",
          }}
        >
          {create.isPending ? "创建中…" : "创建并切换"}
        </button>
      </form>
    </ModalShell>
  );
}

/* +号「群聊切换」：只切换已有群聊，不能删除、不能改名
   （创建和修改在规则设计的群聊与设置里）。列表限高上下滑。 */
function GroupSwitchPanel({
  onClose,
  onSwitched,
}: {
  onClose: () => void;
  onSwitched: (state: State) => void;
}) {
  const groupsQuery = useQuery({
    queryKey: ["groups"],
    queryFn: () => api.listGroups({}),
  });
  const [error, setError] = useState("");
  const switchGroup = useMutation({
    mutationFn: (groupId: number) => api.switchGroup({ groupId }),
    onSuccess: (next) => onSwitched(next),
    onError: (e) =>
      setError(e instanceof Error ? e.message : "切换失败，再试一次"),
  });
  return (
    <ModalShell label="群聊切换" onClose={onClose}>
      <PanelHeader title="群聊切换" onClose={onClose} />
      {groupsQuery.isPending ? (
        <p className="text-sm text-[var(--dim)]">正在读取群聊…</p>
      ) : groupsQuery.isError ? (
        <p role="alert" className="text-sm text-[#fda4af]">
          群聊列表没读出来，关掉再打开试试
        </p>
      ) : (
        <GroupListRows
          groups={groupsQuery.data.groups}
          onPick={(group) => {
            if (group.isActive) {
              onClose();
              return;
            }
            setError("");
            switchGroup.mutate(group.id);
          }}
        />
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-[#fda4af]">
          {error}
        </p>
      )}
    </ModalShell>
  );
}


/* ---------- 顶部总设置（新版） ----------
   与 +号「群聊设置」（SettingsPanel）是两个面板：这里改规则，
   那边选启用，两边当前模式高亮同步。
   这里只管三件事：群聊名称、席位移除叫法（两处改名只能在这里改，
   外部入口已去掉）、讨论模式规则。群聊名称卡输入框左边是群聊
   头像，点头像选图上传（压缩小图、乐观显示、失败回滚，同成员
   头像逻辑），保存后同步顶部左边；头像右下角有小相机角标提示
   可换图（方案一，透明线条图标），名称输入框收窄，头像与输入
   框中间留明显缝隙，头像/输入框/保存按钮三者同高上下对齐。
   讨论模式卡片下方三个显示胶囊
   （逐句/轮流/混乱）只读高亮当前启用模式（与群聊设置/顶栏选的
   同一 discussionMethod，那边改了这边同步变）；整张卡片任意处
   点击展开/收起下面三个修改入口，展开时三个显示胶囊消失、收起
   时回来；点某种只打开其设置界面改规则、绝不切换启用模式
   （选启动在 +号那边），保存后退回本面板、本面板不跟着关闭。
   展开行没有单选圆圈：当前行只保留高亮+左侧光条+›，其他行 ›。
   插队队列在成员面板、清空对话在 +号群聊设置，这里没有。 */
function GeneralSettingsPanel({
  data,
  groupTitle,
  groupAvatarUrl,
  deleteLabel,
  onClose,
  onMethod,
  onSaved,
  onOptimisticGroupAvatar,
}: {
  data: State;
  groupTitle: string;
  // 当前群头像（乐观图优先）；没上传过为 null，显示默认星标。
  groupAvatarUrl: string | null;
  deleteLabel: string;
  onClose: () => void;
  onMethod: (method: DiscussionMethod) => void;
  onSaved: (state: State) => void;
  // 选好图立即乐观换上（顶部与卡里同步）；传 null 回滚/收尾。
  onOptimisticGroupAvatar: (url: string | null) => void;
}) {
  const [titleDraft, setTitleDraft] = useState(groupTitle);
  const [remarkDraft, setRemarkDraft] = useState(data.settings.groupRemark);
  const [remarkError, setRemarkError] = useState("");
  const [remarkSaved, setRemarkSaved] = useState(false);
  const [labelDraft, setLabelDraft] = useState(deleteLabel);
  const [titleError, setTitleError] = useState("");
  const [labelError, setLabelError] = useState("");
  const [titleSaved, setTitleSaved] = useState(false);
  const [labelSaved, setLabelSaved] = useState(false);
  const [modesOpen, setModesOpen] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const groupAvatarFileRef = useRef<HTMLInputElement>(null);

  const saveTitle = useMutation({
    mutationFn: (title: string) => api.updateGroupTitle({ groupTitle: title }),
    onSuccess: (next) => {
      onSaved(next);
      setTitleError("");
      setTitleSaved(true);
    },
    onError: (e) =>
      setTitleError(e instanceof Error ? e.message : "保存失败，再试一次"),
  });
  // 群头像点选即上传：压缩后乐观换上，成功以服务端图为准同步
  // 顶部，失败回滚到已存头像并在卡里报错（同成员头像逻辑）。
  const saveGroupAvatar = useMutation({
    mutationFn: (vars: {
      dataBase64: string;
      mimeType: string;
      previewUrl: string;
    }) =>
      api.updateGroupAvatar({
        dataBase64: vars.dataBase64,
        mimeType: vars.mimeType,
      }),
    onSuccess: (next, vars) => {
      onSaved(next);
      onOptimisticGroupAvatar(null);
      setTitleError("");
      window.setTimeout(() => URL.revokeObjectURL(vars.previewUrl), 1000);
    },
    onError: (e, vars) => {
      onOptimisticGroupAvatar(null);
      URL.revokeObjectURL(vars.previewUrl);
      setTitleError(
        e instanceof Error ? e.message : "头像上传失败，再试一次",
      );
    },
    onSettled: () => setAvatarUploading(false),
  });
  const onGroupAvatarFile = async (file: File | undefined) => {
    if (!file) return;
    setTitleError("");
    if (
      !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(
        file.type,
      )
    ) {
      setTitleError("只支持 JPG、PNG、WebP 或 GIF 头像");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setTitleError("头像图片太大了，请换一张小一点的");
      return;
    }
    setAvatarUploading(true);
    try {
      const compressed = await compressAvatar(file);
      onOptimisticGroupAvatar(compressed.previewUrl);
      saveGroupAvatar.mutate(compressed);
    } catch (e) {
      setAvatarUploading(false);
      setTitleError(
        e instanceof Error ? e.message : "头像读取失败，再试一次",
      );
    } finally {
      if (groupAvatarFileRef.current) groupAvatarFileRef.current.value = "";
    }
  };
  const saveRemark = useMutation({
    mutationFn: (remark: string) =>
      api.updateGroupRemark({ groupRemark: remark }),
    onSuccess: (next) => {
      onSaved(next);
      setRemarkError("");
      setRemarkSaved(true);
    },
    onError: (e) =>
      setRemarkError(e instanceof Error ? e.message : "保存失败，再试一次"),
  });
  const saveLabel = useMutation({
    mutationFn: (label: string) =>
      api.updateDeleteButtonLabel({ deleteButtonLabel: label }),
    onSuccess: (next) => {
      onSaved(next);
      setLabelError("");
      setLabelSaved(true);
    },
    onError: (e) =>
      setLabelError(e instanceof Error ? e.message : "保存失败，再试一次"),
  });

  const cardClass =
    "settings-slide flex min-h-[152px] flex-col rounded-3xl border border-[rgba(140,160,220,0.18)] p-4 hover:border-[rgba(150,140,255,0.5)]";
  const cardStyle: CSSProperties = {
    background:
      "linear-gradient(155deg, rgba(38,52,98,0.55), rgba(13,19,44,0.6))",
    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08)",
  };
  const inputClass =
    "settings-slide min-w-0 flex-1 rounded-full px-4 py-2.5 outline-none focus:shadow-[0_0_0_2px_rgba(124,108,255,0.65),0_0_18px_rgba(124,108,255,0.35)]";

  return (
    <ModalShell label="设置" onClose={onClose}>
      <div className="general-settings">
        <PanelHeader title="设置" onClose={onClose} />

        {/* 群聊信息：头像加大在左，名称/备注两行在右，
            两个输入框与两个保存按钮对齐同高（h-11）。 */}
        <section aria-label="群聊信息" className={cardClass} style={cardStyle}>
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-white"
              style={{
                background: "linear-gradient(140deg,#8b5cf6,#3b82f6)",
                boxShadow:
                  "0 6px 16px rgba(124,108,255,0.5), inset 0 1px 0 rgba(255,255,255,0.45)",
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M16.5 4.5 19.5 7.5 9 18H6v-3L16.5 4.5Z"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <p className="text-[15px] font-bold">群聊信息</p>
          </div>
          <div className="mt-auto flex items-stretch gap-3 pt-3">
            {/* 群聊头像加大：点头像上传，保存后同步顶部左边；
                右下角小相机角标提示可换图。头像高与右边两行
                （名称行+备注行）齐平，上下对齐不高矮不平；
                不用闪框/亮框。 */}
            <button
              type="button"
              aria-label={groupAvatarUrl ? "更换群聊头像" : "上传群聊头像"}
              aria-busy={avatarUploading}
              disabled={avatarUploading}
              onClick={() => groupAvatarFileRef.current?.click()}
              className="viewer-btn relative w-[76px] shrink-0 self-stretch rounded-3xl transition-transform active:scale-95 disabled:opacity-70"
            >
              <GroupAvatarMark
                url={groupAvatarUrl}
                className="absolute inset-0 h-full w-full rounded-3xl"
              />
              <span
                aria-hidden
                className="absolute right-1 bottom-1 flex h-6 w-6 items-center justify-center rounded-full text-white"
                style={{
                  background: "linear-gradient(140deg,#8b5cf6,#06b6d4)",
                  border: "2px solid #101736",
                  boxShadow: "0 4px 10px rgba(2,4,18,0.5)",
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path
                    d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinejoin="round"
                  />
                  <circle cx="12" cy="13" r="3.2" stroke="currentColor" strokeWidth="2.1" />
                </svg>
              </span>
              {avatarUploading && (
                <span
                  aria-hidden
                  className="absolute inset-0 flex items-center justify-center rounded-3xl bg-black/40"
                >
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/35 border-t-white" />
                </span>
              )}
            </button>
            <input
              ref={groupAvatarFileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              aria-label="选择群聊头像图片"
              className="sr-only"
              onChange={(e) => void onGroupAvatarFile(e.target.files?.[0])}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              <form
                aria-label="修改群聊名称"
                className="flex items-stretch gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!titleDraft.trim()) {
                    setTitleError("名称不能为空");
                    return;
                  }
                  saveTitle.mutate(titleDraft.trim());
                }}
              >
                <input
                  {...FIELDS.updateGroupTitle.groupTitle}
                  aria-label="群聊名称"
                  value={titleDraft}
                  onChange={(e) => {
                    setTitleDraft(e.target.value);
                    setTitleSaved(false);
                    if (titleError) setTitleError("");
                  }}
                  placeholder="例如：AI 群聊"
                  className={`${inputClass} h-11 overflow-hidden whitespace-nowrap`}
                  style={fieldStyle}
                />
                <button
                  type="submit"
                  disabled={saveTitle.isPending}
                  className="settings-slide inline-flex h-11 shrink-0 items-center justify-center rounded-full px-4 py-0 text-sm font-bold whitespace-nowrap text-white hover:brightness-110 active:scale-95 disabled:opacity-50"
                  style={{
                    background:
                      "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
                    boxShadow:
                      "0 8px 20px rgba(99,102,241,0.45), inset 0 1px 0 rgba(255,255,255,0.4)",
                  }}
                >
                  {saveTitle.isPending ? "保存中" : titleSaved ? "已保存 ✓" : "保存名称"}
                </button>
              </form>
              {/* 备注行：输入框固定大小（h-11、定宽），单行打字
                  内容向左缩进滚动不撑大；灰色提示词点击输入消失；
                  保存后同步顶部群名下面的备注行。 */}
              <form
                aria-label="修改群聊备注"
                className="flex items-stretch gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveRemark.mutate(remarkDraft.trim());
                }}
              >
                <input
                  {...FIELDS.updateGroupRemark.groupRemark}
                  type="text"
                  aria-label="群聊备注"
                  value={remarkDraft}
                  onChange={(e) => {
                    setRemarkDraft(e.target.value);
                    setRemarkSaved(false);
                    if (remarkError) setRemarkError("");
                  }}
                  placeholder="备注写在这里，同步群名下面"
                  className={`${inputClass} h-11 overflow-hidden whitespace-nowrap`}
                  style={fieldStyle}
                />
                <button
                  type="submit"
                  disabled={saveRemark.isPending}
                  className="settings-slide inline-flex h-11 shrink-0 items-center justify-center rounded-full px-4 py-0 text-sm font-bold whitespace-nowrap text-white hover:brightness-110 active:scale-95 disabled:opacity-50"
                  style={{
                    background:
                      "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)",
                    boxShadow:
                      "0 8px 20px rgba(99,102,241,0.45), inset 0 1px 0 rgba(255,255,255,0.4)",
                  }}
                >
                  {saveRemark.isPending ? "保存中" : remarkSaved ? "已保存 ✓" : "保存备注"}
                </button>
              </form>
            </div>
          </div>
          {titleError && (
            <p role="alert" className="mt-2 text-sm text-[#fda4af]">
              {titleError}
            </p>
          )}
          {remarkError && (
            <p role="alert" className="mt-2 text-sm text-[#fda4af]">
              {remarkError}
            </p>
          )}
        </section>

        {/* 讨论模式：下方三个显示胶囊只读高亮当前启用模式（与群聊
            设置同源同步）；整张卡片任意处点击展开/收起三个修改
            入口，展开时胶囊消失；点某种只进设置改规则，
            不在这里选择启用哪种 */}
        <section
          aria-label="讨论模式"
          className={`${cardClass} mt-3 cursor-pointer`}
          style={cardStyle}
          onClick={() => setModesOpen((o) => !o)}
        >
          <button
            type="button"
            aria-expanded={modesOpen}
            aria-label={`讨论模式，当前${data.settings.discussionMethod}，点击${modesOpen ? "收起" : "展开"}`}
            onClick={(e) => {
              e.stopPropagation();
              setModesOpen((o) => !o);
            }}
            className="no-flash-btn flex w-full items-center gap-2.5 rounded-2xl text-left"
          >
            <span
              aria-hidden
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-white"
              style={{
                background: "linear-gradient(140deg,#22d3ee,#3b82f6)",
                boxShadow:
                  "0 6px 16px rgba(56,150,248,0.45), inset 0 1px 0 rgba(255,255,255,0.45)",
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="M4 6h16M4 12h10M4 18h13"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className="text-[15px] font-bold">讨论模式</span>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden
              className="settings-slide ml-auto shrink-0 text-[var(--dim)]"
              style={{ transform: modesOpen ? "rotate(180deg)" : undefined }}
            >
              <path
                d="m6 9 6 6 6-6"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <p className="mt-2 truncate whitespace-nowrap text-xs text-[var(--dim)] sm:text-[13px]">
            三种讨论模式规则修改
          </p>

          {/* 三个显示胶囊：只显示、高亮当前模式，不启用；
              展开三个修改入口时消失，收起时回来 */}
          <div
            className="settings-expand mt-auto grid"
            style={{
              gridTemplateRows: modesOpen ? "0fr" : "1fr",
              opacity: modesOpen ? 0 : 1,
            }}
            aria-hidden={modesOpen}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="flex gap-2 pt-3" aria-hidden>
                {DISCUSSION_METHODS.map((method) => {
                  const active =
                    data.settings.discussionMethod === method.name;
                  return (
                    <span
                      key={method.name}
                      className="settings-slide flex-1 rounded-full py-2 text-center text-sm font-bold"
                      style={
                        active
                          ? {
                              background:
                                "linear-gradient(120deg,#06b6d4,#3b82f6)",
                              color: "#fff",
                              border: "1px solid rgba(125,211,252,0.7)",
                              boxShadow:
                                "0 6px 16px rgba(56,150,248,0.5), inset 0 1px 0 rgba(255,255,255,0.45)",
                            }
                          : {
                              background: "rgba(10,16,38,0.5)",
                              color: "var(--dim)",
                              border: "1px solid rgba(140,160,220,0.18)",
                            }
                      }
                    >
                      {method.name.replace("讨论", "")}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>

          <div
            className="settings-expand grid"
            style={{
              gridTemplateRows: modesOpen ? "1fr" : "0fr",
              opacity: modesOpen ? 1 : 0,
            }}
            aria-hidden={!modesOpen}
          >
            <div className="min-h-0 overflow-hidden">
              <div
                className="flex flex-col gap-2 pt-3"
                role="group"
                aria-label="讨论模式规则设置"
              >
                {DISCUSSION_METHODS.map((method) => {
                  const active =
                    data.settings.discussionMethod === method.name;
                  return (
                    <button
                      key={method.name}
                      type="button"
                      aria-label={`设置${method.name}规则`}
                      tabIndex={modesOpen ? 0 : -1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onMethod(method.name);
                      }}
                      className="settings-slide relative overflow-hidden rounded-3xl py-3 pl-5 pr-4 text-left hover:translate-x-1 active:scale-[0.99]"
                      style={
                        active
                          ? {
                              background:
                                "linear-gradient(130deg, rgba(124,108,255,0.42), rgba(56,120,246,0.32))",
                              border: "1px solid rgba(150,140,255,0.6)",
                              boxShadow:
                                "0 10px 24px rgba(80,70,220,0.35), inset 0 1px 0 rgba(255,255,255,0.16)",
                            }
                          : {
                              background: "rgba(10,16,38,0.5)",
                              border: "1px solid rgba(140,160,220,0.16)",
                            }
                      }
                    >
                      {active && (
                        <span
                          aria-hidden
                          className="absolute bottom-2.5 left-0 top-2.5 w-[4px] rounded-full"
                          style={{
                            background:
                              "linear-gradient(180deg,#a78bfa,#38bdf8)",
                            boxShadow: "0 0 12px rgba(124,160,255,0.9)",
                          }}
                        />
                      )}
                      <span className="flex items-center gap-2.5">
                        <span className="font-bold">{method.name}</span>
                        <span className="ml-auto flex shrink-0 items-center gap-1">
                          <span
                            aria-hidden
                            className="text-lg leading-none text-[var(--dim)]"
                          >
                            ›
                          </span>
                        </span>
                      </span>
                      <span className="mt-1 block pr-5 text-[13px] leading-snug text-[var(--dim)]">
                        {method.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
        {/* 席位移除 */}
        <section
          aria-label="席位移除"
          className={`${cardClass} mt-3`}
          style={cardStyle}
        >
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-white"
              style={{
                background: "linear-gradient(140deg,#f472b6,#a855f7)",
                boxShadow:
                  "0 6px 16px rgba(217,70,239,0.45), inset 0 1px 0 rgba(255,255,255,0.45)",
              }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path
                  d="m6 6 12 12M18 6 6 18"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <p className="text-[15px] font-bold">席位移除</p>
          </div>
          <p className="mt-2 truncate whitespace-nowrap text-xs text-[var(--dim)] sm:text-[13px]">
            右键/长按席位弹出的按钮叫法，只能在这里改
          </p>
          <form
            aria-label="修改席位移除叫法"
            className="mt-auto flex gap-2 pt-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!labelDraft.trim()) {
                setLabelError("叫法不能为空");
                return;
              }
              saveLabel.mutate(labelDraft.trim());
            }}
          >
            <input
              {...FIELDS.updateDeleteButtonLabel.deleteButtonLabel}
              aria-label="席位移除叫法"
              value={labelDraft}
              onChange={(e) => {
                setLabelDraft(e.target.value);
                setLabelSaved(false);
                if (labelError) setLabelError("");
              }}
              placeholder="滚犊子"
              className={inputClass}
              style={fieldStyle}
            />
            <button
              type="submit"
              disabled={saveLabel.isPending}
              className="settings-slide shrink-0 rounded-full px-4 py-2.5 text-sm font-bold text-white hover:brightness-110 active:scale-95 disabled:opacity-50"
              style={{
                background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)",
                boxShadow:
                  "0 8px 20px rgba(225,29,72,0.45), inset 0 1px 0 rgba(255,255,255,0.4)",
              }}
            >
              {saveLabel.isPending ? "保存中" : labelSaved ? "已保存 ✓" : "保存叫法"}
            </button>
          </form>
          {labelError && (
            <p role="alert" className="mt-2 text-sm text-[#fda4af]">
              {labelError}
            </p>
          )}
        </section>
        <p className="mt-6 text-center text-[11px] text-[var(--dim)]">hddhaowuliao</p>
      </div>
    </ModalShell>
  );
}
