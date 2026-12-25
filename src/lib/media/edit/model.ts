/**
 * 촬영본 편집 — 자막 줄 단위 편집 목록 (순수 모듈, 화면·서버 공용).
 *
 *   편집 목록 = 자막 줄 N개 (전사문 문장 또는 불러온 SRT·TXT)
 *     줄마다 유지/삭제 + 사유(AI·데모·직접)
 *   → 숫자 4칸(전체 자막 줄 · 삭제 표시 · 원본 발화 길이 · 남길 길이)
 *   → 삭제 줄 구간(lineCutRanges) — 무음 빼기 계획과 합쳐 하나의 컷 계획이 된다
 *
 * 줄 번호(n)는 1부터, 목록 순서 그대로다. AI 는 이 번호만 고르고 서버가 번호를 확인한다.
 */
import { cleanLine } from "@/lib/exports/model";
import { clockTime } from "@/lib/exports/time";
import type { TimeRange } from "@/lib/media/silence/plan";
import type { JobDTO } from "@/lib/types";

// ───────────────────────── 사유 ─────────────────────────

/** AI·규칙이 붙이는 삭제 사유 */
export const CUT_REASONS = ["chitchat", "stutter", "repeat", "ng", "warmup", "filler"] as const;
export type CutReason = (typeof CUT_REASONS)[number];

export const CUT_REASON_LABEL: Record<CutReason, string> = {
  chitchat: "사담",
  stutter: "말더듬",
  repeat: "반복",
  ng: "NG",
  warmup: "준비 멘트",
  filler: "군말",
};

/** 모델에게 보여 주는 사유 설명 (프롬프트·스키마 설명 공용) */
export const CUT_REASON_HINT: Record<CutReason, string> = {
  chitchat: "본 이야기와 상관없는 잡담",
  stutter: "말이 막히거나 같은 말을 더듬어 다시 시작한 줄",
  repeat: "바로 앞에서 한 말을 그대로 다시 한 줄",
  ng: "실수해서 다시 하겠다고 한 줄, 잘못 말한 줄",
  warmup: "녹화 시작 전 준비·확인 멘트(마이크, 시작할게요 등)",
  filler: "'음', '네', '아' 처럼 뜻 없는 짧은 소리만 있는 줄",
};

export const MANUAL_REASON_LABEL = "직접 표시";

export function isCutReason(v: unknown): v is CutReason {
  return typeof v === "string" && (CUT_REASONS as readonly string[]).includes(v);
}

/** 누가 표시했나: ai(모델) · demo(규칙, 데모) · user(직접) · null(표시 없음) */
export type MarkBy = "ai" | "demo" | "user" | null;

// ───────────────────────── 줄 ─────────────────────────

export interface EditLine {
  /** 전사문이면 문장 id, 불러온 자막이면 i1..iN */
  id: string;
  startMs: number | null;
  endMs: number | null;
  speaker: string | null;
  text: string;
  /** 삭제 표시 */
  cut: boolean;
  reason: CutReason | null;
  by: MarkBy;
}

export type EditSource = "transcript" | "import";

export const MAX_EDIT_LINES = 5000;
export const MAX_IMPORT_CHARS = 1_000_000;

/** 줄 끝 시각: 끝 시각이 없거나 시작과 같으면 다음 줄 시작 또는 글자 수로 추정 (자막 변환기와 같은 규칙: 1.5~6초) */
export function estimateLineEnd(startMs: number, text: string, nextStart: number | null): number {
  const guess = startMs + Math.min(6000, Math.max(1500, Array.from(text).length * 90));
  return nextStart !== null && nextStart > startMs ? Math.min(guess, nextStart) : guess;
}

export interface TimedLine {
  index: number;
  line: EditLine;
  startMs: number;
  endMs: number;
}

/** 시간이 있는 줄만, 재생 순서로 (끝 시각은 추정해 채운다) */
export function timedLines(lines: readonly EditLine[], durationMs?: number | null): TimedLine[] {
  const timed = lines
    .map((line, index) => ({ line, index }))
    .filter((x): x is { line: EditLine & { startMs: number }; index: number } => typeof x.line.startMs === "number" && Number.isFinite(x.line.startMs))
    .sort((a, b) => a.line.startMs - b.line.startMs || a.index - b.index);
  const cap = typeof durationMs === "number" && durationMs > 0 ? durationMs : Infinity;
  const out: TimedLine[] = [];
  timed.forEach(({ line, index }, i) => {
    const start = Math.max(0, Math.round(line.startMs));
    if (start >= cap) return;
    const nextStart = timed[i + 1]?.line.startMs ?? null;
    const rawEnd = line.endMs !== null && Number.isFinite(line.endMs) && line.endMs > start ? Math.round(line.endMs) : estimateLineEnd(start, line.text, nextStart);
    const end = Math.min(cap, rawEnd);
    if (end > start) out.push({ index, line, startMs: start, endMs: end });
  });
  return out;
}

/** 구간 합치기: 정렬하고 겹치거나 맞닿은 것은 하나로 */
export function unionRanges(ranges: readonly TimeRange[]): TimeRange[] {
  const sorted = ranges.filter((r) => r.endMs > r.startMs).map((r) => ({ startMs: r.startMs, endMs: r.endMs })).sort((a, b) => a.startMs - b.startMs);
  const out: TimeRange[] = [];
  for (const r of sorted) {
    const last = out.at(-1);
    if (last && r.startMs <= last.endMs) last.endMs = Math.max(last.endMs, r.endMs);
    else out.push(r);
  }
  return out;
}

/** a 에서 b 를 뺀 구간 (둘 다 합쳐진 목록) */
export function subtractRanges(a: readonly TimeRange[], b: readonly TimeRange[]): TimeRange[] {
  const out: TimeRange[] = [];
  for (const r of a) {
    let pieces: TimeRange[] = [{ ...r }];
    for (const cut of b) {
      if (cut.endMs <= r.startMs || cut.startMs >= r.endMs) continue;
      pieces = pieces.flatMap((p) => {
        if (cut.endMs <= p.startMs || cut.startMs >= p.endMs) return [p];
        const left = { startMs: p.startMs, endMs: Math.max(p.startMs, cut.startMs) };
        const right = { startMs: Math.min(p.endMs, cut.endMs), endMs: p.endMs };
        return [left, right].filter((x) => x.endMs > x.startMs);
      });
    }
    out.push(...pieces);
  }
  return out;
}

export function totalMs(ranges: readonly TimeRange[]): number {
  return ranges.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
}

export interface EditStats {
  /** 전체 자막 줄 */
  total: number;
  /** 삭제 표시 줄 */
  cut: number;
  /** 원본 발화 길이 — 시간이 있는 줄 구간의 합(겹침은 한 번만) */
  speechMs: number;
  /** 남길 길이 — 삭제 표시가 없는 줄 구간의 합 */
  keptMs: number;
  /** 시간이 없는 줄 (컷 계획에 들어가지 않는다) */
  untimed: number;
}

export function editStats(lines: readonly EditLine[], durationMs?: number | null): EditStats {
  const timed = timedLines(lines, durationMs);
  const all = unionRanges(timed.map((t) => ({ startMs: t.startMs, endMs: t.endMs })));
  const kept = unionRanges(timed.filter((t) => !t.line.cut).map((t) => ({ startMs: t.startMs, endMs: t.endMs })));
  return {
    total: lines.length,
    cut: lines.filter((l) => l.cut).length,
    speechMs: totalMs(all),
    keptMs: totalMs(kept),
    untimed: lines.length - timed.length,
  };
}

export interface LineCut extends TimeRange {
  /** 이 구간을 만든 줄 id */
  lineIds: string[];
  reasons: string[];
}

/**
 * 삭제 표시 줄 → 뺄 구간.
 *  - 바로 이어지는 삭제 줄 사이의 틈(줄 사이 숨·무음)도 함께 뺀다
 *  - 남길 줄과 겹치는 부분은 빼지 않는다(남길 말이 잘리지 않게)
 */
export function lineCutRanges(lines: readonly EditLine[], durationMs?: number | null): LineCut[] {
  const timed = timedLines(lines, durationMs);
  const groups: LineCut[] = [];
  let current: LineCut | null = null;
  for (const t of timed) {
    if (!t.line.cut) {
      current = null;
      continue;
    }
    const reason = t.line.reason ? CUT_REASON_LABEL[t.line.reason] : MANUAL_REASON_LABEL;
    if (current) {
      current.endMs = Math.max(current.endMs, t.endMs);
      current.lineIds.push(t.line.id);
      if (!current.reasons.includes(reason)) current.reasons.push(reason);
    } else {
      current = { startMs: t.startMs, endMs: t.endMs, lineIds: [t.line.id], reasons: [reason] };
      groups.push(current);
    }
  }
  const kept = unionRanges(timed.filter((t) => !t.line.cut).map((t) => ({ startMs: t.startMs, endMs: t.endMs })));
  const out: LineCut[] = [];
  for (const g of groups) {
    for (const piece of subtractRanges([g], kept)) out.push({ ...piece, lineIds: g.lineIds, reasons: g.reasons });
  }
  return out;
}

// ───────────────────────── 표시 바꾸기 ─────────────────────────

/** 줄 하나 유지/삭제 뒤집기 (직접 표시) */
export function toggleLine(line: EditLine, cut: boolean): EditLine {
  if (line.cut === cut && line.by === "user") return line;
  return { ...line, cut, reason: cut && line.cut ? line.reason : null, by: "user" };
}

/** 삭제 표시 모두 해제 — 표시 없는 처음 상태로 */
export function clearMarks(lines: readonly EditLine[]): EditLine[] {
  return lines.map((l) => (l.cut || l.by || l.reason ? { ...l, cut: false, reason: null, by: null } : l));
}

export interface CutPick {
  /** 1부터 시작하는 줄 번호 */
  line: number;
  reason: CutReason;
}

/**
 * AI·규칙이 고른 줄 번호를 목록에 적용한다.
 *  - 없는 번호·잘못된 사유는 버리고 개수를 센다(지어낸 줄 막기)
 *  - 이전 AI·데모 표시는 지우고, 직접 표시(유지·삭제 모두)는 그대로 둔다
 */
export function applyCutPicks(lines: readonly EditLine[], picks: readonly { line: unknown; reason: unknown }[], by: "ai" | "demo"): { lines: EditLine[]; applied: number; dropped: number } {
  const valid = new Map<number, CutReason>();
  let dropped = 0;
  for (const p of picks) {
    const n = typeof p.line === "number" ? p.line : Number(p.line);
    if (!Number.isInteger(n) || n < 1 || n > lines.length || !isCutReason(p.reason) || valid.has(n)) {
      dropped += 1;
      continue;
    }
    valid.set(n, p.reason);
  }
  let applied = 0;
  const next = lines.map((l, i) => {
    if (l.by === "user") return l;
    const reason = valid.get(i + 1);
    if (reason) {
      applied += 1;
      return { ...l, cut: true, reason, by };
    }
    return l.by === "ai" || l.by === "demo" || l.cut ? { ...l, cut: false, reason: null, by: null } : l;
  });
  return { lines: next, applied, dropped };
}

// ───────────────────────── 하이라이트 ─────────────────────────

export interface Highlight {
  id: string;
  title: string;
  reason: string;
  /** 1부터 시작하는 줄 번호 (포함) */
  startLine: number;
  endLine: number;
  /** 줄 경계에 맞춘 원본 시각 */
  startMs: number;
  endMs: number;
}

export const HIGHLIGHT_MIN_MS = 3_000;
export const HIGHLIGHT_MAX_MS = 180_000;
export const HIGHLIGHT_MAX_COUNT = 5;

/**
 * 모델이 고른 줄 범위를 실제 자막 줄 경계로 맞춘다.
 * 없는 번호·역순·시간 없는 줄·너무 짧거나 긴 범위·앞 후보와 겹치는 범위는 버린다.
 */
export function resolveHighlights(
  lines: readonly EditLine[],
  picks: readonly { startLine: unknown; endLine: unknown; title: unknown; reason: unknown }[],
  durationMs?: number | null,
): { highlights: Highlight[]; dropped: number } {
  const timed = timedLines(lines, durationMs);
  const byIndex = new Map(timed.map((t) => [t.index, t]));
  const out: Highlight[] = [];
  let dropped = 0;
  for (const p of picks) {
    const s = Number(p.startLine);
    const e = Number(p.endLine);
    const title = cleanLine(p.title).slice(0, 80);
    const reason = cleanLine(p.reason).slice(0, 200);
    const first = byIndex.get(s - 1);
    const last = byIndex.get(e - 1);
    if (!Number.isInteger(s) || !Number.isInteger(e) || e < s || !first || !last || !title || out.length >= HIGHLIGHT_MAX_COUNT) {
      dropped += 1;
      continue;
    }
    const startMs = first.startMs;
    const endMs = Math.max(last.endMs, first.endMs);
    const span = endMs - startMs;
    if (span < HIGHLIGHT_MIN_MS || span > HIGHLIGHT_MAX_MS || out.some((h) => h.startMs < endMs && startMs < h.endMs)) {
      dropped += 1;
      continue;
    }
    out.push({ id: `h${out.length + 1}`, title, reason, startLine: s, endLine: e, startMs, endMs });
  }
  return { highlights: out, dropped };
}

// ───────────────────────── 텍스트 원고 ─────────────────────────

export const SCRIPT_KINDS = ["blog", "newsletter", "thread"] as const;
export type ScriptKind = (typeof SCRIPT_KINDS)[number];

export const SCRIPT_LABEL: Record<ScriptKind, string> = { blog: "블로그", newsletter: "뉴스레터", thread: "스레드" };

export type EditScripts = Record<ScriptKind, string>;

export const MAX_SCRIPT_CHARS = 20_000;

// ───────────────────────── 모델에게 보낼 줄 ─────────────────────────

/** "[L12 | 00:04 | 김대표] 문장" — 줄 번호·시각·화자. 시간이 없는 줄은 '--:--' */
export function promptLine(line: EditLine, n: number, longForm = false): string {
  const time = line.startMs === null ? "--:--" : clockTime(line.startMs, longForm);
  return `[L${n} | ${time} | ${line.speaker ? cleanLine(line.speaker) : "화자 없음"}] ${cleanLine(line.text)}`;
}

export function promptLines(lines: readonly EditLine[]): string {
  const longForm = lines.some((l) => (l.startMs ?? 0) >= 3_600_000);
  return lines.map((l, i) => promptLine(l, i + 1, longForm)).join("\n");
}

export function lineTime(line: Pick<EditLine, "startMs">, longForm = false): string {
  return line.startMs === null ? "시간 없음" : clockTime(line.startMs, longForm);
}

// ───────────────────────── API ─────────────────────────

export type EditAiKind = "cuts" | "highlights" | "scripts";
export const EDIT_AI_KINDS: EditAiKind[] = ["cuts", "highlights", "scripts"];

export const EDIT_AI_LABEL: Record<EditAiKind, { button: string; running: string; done: string }> = {
  cuts: { button: "불필요 구간 찾기", running: "불필요 구간을 찾는 중이에요", done: "불필요 구간을 표시했어요" },
  highlights: { button: "하이라이트 찾기", running: "하이라이트를 찾는 중이에요", done: "숏폼 후보를 만들었어요" },
  scripts: { button: "텍스트 원고 만들기", running: "텍스트 원고를 쓰는 중이에요", done: "텍스트 원고를 만들었어요" },
};

export type ApprovalKey = "cut" | "highlights" | "scripts";

export const APPROVAL_LABEL: Record<ApprovalKey, string> = {
  cut: "컷 구간을 확인했고 승인합니다",
  highlights: "숏폼 후보를 확인했습니다",
  scripts: "원고의 사실과 표현을 확인했고 승인합니다",
};

export interface EditAiResultMeta {
  /** 모델(또는 규칙)이 만든 시각 */
  at: number;
  provider: string;
  model: string | null;
  isDemo: boolean;
  /** 지어낸 줄 번호 등으로 버린 항목 수 */
  dropped: number;
}

export interface EditDTO {
  /** 저장된 편집 행 id (아직 저장 전이면 null — 전사문에서 바로 만든 목록) */
  id: string | null;
  mediaId: string;
  source: EditSource;
  /** 불러온 파일 이름 (전사문이면 null) */
  sourceName: string | null;
  /** 전사문 목록일 때 근거 전사문 버전 */
  transcriptVersion: number | null;
  /** 지금 전사문이 목록을 만든 뒤 바뀌었는지 */
  transcriptChanged: boolean;
  /** 데모 전사문으로 만든 목록 */
  sourceIsDemo: boolean;
  lines: EditLine[];
  /** 목록이 바뀔 때마다(불러오기·다시 불러오기) 증가 — AI 결과를 맞춰 보는 기준 */
  linesRev: number;
  /** 저장할 때마다 증가 */
  version: number;
  cutMeta: EditAiResultMeta | null;
  highlights: Highlight[];
  highlightsMeta: EditAiResultMeta | null;
  scripts: EditScripts | null;
  /** 원고 저장 기준 버전 (다른 곳에서 먼저 고쳤는지 확인) */
  scriptsVersion: number;
  scriptsMeta: (EditAiResultMeta & { facts: string[] }) | null;
  approvals: Record<ApprovalKey, number | null>;
  updatedAt: number | null;
}

/** GET /api/media/:id/edit 응답 */
export interface EditResponse {
  edit: EditDTO;
  jobs: Record<EditAiKind, JobDTO | null>;
  ai: { label: string; isDemo: boolean; configured: boolean; reason: string | null };
  durationMs: number;
}

/** POST /api/media/:id/edit/import 본문 */
export interface EditImportBody {
  /** transcript: 전사문에서 다시 만들기 / text: 붙여 넣은 글·파일 내용 */
  from: "transcript" | "text";
  text?: string;
  fileName?: string | null;
}

/** PATCH /api/media/:id/edit/lines 본문 */
export interface EditLinesBody {
  changes?: Array<{ id: string; cut: boolean }>;
  clearAll?: boolean;
}

/** PATCH /api/media/:id/edit/scripts 본문 */
export interface EditScriptsBody {
  baseVersion: number;
  scripts: Partial<EditScripts>;
}

/** POST /api/media/:id/edit/approve 본문 */
export interface EditApproveBody {
  key: ApprovalKey;
  approved: boolean;
  /** 화면이 본 편집 버전 — 그 사이 바뀌었으면 승인하지 않는다 */
  version: number;
}

/** POST /api/media/:id/edit/clip 본문 — 숏폼 후보 하나를 따로 만들기 */
export interface EditClipBody {
  highlightId: string;
  output: "audio" | "video";
}

/** 승인 상태 읽기 (검수·내보내기용) */
export interface EditApprovalSummary {
  mediaId: string;
  mediaName: string;
  editId: string;
  cutApprovedAt: number | null;
  highlightsApprovedAt: number | null;
  scriptsApprovedAt: number | null;
  /** 삭제 표시 줄 수 · 숏폼 후보 수 · 원고 유무 */
  cutLines: number;
  highlights: number;
  hasScripts: boolean;
  /** 확인 필요 표시가 남은 원고 낱말 수 */
  uncheckedFacts: number;
}
