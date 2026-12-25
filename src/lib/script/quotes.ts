import "server-only";
import { normalizeForMatch } from "@/lib/ai/drafts";
import { NEEDS_CHECK } from "./shared";

/**
 * 원고의 직접 인용(큰따옴표 “…”·"…") 원문 대조.
 * 인용은 실제 답변·전사문에 있는 문장만 남긴다. 원문에서 찾지 못하면 따옴표를 빼고 '(확인 필요)'를 붙인다.
 * 비교는 정리 초안의 핵심 발언과 같은 정규화(공백·문장부호·따옴표 제거)를 쓴다.
 */

/** 이보다 짧은 따옴표 속 말(정규화 기준)은 강조로 보고 대조하지 않는다 (예: “내 가게”) */
export const MIN_QUOTE_CHARS = 6;

const QUOTE_RE = /“([^“”\n]{1,600})”|"([^"\n]{1,600})"/g;

export interface QuoteCorpus {
  /** 정규화한 원문 조각 — 답변 하나, 전사 문장 1~3개 묶음 */
  units: string[];
}

/** 답변·전사 문장으로 대조용 원문을 만든다. 전사는 이웃 문장 3개까지 이어 붙여(문장이 나뉘어 받아써진 경우) 찾는다 */
export function buildQuoteCorpus(input: { answers: string[]; transcriptDocs: string[][] }): QuoteCorpus {
  const units: string[] = [];
  for (const a of input.answers) {
    const n = normalizeForMatch(a);
    if (n) units.push(n);
  }
  for (const doc of input.transcriptDocs) {
    for (let w = 1; w <= 3; w++) {
      for (let i = 0; i + w <= doc.length; i++) {
        const n = normalizeForMatch(doc.slice(i, i + w).join(""));
        if (n) units.push(n);
      }
    }
  }
  return { units };
}

export function isQuoteInCorpus(corpus: QuoteCorpus, quote: string): boolean {
  const q = normalizeForMatch(quote);
  if (!q) return false;
  return corpus.units.some((u) => u.includes(q));
}

export interface QuoteCheckResult {
  text: string;
  /** 따옴표를 뺀 문장 */
  unverified: string[];
  /** 원문에서 확인한 인용 수 */
  verified: number;
}

/** 글 안의 인용을 모두 대조한다 */
export function verifyQuotesInText(text: string, corpus: QuoteCorpus): QuoteCheckResult {
  const unverified: string[] = [];
  let verified = 0;
  const out = text.replace(QUOTE_RE, (whole: string, curly: string | undefined, straight: string | undefined) => {
    const inner = (curly ?? straight ?? "").trim();
    if (normalizeForMatch(inner).length < MIN_QUOTE_CHARS) return whole;
    if (isQuoteInCorpus(corpus, inner)) {
      verified++;
      return whole;
    }
    unverified.push(inner);
    return inner.endsWith(NEEDS_CHECK) ? inner : `${inner} ${NEEDS_CHECK}`;
  });
  return { text: out, unverified, verified };
}

/** 글 안의 인용 문장 목록 (시험·확인용) */
export function listQuotes(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(QUOTE_RE)) {
    const inner = (m[1] ?? m[2] ?? "").trim();
    if (normalizeForMatch(inner).length >= MIN_QUOTE_CHARS) out.push(inner);
  }
  return out;
}
