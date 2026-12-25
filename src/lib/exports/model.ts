/**
 * 내보내기 입력 데이터 — 모든 형식 변환기(formatters)가 이 구조만 본다(순수 모듈, DB 접근 없음).
 *
 * AI 초안(ai_drafts)·근거 질의(qa_entries)의 JSON 은 다른 기능이 쓰므로, 일부 필드가 빠져 있어도
 * 내보내기가 깨지지 않도록 normalize* 함수로 방어적으로 정리한다.
 */
import type {
  DraftContent,
  DraftKeyQuote,
  DraftQuestion,
  DraftReviewState,
  DraftSection,
  QaAnswer,
  QaCitation,
  QuestionCategory,
  SegmentRef,
  SourceRef,
} from "@/lib/types";
import type { ExportResearch } from "@/lib/research/export";

export interface ExportProjectInfo {
  id: string;
  title: string;
  description: string;
  interviewee: string;
  interviewer: string;
  /** YYYY-MM-DD */
  interviewDate: string | null;
  tags: string[];
}

export interface ExportSegment {
  id: string;
  idx: number;
  startMs: number | null;
  endMs: number | null;
  speaker: string | null;
  text: string;
  edited: boolean;
}

export interface ExportTranscript {
  mediaId: string;
  mediaName: string;
  durationMs: number | null;
  transcriptId: string;
  version: number;
  source: string;
  provider: string;
  model: string | null;
  /** 서버 STT(openai) 의 표시 이름(STT_LABEL — 전사 당시 기록, 없으면 현재 설정). 문서에는 내부 id 대신 이 이름을 쓴다 */
  sttLabel?: string | null;
  language: string | null;
  isDemo: boolean;
  hasTimestamps: boolean;
  updatedAt: number;
  segments: ExportSegment[];
}

export interface ExportDraft {
  id: string;
  status: "generating" | "ready" | "failed";
  content: DraftContent;
  review: DraftReviewState;
  sources: SourceRef[];
  /** 초안을 만든 뒤 근거 전사본이 수정됨 */
  stale: boolean;
  isDemo: boolean;
  provider: string | null;
  model: string | null;
  version: number;
  generatedAt: number | null;
  updatedAt: number;
}

export interface ExportQaEntry {
  id: string;
  question: string;
  presetKey: string | null;
  answer: QaAnswer;
  answerText: string;
  citations: QaCitation[];
  sources: SourceRef[];
  isDemo: boolean;
  provider: string | null;
  model: string | null;
  createdAt: number;
}

export interface ExportContext {
  project: ExportProjectInfo;
  /** 문서 생성 시각 (epoch ms) */
  generatedAt: number;
  /** 문서에 찍는 날짜·시각의 시간대 (기본 Asia/Seoul) */
  timeZone: string;
  transcripts: ExportTranscript[];
  draft: ExportDraft | null;
  qa: ExportQaEntry[];
  /** 사전 리서치 (범위 research 일 때만 읽는다) */
  research?: ExportResearch | null;
}

export const DRAFT_SECTIONS: DraftSection[] = ["summary", "keyQuotes", "questionnaire"];

export const QUESTION_CATEGORIES: QuestionCategory[] = ["deepen", "clarify", "verify", "new"];

// ───────────────────────── 정리(normalize) ─────────────────────────

// XML(DOCX)에 들어갈 수 없는 제어 문자 · 짝 없는 서로게이트 제거
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** 문서에 넣을 문자열 정리 (제어 문자 제거, NFC 정규화) */
export function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.normalize("NFC").replace(INVALID_XML_CHARS, "").replace(/\r\n?/g, "\n");
}

/** 한 줄 문자열 (줄바꿈·연속 공백 → 공백 하나) */
export function cleanLine(value: unknown): string {
  return cleanText(value).replace(/\s+/g, " ").trim();
}

function obj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

export function normalizeSegmentRefs(v: unknown): SegmentRef[] {
  return arr(v)
    .map(obj)
    .filter((r): r is Record<string, unknown> => r !== null)
    .map((r) => ({
      mediaId: str(r.mediaId) ?? "",
      segmentId: str(r.segmentId) ?? "",
      startMs: num(r.startMs),
      endMs: num(r.endMs),
    }))
    .filter((r) => r.segmentId || r.startMs !== null);
}

/** 근거 전사본 목록. 생성 시점의 데모 여부(isDemo)는 기록되어 있을 때만 남긴다(예전 행은 현재 전사본으로 판단) */
export function normalizeSources(v: unknown): SourceRef[] {
  return arr(v)
    .map(obj)
    .filter((r): r is Record<string, unknown> => r !== null)
    .map((r): SourceRef => {
      const ref: SourceRef = { mediaId: str(r.mediaId) ?? "", transcriptId: str(r.transcriptId) ?? "", version: num(r.version) ?? 0 };
      if (typeof r.isDemo === "boolean") ref.isDemo = r.isDemo;
      return ref;
    })
    .filter((r) => r.transcriptId);
}

export function normalizeDraftContent(v: unknown): DraftContent {
  const o = obj(v) ?? {};
  const s = obj(o.summary);
  const summary = s
    ? {
        headline: cleanLine(s.headline),
        overview: cleanText(s.overview).trim(),
        keyPoints: arr(s.keyPoints)
          .map(obj)
          .filter((p): p is Record<string, unknown> => p !== null)
          .map((p, i) => ({ id: str(p.id) ?? `kp${i + 1}`, text: cleanText(p.text).trim(), refs: normalizeSegmentRefs(p.refs) }))
          .filter((p) => p.text),
        topics: arr(s.topics)
          .map((t) => cleanLine(t))
          .filter(Boolean),
      }
    : null;
  const keyQuotes: DraftKeyQuote[] = arr(o.keyQuotes)
    .map(obj)
    .filter((q): q is Record<string, unknown> => q !== null)
    .map((q, i) => ({
      id: str(q.id) ?? `kq${i + 1}`,
      quote: cleanText(q.quote).trim(),
      speaker: cleanLine(q.speaker) || null,
      context: cleanText(q.context).trim(),
      refs: normalizeSegmentRefs(q.refs),
    }))
    .filter((q) => q.quote);
  const questionnaire: DraftQuestion[] = arr(o.questionnaire)
    .map(obj)
    .filter((q): q is Record<string, unknown> => q !== null)
    .map((q, i) => ({
      id: str(q.id) ?? `q${i + 1}`,
      question: cleanText(q.question).trim(),
      category: (QUESTION_CATEGORIES as string[]).includes(String(q.category)) ? (q.category as QuestionCategory) : "new",
      rationale: cleanText(q.rationale).trim(),
      refs: normalizeSegmentRefs(q.refs),
    }))
    .filter((q) => q.question);
  const emptySummary = summary && !summary.headline && !summary.overview && !summary.keyPoints.length && !summary.topics.length;
  return { summary: emptySummary ? null : summary, keyQuotes, questionnaire };
}

export function isDraftContentEmpty(c: DraftContent): boolean {
  return !c.summary && c.keyQuotes.length === 0 && c.questionnaire.length === 0;
}

export function normalizeReview(v: unknown): DraftReviewState {
  const o = obj(v) ?? {};
  const out = {} as DraftReviewState;
  for (const k of DRAFT_SECTIONS) {
    const r = obj(o[k]);
    out[k] = { reviewed: r?.reviewed === true, reviewedAt: num(r?.reviewedAt) };
  }
  return out;
}

export function normalizeCitations(v: unknown): QaCitation[] {
  return arr(v)
    .map(obj)
    .filter((c): c is Record<string, unknown> => c !== null)
    .map((c) => ({
      mediaId: str(c.mediaId) ?? "",
      segmentIds: arr(c.segmentIds).filter((x): x is string => typeof x === "string"),
      startMs: num(c.startMs),
      endMs: num(c.endMs),
      citedText: cleanText(c.citedText).trim(),
      label: cleanLine(c.label),
    }));
}

/** 답변 블록 정리. answer 가 없으면 answerText + 전체 인용으로 블록 하나를 만든다. */
export function normalizeAnswer(answer: unknown, answerText: unknown, citations: unknown): QaAnswer {
  const blocks = arr(obj(answer)?.blocks)
    .map(obj)
    .filter((b): b is Record<string, unknown> => b !== null)
    .map((b) => ({ text: cleanText(b.text), citations: normalizeCitations(b.citations) }))
    .filter((b) => b.text.trim() || b.citations.length);
  if (blocks.length) return { blocks };
  const text = cleanText(answerText).trim();
  return { blocks: text ? [{ text, citations: normalizeCitations(citations) }] : [] };
}

export function contextHasDemo(ctx: Pick<ExportContext, "transcripts" | "draft" | "qa">): boolean {
  return ctx.transcripts.some((t) => t.isDemo) || Boolean(ctx.draft?.isDemo) || ctx.qa.some((q) => q.isDemo);
}
