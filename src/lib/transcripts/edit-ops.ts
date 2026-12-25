/**
 * S12-F03 전사 수정·저장·시간 정보 — 편집 순수 로직
 *
 * 서버·브라우저·테스트에서 함께 쓰며 부수 효과가 없다(입력 배열을 바꾸지 않고 새 배열을 돌려준다).
 *  - 문장 나누기(커서 위치 · 시간은 글자 수 비율로 분배)·합치기·추가·삭제·번호 다시 매기기·시간순 정렬
 *  - 저장을 막는 오류(서버 validateSegments 와 같은 규칙)와 저장은 되는 경고(겹침·순서·시간 없음)
 *  - 찾기·바꾸기, 화자 목록·일괄 변경
 *  - 재생 위치 → 현재 문장, 저장본 대비 변경 계산, 수정 이력(버전 타임라인) 구성
 */
import { formatTimestamp, parseTimestamp } from "@/lib/format";
import type { RevisionDTO, SaveTranscriptInput, SegmentDTO } from "@/lib/types";

// ───────────────────────── 기본 형태 ─────────────────────────

/** 편집기 안의 문장 한 줄 */
export interface EditSegment {
  /** 화면 식별자(React key·포커스 이동). 저장된 문장은 서버 id, 새 문장은 클라이언트가 만든 키 */
  key: string;
  /** 서버 문장 id — 새로 만든 문장은 null (저장하면 서버가 id 를 붙인다) */
  id: string | null;
  startMs: number | null;
  endMs: number | null;
  speaker: string | null;
  text: string;
  /** 서버에 저장된 "사람이 수정한 문장" 표시 */
  edited: boolean;
}

type Timed = Pick<EditSegment, "startMs" | "endMs">;
type Content = Pick<EditSegment, "startMs" | "endMs" | "speaker" | "text">;

/** 서버 제한과 같은 값 (src/app/api/media/[mediaId]/transcript/route.ts · repo.ts) */
export const MAX_SPEAKER_LENGTH = 60;
export const MAX_TEXT_LENGTH = 10_000;
export const MAX_SEGMENTS = 20_000;
/**
 * 전사본 전체 글자 수 한도 — 200만 자(10시간 넘는 녹음의 몇 배).
 * 한글 3바이트·JSON 이스케이프·문장 2만 개의 부가 정보를 더해도 TRANSCRIPT_BODY_MAX_BYTES 안에 든다.
 */
export const MAX_TOTAL_CHARS = 2_000_000;
/** 전사본 전체를 한 번에 보내는 요청(편집 저장·브라우저 Whisper 결과 등록)의 본문 한도 (SEC-4) */
export const TRANSCRIPT_BODY_MAX_BYTES = 24 * 1024 * 1024;
/** 파일 길이를 모를 때 허용하는 최대 시각 */
export const MAX_MS = 48 * 3600 * 1000;
/** 파일 길이보다 이만큼까지는 허용 (서버 validateSegments 와 같음) */
export const DURATION_TOLERANCE_MS = 2_000;
/** 새 문장을 넣을 때 기본 길이 */
export const DEFAULT_INSERT_MS = 2_000;

export function normalizeText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

export function normalizeSpeaker(s: string | null | undefined): string | null {
  const t = s?.trim();
  return t ? t.slice(0, MAX_SPEAKER_LENGTH) : null;
}

function normMs(ms: number | null): number | null {
  return ms === null ? null : Math.round(ms);
}

/** 플레이어 위치 등 임의 시각 → 0.01초 단위 (화면 표시 단위와 맞춘다) */
export function snapMs(ms: number): number {
  return Math.max(0, Math.round(ms / 10) * 10);
}

export function fromSegmentDTOs(segs: SegmentDTO[], keyFor?: (s: SegmentDTO, index: number) => string | undefined): EditSegment[] {
  return segs.map((s, i) => ({
    key: keyFor?.(s, i) ?? s.id,
    id: s.id,
    startMs: s.startMs,
    endMs: s.endMs,
    speaker: s.speaker,
    text: s.text,
    edited: s.edited,
  }));
}

/** PUT /api/media/:id/transcript 본문의 segments */
export function toSavePayload(segs: EditSegment[]): SaveTranscriptInput["segments"] {
  return segs.map((s) => ({
    ...(s.id ? { id: s.id } : {}),
    startMs: normMs(s.startMs),
    endMs: normMs(s.endMs),
    speaker: normalizeSpeaker(s.speaker),
    text: normalizeText(s.text),
  }));
}

/** 저장했을 때 같은 내용이 되는지 (공백 정리·반올림 기준) */
export function sameContent(a: Content, b: Content): boolean {
  return (
    normMs(a.startMs) === normMs(b.startMs) &&
    normMs(a.endMs) === normMs(b.endMs) &&
    normalizeSpeaker(a.speaker) === normalizeSpeaker(b.speaker) &&
    normalizeText(a.text) === normalizeText(b.text)
  );
}

export function updateAt(segs: EditSegment[], index: number, patch: Partial<Content>): EditSegment[] {
  const cur = segs[index];
  if (!cur) return segs;
  let changed = false;
  for (const k of Object.keys(patch) as Array<keyof Content>) {
    if (patch[k] !== undefined && patch[k] !== cur[k]) changed = true;
  }
  if (!changed) return segs;
  const next = segs.slice();
  next[index] = { ...cur, ...patch };
  return next;
}

/** 번호(idx) 다시 매기기 — 저장 순서가 곧 번호다 */
export function renumber<T extends object>(segs: T[]): Array<T & { idx: number }> {
  return segs.map((s, idx) => ({ ...s, idx }));
}

// ───────────────────────── 구조 편집 ─────────────────────────

export type OpResult =
  | { ok: true; segments: EditSegment[]; /** 작업 뒤 포커스할 문장 */ focusKey?: string; /** 사용자에게 알릴 참고 */ note?: string }
  | { ok: false; reason: string };

function minNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/**
 * 커서 위치에서 문장을 둘로 나눈다. 시간 정보가 있으면 글자 수 비율로 나눈 지점(0.01초 단위)을 경계로 삼는다.
 * 앞부분은 기존 문장(id 유지), 뒷부분은 새 문장이 된다.
 */
export function splitSegment(segs: EditSegment[], index: number, caret: number, newKey: string): OpResult {
  const s = segs[index];
  if (!s) return { ok: false, reason: "문장을 찾을 수 없어요" };
  if (segs.length >= MAX_SEGMENTS) return { ok: false, reason: "문장이 너무 많아 더 나눌 수 없어요" };
  const at = Math.max(0, Math.min(s.text.length, Math.round(caret)));
  const left = s.text.slice(0, at).trimEnd();
  const right = s.text.slice(at).trimStart();
  if (!normalizeText(left) || !normalizeText(right)) {
    return { ok: false, reason: "나눌 곳에 커서를 놓아 주세요. 문장 맨 앞이나 맨 끝에서는 나눌 수 없어요" };
  }
  let firstEnd: number | null;
  let secondStart: number | null;
  if (s.startMs !== null && s.endMs !== null && s.endMs >= s.startMs) {
    const l = normalizeText(left).length;
    const r = normalizeText(right).length;
    const raw = s.startMs + ((s.endMs - s.startMs) * l) / (l + r);
    const point = Math.min(s.endMs, Math.max(s.startMs, Math.round(raw / 10) * 10));
    firstEnd = point;
    secondStart = point;
  } else {
    // 시간 정보가 불완전하면 아는 값만 바깥쪽 경계에 남긴다
    firstEnd = null;
    secondStart = null;
  }
  const first: EditSegment = { ...s, text: left, endMs: firstEnd };
  const second: EditSegment = { key: newKey, id: null, startMs: secondStart, endMs: s.endMs, speaker: s.speaker, text: right, edited: false };
  const next = segs.slice();
  next.splice(index, 1, first, second);
  return { ok: true, segments: next, focusKey: newKey };
}

/** 다음 문장과 합친다 (앞 문장의 id·화자 유지, 시간은 두 문장을 모두 덮는 범위) */
export function mergeWithNext(segs: EditSegment[], index: number): OpResult {
  const a = segs[index];
  const b = segs[index + 1];
  if (!a) return { ok: false, reason: "문장을 찾을 수 없어요" };
  if (!b) return { ok: false, reason: "마지막 문장이라 합칠 다음 문장이 없어요" };
  const sa = normalizeSpeaker(a.speaker);
  const sb = normalizeSpeaker(b.speaker);
  const merged: EditSegment = {
    ...a,
    text: [a.text.trim(), b.text.trim()].filter(Boolean).join(" "),
    startMs: minNullable(a.startMs, b.startMs),
    endMs: maxNullable(a.endMs, b.endMs),
    speaker: sa ?? sb,
  };
  const next = segs.slice();
  next.splice(index, 2, merged);
  return {
    ok: true,
    segments: next,
    focusKey: a.key,
    note: sa && sb && sa !== sb ? `화자가 달라서 앞 문장의 화자(${sa})로 맞췄어요` : undefined,
  };
}

/**
 * 빈 문장을 넣는다. afterIndex = -1 이면 맨 앞.
 * 시간: 앞 문장 끝 ~ 다음 문장 시작(없으면 2초) — 파일 길이를 넘지 않게 자른다.
 */
export function insertSegment(segs: EditSegment[], afterIndex: number, newKey: string, opts: { durationMs?: number | null } = {}): OpResult {
  if (segs.length >= MAX_SEGMENTS) return { ok: false, reason: "문장이 너무 많아 더 추가할 수 없어요" };
  const pos = Math.max(-1, Math.min(segs.length - 1, afterIndex));
  const prev = pos >= 0 ? segs[pos] : undefined;
  const next = segs[pos + 1];
  const timed = segs.length === 0 || segs.some((s) => s.startMs !== null);
  let start: number | null = null;
  let end: number | null = null;
  if (timed) {
    start = prev ? (prev.endMs ?? prev.startMs) : 0;
    if (start !== null) {
      const nextStart = next?.startMs ?? null;
      end = nextStart !== null && nextStart > start ? nextStart : start + DEFAULT_INSERT_MS;
      const d = opts.durationMs ?? null;
      if (d !== null && d > 0) {
        end = Math.min(end, d);
        start = Math.min(start, d);
      }
      if (end < start) end = start;
    }
  }
  const seg: EditSegment = {
    key: newKey,
    id: null,
    startMs: start,
    endMs: end,
    speaker: normalizeSpeaker(prev?.speaker ?? next?.speaker ?? null),
    text: "",
    edited: false,
  };
  const out = segs.slice();
  out.splice(pos + 1, 0, seg);
  return { ok: true, segments: out, focusKey: newKey };
}

export function deleteSegment(segs: EditSegment[], index: number): OpResult {
  const s = segs[index];
  if (!s) return { ok: false, reason: "문장을 찾을 수 없어요" };
  if (segs.length <= 1) return { ok: false, reason: "마지막 남은 문장은 삭제할 수 없어요" };
  const out = segs.slice();
  out.splice(index, 1);
  const focus = out[index] ?? out[index - 1];
  return { ok: true, segments: out, focusKey: focus?.key };
}

/**
 * 시작 시간 기준 안정 정렬. 시작 시간이 없는 문장은 바로 앞 문장에 붙어 따라간다.
 * 순서가 그대로면 같은 배열을 돌려준다.
 */
export function sortByStartTime(segs: EditSegment[]): EditSegment[] {
  let carry = -Infinity;
  const keyed = segs.map((s, i) => {
    if (s.startMs !== null) carry = s.startMs;
    return { s, i, k: carry };
  });
  keyed.sort((a, b) => a.k - b.k || a.i - b.i);
  return keyed.every((x, i) => x.i === i) ? segs : keyed.map((x) => x.s);
}

export function isOutOfOrder(segs: Timed[]): boolean {
  let last: number | null = null;
  for (const s of segs) {
    if (s.startMs === null) continue;
    if (last !== null && s.startMs < last) return true;
    last = s.startMs;
  }
  return false;
}

// ───────────────────────── 검증 · 경고 ─────────────────────────

export type IssueField = "text" | "start" | "end";

export interface SegmentIssue {
  field: IssueField;
  /** error = 저장 불가(서버도 거부), warning = 확인 권장 */
  level: "error" | "warning";
  message: string;
}

export interface IssueOptions {
  /** 미디어 길이 — 시간 상한 검사 (서버와 같이 +2초 허용) */
  durationMs: number | null;
  /** 전사본에 시간 정보가 있는지 (없는 시간 경고 여부) */
  timed: boolean;
}

function formatSeconds(ms: number): string {
  const s = ms / 1000;
  if (s < 0.1) return `${s.toFixed(2)}초`;
  return `${Number(s.toFixed(1))}초`;
}

/** 한 문장의 오류·경고 (앞 문장과의 관계 포함) */
export function segmentIssues(seg: Content, prev: Timed | undefined, opts: IssueOptions): SegmentIssue[] {
  const out: SegmentIssue[] = [];
  const text = normalizeText(seg.text);
  if (!text) out.push({ field: "text", level: "error", message: "문장이 비어 있어요. 내용을 적거나 문장을 삭제해 주세요" });
  else if (text.length > MAX_TEXT_LENGTH) out.push({ field: "text", level: "error", message: `문장이 너무 길어요(최대 ${MAX_TEXT_LENGTH.toLocaleString("ko-KR")}자)` });

  const limit = opts.durationMs ? opts.durationMs + DURATION_TOLERANCE_MS : MAX_MS;
  const lengthLabel = opts.durationMs ? `녹음 길이(${formatTimestamp(opts.durationMs)})` : "허용 범위";
  for (const [field, label, v] of [
    ["start", "시작", seg.startMs],
    ["end", "끝", seg.endMs],
  ] as const) {
    if (v === null) continue;
    if (!Number.isFinite(v) || v < 0) out.push({ field, level: "error", message: `${label} 시간이 올바르지 않아요` });
    else if (v > limit) out.push({ field, level: "error", message: `${label} 시간이 ${lengthLabel}를 넘어요` });
  }
  if (seg.startMs !== null && seg.endMs !== null && seg.endMs < seg.startMs) {
    out.push({ field: "end", level: "error", message: "끝 시간이 시작 시간보다 빨라요" });
  }

  if (opts.timed) {
    if (seg.startMs === null) out.push({ field: "start", level: "warning", message: "시작 시간이 없어요" });
    if (seg.endMs === null) out.push({ field: "end", level: "warning", message: "끝 시간이 없어요" });
  }
  if (prev && seg.startMs !== null && Number.isFinite(seg.startMs)) {
    if (prev.startMs !== null && seg.startMs < prev.startMs) {
      out.push({ field: "start", level: "warning", message: "앞 문장보다 먼저 시작해요. 순서를 확인해 주세요" });
    } else if (prev.endMs !== null && seg.startMs < prev.endMs) {
      out.push({ field: "start", level: "warning", message: `앞 문장과 ${formatSeconds(prev.endMs - seg.startMs)} 겹쳐요` });
    }
  }
  return out;
}

export interface IssueReport {
  byKey: Map<string, SegmentIssue[]>;
  errorCount: number;
  warningCount: number;
  /** 오류가 있는 문장 key (순서대로) */
  errorKeys: string[];
  warningKeys: string[];
  /** 문장 단위가 아닌 오류 (문장 수) */
  globalErrors: string[];
}

/** 입력(문장 객체·앞 문장 시간·옵션)이 같으면 이전 결과를 다시 쓴다 — 긴 전사본에서 입력할 때마다 전체를 다시 계산하지 않게 */
const issueCache = new WeakMap<object, { prevStart: number | null; prevEnd: number | null; hasPrev: boolean; durationMs: number | null; timed: boolean; issues: SegmentIssue[] }>();

function cachedSegmentIssues(seg: EditSegment, prev: EditSegment | undefined, opts: IssueOptions): SegmentIssue[] {
  const prevStart = prev?.startMs ?? null;
  const prevEnd = prev?.endMs ?? null;
  const hit = issueCache.get(seg);
  if (hit && hit.hasPrev === Boolean(prev) && hit.prevStart === prevStart && hit.prevEnd === prevEnd && hit.durationMs === opts.durationMs && hit.timed === opts.timed) {
    return hit.issues;
  }
  const issues = segmentIssues(seg, prev, opts);
  issueCache.set(seg, { prevStart, prevEnd, hasPrev: Boolean(prev), durationMs: opts.durationMs, timed: opts.timed, issues });
  return issues;
}

export function findIssues(segs: EditSegment[], opts: { durationMs: number | null; timed?: boolean }): IssueReport {
  const timed = opts.timed ?? segs.some((s) => s.startMs !== null);
  const byKey = new Map<string, SegmentIssue[]>();
  const errorKeys: string[] = [];
  const warningKeys: string[] = [];
  let errorCount = 0;
  let warningCount = 0;
  segs.forEach((s, i) => {
    const issues = cachedSegmentIssues(s, segs[i - 1], { durationMs: opts.durationMs, timed });
    if (!issues.length) return;
    byKey.set(s.key, issues);
    const e = issues.filter((x) => x.level === "error").length;
    const w = issues.length - e;
    errorCount += e;
    warningCount += w;
    if (e) errorKeys.push(s.key);
    if (w) warningKeys.push(s.key);
  });
  const globalErrors: string[] = [];
  if (segs.length === 0) globalErrors.push("문장이 하나 이상 있어야 해요");
  if (segs.length > MAX_SEGMENTS) globalErrors.push(`문장이 너무 많아요(최대 ${MAX_SEGMENTS.toLocaleString("ko-KR")}개)`);
  return { byKey, errorCount: errorCount + globalErrors.length, warningCount, errorKeys, warningKeys, globalErrors };
}

/** 서버 400 INVALID_SEGMENTS 상세("3번째 문장의 …" 줄 목록) → 문장 위치별 메시지 */
export function parseServerIssues(detail: string | null | undefined, message?: string | null): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const lines = [...(detail ?? "").split("\n"), message ?? ""].map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const m = /^(\d+)번째 문장/.exec(line);
    if (!m) continue;
    const idx = Number(m[1]) - 1;
    const list = out.get(idx) ?? [];
    if (!list.includes(line)) list.push(line);
    out.set(idx, list);
  }
  return out;
}

// ───────────────────────── 시간 입력 ─────────────────────────

export const TIME_INPUT_HINT = "예: 01:23.45 · 1:02:03 · 83.5";

export function formatTimeInput(ms: number | null): string {
  return ms === null ? "" : formatTimestamp(ms, { withMs: true });
}

/** "MM:SS.ss", "H:MM:SS", "83.5"(초), "1m2s" → 밀리초. 빈 값은 시간 없음(null). */
export function parseTimeInput(text: string): { ok: true; ms: number | null } | { ok: false; message: string } {
  const t = text.trim();
  if (!t) return { ok: true, ms: null };
  const ms = parseTimestamp(/^\d+,\d+$/.test(t) ? t.replace(",", ".") : t);
  if (ms === null || !Number.isFinite(ms) || ms < 0) return { ok: false, message: `시간 형식이 맞지 않아요. ${TIME_INPUT_HINT}` };
  return { ok: true, ms };
}

// ───────────────────────── 찾기 · 바꾸기 ─────────────────────────

export interface TextMatch {
  /** 문장 위치 */
  index: number;
  key: string;
  start: number;
  end: number;
}

function escapeRegExp(s: string): string {
  return s.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
}

export function buildSearchRegExp(query: string, opts: { caseSensitive?: boolean } = {}): RegExp | null {
  if (!query.trim()) return null;
  return new RegExp(escapeRegExp(query), opts.caseSensitive ? "gu" : "giu");
}

export function findMatches(segs: EditSegment[], query: string, opts: { caseSensitive?: boolean } = {}): TextMatch[] {
  const re = buildSearchRegExp(query, opts);
  if (!re) return [];
  const out: TextMatch[] = [];
  segs.forEach((s, index) => {
    for (const m of s.text.matchAll(re)) {
      out.push({ index, key: s.key, start: m.index, end: m.index + m[0].length });
    }
  });
  return out;
}

/** 일치 항목 하나 바꾸기 (match 는 현재 segs 에서 찾은 것이어야 한다) */
export function replaceMatch(segs: EditSegment[], match: TextMatch, replacement: string): EditSegment[] {
  const s = segs[match.index];
  if (!s || s.key !== match.key || match.end > s.text.length) return segs;
  return updateAt(segs, match.index, { text: s.text.slice(0, match.start) + replacement + s.text.slice(match.end) });
}

/** 모두 바꾸기 — 바꾼 곳 수를 함께 돌려준다 ("$&" 같은 치환 패턴은 해석하지 않는다) */
export function replaceAll(segs: EditSegment[], query: string, replacement: string, opts: { caseSensitive?: boolean } = {}): { segments: EditSegment[]; count: number } {
  const re = buildSearchRegExp(query, opts);
  if (!re) return { segments: segs, count: 0 };
  let count = 0;
  const next = segs.map((s) => {
    let c = 0;
    const text = s.text.replace(re, () => {
      c += 1;
      return replacement;
    });
    if (!c || text === s.text) return s;
    count += c;
    return { ...s, text };
  });
  return { segments: count ? next : segs, count };
}

// ───────────────────────── 화자 ─────────────────────────

export interface SpeakerSummary {
  /** null = 화자 없음 */
  name: string | null;
  count: number;
}

/** 등장 순서대로 화자 목록(화자 없음은 맨 뒤) */
export function listSpeakers(segs: Array<Pick<EditSegment, "speaker">>): SpeakerSummary[] {
  const counts = new Map<string | null, number>();
  for (const s of segs) {
    const n = normalizeSpeaker(s.speaker);
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const named = [...counts].filter(([n]) => n !== null).map(([name, count]) => ({ name, count }));
  const none = counts.get(null);
  return none ? [...named, { name: null, count: none }] : named;
}

export function speakerNames(segs: Array<Pick<EditSegment, "speaker">>): string[] {
  return listSpeakers(segs)
    .map((s) => s.name)
    .filter((n): n is string => n !== null);
}

/** 화자 일괄 변경. from = null 이면 화자 없는 문장에 이름을 붙인다. to 가 비면 화자를 지운다. */
export function renameSpeakerInSegments(segs: EditSegment[], from: string | null, to: string | null): { segments: EditSegment[]; count: number } {
  const src = normalizeSpeaker(from);
  const target = normalizeSpeaker(to);
  if (src === target) return { segments: segs, count: 0 };
  let count = 0;
  const next = segs.map((s) => {
    if (normalizeSpeaker(s.speaker) !== src) return s;
    count += 1;
    return { ...s, speaker: target };
  });
  return { segments: count ? next : segs, count };
}

// ───────────────────────── 재생 위치 ─────────────────────────

/**
 * 재생 위치(ms)를 포함하는 문장 위치. 끝 시간이 없으면 다음 문장 시작까지로 본다.
 * 여러 문장이 겹치면 가장 늦게 시작한 문장. 문장 사이 빈 구간이면 -1.
 */
export function findActiveIndex(segs: Timed[], ms: number): number {
  let best = -1;
  let bestStart = -Infinity;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    if (s.startMs === null || s.startMs > ms || s.startMs < bestStart) continue;
    const end = s.endMs ?? segs[i + 1]?.startMs ?? Infinity;
    if (ms < end) {
      best = i;
      bestStart = s.startMs;
    }
  }
  return best;
}

/** 시각에 가장 가까운 문장 (그 시각을 포함하는 문장 → 그 전에 시작한 마지막 문장 → 첫 문장) */
export function findNearestIndex(segs: Timed[], ms: number): number {
  const active = findActiveIndex(segs, ms);
  if (active >= 0) return active;
  let best = -1;
  let bestStart = -Infinity;
  segs.forEach((s, i) => {
    if (s.startMs !== null && s.startMs <= ms && s.startMs >= bestStart) {
      best = i;
      bestStart = s.startMs;
    }
  });
  if (best >= 0) return best;
  return segs.findIndex((s) => s.startMs !== null);
}

// ───────────────────────── 변경 계산 ─────────────────────────

export interface DraftDiff {
  /** 저장본과 다른 문장(새 문장 포함)의 key */
  changedKeys: Set<string>;
  added: number;
  modified: number;
  removed: number;
  /** 문장 순서가 바뀜 */
  reordered: boolean;
  /** 변경 건수 (추가 + 수정 + 삭제 + 순서 변경 1) */
  count: number;
}

export function diffAgainstBase(base: EditSegment[], current: EditSegment[]): DraftDiff {
  const baseById = new Map<string, EditSegment>();
  for (const b of base) if (b.id) baseById.set(b.id, b);
  const changedKeys = new Set<string>();
  const seen = new Set<string>();
  const order: string[] = [];
  let added = 0;
  let modified = 0;
  for (const s of current) {
    const b = s.id ? baseById.get(s.id) : undefined;
    if (!b || seen.has(b.id!)) {
      added += 1;
      changedKeys.add(s.key);
      continue;
    }
    seen.add(b.id!);
    order.push(b.id!);
    // 손대지 않은 문장은 저장본과 같은 객체다 (빠른 경로)
    if (s !== b && !sameContent(s, b)) {
      modified += 1;
      changedKeys.add(s.key);
    }
  }
  const removed = baseById.size - seen.size;
  let reordered = false;
  let j = 0;
  for (const b of base) {
    if (!b.id || !seen.has(b.id)) continue;
    if (order[j] !== b.id) {
      reordered = true;
      break;
    }
    j += 1;
  }
  return { changedKeys, added, modified, removed, reordered, count: added + modified + removed + (reordered ? 1 : 0) };
}

// ───────────────────────── 수정 이력 ─────────────────────────

export const REVISION_REASON_LABEL: Record<RevisionDTO["reason"], string> = {
  initial: "처음 받아쓰기",
  save: "저장",
  retranscribe: "다시 받아쓰기",
  restore: "되돌리기",
};

export interface VersionEntry {
  version: number;
  /** 이 버전이 만들어진 이유 (알 수 없으면 null) */
  reason: RevisionDTO["reason"] | null;
  /** 이 버전이 만들어진 시각 */
  createdAt: number | null;
  segmentCount: number;
  /** 이 버전 내용을 담은 스냅샷 id (미리보기·복원) — 현재 버전은 null 일 수 있다 */
  revisionId: string | null;
  isCurrent: boolean;
}

/**
 * 수정 이력 스냅샷 → 버전 타임라인.
 *
 * 저장소는 "바뀌기 직전 내용"을 스냅샷으로 남긴다: 저장(v→v+1) 때 {version: v, reason: "save"},
 * 재전사 때 {v, "retranscribe"} + {v+1, "initial"}, 최초 전사 때 {1, "initial"}.
 * 그래서 같은 버전 스냅샷이 둘 생길 수 있고(최초 전사 직후 저장), 현재 버전은 스냅샷이 없을 수 있다.
 * 여기서는 버전마다 한 줄로 합치고, 그 버전이 "어떻게 만들어졌는지"(직전 버전 스냅샷의 이유)를 붙인다.
 */
export function buildVersionTimeline(revisions: RevisionDTO[], current: { version: number; updatedAt: number; segmentCount: number }): VersionEntry[] {
  const content = new Map<number, RevisionDTO>();
  const leaving = new Map<number, RevisionDTO>();
  const initial = new Map<number, RevisionDTO>();
  const sorted = revisions.slice().sort((a, b) => b.createdAt - a.createdAt);
  for (const r of sorted) {
    if (!content.has(r.version)) content.set(r.version, r);
    if (r.reason === "initial") {
      if (!initial.has(r.version)) initial.set(r.version, r);
    } else if (!leaving.has(r.version)) leaving.set(r.version, r);
  }
  const versions = new Set<number>([current.version]);
  for (const v of content.keys()) if (v <= current.version) versions.add(v);
  return [...versions]
    .sort((a, b) => b - a)
    .map((v) => {
      const isCurrent = v === current.version;
      const how = leaving.get(v - 1);
      const init = initial.get(v);
      const snap = content.get(v);
      return {
        version: v,
        reason: how ? how.reason : init ? "initial" : null,
        createdAt: how?.createdAt ?? init?.createdAt ?? (isCurrent ? current.updatedAt : null),
        segmentCount: isCurrent ? current.segmentCount : (snap?.segmentCount ?? 0),
        revisionId: snap?.id ?? null,
        isCurrent,
      };
    })
    .filter((e) => e.isCurrent || e.revisionId !== null);
}
