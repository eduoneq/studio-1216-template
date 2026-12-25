/**
 * 전사 편집기 딥링크(?seg=&segEnd=&t=) → 강조할 문장 범위 (순수 로직 — 단위 테스트 대상).
 * 근거 질의 출처는 여러 문장일 수 있으므로(예: 00:04–00:17, 문장 2개) 첫 문장~마지막 문장을 모두 강조한다.
 */
import { findNearestIndex } from "@/lib/transcripts/edit-ops";

export interface DeepLinkSegment {
  /** 저장된 문장 id (아직 저장하지 않은 새 문장은 null) */
  id: string | null;
  key: string;
  startMs: number | null;
  endMs: number | null;
}

export interface DeepLinkTarget {
  /** 화면 가운데로 옮길 첫 문장 */
  key: string | null;
  /** 강조할 문장들 (출처가 여러 문장이면 첫 문장~마지막 문장) */
  keys: ReadonlySet<string>;
  /** 재생 위치 */
  ms: number | null;
  /** 원문 구간을 못 찾아 시간으로 대신 찾음 */
  fallback: boolean;
}

/** 한 번에 강조할 최대 문장 수 (잘못된 범위가 전사 전체를 칠하지 않도록) */
export const MAX_HIGHLIGHT_ROWS = 40;

export const NO_HIGHLIGHT: ReadonlySet<string> = new Set();

/**
 * seg 를 못 찾으면 시각 t 의 문장으로 대신하고(fallback), segEnd 가 있으면 그 문장까지 강조한다.
 * segEnd 를 못 찾으면(합쳐지거나 지워짐) 첫 문장만 강조한다.
 */
export function resolveDeepLink(segments: readonly DeepLinkSegment[], seg: string | null, segEnd: string | null, t: number | null): DeepLinkTarget | null {
  if (!seg && t === null) return null;
  const find = (id: string | null) => (id ? segments.findIndex((s) => s.id === id || s.key === id) : -1);
  let start = find(seg);
  let fallback = false;
  if (start < 0) {
    if (seg && t === null) return { key: null, keys: NO_HIGHLIGHT, ms: null, fallback: true };
    start = t === null ? -1 : findNearestIndex(segments as DeepLinkSegment[], t);
    fallback = Boolean(seg);
  }
  if (start < 0) return { key: null, keys: NO_HIGHLIGHT, ms: t, fallback };
  const end = find(segEnd);
  const last = end >= start ? Math.min(end, start + MAX_HIGHLIGHT_ROWS - 1) : start;
  const keys = new Set(segments.slice(start, last + 1).map((s) => s.key));
  return { key: segments[start]!.key, keys, ms: t ?? segments[start]!.startMs, fallback };
}
