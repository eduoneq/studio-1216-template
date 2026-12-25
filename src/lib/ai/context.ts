import "server-only";
import { formatTimestamp, formatDuration } from "@/lib/format";
import type { LoadedTranscript } from "@/lib/transcripts/repo";
import type { SegmentRef, SourceRef } from "@/lib/types";

/**
 * AI 입력용 전사 컨텍스트 (S12-F04·F05).
 * 파일마다 M1, M2 … 문장마다 M1-S1, M1-S2 … 짧은 ID 를 붙여 프롬프트에 넣고,
 * 모델이 돌려준 ID 를 실제 문장(SegmentRef: mediaId·segmentId·시간)으로 되돌린다.
 */

export interface CtxSegment {
  /** 프롬프트용 짧은 ID (예: M1-S12) */
  key: string;
  docIndex: number;
  segIndex: number;
  mediaId: string;
  segmentId: string;
  startMs: number | null;
  endMs: number | null;
  speaker: string | null;
  text: string;
}

export interface CtxDoc {
  index: number;
  /** M1, M2 … */
  key: string;
  mediaId: string;
  mediaName: string;
  durationMs: number | null;
  transcriptId: string;
  version: number;
  hasTimestamps: boolean;
  segments: CtxSegment[];
}

export interface TranscriptContext {
  docs: CtxDoc[];
  byKey: Map<string, CtxSegment>;
  bySegmentId: Map<string, CtxSegment>;
  sources: SourceRef[];
  segmentCount: number;
  /** 전사 본문 글자 수 (입력 한도 확인용) */
  totalChars: number;
}

export function segmentKey(docIndex: number, segIndex: number): string {
  return `M${docIndex + 1}-S${segIndex + 1}`;
}

export function buildTranscriptContext(loaded: LoadedTranscript[]): TranscriptContext {
  const byKey = new Map<string, CtxSegment>();
  const bySegmentId = new Map<string, CtxSegment>();
  let totalChars = 0;
  let segmentCount = 0;
  const docs: CtxDoc[] = loaded.map((l, docIndex) => {
    const segments = l.segments.map((s, segIndex): CtxSegment => {
      const seg: CtxSegment = {
        key: segmentKey(docIndex, segIndex),
        docIndex,
        segIndex,
        mediaId: l.media.id,
        segmentId: s.id,
        startMs: s.startMs,
        endMs: s.endMs,
        speaker: s.speaker,
        text: s.text,
      };
      byKey.set(seg.key, seg);
      bySegmentId.set(seg.segmentId, seg);
      totalChars += s.text.length;
      return seg;
    });
    segmentCount += segments.length;
    return {
      index: docIndex,
      key: `M${docIndex + 1}`,
      mediaId: l.media.id,
      mediaName: l.media.originalName,
      durationMs: l.transcript.durationMs ?? l.media.durationMs,
      transcriptId: l.transcript.id,
      version: l.transcript.version,
      hasTimestamps: l.transcript.hasTimestamps,
      segments,
    };
  });
  return {
    docs,
    byKey,
    bySegmentId,
    // 데모 여부는 생성 시점에 기록한다 (나중에 다시 전사해도 이 결과의 근거가 데모였다는 사실은 남는다)
    sources: loaded.map((l) => ({ mediaId: l.media.id, transcriptId: l.transcript.id, version: l.transcript.version, isDemo: l.transcript.isDemo })),
    segmentCount,
    totalChars,
  };
}

export function toSegmentRef(seg: CtxSegment): SegmentRef {
  return { mediaId: seg.mediaId, segmentId: seg.segmentId, startMs: seg.startMs, endMs: seg.endMs };
}

/** 초안 프롬프트 한 줄: "[M1-S12 | 03:12 | 김대표] 본문" */
export function formatPromptLine(seg: CtxSegment): string {
  const parts = [seg.key, seg.startMs === null ? "--:--" : formatTimestamp(seg.startMs)];
  if (seg.speaker) parts.push(seg.speaker);
  return `[${parts.join(" | ")}] ${seg.text}`;
}

/** 근거 질의 인용 블록 한 개: "[03:12] 김대표: 본문" (블록 1개 = 문장 1개) */
export function formatCitationBlock(seg: CtxSegment): string {
  const time = seg.startMs === null ? "" : `[${formatTimestamp(seg.startMs)}] `;
  return `${time}${seg.speaker ? `${seg.speaker}: ` : ""}${seg.text}`;
}

/** 초안 프롬프트용 전사 본문 (파일별 머리말 + 문장 줄) */
export function renderTranscriptsForPrompt(ctx: TranscriptContext): string {
  return ctx.docs
    .map((d) => {
      const meta = [`파일 ${d.key}: ${d.mediaName}`, d.durationMs ? `길이 ${formatDuration(d.durationMs)}` : null, `문장 ${d.segments.length}개`, d.hasTimestamps ? null : "시간 정보 없음"]
        .filter(Boolean)
        .join(" · ");
      return `<transcript id="${d.key}">\n# ${meta}\n${d.segments.map(formatPromptLine).join("\n")}\n</transcript>`;
    })
    .join("\n\n");
}

/** 문장 범위 [start, end) 의 시작·끝 시각 (null 이 아닌 첫·마지막 값) */
export function rangeTimes(segs: CtxSegment[]): { startMs: number | null; endMs: number | null } {
  const startMs = segs.find((s) => s.startMs !== null)?.startMs ?? null;
  let endMs: number | null = null;
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i]!;
    if (s.endMs !== null) {
      endMs = s.endMs;
      break;
    }
    if (s.startMs !== null) {
      endMs = s.startMs;
      break;
    }
  }
  return { startMs, endMs };
}

// ───────────────────────── 모델 출력의 ID → 문장 ─────────────────────────

/** "M1-S12" (+ 선택적 범위 "~S14" / "–M1-S14") — 한 문자열 안의 여러 ID 도 차례로 찾는다 */
const KEY_G = /M\s*(\d{1,3})\s*[-_ ]\s*S\s*(\d{1,6})(?:\s*(~|–|—|\.\.|-|to)\s*(?:M\s*(\d{1,3})\s*[-_ ]\s*)?S?\s*(\d{1,6}))?/gi;
const MAX_RANGE = 12;

/**
 * 모델이 쓴 ID 문자열을 해석한다. "M1-S12", "[m1-s12]", "M1 S12", "M1-S12, M1-S14",
 * 범위 "M1-S12~S14" / "M1-S12–M1-S14" 지원. 반환: 문장 키 목록 (존재 여부는 확인하지 않음)
 */
export function parseRefKey(raw: string): string[] {
  const s = String(raw ?? "").trim();
  if (!s) return [];
  const out: string[] = [];
  for (const m of s.matchAll(KEY_G)) {
    const doc = Number(m[1]);
    const a = Number(m[2]);
    if (!m[3]) {
      out.push(`M${doc}-S${a}`);
      continue;
    }
    const docEnd = m[4] ? Number(m[4]) : doc;
    const b = Number(m[5]);
    if (docEnd === doc && b >= a && b - a < MAX_RANGE) {
      for (let i = a; i <= b; i++) out.push(`M${doc}-S${i}`);
    } else {
      // 범위로 볼 수 없으면 양 끝을 각각의 ID 로 본다
      out.push(`M${doc}-S${a}`, `M${docEnd}-S${b}`);
    }
  }
  return out;
}

/** 모델 ID 목록 → 실제 문장 (알 수 없는 ID 는 버린다, 순서 유지·중복 제거) */
export function resolveKeys(ctx: TranscriptContext, keys: readonly string[] | null | undefined, limit = 12): CtxSegment[] {
  const out: CtxSegment[] = [];
  const seen = new Set<string>();
  for (const raw of keys ?? []) {
    for (const k of parseRefKey(raw)) {
      const seg = ctx.byKey.get(k);
      if (!seg || seen.has(seg.key)) continue;
      seen.add(seg.key);
      out.push(seg);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

export function resolveRefs(ctx: TranscriptContext, keys: readonly string[] | null | undefined, limit = 12): SegmentRef[] {
  return resolveKeys(ctx, keys, limit).map(toSegmentRef);
}
