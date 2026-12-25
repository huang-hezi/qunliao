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
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, fileToBase64 } from "@hatch/space-sdk/client";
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
type Member = State["members"][number];
type Message = State["messages"][number];
type Status = Member["status"];
type DiscussionMethod = State["settings"]["discussionMethod"];
type DiscussionConfig = State["settings"]["discussionConfigs"][DiscussionMethod];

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
type Panel = "members" | "records" | "settings" | null;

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
    tone: "平和",
    toneInstruction: "",
    sortOrder: 999,
  };
}

const EMOJIS = ["😀", "😂", "🥰", "😎", "🤔", "👍", "👏", "🙏", "🔥", "✨", "💡", "🎉", "❤️", "👀", "🚀", "🍵"];

/* 本轮附件（发送前暂存）：图片压缩成 JPEG 再发，文件原样发；
   单个不超过 20MB，图片/文件各至多一个。发送后标签清除，
   附件随消息留在聊天记录里，资料只喂发送那一轮。 */
type PendingAttachment = {
  kind: "image" | "file";
  name: string;
  mimeType: string;
  size: number;
  dataBase64: string;
  previewUrl: string | null;
};
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}
async function compressImage(file: File): Promise<PendingAttachment> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片读不出来，换一张试试"));
      el.src = objectUrl;
    });
    const maxSide = 1600;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("图片处理失败，换一张试试");
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    const dataBase64 = dataUrl.split(",")[1] ?? "";
    return {
      kind: "image",
      name: file.name.replace(/\.[^.]+$/, "") + ".jpg",
      mimeType: "image/jpeg",
      size: Math.floor((dataBase64.length * 3) / 4),
      dataBase64,
      previewUrl: dataUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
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
          src={avatarSrc(member)}
          alt=""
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
    onCopy,
    onQuote,
    onTypewriterDone,
  }: {
    msg: Message;
    author: Member;
    mentionMembers: MentionName[];
    highlighted: boolean;
    typewriter: boolean;
    isNew: boolean;
    onAvatar: (member: Member) => void;
    onCopy: (msg: Message) => void;
    onQuote: (msg: Message, author: Member) => void;
    onTypewriterDone: (id: number) => void;
  }) {
    const g = gradientOf(author);
    if (msg.authorId === "map" && msg.mapCard) {
      const failed = msg.mapCard.status === "failed";
      return (
        <li id={`msg-${msg.id}`} className={isNew ? "message-in" : undefined}>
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
        <li id={`msg-${msg.id}`} className={isNew ? "message-in" : undefined}>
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
        <li id={`msg-${msg.id}`} className={isNew ? "message-in" : undefined}>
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
                    <figure key={attachment.id} className="flex flex-col items-end gap-1">
                      <a href={attachment.url} target="_blank" rel="noreferrer" aria-label={`查看图片 ${attachment.name}`}>
                        <img
                          src={attachment.url}
                          alt={attachment.name}
                          className="max-h-72 w-auto max-w-full rounded-3xl rounded-tr-md object-cover"
                          style={{ border: "1px solid rgba(150,168,255,0.35)", boxShadow: "0 12px 30px rgba(1,3,14,0.45)" }}
                        />
                      </a>
                      {attachment.status === "failed" && (
                        <figcaption className="text-xs text-[#fda4af]">
                          图片描述没生成，成员看不到图的内容
                        </figcaption>
                      )}
                    </figure>
                  ) : (
                    <a
                      key={attachment.id}
                      href={attachment.url}
                      download={attachment.name}
                      aria-label={`下载文件 ${attachment.name}`}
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
                          {formatBytes(attachment.size)} · 点按下载
                          {attachment.status === "failed" ? ` · ${attachment.error || "文字提取失败"}` : ""}
                        </span>
                      </span>
                    </a>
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
      <li id={`msg-${msg.id}`} className={isNew ? "message-in" : undefined}>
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
              <p className="flex items-center gap-3 pl-1 text-xs text-[var(--dim)]">
                <button type="button" onClick={() => onCopy(msg)} className="transition-colors hover:text-white">
                  复制
                </button>
                <button type="button" onClick={() => onQuote(msg, author)} className="transition-colors hover:text-white">
                  引用
                </button>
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
    prev.isNew === next.isNew,
);

/* Structural sharing: polling returns fresh objects every 3s. Reusing the
   previous object graph for unchanged members/messages/settings means an
   unchanged poll re-renders nothing, and a new 黄豆 reply only mounts its
   own row instead of repainting the whole chat (the black-flash fix). */
function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function mergeState(prev: State | undefined, next: State): State {
  if (!prev) return next;
  if (sameJson(prev, next)) return prev;
  const members = next.members.map((m) => {
    const old = prev.members.find((x) => x.id === m.id);
    return old && sameJson(old, m) ? old : m;
  });
  const messages = next.messages.map((m) => {
    const old = prev.messages.find((x) => x.id === m.id);
    return old && sameJson(old, m) ? old : m;
  });
  return {
    members: sameJson(prev.members, members) ? prev.members : members,
    messages: sameJson(prev.messages, messages) ? prev.messages : messages,
    settings: sameJson(prev.settings, next.settings) ? prev.settings : next.settings,
    stats: sameJson(prev.stats, next.stats) ? prev.stats : next.stats,
  };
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
    return parsed;
  } catch { return undefined; }
}
function writeSnapshot(data: State) {
  try {
    // Blob avatar URLs may not survive a reload; default avatars fill in.
    const slim: State = { ...data, members: data.members.map((m) => ({ ...m, avatarUrl: null })) };
    window.sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(slim));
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
  // Light polling so 黄豆's bridged replies appear without a manual refresh.
  // Local draft / dropdown / editor state lives outside this query, so a
  // refetch never interrupts typing or an open editor.
  const state = useQuery({
    queryKey: ["state"],
    queryFn: async () =>
      mergeState(queryClient.getQueryData<State>(["state"]), await api.getState({})),
    refetchInterval: 3000,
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
  const [editingId, setEditingId] = useState<string | null>(null);
  // 新增席位草稿：点“增加席位”只打开草稿弹窗，不写库；保存才真正
  // 创建，取消/关闭/点空白不新增、不留空席位（手机电脑同一逻辑）。
  const [draftSeat, setDraftSeat] = useState<Member | null>(null);
  const [toneId, setToneId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [methodOpen, setMethodOpen] = useState(false);
  // 讨论方法设计框：点菜单里任意一种方法打开，保存并启用才生效。
  const [methodEditor, setMethodEditor] = useState<DiscussionMethod | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  // 本轮地图查询开关与待发附件：只对接下来发送的这一轮有效，
  // 发送成功后自动清除；没点开地图时任何成员不得调用高德。
  const [mapEnabled, setMapEnabled] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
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
  const [deleteStage, setDeleteStage] = useState<"menu" | "confirm" | "rename">("menu");
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState("");
  const [titleOpen, setTitleOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [titleError, setTitleError] = useState("");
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
  // History watermark: fixed once per tab session and persisted, so a
  // desktop reload as a reply lands does not reclassify that reply as
  // history (see WATERMARK_KEY note). Messages beyond it are "new" and
  // type out once; doneIds remembers which ones already finished.
  const snapshotRef = useRef<State | undefined>(undefined);
  if (snapshotRef.current === undefined) snapshotRef.current = readSnapshot();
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
  const fail = (error: unknown) =>
    setNotice(error instanceof Error ? error.message : "操作失败，再试一次");

  const send = useMutation({
    mutationFn: (vars: {
      text: string;
      mapEnabled: boolean;
      attachments: PendingAttachment[];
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
        })),
      }),
    onSuccess: (data) => {
      applyState(data);
      forceScrollRef.current = true;
      setDraft("");
      setCaret(0);
      setMentionSelectedIds([]);
      setMentionDismissedAt(null);
      setDraftError("");
      // 地图开关与附件标签只对这一轮有效，发送后自动清除。
      setMapEnabled(false);
      setPendingAttachments([]);
      setComposerExpanded(false);
    },
    onError: (error) =>
      setDraftError(error instanceof Error ? error.message : "发送失败，再试一次"),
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
  const saveTitle = useMutation({
    mutationFn: (groupTitle: string) => api.updateGroupTitle({ groupTitle }),
    onSuccess: (data) => {
      applyState(data);
      setTitleOpen(false);
      setTitleError("");
      setNotice("群聊标题已保存");
    },
    onError: (e) => setTitleError(e instanceof Error ? e.message : "保存失败，再试一次"),
  });
  const saveDeleteLabel = useMutation({
    mutationFn: (deleteButtonLabel: string) => api.updateDeleteButtonLabel({ deleteButtonLabel }),
    onSuccess: (data, label) => {
      applyState(data);
      setDeleteStage("menu");
      setRenameError("");
      setNotice(`移除按钮已改叫「${label}」`);
    },
    onError: (e) => setRenameError(e instanceof Error ? e.message : "保存失败，再试一次"),
  });
  const clearMessages = useMutation({
    mutationFn: () => api.clearMessages({}),
    onSuccess: (data) => {
      applyState(data);
      setNotice("消息已清空");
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
  const messageCount = data?.messages.length ?? 0;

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
        setMethodOpen(false);
        setPlusOpen(false);
        setEmojiOpen(false);
        setToneId(null);
        setPanel(null);
        setDeleteTargetId(null);
        setTitleOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
  const editingMember = data.members.find((m) => m.id === editingId) ?? null;
  const toneMember = data.members.find((m) => m.id === toneId) ?? null;
  const memberById = new Map(data.members.map((m) => [m.id, m]));
  const groupTitle = data.settings.groupTitle || "AI 群聊";
  const deleteLabel = data.settings.deleteButtonLabel || "滚犊子";
  // 席位上方区域：正常紧凑不留大空白；只有右键（电脑）/长按原地
  // 松手（手机）弹出滚犊子或系统身份提示时才上滑展开到统一高度
  // （以图1跳出高度为准，见 theme.css .seat-list.has-delete-pop），
  // 两种浮层同高同位，手机电脑一致；关闭后收回紧凑。
  // 显示顺序：服务端三区顺序（群主固定第一位，在线区前、待命区中、
  // 离线区后）；拖动落下后先本地乐观排序，服务端确认后以服务端
  // 顺序为准（两者一致，无跳动）。改状态后顺序变化走 FLIP 滑动。
  const displayMembers = (() => {
    const movable = data.members.filter((m) => m.id !== "owner");
    if (!localOrder) return [owner, ...movable];
    const byId = new Map(movable.map((m) => [m.id, m]));
    const ordered = localOrder
      .map((id) => byId.get(id))
      .filter((m): m is Member => Boolean(m));
    const rest = movable.filter((m) => !localOrder.includes(m.id));
    return [owner, ...ordered, ...rest];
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
    const text = draft.trim();
    if (!text && pendingAttachments.length === 0) {
      setDraftError("先写点什么再发送");
      return;
    }
    if (mapEnabled && !text) {
      setDraftError("地图查询要配一句问题再发送");
      return;
    }
    // 对话进行中也能插入地图/图片/文件：随插话发送真执行，资料
    // 追加进本轮喂给还没发言的成员，不新增轮次。
    send.mutate({ text, mapEnabled, attachments: pendingAttachments });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    submitDraft();
  };
  const pickAttachment = async (kind: "image" | "file", file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setDraftError("单个文件不能超过 20MB");
      return;
    }
    try {
      const pending =
        kind === "image"
          ? await compressImage(file)
          : await (async (): Promise<PendingAttachment> => {
              const { dataBase64, mimeType } = await fileToBase64(file);
              return {
                kind: "file",
                name: file.name,
                mimeType: mimeType || file.type || "application/octet-stream",
                size: file.size,
                dataBase64,
                previewUrl: null,
              };
            })();
      setPendingAttachments((cur) => [
        ...cur.filter((a) => a.kind !== kind),
        pending,
      ]);
      setDraftError("");
      inputRef.current?.focus();
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : "附件读不出来，换一个试试");
    }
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
      inputRef.current?.focus();
      return;
    }
    if (member.status === "not_connected") {
      setNotice(`${member.displayName} 离线，不能插队发言。点名称或角色可改名字、角色和状态。`);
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
    setRenameError("");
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
      await navigator.clipboard.writeText(msg.text);
      setNotice("已复制这条消息");
    } catch {
      setNotice("复制失败，长按消息手动复制吧");
    }
  };
  const quoteMessage = (msg: Message, author: Member) => {
    setDraft((cur) => `${cur}引用 ${author.displayName}：「${msg.text.slice(0, 80)}」\n`);
    inputRef.current?.focus();
  };
  const jumpToMessage = (id: number) => {
    setPanel(null);
    window.setTimeout(() => {
      document.getElementById(`msg-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightId(id);
      window.setTimeout(() => setHighlightId(null), 1800);
    }, 60);
  };

  const navItems: { key: Panel | "chat"; label: string }[] = [
    { key: "chat", label: "群聊" },
    { key: "members", label: "成员" },
    { key: "records", label: "记录" },
    { key: "settings", label: "设置" },
  ];

  return (
    <div className="starfield mx-auto flex h-dvh w-full max-w-[1600px] flex-col px-3 pb-safe-offset-2 text-[var(--text)] sm:px-5 lg:px-7">
      <SafeAreaTopScrim backgroundColor="transparent" />

      {/* ---------- 顶部栏 ---------- */}
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-2 sm:gap-x-4 sm:gap-y-2 sm:pt-3 lg:pt-4">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <span
            aria-hidden
            className="flex h-8 w-8 items-center justify-center rounded-xl sm:h-11 sm:w-11 sm:rounded-2xl"
            style={{
              background: "linear-gradient(140deg,#7c6cff,#22d3ee)",
              boxShadow: "0 8px 22px rgba(124,108,255,0.5), inset 0 1px 0 rgba(255,255,255,0.45)",
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path d="M12 3l1.7 4.6L18 9l-4.3 1.4L12 15l-1.7-4.6L6 9l4.3-1.4L12 3Z" fill="#fff" />
              <path d="M18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" fill="#dff6ff" />
              <circle cx="6" cy="17.5" r="1.6" fill="#ffe9b0" />
            </svg>
          </span>
          <div className="relative min-w-0">
            <button
              type="button"
              aria-label={`群聊标题：${groupTitle}，点击修改标题`}
              title="点标题修改"
              onClick={() => {
                setTitleDraft(groupTitle);
                setTitleError("");
                setTitleOpen((o) => !o);
              }}
              className="block max-w-[38vw] truncate text-left text-lg font-extrabold leading-tight tracking-tight transition-transform active:scale-95 sm:max-w-none sm:text-2xl lg:text-[26px]"
            >
              <h1 className="truncate">{groupTitle}</h1>
            </button>
            <p className="max-w-[38vw] truncate text-xs text-[var(--dim)] sm:max-w-none lg:text-[13px]">
              {owner.role} {owner.displayName}
            </p>
            {titleOpen && (
              <form
                aria-label="修改群聊标题"
                className="dropdown-in absolute left-0 top-full z-40 mt-2 w-[260px] max-w-[80vw] rounded-3xl p-3"
                style={{
                  background: "linear-gradient(160deg, rgba(34,46,86,0.97), rgba(14,20,46,0.98))",
                  border: "1px solid var(--border)",
                  boxShadow: "0 28px 60px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.1)",
                }}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!titleDraft.trim()) {
                    setTitleError("标题不能为空");
                    return;
                  }
                  saveTitle.mutate(titleDraft.trim());
                }}
              >
                <label htmlFor="group-title" className="block text-sm font-semibold">
                  群聊标题
                </label>
                <input
                  {...FIELDS.updateGroupTitle.groupTitle}
                  id="group-title"
                  aria-label="群聊标题"
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  placeholder="例如：AI 群聊"
                  className="mt-1.5 w-full rounded-2xl px-3.5 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
                  style={fieldStyle}
                />
                {titleError && (
                  <p role="alert" className="mt-2 text-sm text-[#fda4af]">
                    {titleError}
                  </p>
                )}
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setTitleOpen(false)}
                    className="flex-1 rounded-full py-2 text-sm font-semibold text-[var(--dim)] transition-transform active:scale-95"
                    style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={saveTitle.isPending}
                    className="flex-[1.3] rounded-full py-2 text-sm font-bold text-white transition-transform active:scale-95 disabled:opacity-50"
                    style={{ background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)" }}
                  >
                    {saveTitle.isPending ? "保存中" : "保存标题"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        <nav aria-label="群聊导航" className="order-3 flex w-full items-center justify-center gap-1 sm:gap-2 lg:order-none lg:w-auto lg:flex-1">
          {navItems.map((item) => {
            const active = item.key === "chat" ? panel === null : panel === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => {
                  if (item.key === "chat") {
                    setPanel(null);
                    inputRef.current?.focus();
                  } else {
                    setPanel(item.key);
                  }
                }}
                className="relative rounded-full px-3 py-1 text-sm transition-colors sm:px-4 sm:py-1.5 sm:text-[15px]"
                style={{ color: active ? "#fff" : "var(--dim)", fontWeight: active ? 700 : 500 }}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden
                    className="absolute inset-x-4 -bottom-0.5 h-[3px] rounded-full"
                    style={{ background: "linear-gradient(90deg,#7c6cff,#22d3ee)" }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2 sm:gap-2.5 lg:ml-0">
          {/* 总对话卡 */}
          <div
            className="shimmer-card flex shrink-0 items-center gap-2 rounded-2xl px-2.5 py-1 sm:gap-3 sm:px-4 sm:py-2"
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

          {/* 讨论方法下拉 */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={methodOpen}
              onClick={() => setMethodOpen((o) => !o)}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold transition-transform active:scale-95 sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm"
              style={glassPanel}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="hidden sm:block">
                <path d="M4 6h16M4 12h10M4 18h13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <span className="hidden min-[560px]:inline">讨论方法：</span>
              {data.settings.discussionMethod}
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden
                style={{ transform: methodOpen ? "rotate(180deg)" : undefined, transition: "transform 200ms" }}
              >
                <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {methodOpen && (
              <>
                <button
                  type="button"
                  aria-label="关闭讨论方法菜单"
                  className="fixed inset-0 z-30 cursor-default"
                  onClick={() => setMethodOpen(false)}
                />
                <div
                  role="menu"
                  aria-label="讨论方法"
                  className="dropdown-in absolute right-0 top-full z-40 mt-2 w-[320px] max-w-[86vw] rounded-3xl p-2.5 max-sm:fixed max-sm:left-3 max-sm:right-3 max-sm:top-[116px] max-sm:mt-0 max-sm:w-auto max-sm:max-w-none"
                  style={{
                    background: "linear-gradient(160deg, rgba(34,46,86,0.96), rgba(14,20,46,0.97))",
                    border: "1px solid var(--border)",
                    boxShadow: "0 28px 60px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.1)",
                  }}
                >
                  <p className="flex items-center gap-2 px-2.5 pb-2 pt-1.5 font-bold">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
                      <path d="M4 6h16M4 12h10M4 18h13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                    讨论方法
                  </p>
                  {DISCUSSION_METHODS.map((method) => {
                    const active = data.settings.discussionMethod === method.name;
                    return (
                      <button
                        key={method.name}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        aria-label={`设计${method.name}`}
                        onClick={() => {
                          setMethodOpen(false);
                          setMethodEditor(method.name);
                        }}
                        className="flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left transition-transform active:scale-[0.98]"
                        style={
                          active
                            ? {
                                background: "linear-gradient(130deg, rgba(124,108,255,0.4), rgba(56,120,246,0.32))",
                                border: "1px solid rgba(150,140,255,0.55)",
                              }
                            : { border: "1px solid transparent" }
                        }
                      >
                        <span
                          aria-hidden
                          className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                          style={
                            active
                              ? { background: "linear-gradient(140deg,#7c6cff,#38bdf8)", color: "#fff" }
                              : { border: "1.5px solid rgba(160,175,220,0.5)", color: "transparent" }
                          }
                        >
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden>
                            <path d="m5 13 4 4L19 7" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold">{method.name}</span>
                          <span className="mt-0.5 block whitespace-normal break-words pr-1 text-[13px] leading-snug text-[var(--dim)] [overflow-wrap:anywhere]">
                            {method.description}
                          </span>
                        </span>
                        {active && (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="mt-1 shrink-0">
                            <path d="m5 13 4 4L19 7" stroke="#8ab8ff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            aria-label="搜索消息记录"
            onClick={() => setPanel("records")}
            className="hidden h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90 sm:flex sm:h-10 sm:w-10"
            style={glassPanel}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden>
              <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
              <path d="m20 20-3.8-3.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            aria-label={`编辑${owner.role} ${owner.displayName} 的席位`}
            onClick={() => setEditingId(owner.id)}
            className="rounded-full transition-transform active:scale-90"
          >
            <Avatar member={owner} size={isNarrow ? 34 : 40} />
          </button>
        </div>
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
                        {deleteStage === "rename" ? (
                          <form
                            aria-label="自定义移除按钮文字"
                            className="flex flex-col items-center gap-1"
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (!renameDraft.trim()) {
                                setRenameError("按钮文字不能为空");
                                return;
                              }
                              saveDeleteLabel.mutate(renameDraft.trim());
                            }}
                          >
                            <label htmlFor={`delete-label-${member.id}`} className="sr-only">
                              按钮叫什么
                            </label>
                            <input
                              {...FIELDS.updateDeleteButtonLabel.deleteButtonLabel}
                              id={`delete-label-${member.id}`}
                              aria-label="移除按钮文字"
                              autoFocus
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              placeholder="滚犊子"
                              className="w-[132px] rounded-full px-3 py-1 text-center text-sm font-bold outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(253,164,175,0.7)]"
                              style={fieldStyle}
                            />
                            {renameError && (
                              <p role="alert" className="text-[11px] leading-none text-[#fda4af]">
                                {renameError}
                              </p>
                            )}
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDeleteStage("menu")}
                                className="rounded-full px-3 py-1 text-xs font-semibold text-[var(--dim)] transition-transform active:scale-95"
                                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
                              >
                                取消
                              </button>
                              <button
                                type="submit"
                                disabled={saveDeleteLabel.isPending}
                                className="rounded-full px-3.5 py-1 text-xs font-bold text-white transition-transform active:scale-95 disabled:opacity-50"
                                style={{ background: "linear-gradient(120deg,#f43f5e,#e11d48 55%,#9333ea)" }}
                              >
                                {saveDeleteLabel.isPending ? "保存中" : "保存"}
                              </button>
                            </div>
                          </form>
                        ) : protectedSeat ? (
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
                              <button
                                type="button"
                                aria-label="自定义移除按钮文字"
                                title="自定义按钮文字"
                                onClick={() => {
                                  setRenameDraft(deleteLabel);
                                  setRenameError("");
                                  setDeleteStage("rename");
                                }}
                                className="flex h-7 w-7 items-center justify-center rounded-full text-rose-100 transition-transform active:scale-90"
                                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(253,164,175,0.4)" }}
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden>
                                  <path d="M16.5 4.5 19.5 7.5 9 18H6v-3L16.5 4.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                                </svg>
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
                            <button
                              type="button"
                              aria-label="自定义移除按钮文字"
                              title="自定义按钮文字"
                              onClick={() => {
                                setRenameDraft(deleteLabel);
                                setRenameError("");
                                setDeleteStage("rename");
                              }}
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-rose-100 transition-transform active:scale-90"
                              style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(253,164,175,0.4)" }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                                <path d="M16.5 4.5 19.5 7.5 9 18H6v-3L16.5 4.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                              </svg>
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
                    onClick={() => setEditingId(member.id)}
                    className="mt-[13px] min-h-0 max-w-full truncate px-1 py-0 text-sm font-bold leading-tight sm:text-[15px]"
                  >
                    {member.displayName}
                  </button>
                  {/* 角色与语气胶囊并排一行、沉到框下部：mt-auto 把
                      名字到胶囊的距离拉开，明显大于头像到名字，
                      框内空间上下用满（框高与之前一致） */}
                  <div className="mt-auto flex max-w-full items-center justify-center gap-1.5 pt-2">
                    <button
                      type="button"
                      aria-label={`修改${member.displayName}的角色，当前角色${member.role}`}
                      title="点角色修改"
                      onClick={() => setEditingId(member.id)}
                      className="min-h-0 min-w-0 truncate whitespace-nowrap rounded-full px-[7px] py-[3px] text-[11px] font-semibold leading-tight sm:text-xs"
                      style={{
                        background: `linear-gradient(120deg, ${g.from}45, ${g.to}38)`,
                        color: "#eef1ff",
                        border: `1px solid ${g.from}55`,
                      }}
                    >
                      {member.role}
                    </button>
                    <button
                      type="button"
                      aria-label={`自定义${member.displayName}的语气，当前语气${member.tone}`}
                      onClick={() => setToneId(member.id)}
                      className="min-h-0 min-w-0 truncate whitespace-nowrap rounded-full px-[7px] py-[3px] text-[11px] leading-tight text-[var(--dim)] transition-colors hover:text-white sm:text-xs"
                      style={{ background: "rgba(10,16,38,0.45)", border: "1px solid rgba(140,160,220,0.18)" }}
                    >
                      {member.tone}
                    </button>
                  </div>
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
          }}
          className="chat-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-6 sm:py-4"
          aria-label="消息记录"
        >
          {data.messages.length === 0 ? (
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
              <p className="mb-4 text-center">
                <span
                  className="inline-block rounded-full px-3 py-1 text-xs text-[var(--dim)]"
                  style={{ background: "rgba(12,20,46,0.6)", border: "1px solid rgba(140,160,220,0.16)" }}
                >
                  {formatDayLabel(data.messages[0]!.createdAt)}
                </span>
              </p>
              <ul className="flex flex-col gap-5">
                {data.messages.map((msg) => (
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
                    onCopy={copyMessage}
                    onQuote={quoteMessage}
                    onTypewriterDone={markTypewriterDone}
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

        {/* 输入框 */}
        <form ref={composerFormRef} onSubmit={submit} className="relative px-3 pb-3 pt-1 sm:px-4 sm:pb-4">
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
                  key={attachment.kind}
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
                      setPendingAttachments((cur) =>
                        cur.filter((a) => a.kind !== attachment.kind),
                      )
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
              className="dropdown-in absolute bottom-full left-3 z-20 mb-2 w-56 rounded-3xl p-2 sm:left-4"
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
                  setPlusOpen(false);
                  imageInputRef.current?.click();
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
                  setPlusOpen(false);
                  fileInputRef.current?.click();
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
                  openAddSeat();
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0">
                  <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
                增加席位
              </button>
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
                消息记录
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-sm font-semibold transition-colors hover:bg-white/5"
                onClick={() => {
                  setPlusOpen(false);
                  setPanel("settings");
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
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            aria-label="选择要上传的图片"
            className="hidden"
            onChange={(e) => {
              void pickAttachment("image", e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.markdown,.csv,.json,.log,.xml,.pdf,.docx,.xlsx"
            aria-label="选择要上传的文件"
            className="hidden"
            onChange={(e) => {
              void pickAttachment("file", e.target.files?.[0]);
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

      {/* ---------- 浮层 ---------- */}
      {methodEditor && (
        <DiscussionMethodEditor
          key={methodEditor}
          method={methodEditor}
          config={data.settings.discussionConfigs[methodEditor]}
          members={displayMembers}
          onClose={() => setMethodEditor(null)}
          onSaved={(next) => {
            applyState(next);
            setMethodEditor(null);
            setNotice(`已保存并启用${methodEditor}`);
          }}
        />
      )}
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
      {editingMember && (
        <EditMember
          key={editingMember.id}
          member={editingMember}
          deleteLabel={deleteLabel}
          onClose={() => setEditingId(null)}
          onSaved={(next) => {
            applyState(next);
            setEditingId(null);
            setNotice("成员设置已保存");
          }}
          onDeleted={(next) => {
            applyState(next);
            setEditingId(null);
            setNotice("席位已移除，历史消息保留");
          }}
        />
      )}
      {draftSeat && (
        <EditMember
          key="draft-seat"
          member={draftSeat}
          isNew
          existingIds={data.members.map((m) => m.id)}
          deleteLabel={deleteLabel}
          onClose={() => setDraftSeat(null)}
          onSaved={(next) => {
            applyState(next);
            setDraftSeat(null);
            setNotice("新席位已增加");
          }}
          onDeleted={(next) => {
            applyState(next);
            setDraftSeat(null);
          }}
        />
      )}
      {panel === "members" && (
        <MembersPanel
          members={displayMembers}
          priorityQueue={data.settings.priorityQueue}
          onClose={() => setPanel(null)}
          onEdit={(id) => {
            setPanel(null);
            setEditingId(id);
          }}
          onTone={(id) => {
            setPanel(null);
            setToneId(id);
          }}
          onPriority={(member) => {
            setPanel(null);
            clickAvatar(member);
          }}
          onAdd={() => {
            setPanel(null);
            openAddSeat();
          }}
        />
      )}
      {panel === "records" && (
        <RecordsPanel
          messages={data.messages}
          memberById={memberById}
          onClose={() => setPanel(null)}
          onJump={jumpToMessage}
        />
      )}
      {panel === "settings" && (
        <SettingsPanel
          data={data}
          groupTitle={groupTitle}
          deleteLabel={deleteLabel}
          onSaveTitle={(title) => saveTitle.mutate(title)}
          onSaveDeleteLabel={(label) => saveDeleteLabel.mutate(label)}
          priorityQueueMembers={priorityQueueMembers}
          onClose={() => setPanel(null)}
          onMethod={(method) => {
            setPanel(null);
            setMethodEditor(method);
          }}
          onCancelPriority={() => requestPriority.mutate(null)}
          onClear={() => clearMessages.mutate()}
          clearPending={clearMessages.isPending}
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

function ModalShell({
  label,
  onClose,
  children,
  wide = false,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={onClose}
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

function PanelHeader({ title, subtitle, onClose }: { title: string; subtitle?: string; onClose: () => void }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-extrabold">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-[var(--dim)]">{subtitle}</p>}
      </div>
      <button
        type="button"
        aria-label={`关闭${title}`}
        onClick={onClose}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] transition-transform active:scale-90"
        style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.2)" }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </button>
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
  return (
    <div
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
   点讨论方法菜单里任意一种打开，与语气框同风格玻璃框、弹性弹出。
   每种方法各自保存设置；保存并启用同时切换为当前方法，取消
   （关闭/点空白）不改任何设置。设置真生效于编排：参与成员、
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
  onClose,
  onSaved,
}: {
  method: DiscussionMethod;
  config: DiscussionConfig;
  members: Member[];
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
      api.saveDiscussionConfig({ discussionMethod: method, config: next }),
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
    <ModalShell label={`设计${method}`} onClose={onClose} wide>
      <form onSubmit={submit} aria-label={`设计${method}`}>
        <PanelHeader
          title={method}
          subtitle={
            DISCUSSION_METHODS.find((m) => m.name === method)?.description
          }
          onClose={onClose}
        />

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

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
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
            {save.isPending ? "保存中" : "保存并启用"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function EditMember({
  member,
  isNew = false,
  existingIds,
  deleteLabel,
  onClose,
  onSaved,
  onDeleted,
}: {
  member: Member;
  // 草稿模式（新增席位）：member 只是本地默认值，打开弹窗不写库，
  // 取消/关闭/点空白不新增；只有点保存才真正创建，并排到对应
  // 状态区最后一位。编辑已有成员同样暂存头像改动，取消不改动
  // 任何已存数据。existingIds 是保存前已有席位 id，靠它认出
  // 刚创建的席位（不一定在全场末尾，头像暂存上传要用）。
  isNew?: boolean;
  existingIds?: string[];
  deleteLabel: string;
  onClose: () => void;
  onSaved: (state: State) => void;
  onDeleted: (state: State) => void;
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
  const [confirmDelete, setConfirmDelete] = useState(false);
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
        // 已有成员的语气/指令在编辑弹窗里只读展示，保存时原样带回，
        // 不用只读框覆盖；修改入口是席位上的语气标签。新增草稿可填。
        tone: isNew ? tone.trim() : member.tone,
        toneInstruction: isNew ? instruction.trim() : member.toneInstruction,
      };
      let targetId = member.id;
      let next: State;
      if (isNew && !createdIdRef.current) {
        next = await api.addMember(fields);
        // 新席位排到对应状态区最后一位，靠保存前 id 集合认出它。
        const created =
          next.members.find((m) => !(existingIds ?? []).includes(m.id)) ??
          [...next.members].sort((a, b) => b.sortOrder - a.sortOrder)[0];
        if (!created) throw new Error("保存失败，再试一次");
        createdIdRef.current = created.id;
        targetId = created.id;
      } else {
        targetId = createdIdRef.current ?? member.id;
        next = await api.updateMember({ id: targetId, ...fields });
      }
      if (pendingAvatar) {
        next = await api.uploadAvatar({
          id: targetId,
          dataBase64: pendingAvatar.dataBase64,
          mimeType: pendingAvatar.mimeType,
        });
      } else if (avatarRemoved && member.avatarUrl && !isNew) {
        next = await api.removeAvatar({ id: targetId });
      }
      return next;
    },
    onSuccess: onSaved,
    onError: (e) => setError(e instanceof Error ? e.message : "保存失败，再试一次"),
  });
  const deleteMember = useMutation({
    mutationFn: () => api.deleteMember({ id: member.id }),
    onSuccess: onDeleted,
    onError: (e) => setError(e instanceof Error ? e.message : "删除失败"),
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
  const canDelete = !isNew && member.id !== "owner" && member.id !== "huangdou";

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
      setError("只支持 JPG、PNG、WebP 或 GIF 头像");
      return;
    }
    if (file.size > 4_500_000) {
      setError("头像图片太大了，请换一张小一点的");
      return;
    }
    setUploading(true);
    try {
      const { dataBase64, mimeType } = await fileToBase64(file);
      setPendingAvatar((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return { dataBase64, mimeType, previewUrl: URL.createObjectURL(file) };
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
    if (isNew && !tone.trim()) {
      setError("语气不能为空");
      return;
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
            <p className="mt-0.5 text-sm text-[var(--dim)]">
              {role.trim() || member.role} · {STATUS_LABEL[status]} · 语气：{tone.trim() || member.tone}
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

        <div className="mt-5 grid grid-cols-[1fr_1.6fr] gap-3">
          <div>
            <label htmlFor="member-tone" className="block text-sm font-semibold">
              语气
            </label>
            <input
              {...FIELDS.updateMember.tone}
              id="member-tone"
              aria-label="语气"
              value={isNew ? tone : member.tone}
              readOnly={!isNew}
              onChange={(e) => setTone(e.target.value)}
              className={`mt-1.5 w-full rounded-2xl px-3.5 py-2.5 outline-none transition-shadow ${isNew ? "focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]" : "cursor-default text-[var(--dim)]"}`}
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
              value={isNew ? instruction : member.toneInstruction}
              readOnly={!isNew}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder="说话温和，但观点要明确"
              className={`mt-1.5 w-full rounded-2xl px-3.5 py-2.5 outline-none transition-shadow ${isNew ? "focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]" : "cursor-default text-[var(--dim)]"}`}
              style={fieldStyle}
            />
          </div>
        </div>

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

        {canDelete &&
          (confirmDelete ? (
            <p className="mt-4 flex items-center justify-center gap-2 text-sm">
              <span className="text-[var(--dim)]">让{member.displayName}{deleteLabel}？</span>
              <button
                type="button"
                onClick={() => deleteMember.mutate()}
                disabled={deleteMember.isPending}
                aria-label={`确认移除${member.displayName}的席位`}
                className="rounded-full px-3.5 py-1.5 font-semibold text-[#fda4af]"
                style={{ background: "rgba(120,30,55,0.5)", border: "1px solid rgba(253,164,175,0.4)" }}
              >
                {deleteLabel}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-full px-3.5 py-1.5 text-[var(--dim)]"
                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
              >
                取消
              </button>
            </p>
          ) : (
            <button
              type="button"
              aria-label={`移除${member.displayName}的席位`}
              onClick={() => setConfirmDelete(true)}
              className="mt-4 w-full py-1 text-center text-sm font-semibold text-[#fda4af]"
            >
              {deleteLabel}
            </button>
          ))}
      </form>
    </ModalShell>
  );
}

function MembersPanel({
  members,
  priorityQueue,
  onClose,
  onEdit,
  onTone,
  onPriority,
  onAdd,
}: {
  members: Member[];
  priorityQueue: string[];
  onClose: () => void;
  onEdit: (id: string) => void;
  onTone: (id: string) => void;
  onPriority: (member: Member) => void;
  onAdd: () => void;
}) {
  return (
    <ModalShell label="成员管理" onClose={onClose} wide>
      <PanelHeader title="成员" subtitle={`${members.length} 个席位 · ${members.filter((m) => m.status === "online").length} 人在线`} onClose={onClose} />
      <ul className="flex flex-col gap-2">
        {members.map((member) => (
          <li
            key={member.id}
            className="flex items-center gap-3 rounded-3xl px-3.5 py-2.5"
            style={{ background: "rgba(10,16,38,0.5)", border: "1px solid rgba(140,160,220,0.16)" }}
          >
            <Avatar member={member} size={46} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">
                {member.displayName}
                <span className="ml-2 text-xs font-semibold text-[var(--dim)]">
                  {member.role} · {STATUS_LABEL[member.status]}
                  {priorityQueue.includes(member.id)
                    ? ` · 插队${priorityQueue.indexOf(member.id) + 1}`
                    : ""}
                </span>
              </p>
              <p className="truncate text-[13px] text-[var(--dim)]">语气：{member.tone}</p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              {member.id !== "owner" && (
                <button
                  type="button"
                  aria-label={
                    priorityQueue.includes(member.id)
                      ? `取消${member.displayName}的插队`
                      : `让${member.displayName}加入插队队列`
                  }
                  onClick={() => onPriority(member)}
                  className="rounded-full px-3 py-1.5 text-[13px] font-semibold transition-transform active:scale-95"
                  style={{ background: "rgba(124,108,255,0.25)", border: "1px solid rgba(150,140,255,0.45)" }}
                >
                  {priorityQueue.includes(member.id) ? "取消插队" : "插队"}
                </button>
              )}
              <button
                type="button"
                aria-label={`自定义${member.displayName}的语气`}
                onClick={() => onTone(member.id)}
                className="rounded-full px-3 py-1.5 text-[13px] font-semibold text-[var(--dim)] transition-transform active:scale-95"
                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
              >
                语气
              </button>
              <button
                type="button"
                aria-label={`编辑${member.displayName}的席位`}
                onClick={() => onEdit(member.id)}
                className="rounded-full px-3 py-1.5 text-[13px] font-semibold text-[var(--dim)] transition-transform active:scale-95"
                style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
              >
                编辑
              </button>
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onAdd}
        className="mt-4 w-full rounded-full py-3 font-bold text-white transition-transform active:scale-[0.98]"
        style={{ background: "linear-gradient(120deg,#8b5cf6,#06b6d4)", boxShadow: "0 8px 24px rgba(99,102,241,0.45)" }}
      >
        ＋ 增加席位
      </button>
    </ModalShell>
  );
}

function RecordsPanel({
  messages,
  memberById,
  onClose,
  onJump,
}: {
  messages: Message[];
  memberById: Map<string, Member>;
  onClose: () => void;
  onJump: (id: number) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const filtered = q
    ? messages.filter((m) => {
        const author =
          m.authorId === "system"
            ? systemAuthor()
            : (memberById.get(m.authorId) ?? removedAuthor(m.authorId));
        return m.text.toLowerCase().includes(q) || author.displayName.toLowerCase().includes(q);
      })
    : messages;
  return (
    <ModalShell label="消息记录" onClose={onClose} wide>
      <PanelHeader title="记录" subtitle={`共 ${messages.length} 条消息`} onClose={onClose} />
      <label htmlFor="record-search" className="sr-only">
        搜索消息
      </label>
      <input
        id="record-search"
        aria-label="搜索消息"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="搜索消息或成员…"
        className="w-full rounded-full px-4 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
        style={fieldStyle}
      />
      {filtered.length === 0 ? (
        <p className="py-10 text-center text-sm text-[var(--dim)]">
          {messages.length === 0 ? "还没有消息记录" : "没有找到匹配的消息"}
        </p>
      ) : (
        <ul className="mt-3 flex max-h-[52dvh] flex-col gap-2 overflow-y-auto pr-1">
          {[...filtered].reverse().map((msg) => {
            const author =
              msg.authorId === "system"
                ? systemAuthor()
                : (memberById.get(msg.authorId) ?? removedAuthor(msg.authorId));
            return (
              <li key={msg.id}>
                <button
                  type="button"
                  onClick={() => onJump(msg.id)}
                  aria-label={`定位到${author.displayName}的消息：${msg.text.slice(0, 30)}`}
                  className="flex w-full items-start gap-3 rounded-3xl px-3.5 py-2.5 text-left transition-transform active:scale-[0.99]"
                  style={{ background: "rgba(10,16,38,0.5)", border: "1px solid rgba(140,160,220,0.16)" }}
                >
                  <Avatar member={author} size={38} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-bold">
                      {author.displayName}
                      <span className="ml-2 font-normal text-[var(--dim)]">{formatDayLabel(msg.createdAt)}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-sm text-[var(--dim)]">{msg.text}</span>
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

function SettingsPanel({
  data,
  groupTitle,
  deleteLabel,
  onSaveTitle,
  onSaveDeleteLabel,
  priorityQueueMembers,
  onClose,
  onMethod,
  onCancelPriority,
  onClear,
  clearPending,
}: {
  data: State;
  groupTitle: string;
  deleteLabel: string;
  onSaveTitle: (title: string) => void;
  onSaveDeleteLabel: (label: string) => void;
  priorityQueueMembers: Member[];
  onClose: () => void;
  onMethod: (method: DiscussionMethod) => void;
  onCancelPriority: () => void;
  onClear: () => void;
  clearPending: boolean;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [titleDraft, setTitleDraft] = useState(groupTitle);
  const [labelDraft, setLabelDraft] = useState(deleteLabel);
  const [customError, setCustomError] = useState("");
  return (
    <ModalShell label="群聊设置" onClose={onClose}>
      <PanelHeader title="设置" onClose={onClose} />

      <p className="text-sm font-bold">群聊标题</p>
      <form
        aria-label="修改群聊标题"
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!titleDraft.trim()) {
            setCustomError("标题不能为空");
            return;
          }
          setCustomError("");
          onSaveTitle(titleDraft.trim());
        }}
      >
        <input
          {...FIELDS.updateGroupTitle.groupTitle}
          aria-label="群聊标题"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          placeholder="例如：AI 群聊"
          className="min-w-0 flex-1 rounded-full px-4 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
          style={fieldStyle}
        />
        <button
          type="submit"
          className="shrink-0 rounded-full px-4 py-2.5 text-sm font-bold text-white transition-transform active:scale-95"
          style={{ background: "linear-gradient(120deg,#8b5cf6,#6366f1 55%,#06b6d4)" }}
        >
          保存标题
        </button>
      </form>

      <p className="mt-6 text-sm font-bold">移除按钮文字</p>
      <p className="mt-1 text-[13px] text-[var(--dim)]">电脑右键席位、手机长按原地松手时弹出的按钮，默认叫「滚犊子」。长按拖动可调整席位位置，你的席位固定第一位。</p>
      <form
        aria-label="自定义移除按钮文字"
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!labelDraft.trim()) {
            setCustomError("按钮文字不能为空");
            return;
          }
          setCustomError("");
          onSaveDeleteLabel(labelDraft.trim());
        }}
      >
        <input
          {...FIELDS.updateDeleteButtonLabel.deleteButtonLabel}
          aria-label="移除按钮文字"
          value={labelDraft}
          onChange={(e) => setLabelDraft(e.target.value)}
          placeholder="滚犊子"
          className="min-w-0 flex-1 rounded-full px-4 py-2.5 outline-none transition-shadow focus:shadow-[0_0_0_2px_rgba(124,108,255,0.6)]"
          style={fieldStyle}
        />
        <button
          type="submit"
          className="shrink-0 rounded-full px-4 py-2.5 text-sm font-bold text-white transition-transform active:scale-95"
          style={{ background: "linear-gradient(120deg,#fb7185,#e11d48 55%,#9333ea)" }}
        >
          保存按钮名
        </button>
      </form>
      {customError && (
        <p role="alert" className="mt-2 text-sm text-[#fda4af]">
          {customError}
        </p>
      )}

      <p className="mt-6 text-sm font-bold">讨论方法</p>
      <div className="mt-2 flex flex-col gap-2" role="radiogroup" aria-label="讨论方法">
        {DISCUSSION_METHODS.map((method) => {
          const active = data.settings.discussionMethod === method.name;
          return (
            <button
              key={method.name}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={`设计${method.name}`}
              onClick={() => onMethod(method.name)}
              className="rounded-3xl px-4 py-3 text-left transition-transform active:scale-[0.99]"
              style={
                active
                  ? {
                      background: "linear-gradient(130deg, rgba(124,108,255,0.38), rgba(56,120,246,0.3))",
                      border: "1px solid rgba(150,140,255,0.55)",
                    }
                  : { background: "rgba(10,16,38,0.5)", border: "1px solid rgba(140,160,220,0.16)" }
              }
            >
              <span className="flex items-center justify-between font-bold">
                {method.name}
                {active && <span aria-hidden>✓</span>}
              </span>
              <span className="mt-0.5 block text-[13px] text-[var(--dim)]">{method.description}</span>
            </button>
          );
        })}
      </div>

      <p className="mt-6 text-sm font-bold">插队队列</p>
      <div
        className="mt-2 flex items-center justify-between gap-3 rounded-3xl px-4 py-3"
        style={{ background: "rgba(10,16,38,0.5)", border: "1px solid rgba(140,160,220,0.16)" }}
      >
        <span className="text-sm text-[var(--dim)]">
          {priorityQueueMembers.length > 0
            ? data.settings.conversationActive
              ? `中途插队：${priorityQueueMembers.map((m, i) => `${i + 1}.${m.displayName}`).join(" → ")}，当前发言后依次额外发言，不计轮次`
              : `队列：${priorityQueueMembers.map((m, i) => `${i + 1}.${m.displayName}`).join(" → ")}，发送后按此顺序先答`
            : "暂无插队队列，可多点头像排队"}
        </span>
        {priorityQueueMembers.length > 0 && (
          <button
            type="button"
            aria-label="取消全部插队"
            onClick={onCancelPriority}
            className="shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold transition-transform active:scale-95"
            style={{ background: "rgba(124,108,255,0.25)", border: "1px solid rgba(150,140,255,0.45)" }}
          >
            取消
          </button>
        )}
      </div>

      <p className="mt-6 text-sm font-bold">消息</p>
      <div
        className="mt-2 flex items-center justify-between gap-3 rounded-3xl px-4 py-3"
        style={{ background: "rgba(10,16,38,0.5)", border: "1px solid rgba(140,160,220,0.16)" }}
      >
        <span className="text-sm text-[var(--dim)]">总对话 {data.stats.totalMessages} 次</span>
        {confirmClear ? (
          <span className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClear}
              disabled={clearPending || data.messages.length === 0}
              className="rounded-full px-3.5 py-1.5 text-sm font-semibold text-[#fda4af] disabled:opacity-40"
              style={{ background: "rgba(120,30,55,0.5)", border: "1px solid rgba(253,164,175,0.4)" }}
            >
              确认清空
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="rounded-full px-3.5 py-1.5 text-sm text-[var(--dim)]"
              style={{ background: "rgba(10,16,38,0.55)", border: "1px solid rgba(140,160,220,0.25)" }}
            >
              取消
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            disabled={data.messages.length === 0}
            className="shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold text-[#fda4af] transition-transform active:scale-95 disabled:opacity-40"
            style={{ background: "rgba(120,30,55,0.35)", border: "1px solid rgba(253,164,175,0.35)" }}
          >
            清空消息
          </button>
        )}
      </div>
      <p className="mt-6 text-center text-[11px] text-[var(--dim)]">hddhaowuliao</p>
    </ModalShell>
  );
}
