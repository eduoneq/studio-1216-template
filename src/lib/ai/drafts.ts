import "server-only";
import { z } from "zod";
import { formatDate } from "@/lib/format";
import type { ProjectRow } from "@/lib/db/schema";
import type { DraftContent, DraftKeyQuote, DraftQuestion, DraftReviewState, DraftSection, DraftSummary, SourceRef } from "@/lib/types";
import { renderTranscriptsForPrompt, resolveKeys, toSegmentRef, type CtxSegment, type TranscriptContext } from "./context";
import { DRAFT_SECTIONS, QUESTION_CATEGORIES, SECTION_LABEL, newItemId } from "./shared";

/**
 * S12-F04 요약·핵심 발언·질문지 초안 — 모델 출력 스키마(구조화 출력), 프롬프트, 결과 정리·섹션 병합.
 */

// ───────────────────────── 모델 출력 스키마 ─────────────────────────

const ModelRefs = z.array(z.string()).describe('근거 문장 ID 목록 (예: ["M1-S12", "M1-S13"]). 전사 각 줄 앞의 ID 만 사용');

const ModelSummary = z.object({
  headline: z.string().describe("인터뷰 전체를 담은 한 줄 요약 (40자 안팎)"),
  overview: z.string().describe("누가 무엇을 이야기했는지 3~6문장 개요"),
  keyPoints: z
    .array(z.object({ text: z.string().describe("핵심 내용 1~2문장"), refs: ModelRefs }))
    .describe("핵심 내용 3~7개"),
  topics: z.array(z.string()).describe("짧은 주제어 3~8개"),
});

const ModelQuote = z.object({
  quote: z.string().describe("전사 문장을 글자 그대로 옮긴 발언 (요약·수정 금지)"),
  speaker: z.string().describe("전사의 화자 표기. 없으면 빈 문자열"),
  context: z.string().describe("왜 핵심 발언인지, 어떤 맥락인지 1~2문장"),
  refs: ModelRefs,
});

const ModelQuestion = z.object({
  question: z.string().describe("후속 인터뷰에서 물을 질문"),
  category: z.enum(QUESTION_CATEGORIES).describe("deepen 심화 · clarify 명확화 · verify 사실 확인 · new 새 주제"),
  rationale: z.string().describe("질문 의도와 근거 한 문장"),
  refs: ModelRefs,
});

export interface ModelDraftOutput {
  summary?: z.infer<typeof ModelSummary>;
  keyQuotes?: Array<z.infer<typeof ModelQuote>>;
  questionnaire?: Array<z.infer<typeof ModelQuestion>>;
}

const SECTION_SCHEMA = {
  summary: ModelSummary,
  keyQuotes: z.array(ModelQuote).describe("핵심 발언 3~8개"),
  questionnaire: z.array(ModelQuestion).describe("후속 질문 6~12개"),
} satisfies Record<DraftSection, z.ZodType>;

/** 요청한 섹션만 담은 구조화 출력 스키마 (섹션별 다시 생성 시 출력 토큰 절약) */
export function modelDraftSchema(sections: readonly DraftSection[]): z.ZodType<ModelDraftOutput> {
  const shape: Partial<Record<DraftSection, z.ZodType>> = {};
  for (const s of DRAFT_SECTIONS) if (sections.includes(s)) shape[s] = SECTION_SCHEMA[s];
  return z.object(shape as Record<DraftSection, z.ZodType>) as unknown as z.ZodType<ModelDraftOutput>;
}

/** 순서를 고정한 섹션 목록 (중복·잘못된 값 제거, 비면 전체) */
export function normalizeSections(sections: readonly string[] | null | undefined): DraftSection[] {
  const set = new Set(sections ?? []);
  const out = DRAFT_SECTIONS.filter((s) => set.has(s));
  return out.length ? out : [...DRAFT_SECTIONS];
}

// ───────────────────────── 프롬프트 ─────────────────────────

/** 시스템 프롬프트 — 요청마다 바뀌는 값(시각 등)을 넣지 않는다(프롬프트 캐시 유지) */
export const DRAFTS_SYSTEM_PROMPT = `당신은 인터뷰 콘텐츠를 만드는 편집팀의 보조 작가입니다. 인터뷰 전사를 읽고, 담당자가 검토·수정해 사용할 초안을 만듭니다.

지켜야 할 원칙
- 한국어로 씁니다.
- 전사에 있는 내용만 씁니다. 전사에 없는 사실·숫자·이름·평가를 더하지 않습니다. 애매하면 쓰지 않습니다.
- 전사는 음성 인식 결과라 오탈자나 잘못 들린 낱말이 있을 수 있습니다. 요약과 질문에서는 뜻이 분명할 때만 자연스럽게 고쳐 씁니다.
- 근거(refs)에는 전사 각 줄 맨 앞에 있는 문장 ID(예: M1-S12)를 그대로 적습니다. 근거가 여러 문장이면 ID 를 하나씩 따로 적습니다.

섹션별 작성 기준
- summary(요약): headline 은 인터뷰 전체를 담은 한 줄(40자 안팎). overview 는 누가 무엇을 이야기했는지 3~6문장. keyPoints 는 핵심 내용 3~7개, 각 1~2문장. topics 는 짧은 주제어 3~8개.
- keyQuotes(핵심 발언): 기사나 콘텐츠에 인용할 만한 발언 3~8개. quote 는 전사 문장을 글자 그대로 옮깁니다. 요약하거나 다듬거나 떨어진 문장을 이어 붙이지 않습니다(연속된 한두 문장, 또는 한 문장의 일부는 괜찮습니다). speaker 는 전사의 화자 표기를 쓰고, 없으면 빈 문자열로 둡니다. context 에는 왜 핵심 발언인지 한두 문장으로 씁니다.
- questionnaire(질문지 초안): 같은 인터뷰이와 다시 만날 때 물을 후속 질문 6~12개. category 는 deepen(이미 나온 이야기를 더 깊이), clarify(모호한 내용을 분명히), verify(숫자·사실 확인), new(다루지 않은 새 주제) 중 하나입니다. rationale 에는 질문 의도와 근거를 한 문장으로 씁니다. 이미 충분히 답한 내용은 다시 묻지 않습니다. new 질문에 근거 문장이 없으면 refs 를 비워 둡니다.`;

export type DraftProjectInfo = Pick<ProjectRow, "title" | "description" | "interviewee" | "interviewer" | "interviewDate" | "glossary">;

/** 프로젝트 정보 + 전사(캐시 대상, 앞쪽) / 이번 요청 지시(뒤쪽)로 나눈다 */
export function buildDraftsPrompt(project: DraftProjectInfo, ctx: TranscriptContext, sections: readonly DraftSection[]): { transcriptText: string; instructionText: string } {
  const info = [
    `제목: ${project.title}`,
    project.interviewee ? `인터뷰이: ${project.interviewee}` : null,
    project.interviewer ? `인터뷰어: ${project.interviewer}` : null,
    project.interviewDate ? `인터뷰 날짜: ${formatDate(project.interviewDate)}` : null,
    project.description ? `설명: ${project.description}` : null,
    project.glossary ? `고유명사·용어 참고: ${project.glossary}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  const transcriptText = `<project>\n${info}\n</project>\n\n<transcripts>\n${renderTranscriptsForPrompt(ctx)}\n</transcripts>`;
  const labels = sections.map((s) => `${SECTION_LABEL[s]}(${s})`).join(", ");
  const subset = sections.length < DRAFT_SECTIONS.length;
  const instructionText = [
    `위 인터뷰 전사로 다음 섹션을 작성하세요: ${labels}.`,
    subset ? "요청한 섹션만 작성합니다." : null,
    ctx.docs.length > 1 ? `전사 파일은 ${ctx.docs.length}개입니다(${ctx.docs.map((d) => d.key).join(", ")}). 여러 파일을 아울러 정리하세요.` : null,
    "refs 에는 전사에 표시된 문장 ID 만 적습니다.",
  ]
    .filter(Boolean)
    .join("\n");
  return { transcriptText, instructionText };
}

// ───────────────────────── 결과 정리 ─────────────────────────

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function clean(s: string): string {
  return s.replace(/[ \t]+/g, " ").replace(/\s*\n\s*\n\s*/g, "\n\n").trim();
}

/** 인용 비교용 정규화: 공백·문장부호·따옴표 제거 */
export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[\s"'“”‘’`´.,!?…·~\-–—()[\]{}:;<>「」『』]/g, "")
    .toLowerCase();
}

export interface QuoteCheck {
  quote: string;
  segments: CtxSegment[];
  /** quote 가 원문에서 그대로 확인됨 / 원문으로 바꿈 / 버림 */
  status: "verbatim" | "replaced" | "dropped";
}

/**
 * 핵심 발언은 전사 원문 그대로여야 한다.
 * 1) 근거 문장(연속 최대 3개) 안에 그대로 있으면 통과
 * 2) 근거가 틀렸으면 전체 전사에서 찾아 근거를 바로잡음
 * 3) 원문에서 찾을 수 없으면 근거 문장의 원문으로 바꿈(근거도 없으면 버림)
 */
export function verifyQuote(ctx: TranscriptContext, quote: string, refs: CtxSegment[]): QuoteCheck {
  const q = clean(quote);
  const nq = normalizeForMatch(q);
  if (!nq) return { quote: q, segments: refs, status: "dropped" };
  if (refs.length && normalizeForMatch(refs.map((r) => r.text).join("")).includes(nq)) {
    return { quote: q, segments: refs, status: "verbatim" };
  }
  // 가장 작은 범위(문장 1개 → 연속 2개 → 3개)부터 찾는다
  for (let w = 1; w <= 3; w++) {
    for (const doc of ctx.docs) {
      const segs = doc.segments;
      for (let i = 0; i + w <= segs.length; i++) {
        const window = segs.slice(i, i + w);
        if (normalizeForMatch(window.map((s) => s.text).join("")).includes(nq)) {
          return { quote: q, segments: window, status: "verbatim" };
        }
      }
    }
  }
  if (refs.length) {
    const use = refs.slice(0, 3);
    return { quote: use.map((s) => s.text).join(" "), segments: use, status: "replaced" };
  }
  return { quote: q, segments: [], status: "dropped" };
}

export interface MappedDraft {
  content: Partial<DraftContent>;
  stats: { droppedRefs: number; replacedQuotes: number; droppedQuotes: number };
}

function countKeys(keys: readonly string[] | undefined): number {
  return (keys ?? []).filter((k) => String(k).trim()).length;
}

/** 모델 출력(짧은 ID) → DraftContent (항목 id 발급, 근거 매핑·알 수 없는 ID 제거, 인용 원문 확인) */
export function mapModelDraft(ctx: TranscriptContext, out: ModelDraftOutput, sections: readonly DraftSection[]): MappedDraft {
  const stats = { droppedRefs: 0, replacedQuotes: 0, droppedQuotes: 0 };
  const refsOf = (keys: readonly string[] | undefined, limit = 8) => {
    const segs = resolveKeys(ctx, keys, limit);
    stats.droppedRefs += Math.max(0, Math.min(countKeys(keys), limit) - segs.length);
    return segs;
  };
  const content: Partial<DraftContent> = {};

  if (sections.includes("summary")) {
    const s = out.summary;
    let summary: DraftSummary | null = null;
    if (s) {
      summary = {
        headline: oneLine(s.headline).slice(0, 300),
        overview: clean(s.overview).slice(0, 6000),
        keyPoints: s.keyPoints
          .filter((k) => k.text.trim())
          .slice(0, 12)
          .map((k) => ({ id: newItemId("kp"), text: clean(k.text).slice(0, 2000), refs: refsOf(k.refs).map(toSegmentRef) })),
        topics: [...new Set(s.topics.map(oneLine).filter(Boolean))].slice(0, 12).map((t) => t.slice(0, 40)),
      };
      if (!summary.headline && !summary.overview && !summary.keyPoints.length) summary = null;
    }
    content.summary = summary;
  }

  if (sections.includes("keyQuotes")) {
    const quotes: DraftKeyQuote[] = [];
    for (const q of out.keyQuotes ?? []) {
      const check = verifyQuote(ctx, q.quote, refsOf(q.refs));
      if (check.status === "dropped") {
        stats.droppedQuotes += 1;
        continue;
      }
      if (check.status === "replaced") stats.replacedQuotes += 1;
      const segSpeaker = check.segments.find((s) => s.speaker)?.speaker ?? null;
      const modelSpeaker = oneLine(q.speaker ?? "");
      quotes.push({
        id: newItemId("kq"),
        quote: check.quote.slice(0, 3000),
        // 전사의 화자 표기가 있으면 그것이 기준
        speaker: (segSpeaker ?? (modelSpeaker || null))?.slice(0, 60) ?? null,
        context: clean(q.context).slice(0, 2000),
        refs: check.segments.map(toSegmentRef),
      });
      if (quotes.length >= 12) break;
    }
    content.keyQuotes = quotes;
  }

  if (sections.includes("questionnaire")) {
    const questions: DraftQuestion[] = (out.questionnaire ?? [])
      .filter((q) => q.question.trim())
      .slice(0, 20)
      .map((q) => ({
        id: newItemId("qn"),
        question: clean(q.question).slice(0, 1000),
        category: q.category,
        rationale: clean(q.rationale).slice(0, 2000),
        refs: refsOf(q.refs).map(toSegmentRef),
      }));
    content.questionnaire = questions;
  }

  return { content, stats };
}

/** 다시 생성한 섹션만 바꾸고 나머지는 그대로 둔다 */
export function mergeSections(current: DraftContent, generated: Partial<DraftContent>, sections: readonly DraftSection[]): DraftContent {
  const next: DraftContent = { summary: current.summary, keyQuotes: current.keyQuotes, questionnaire: current.questionnaire };
  if (sections.includes("summary")) next.summary = generated.summary ?? null;
  if (sections.includes("keyQuotes")) next.keyQuotes = generated.keyQuotes ?? [];
  if (sections.includes("questionnaire")) next.questionnaire = generated.questionnaire ?? [];
  return next;
}

/** 다시 생성한 섹션의 검토 상태는 초기화(새 AI 결과는 다시 검토해야 함) */
export function resetReview(review: DraftReviewState, sections: readonly DraftSection[]): DraftReviewState {
  const next: DraftReviewState = { summary: { ...review.summary }, keyQuotes: { ...review.keyQuotes }, questionnaire: { ...review.questionnaire } };
  for (const s of sections) next[s] = { reviewed: false, reviewedAt: null };
  return next;
}

// ───────────────────────── 섹션별 근거(전사 버전) ─────────────────────────

/** 섹션마다 어떤 전사본·제공자로 만들었는지 (작업 결과 jobs.result 에 함께 기록) */
export interface SectionBasis {
  sources: SourceRef[];
  isDemo: boolean;
  provider: string | null;
  model: string | null;
}

export type SectionBasisMap = Record<DraftSection, SectionBasis>;

const SectionBasisSchema = z.object({
  // isDemo 를 스키마에 두지 않으면 safeParse 가 지워 다시 생성하지 않은 섹션의 데모 기록이 사라진다
  sources: z.array(z.object({ mediaId: z.string(), transcriptId: z.string(), version: z.number(), isDemo: z.boolean().optional() })),
  isDemo: z.boolean(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
});

export const SectionBasisMapSchema = z.object({ summary: SectionBasisSchema, keyQuotes: SectionBasisSchema, questionnaire: SectionBasisSchema });

export function uniformBasis(basis: SectionBasis): SectionBasisMap {
  return { summary: basis, keyQuotes: basis, questionnaire: basis };
}

function sectionHasContent(content: DraftContent, s: DraftSection): boolean {
  return s === "summary" ? Boolean(content.summary) : content[s].length > 0;
}

/** 데모 기록 합치기: 하나라도 데모면 데모, 기록이 없는(예전) 근거가 섞이면 '모름'(현재 전사본으로 판단) */
function mergeDemo(a: boolean | undefined, b: boolean | undefined): boolean | undefined {
  if (a === true || b === true) return true;
  if (a === undefined || b === undefined) return undefined;
  return false;
}

/**
 * 초안 전체의 근거 = 섹션 근거의 합집합. 같은 전사본이 여러 버전이면 가장 오래된 버전을 남긴다
 * → 한 섹션이라도 예전 전사로 만들었으면 "전사본이 수정됨 — 다시 생성 권장" 이 계속 보인다.
 * 데모 여부(isDemo)는 내용이 있는 섹션의 근거만 본다 — 한 섹션이라도 데모 전사로 만들었으면 그 전사본은 isDemo: true.
 * (content 를 주지 않으면 모든 섹션을 본다)
 */
export function combineSources(map: SectionBasisMap, content?: DraftContent): SourceRef[] {
  const byTranscript = new Map<string, SourceRef>();
  for (const s of DRAFT_SECTIONS) {
    // 내용이 없는 섹션의 근거는 데모 여부에 영향을 주지 않는다(버전은 '다시 생성 권장' 판단에 그대로 쓴다)
    const counts = !content || sectionHasContent(content, s);
    for (const src of map[s].sources) {
      const demo = !counts ? false : typeof src.isDemo === "boolean" ? src.isDemo : undefined;
      const prev = byTranscript.get(src.transcriptId);
      const next: SourceRef = { mediaId: src.mediaId, transcriptId: src.transcriptId, version: !prev || src.version < prev.version ? src.version : prev.version };
      const merged = prev ? mergeDemo(prev.isDemo, demo) : demo;
      if (merged !== undefined) next.isDemo = merged;
      byTranscript.set(src.transcriptId, next);
    }
  }
  return [...byTranscript.values()];
}

export function isDemoBasis(map: SectionBasisMap, content: DraftContent): boolean {
  return DRAFT_SECTIONS.some((s) => map[s].isDemo && sectionHasContent(content, s));
}
