/**
 * S12-F04·F05 공용(클라이언트·서버) 정의 — 라벨, 빈 값, 초안 내용 검증 스키마, 비교 유틸.
 * 이 파일은 server-only 를 가져오지 않는다(브라우저 번들에서도 사용).
 */
import { customAlphabet } from "nanoid";
import { z } from "zod";
import type { DraftContent, DraftReviewState, DraftSection, QuestionCategory, SourceRef } from "@/lib/types";

export const DRAFT_SECTIONS: DraftSection[] = ["summary", "keyQuotes", "questionnaire"];

export const SECTION_LABEL: Record<DraftSection, string> = {
  summary: "요약",
  keyQuotes: "핵심 발언",
  questionnaire: "다음 질문",
};

export const QUESTION_CATEGORIES = ["deepen", "clarify", "verify", "new"] as const satisfies readonly QuestionCategory[];

export const CATEGORY_LABEL: Record<QuestionCategory, string> = {
  deepen: "심화",
  clarify: "명확화",
  verify: "사실 확인",
  new: "새 주제",
};

export const CATEGORY_HINT: Record<QuestionCategory, string> = {
  deepen: "이미 나온 이야기를 더 깊이 묻기",
  clarify: "모호한 내용을 분명히 하기",
  verify: "숫자·사실 확인",
  new: "다루지 않은 새 주제",
};

/** 제공자 id → 화면 표시 이름 */
export function providerLabel(provider: string | null | undefined): string {
  switch (provider) {
    case "anthropic":
      return "Claude";
    case "openai-compatible":
      return "OpenAI 호환 LLM";
    case "demo":
      return "데모";
    case "seed":
      return "예시 데이터";
    case null:
    case undefined:
      return "알 수 없음";
    default:
      return provider;
  }
}

// ───────────────────────── 데모 전사 근거 (화면·문서 공통 규칙) ─────────────────────────

/**
 * AI 결과의 근거 전사가 데모 전사였는지.
 * 생성 시점에 기록한 `SourceRef.isDemo` 를 쓰고, 기록이 없는 예전 결과만 현재 전사본 상태(`currentIsDemo`)로 판단한다.
 * → 데모 전사로 만든 결과는 나중에 실제 STT 로 다시 전사해도 '데모'로 남고(다시 생성하면 풀린다),
 *   실제 전사로 만든 결과는 나중에 데모로 다시 전사해도 '데모'가 붙지 않는다.
 */
export function isDemoSource(source: Pick<SourceRef, "transcriptId" | "isDemo">, currentIsDemo: (transcriptId: string) => boolean): boolean {
  return typeof source.isDemo === "boolean" ? source.isDemo : currentIsDemo(source.transcriptId);
}

/** 근거 전사 중 데모 전사가 하나라도 있는지 (`isDemoSource` 규칙) */
export function basedOnDemoSources(
  sources: ReadonlyArray<Pick<SourceRef, "transcriptId" | "isDemo">>,
  currentIsDemo: (transcriptId: string) => boolean,
): boolean {
  return sources.some((s) => isDemoSource(s, currentIsDemo));
}

export function isDraftSection(value: unknown): value is DraftSection {
  return typeof value === "string" && (DRAFT_SECTIONS as string[]).includes(value);
}

export function emptyDraftContent(): DraftContent {
  return { summary: null, keyQuotes: [], questionnaire: [] };
}

export function emptyReview(): DraftReviewState {
  return {
    summary: { reviewed: false, reviewedAt: null },
    keyQuotes: { reviewed: false, reviewedAt: null },
    questionnaire: { reviewed: false, reviewedAt: null },
  };
}

/** 저장된 검토 상태(예전 형식·누락 키)를 안전하게 읽는다 */
export function normalizeReview(review: Partial<DraftReviewState> | null | undefined): DraftReviewState {
  const base = emptyReview();
  for (const s of DRAFT_SECTIONS) {
    const r = review?.[s];
    if (r && typeof r === "object") base[s] = { reviewed: Boolean(r.reviewed), reviewedAt: typeof r.reviewedAt === "number" ? r.reviewedAt : null };
  }
  return base;
}

export function isSectionEmpty(content: DraftContent, section: DraftSection): boolean {
  if (section === "summary") return !content.summary;
  return content[section].length === 0;
}

export function hasAnyContent(content: DraftContent | null | undefined): boolean {
  if (!content) return false;
  return DRAFT_SECTIONS.some((s) => !isSectionEmpty(content, s));
}

// ───────────────────────── 항목 id ─────────────────────────

const idGen = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 10);

/** 초안 항목 id (kp_ 핵심 내용, kq_ 핵심 발언, qn_ 질문) — 브라우저·서버 공용 */
export function newItemId(prefix: "kp" | "kq" | "qn"): string {
  return `${prefix}_${idGen()}`;
}

// ───────────────────────── 검증 스키마 (PATCH 입력) ─────────────────────────

const ItemId = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/, "항목 id 형식이 올바르지 않아요.");

export const SegmentRefSchema = z.object({
  mediaId: z.string().min(1).max(40),
  segmentId: z.string().min(1).max(40),
  startMs: z.number().int().min(0).nullable(),
  endMs: z.number().int().min(0).nullable(),
});

const Refs = z.array(SegmentRefSchema).max(30);

export const DraftSummarySchema = z.object({
  headline: z.string().max(300),
  overview: z.string().max(6000),
  keyPoints: z.array(z.object({ id: ItemId, text: z.string().max(2000), refs: Refs })).max(50),
  topics: z.array(z.string().max(40)).max(30),
});

export const DraftKeyQuoteSchema = z.object({
  id: ItemId,
  quote: z.string().max(3000),
  speaker: z.string().max(60).nullable(),
  context: z.string().max(2000),
  refs: Refs,
});

export const DraftQuestionSchema = z.object({
  id: ItemId,
  question: z.string().max(1000),
  category: z.enum(QUESTION_CATEGORIES),
  rationale: z.string().max(2000),
  refs: Refs,
});

/** 담당자 수정본 저장 시 검증 (S12-F04 "고쳐 저장할 수 있다") */
export const DraftContentSchema = z.object({
  summary: DraftSummarySchema.nullable(),
  keyQuotes: z.array(DraftKeyQuoteSchema).max(50),
  questionnaire: z.array(DraftQuestionSchema).max(80),
});

function clean(s: string): string {
  return s.replace(/[ \t]+/g, " ").replace(/\s*\n\s*\n\s*/g, "\n\n").trim();
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * 저장 전 정리: 공백 정리, 빈 항목 제거, 중복 id 재발급, 주제어 중복 제거.
 * (요약이 모두 비면 summary 는 null 로 저장된다)
 */
export function normalizeDraftContent(input: DraftContent): DraftContent {
  const used = new Set<string>();
  const uniqueId = (id: string, prefix: "kp" | "kq" | "qn") => {
    const next = used.has(id) ? newItemId(prefix) : id;
    used.add(next);
    return next;
  };
  let summary = input.summary;
  if (summary) {
    const topics = [...new Set(summary.topics.map(oneLine).filter(Boolean))];
    summary = {
      headline: oneLine(summary.headline),
      overview: clean(summary.overview),
      keyPoints: summary.keyPoints
        .map((k) => ({ ...k, text: clean(k.text) }))
        .filter((k) => k.text)
        .map((k) => ({ ...k, id: uniqueId(k.id, "kp") })),
      topics,
    };
    if (!summary.headline && !summary.overview && summary.keyPoints.length === 0 && summary.topics.length === 0) summary = null;
  }
  return {
    summary,
    keyQuotes: input.keyQuotes
      .map((q) => ({ ...q, quote: clean(q.quote), speaker: q.speaker?.trim() ? oneLine(q.speaker).slice(0, 60) : null, context: clean(q.context) }))
      .filter((q) => q.quote)
      .map((q) => ({ ...q, id: uniqueId(q.id, "kq") })),
    questionnaire: input.questionnaire
      .map((q) => ({ ...q, question: clean(q.question), rationale: clean(q.rationale) }))
      .filter((q) => q.question)
      .map((q) => ({ ...q, id: uniqueId(q.id, "qn") })),
  };
}

// ───────────────────────── 비교 ─────────────────────────

/** 키 순서와 무관한 JSON 문자열 (변경 여부 비교용) */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

export function sameValue(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

/** 섹션 단위 비교 */
export function sectionEquals(a: DraftContent | null | undefined, b: DraftContent | null | undefined, section: DraftSection): boolean {
  return sameValue(a ? a[section] : null, b ? b[section] : null);
}
