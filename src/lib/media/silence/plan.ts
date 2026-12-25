/**
 * 무음 빼기 계획 — 화면(미리 보기)과 서버(파일 만들기)가 같은 결과를 내도록 순수 함수로 둔다.
 *
 *   무음 목록(ffmpeg silencedetect) + 최소 무음 길이 + 남길 여백
 *     → 남길 구간(keeps) · 뺄 구간(removed) · 줄어드는 길이
 *
 * 규칙
 *  - 여백: 무음 양끝에서 paddingMs 씩 남긴다(말 앞뒤 숨). 파일 맨 앞 무음은 뒤쪽(말 앞)만, 맨 끝 무음은 앞쪽(말 뒤)만 남긴다.
 *  - 여백을 남기고 남은 무음이 minSilenceMs 보다 짧으면 자르지 않는다.
 *  - 뺄 구간 사이에 남는 아주 짧은 조각(< MIN_KEEP_MS, 잡음·숨소리 한 번)은 뺄 구간에 합친다 — 화면이 0.1초만 번쩍이는 컷을 만들지 않는다.
 */

export interface TimeRange {
  startMs: number;
  endMs: number;
}

export interface CutPlanOptions {
  /** 여백을 남긴 뒤 이보다 짧은 무음은 자르지 않는다 */
  minSilenceMs: number;
  /** 무음 양끝에 남길 여백 */
  paddingMs: number;
}

export interface CutPlan {
  durationMs: number;
  /** 남길 구간 (원본 시각, 시간 순서, 겹치지 않음) */
  keeps: TimeRange[];
  /** 뺄 구간 (원본 시각) */
  removed: TimeRange[];
  removedMs: number;
  keptMs: number;
  /** 뺄 구간 수 */
  cutCount: number;
}

/** 이보다 짧은 남길 조각은 뺄 구간에 합친다 */
export const MIN_KEEP_MS = 100;
/** 파일 처음·끝과 이만큼 가까운 무음은 처음·끝 무음으로 본다 (silencedetect 의 시작 시각 흔들림) */
export const EDGE_MS = 30;
/** 다시 맞춘 자막 문장이 이보다 짧으면 버린다 */
export const MIN_SEGMENT_MS = 100;

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** 무음 목록 정리: 범위 안으로 자르고, 정렬하고, 겹치거나 맞닿은 것은 합친다 */
export function normalizeSilences(durationMs: number, silences: readonly TimeRange[]): TimeRange[] {
  const clipped = silences
    .filter((s) => finite(s.startMs) && finite(s.endMs))
    .map((s) => ({ startMs: Math.max(0, Math.round(s.startMs)), endMs: Math.min(durationMs, Math.round(s.endMs)) }))
    .filter((s) => s.endMs > s.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const out: TimeRange[] = [];
  for (const s of clipped) {
    const last = out.at(-1);
    if (last && s.startMs <= last.endMs) last.endMs = Math.max(last.endMs, s.endMs);
    else out.push({ ...s });
  }
  return out;
}

/** 구간 목록의 여집합 (0 ~ durationMs) */
export function complement(durationMs: number, ranges: readonly TimeRange[]): TimeRange[] {
  const out: TimeRange[] = [];
  let cursor = 0;
  for (const r of ranges) {
    if (r.startMs > cursor) out.push({ startMs: cursor, endMs: r.startMs });
    cursor = Math.max(cursor, r.endMs);
  }
  if (cursor < durationMs) out.push({ startMs: cursor, endMs: durationMs });
  return out;
}

function total(ranges: readonly TimeRange[]): number {
  return ranges.reduce((sum, r) => sum + (r.endMs - r.startMs), 0);
}

export function planCut(durationMs: number, silences: readonly TimeRange[], opts: CutPlanOptions): CutPlan {
  const duration = finite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0;
  if (!duration) return { durationMs: 0, keeps: [], removed: [], removedMs: 0, keptMs: 0, cutCount: 0 };
  const minSilence = Math.max(0, Math.round(opts.minSilenceMs));
  const padding = Math.max(0, Math.round(opts.paddingMs));

  // 1) 무음마다 여백을 남기고 뺄 구간 후보를 만든다
  const candidates: TimeRange[] = [];
  for (const s of normalizeSilences(duration, silences)) {
    const atStart = s.startMs <= EDGE_MS;
    const atEnd = s.endMs >= duration - EDGE_MS;
    const start = atStart ? 0 : s.startMs + padding;
    const end = atEnd ? duration : s.endMs - padding;
    if (end - start < minSilence || end <= start) continue;
    candidates.push({ startMs: start, endMs: end });
  }

  // 2) 사이에 남는 아주 짧은 조각은 뺄 구간에 합친다 (처음·끝 조각 포함)
  let removed = candidates;
  for (;;) {
    const keeps = complement(duration, removed);
    const tiny = keeps.find((k) => k.endMs - k.startMs < MIN_KEEP_MS);
    if (!tiny) break;
    removed = normalizeSilences(duration, [...removed, tiny]);
  }

  const keeps = complement(duration, removed);
  const removedMs = total(removed);
  return { durationMs: duration, keeps, removed, removedMs, keptMs: duration - removedMs, cutCount: removed.length };
}

/**
 * 원본 시각 → 무음을 뺀 뒤 시각.
 * 뺀 구간 안의 시각은 그 구간이 닫힌 자리(다음 남길 구간의 시작)로, 끝을 넘으면 전체 남긴 길이로 간다.
 */
export function mapTime(t: number, keeps: readonly TimeRange[]): number {
  let offset = 0;
  for (const k of keeps) {
    if (t < k.startMs) return offset;
    if (t <= k.endMs) return offset + (t - k.startMs);
    offset += k.endMs - k.startMs;
  }
  return offset;
}

/**
 * 문장 시각을 무음 뺀 시간축으로 옮긴다.
 *  - 뺀 구간에 걸친 문장은 남길 구간 경계로 잘라 옮긴다(앞뒤 무음만 빠지고 문장은 이어진다)
 *  - 옮긴 길이가 MIN_SEGMENT_MS 보다 짧으면(통째로 뺀 구간 안에 있던 문장 등) 버린다
 */
export function remapSegments<T extends TimeRange>(segments: readonly T[], keeps: readonly TimeRange[]): T[] {
  const out: T[] = [];
  for (const seg of segments) {
    if (!finite(seg.startMs) || !finite(seg.endMs) || seg.endMs <= seg.startMs) continue;
    const overlapping = keeps.filter((k) => k.endMs > seg.startMs && k.startMs < seg.endMs);
    if (!overlapping.length) continue;
    const first = overlapping[0]!;
    const last = overlapping.at(-1)!;
    const start = mapTime(Math.max(seg.startMs, first.startMs), keeps);
    const end = mapTime(Math.min(seg.endMs, last.endMs), keeps);
    if (end - start < MIN_SEGMENT_MS) continue;
    out.push({ ...seg, startMs: Math.round(start), endMs: Math.round(end) });
  }
  return out;
}

/** r 에서 ranges(합쳐진 목록)로 덮이지 않는 길이 */
function uncoveredMs(r: TimeRange, ranges: readonly TimeRange[]): number {
  let covered = 0;
  for (const x of ranges) covered += Math.max(0, Math.min(r.endMs, x.endMs) - Math.max(r.startMs, x.startMs));
  return r.endMs - r.startMs - covered;
}

/**
 * 여러 뺄 구간 목록(무음 · 삭제 표시 줄)을 하나의 컷 계획으로 합친다.
 * 겹치는 구간은 한 번만 빼고, 사이에 남는 아주 짧은 조각(< MIN_KEEP_MS)은 뺄 구간에 합친다(planCut 과 같은 규칙).
 * quiet(분석한 무음 원래 구간)를 주면, 말소리가 남지 않는 조각도 뺀다 — 지운 줄 옆 무음의 여백이 소리 없이 남지 않게.
 */
export function combineCutPlan(durationMs: number, removedLists: readonly (readonly TimeRange[])[], opts: { quiet?: readonly TimeRange[] } = {}): CutPlan {
  const duration = finite(durationMs) && durationMs > 0 ? Math.round(durationMs) : 0;
  if (!duration) return { durationMs: 0, keeps: [], removed: [], removedMs: 0, keptMs: 0, cutCount: 0 };
  let removed = normalizeSilences(duration, removedLists.flat());
  const quiet = opts.quiet?.length ? normalizeSilences(duration, [...opts.quiet, ...removed]) : null;
  for (;;) {
    const keeps = complement(duration, removed);
    const absorb = keeps.find((k) => k.endMs - k.startMs < MIN_KEEP_MS || (quiet !== null && uncoveredMs(k, quiet) <= EDGE_MS));
    if (!absorb) break;
    removed = normalizeSilences(duration, [...removed, absorb]);
  }
  const keeps = complement(duration, removed);
  const removedMs = total(removed);
  return { durationMs: duration, keeps, removed, removedMs, keptMs: duration - removedMs, cutCount: removed.length };
}
