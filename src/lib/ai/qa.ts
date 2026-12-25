import "server-only";
import { formatTimestamp } from "@/lib/format";
import type { QaAnswer, QaCitation, SourceRef } from "@/lib/types";
import { parseRefKey, rangeTimes, type CtxSegment, type TranscriptContext } from "./context";

/**
 * S12-F05 전사 근거 질의 — 답변 블록·인용(출처 구간) 정리.
 *
 * 제공자가 돌려준 인용은 공통 형태 RawCitation(문서 순번 + 블록 범위 [start, end))로 받는다.
 *  - Claude: content_block_location (start_block_index 0부터, end_block_index 는 미포함)
 *  - OpenAI 호환: 모델이 고른 문장 ID(M1-S3) → 같은 형태로 변환
 * 문서 1개 = 전사 파일 1개, 블록 1개 = 문장 1개이므로 블록 범위가 곧 문장 범위다.
 */

export interface RawCitation {
  docIndex: number;
  start: number;
  /** 미포함(exclusive) */
  end: number;
}

export interface RawAnswerBlock {
  text: string;
  citations: RawCitation[];
}

/** 시스템 프롬프트 — 고정 문자열(프롬프트 캐시 유지) */
export const QA_SYSTEM_PROMPT = `당신은 인터뷰 전사 자료를 근거로 질문에 답하는 리서치 보조입니다.

- 제공된 인터뷰 전사 문서에 있는 내용만으로 한국어로 답합니다. 일반 지식이나 추측으로 내용을 보태지 않습니다.
- 답의 근거가 되는 전사 문장을 인용으로 연결합니다. 주장마다 근거 문장을 답니다.
- 전사에서 근거를 찾을 수 없으면 "전사에서 관련 내용을 찾지 못했습니다."라고 짧게 답합니다.
- 각 문장 앞의 [시간] 화자: 표기는 위치 정보입니다.
- 제목·표·굵은 글씨 같은 마크다운은 쓰지 않습니다. 여러 항목을 나열할 때만 줄을 바꿔 "- "로 시작합니다.
- 보통 3~8문장으로 간결하게 답합니다.`;

/** OpenAI 호환 모델용 — 인용 기능이 없으므로 문장 ID 를 직접 고르게 한다 */
export const QA_JSON_SYSTEM_PROMPT = `${QA_SYSTEM_PROMPT}

출력 형식: JSON {"blocks":[{"text":"답변 조각","segments":["M1-S3"]}]}.
- 답변을 문장 단위 조각(blocks)으로 나누고, 각 조각의 근거 문장 ID(전사 각 줄 앞의 M1-S3 형식)를 segments 에 적습니다.
- 근거가 없는 조각은 segments 를 빈 배열로 둡니다. 전사에 없는 ID 를 만들지 않습니다.`;

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** 표시용 라벨: "인터뷰1.m4a · 03:12–03:20" (시간 정보가 없으면 "인터뷰1.m4a · 3번째 문장") */
export function citationLabel(mediaName: string, segs: CtxSegment[], startMs: number | null, endMs: number | null): string {
  if (startMs !== null) {
    const end = endMs !== null && formatTimestamp(endMs) !== formatTimestamp(startMs) ? `–${formatTimestamp(endMs)}` : "";
    return `${mediaName} · ${formatTimestamp(startMs)}${end}`;
  }
  const first = segs[0]!.segIndex + 1;
  const last = segs[segs.length - 1]!.segIndex + 1;
  return `${mediaName} · ${first === last ? `${first}번째 문장` : `${first}~${last}번째 문장`}`;
}

/** 블록 범위 → 출처 구간. 범위를 벗어나면 잘라내고, 남는 문장이 없으면 null */
export function mapCitation(ctx: TranscriptContext, raw: RawCitation): QaCitation | null {
  const doc = ctx.docs[raw.docIndex];
  if (!doc || !Number.isFinite(raw.start) || !Number.isFinite(raw.end)) return null;
  const start = Math.max(0, Math.floor(raw.start));
  const end = Math.min(doc.segments.length, Math.floor(raw.end));
  if (end <= start) return null;
  const segs = doc.segments.slice(start, end);
  const { startMs, endMs } = rangeTimes(segs);
  return {
    mediaId: doc.mediaId,
    segmentIds: segs.map((s) => s.segmentId),
    startMs,
    endMs,
    citedText: clip(segs.map((s) => s.text).join(" "), 400),
    label: citationLabel(doc.mediaName, segs, startMs, endMs),
  };
}

export function citationKey(c: Pick<QaCitation, "mediaId" | "segmentIds">): string {
  return `${c.mediaId}:${c.segmentIds.join(",")}`;
}

/** 문장 ID 목록(OpenAI 호환 출력) → 블록 범위. 같은 파일의 연속 문장은 한 구간으로 합친다 */
export function keysToRawCitations(ctx: TranscriptContext, keys: readonly string[] | null | undefined): RawCitation[] {
  const picked: Array<{ docIndex: number; segIndex: number }> = [];
  const seen = new Set<string>();
  for (const raw of keys ?? []) {
    for (const k of parseRefKey(raw)) {
      const seg = ctx.byKey.get(k);
      if (!seg || seen.has(k)) continue;
      seen.add(k);
      picked.push({ docIndex: seg.docIndex, segIndex: seg.segIndex });
    }
  }
  picked.sort((a, b) => a.docIndex - b.docIndex || a.segIndex - b.segIndex);
  const out: RawCitation[] = [];
  for (const p of picked) {
    const last = out[out.length - 1];
    if (last && last.docIndex === p.docIndex && last.end === p.segIndex) last.end = p.segIndex + 1;
    else out.push({ docIndex: p.docIndex, start: p.segIndex, end: p.segIndex + 1 });
  }
  return out;
}

export interface BuiltAnswer {
  answer: QaAnswer;
  answerText: string;
  /** 답변 전체의 출처(중복 제거, 처음 나온 순서) */
  citations: QaCitation[];
  sources: SourceRef[];
  droppedCitations: number;
}

/** 제공자 답변 블록 → 저장 형태. 인용 없는 이웃 블록은 합치고, 빈 블록은 버린다 */
export function buildQaAnswer(ctx: TranscriptContext, blocks: RawAnswerBlock[]): BuiltAnswer {
  const outBlocks: QaAnswer["blocks"] = [];
  const all: QaCitation[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const b of blocks) {
    const text = b.text ?? "";
    const cits: QaCitation[] = [];
    const local = new Set<string>();
    for (const raw of b.citations) {
      const c = mapCitation(ctx, raw);
      if (!c) {
        dropped += 1;
        continue;
      }
      const key = citationKey(c);
      if (local.has(key)) continue;
      local.add(key);
      cits.push(c);
      if (!seen.has(key)) {
        seen.add(key);
        all.push(c);
      }
    }
    if (!text && !cits.length) continue;
    const prev = outBlocks[outBlocks.length - 1];
    if (prev && prev.citations.length === 0 && cits.length === 0) prev.text += text;
    else outBlocks.push({ text, citations: cits });
  }
  // 앞뒤 공백 정리
  if (outBlocks.length) {
    outBlocks[0]!.text = outBlocks[0]!.text.replace(/^\s+/, "");
    const last = outBlocks[outBlocks.length - 1]!;
    last.text = last.text.replace(/\s+$/, "");
  }
  const answerText = outBlocks
    .map((b) => b.text)
    .join("")
    .trim();
  // 출처로 쓰인 파일의 전사본만 근거로 남기지 않고, 질의 범위 전체를 근거로 기록한다(전사 수정 감지용)
  return { answer: { blocks: outBlocks }, answerText, citations: all, sources: ctx.sources, droppedCitations: dropped };
}

/** 같은 전사본(버전까지) 집합인지 — 버튼형 질의 답변 재사용 판단 */
export function sameSources(a: readonly SourceRef[], b: readonly SourceRef[]): boolean {
  if (a.length !== b.length) return false;
  const key = (s: SourceRef) => `${s.transcriptId}@${s.version}`;
  const set = new Set(a.map(key));
  return b.every((s) => set.has(key(s)));
}
