/**
 * 바로 녹음의 질문 표시 (순수 함수 — 서버·브라우저·테스트가 함께 쓴다).
 *
 * 담당자가 녹음 중 '이 질문으로'를 누르면 녹음 시작부터의 시각(ms)과 질문 문장이 남는다.
 * 받아쓰기가 끝나면 그 시각에 '질문' 화자 구간을 끼워 넣어, 화상 답변처럼 전사문에서 질문 경계가 보이게 한다.
 */
import type { LiveMarker } from "@/lib/types";

export const MAX_LIVE_MARKERS = 200;
export const MAX_MARKER_TEXT = 500;
/** 질문 구간의 길이 — 화상 답변 질문 구간(withQuestionSegment)과 같은 0.4초 */
const QUESTION_SPAN_MS = 400;
export const QUESTION_SPEAKER = "질문";

/**
 * 받은 표시를 정리한다: 숫자·글자 검사, 시각 순 정렬, 녹음 길이(+1초) 밖 제거, 같은 질문이 연달아 두 번이면 앞의 것만.
 */
export function sanitizeLiveMarkers(input: unknown, durationMs?: number | null): LiveMarker[] {
  if (!Array.isArray(input)) return [];
  const limit = durationMs && durationMs > 0 ? durationMs + 1_000 : Number.POSITIVE_INFINITY;
  const cleaned: LiveMarker[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const atMs = (raw as { atMs?: unknown }).atMs;
    const text = (raw as { text?: unknown }).text;
    if (typeof atMs !== "number" || !Number.isFinite(atMs) || atMs < 0 || atMs > limit) continue;
    if (typeof text !== "string") continue;
    const t = text.replace(/\s+/g, " ").trim().slice(0, MAX_MARKER_TEXT);
    if (!t) continue;
    cleaned.push({ atMs: Math.round(atMs), text: t });
  }
  cleaned.sort((a, b) => a.atMs - b.atMs);
  const out: LiveMarker[] = [];
  for (const m of cleaned) {
    const prev = out[out.length - 1];
    if (prev && prev.text === m.text) continue;
    out.push(m);
    if (out.length >= MAX_LIVE_MARKERS) break;
  }
  return out;
}

interface SegmentLike {
  startMs: number | null;
  endMs: number | null;
  speaker: string | null;
  text: string;
}

/**
 * 전사 구간 사이에 질문 구간을 넣는다.
 * - 표시 시각이 어떤 구간의 가운데보다 앞이면 그 구간 앞에 넣는다(말하는 도중에 눌러도 그 문장 앞에 질문이 온다).
 * - 넣은 구간은 앞 구간이 끝난 뒤, 다음 구간이 시작하기 전으로 맞춘다 — 말하는 도중에 눌러도 전사문에 '앞 문장과 겹쳐요' 경고가 생기지 않게.
 *   (앞뒤 구간이 이미 겹쳐 있으면 다음 구간의 시작에 둔다.)
 * - 말소리 구간이 하나도 없으면 넣지 않는다(빈 녹음은 저장 단계가 '말소리를 찾지 못했어요'로 처리).
 */
export function insertLiveMarkers<T extends SegmentLike>(segments: T[], markers: LiveMarker[]): T[] {
  if (!segments.length || !markers.length) return segments;
  const timed = segments.some((s) => s.startMs !== null);
  if (!timed) return segments;
  const out: T[] = [...segments];
  const sorted = [...markers].sort((a, b) => a.atMs - b.atMs);
  // 시각 순으로 넣는다 — 같은 문장 앞에 질문이 여럿이면 먼저 넣은(이른) 질문 뒤, 그 문장 바로 앞에 놓인다
  for (const marker of sorted) {
    let index = out.findIndex((s) => {
      if (s.startMs === null || s.speaker === QUESTION_SPEAKER) return false;
      const end = s.endMs ?? s.startMs;
      return (s.startMs + end) / 2 >= marker.atMs;
    });
    if (index < 0) index = out.length;
    const prev = [...out.slice(0, index)].reverse().find((s) => s.startMs !== null);
    const next = out.slice(index).find((s) => s.startMs !== null);
    const upper = next?.startMs ?? Number.POSITIVE_INFINITY;
    const prevStart = prev?.startMs ?? 0;
    const lower = prev ? Math.max(prevStart, Math.min(prev.endMs ?? prevStart, upper)) : 0;
    const startMs = Math.max(lower, Math.min(marker.atMs, upper));
    const endMs = Math.max(startMs, Math.min(startMs + QUESTION_SPAN_MS, upper));
    const template = (next ?? prev ?? out[0]) as T;
    const question = { ...template, startMs, endMs, speaker: QUESTION_SPEAKER, text: marker.text, confidence: null } as T;
    out.splice(index, 0, question);
  }
  return out;
}
