import "server-only";
import { createHash } from "node:crypto";
import { getEditApproval } from "@/lib/media/edit/repo";
import { listEditForVisuals } from "@/lib/media/edit/service";
import { getPreInterviewApproval } from "@/lib/pre-interview/note";
import { listPreInterviewQuotesForVisuals } from "@/lib/pre-interview/sheet";
import { listApprovedQuotesForVisuals, type ApprovedQuoteForVisuals } from "@/lib/review/visuals";
import { listScriptForVisuals, type ScriptVisualData } from "@/lib/script/delivery";
import { getScriptApproval, getScriptRow } from "@/lib/script/repo";
import type { VisualSourceKind } from "@/lib/types";
import type { VisualSource } from "./api-types";
import { getDraftForVisuals } from "./repo";
import { SOURCE_LABEL } from "./source-labels";

/**
 * 비주얼 출처 — 비주얼(카드·표지·대표 이미지)에 들어갈 문구를 한곳에서 모은다.
 *
 *  - quote         정리의 핵심 발언. 검수에서 '핵심 발언'을 승인했으면 승인한 목록
 *                  (src/lib/review/visuals.ts listApprovedQuotesForVisuals — 어댑터 loadApprovedQuotes)을 쓰고 승인 시각을 붙인다.
 *                  승인 전이면 ai_drafts 의 핵심 발언을 그대로 쓴다(검토 전에도 카드를 미리 만들 수 있게, 승인 시각 null).
 *  - pre_quote     사전 인터뷰 노트의 핵심 발언 (인용 + 쓰임새) — 승인한 노트만
 *                  (src/lib/pre-interview/sheet.ts listPreInterviewQuotesForVisuals + note.ts getPreInterviewApproval — 어댑터 loadPreInterviewNote)
 *  - script_quote  원고 기사 초안의 직접 인용 — 원문 대조를 통과해 따옴표가 남은 것만
 *  - article       원고 기사 초안의 제목·부제
 *                  (두 종류 모두 src/lib/script/delivery.ts listScriptForVisuals + repo.ts getScriptApproval — 어댑터 loadScript.
 *                  승인 전 원고도 보이되 승인 여부를 함께 싣는다)
 *  - shortform     촬영본 편집의 숏폼 후보 (제목 + 구간 + 이유) — src/lib/media/edit/service.ts listEditForVisuals
 *                  + repo.ts getEditApproval(어댑터 loadShortformCandidates). 녹음마다 후보 id 가 h1… 라 출처 id 는 '<녹음 id>:<후보 id>'.
 *                  승인은 녹음별 '숏폼 후보' 승인
 *
 * 목록 순서: 승인한 출처를 먼저, 같은 승인 상태 안에서는 정리 → 사전 인터뷰 → 원고 인용 → 촬영본 편집 숏폼 후보 → 기사.
 * 어댑터가 돌려준 값은 normalizeSource 로 한 번 더 다듬는다(빈 문구 제외·길이 제한·isDemo 기본 false·출처 이름).
 */

export interface ShortformCandidateForVisuals {
  id: string;
  title: string;
  /** 숏폼 구간 (원본 녹음 기준 ms). mediaId 가 없으면 화면에서 영상 녹음을 고른다 */
  startMs: number | null;
  endMs: number | null;
  mediaId?: string | null;
  reason?: string | null;
  /** 촬영본 편집에서 숏폼 후보를 승인했는지 · 승인 시각 */
  approved?: boolean;
  approvedAt?: number | null;
  isDemo?: boolean;
}

/** 사전 인터뷰 노트 (승인한 노트의 핵심 발언 + 승인 시각) */
export interface PreInterviewNoteForVisuals {
  quotes: Array<{ id: string; text: string; use: string; speaker: string | null }>;
  approvedAt: number | null;
  isDemo: boolean;
}

/** 원고 (기사 제목·부제·직접 인용 + 승인 시각) */
export interface ScriptForVisuals extends ScriptVisualData {
  approvedAt: number | null;
  isDemo: boolean;
}

export interface VisualSourceAdapters {
  /** 검수에서 승인한 정리 핵심 발언 (승인 전이면 빈 배열) */
  loadApprovedQuotes(projectId: string): ApprovedQuoteForVisuals[];
  loadPreInterviewNote(projectId: string): PreInterviewNoteForVisuals;
  loadScript(projectId: string): ScriptForVisuals | null;
  loadShortformCandidates(projectId: string): ShortformCandidateForVisuals[];
}

/** 조율 지점: 다른 기능의 읽기 함수 (테스트는 vi.spyOn 으로 바꾼다) */
export const visualSourceAdapters: VisualSourceAdapters = {
  loadApprovedQuotes: listApprovedQuotesForVisuals,
  loadPreInterviewNote: (projectId) => {
    const approval = getPreInterviewApproval(projectId);
    return { quotes: listPreInterviewQuotesForVisuals(projectId), approvedAt: approval.approvedAt, isDemo: approval.isDemo };
  },
  loadScript: (projectId) => {
    // 원고가 없으면 원고 입력(사전 인터뷰·정리)을 모으지 않고 바로 끝낸다
    const row = getScriptRow(projectId);
    if (!row) return null;
    const data = listScriptForVisuals(projectId);
    if (!data) return null;
    const approval = getScriptApproval(projectId);
    return { ...data, approvedAt: data.approved ? approval.approvedAt : null, isDemo: row.isDemo };
  },
  loadShortformCandidates: (projectId) => {
    const edits = listEditForVisuals(projectId);
    if (!edits.length) return [];
    const approvedAt = new Map(getEditApproval(projectId).map((a) => [a.mediaId, a.highlightsApprovedAt]));
    return edits.flatMap((e) =>
      e.highlights.map((h) => ({
        id: `${e.mediaId}:${h.id}`,
        title: h.title,
        startMs: h.startMs,
        endMs: h.endMs,
        mediaId: e.mediaId,
        reason: h.reason,
        approved: h.approved,
        approvedAt: h.approved ? (approvedAt.get(e.mediaId) ?? null) : null,
        isDemo: h.isDemo,
      })),
    );
  },
};

/** 원고 인용은 id 가 없어 문구로 만든다 — 같은 문구면 원고를 고쳐도 같은 id (카드 배경·생성 기록이 이어진다) */
export function scriptQuoteId(text: string): string {
  return `sq_${createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 12)}`;
}

/** 원고 기사 초안의 제목·부제 출처 id (원고는 인터뷰마다 하나) */
export const SCRIPT_ARTICLE_ID = "script";

const MAX_TEXT = 600;
const MAX_TITLE = 200;

function clean(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

function ms(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

/** 어댑터 값 다듬기 — 문구가 비면 null(목록에서 뺀다) */
export function normalizeSource(kind: VisualSourceKind, raw: Record<string, unknown>): VisualSource | null {
  const id = clean(raw.id, 120);
  if (!id) return null;
  const isDemo = raw.isDemo === true;
  if (kind === "shortform") {
    const title = clean(raw.title, MAX_TITLE);
    if (!title) return null;
    const startMs = ms(raw.startMs);
    const endMs = ms(raw.endMs);
    const timeRange = startMs !== null && endMs !== null && endMs > startMs ? { startMs, endMs, mediaId: clean(raw.mediaId, 40) } : null;
    return { kind, id, text: title, title, timeRange, reason: clean(raw.reason, MAX_TEXT), speaker: null, ...approval(raw), sourceLabel: SOURCE_LABEL[kind], isDemo };
  }
  if (kind === "article") {
    const title = clean(raw.title, MAX_TITLE);
    if (!title) return null;
    const subtitle = clean(raw.subtitle, MAX_TEXT);
    return { kind, id, text: subtitle ?? title, title, subtitle, speaker: null, timeRange: null, reason: null, ...approval(raw), sourceLabel: SOURCE_LABEL[kind], isDemo };
  }
  const text = clean(kind === "pre_quote" ? raw.quote : (raw.quote ?? raw.text), MAX_TEXT);
  if (!text) return null;
  return {
    kind,
    id,
    text,
    speaker: clean(raw.speaker, 80),
    reason: clean(kind === "pre_quote" ? raw.usage : kind === "quote" ? raw.context : null, MAX_TEXT),
    title: null,
    timeRange: null,
    ...approval(raw),
    sourceLabel: SOURCE_LABEL[kind],
    isDemo,
  };
}

/** 승인: 승인 시각이 있거나 approved === true */
function approval(raw: Record<string, unknown>): { approved: boolean; approvedAt: number | null } {
  const approvedAt = ms(raw.approvedAt);
  return { approved: approvedAt !== null || raw.approved === true, approvedAt };
}

function safeCall<T>(fn: () => T, fallback: T, label: string): T {
  try {
    return fn();
  } catch (err) {
    // 다른 기능의 읽기 실패가 비주얼 화면 전체를 막지 않게 한다
    console.warn(`[visual-sources] ${label} failed`, (err as Error).message);
    return fallback;
  }
}

/**
 * 이 인터뷰의 비주얼 출처 전체 — 승인한 출처가 먼저 (같은 승인 상태 안에서는 정리 → 사전 인터뷰 → 원고 인용 → 숏폼 후보 → 기사).
 * 데모 정리(데모 AI·데모 전사문 근거)·데모 노트·데모 원고의 문구는 isDemo — 화면·PNG 에 '데모' 표시가 유지된다.
 */
export function listVisualSources(projectId: string): VisualSource[] {
  const out: VisualSource[] = [];
  const push = (kind: VisualSourceKind, raw: Record<string, unknown>) => {
    const s = normalizeSource(kind, raw);
    if (s && !out.some((o) => o.kind === s.kind && o.id === s.id)) out.push(s);
  };
  const draft = getDraftForVisuals(projectId);
  // 데모 표시는 넓게: 데모 AI 가 만든 정리이거나 데모 전사문을 근거로 했으면 데모
  const draftDemo = Boolean(draft?.isDemo);
  const approved = safeCall(() => visualSourceAdapters.loadApprovedQuotes(projectId), [], "approved_quote");
  const quoteRows: Array<Record<string, unknown>> = approved.length
    ? approved.map((q) => ({ id: q.id, quote: q.quote, speaker: q.speaker, context: q.context, approvedAt: q.approvedAt, approved: true, isDemo: q.isDemo || draftDemo }))
    : (draft?.keyQuotes ?? []).map((q) => ({ id: q.id, quote: q.quote, speaker: q.speaker, context: q.context, approvedAt: null, isDemo: draftDemo }));
  for (const q of quoteRows) push("quote", q);

  const note = safeCall(() => visualSourceAdapters.loadPreInterviewNote(projectId), { quotes: [], approvedAt: null, isDemo: false }, "pre_quote");
  // 읽기 함수가 승인한 노트만 돌려준다 — 목록이 있으면 승인 완료
  for (const q of note.quotes) push("pre_quote", { id: q.id, quote: q.text, speaker: q.speaker, usage: q.use, approvedAt: note.approvedAt, approved: true, isDemo: note.isDemo });

  const script = safeCall(() => visualSourceAdapters.loadScript(projectId), null, "script");
  if (script) {
    for (const q of script.quotes) push("script_quote", { id: scriptQuoteId(q.text), quote: q.text, speaker: q.speaker, approvedAt: script.approvedAt, approved: script.approved, isDemo: script.isDemo });
  }
  for (const c of safeCall(() => visualSourceAdapters.loadShortformCandidates(projectId), [], "shortform")) push("shortform", c as unknown as Record<string, unknown>);
  if (script?.articleTitle) {
    push("article", { id: SCRIPT_ARTICLE_ID, title: script.articleTitle, subtitle: script.articleSubtitle, approvedAt: script.approvedAt, approved: script.approved, isDemo: script.isDemo });
  }
  // 승인한 출처를 앞으로 (안정 정렬 — 같은 승인 상태 안에서는 위 순서 그대로)
  return out.map((s, i) => ({ s, i })).sort((a, b) => Number(b.s.approved) - Number(a.s.approved) || a.i - b.i).map(({ s }) => s);
}

export function findVisualSource(projectId: string, kind: VisualSourceKind, id: string): VisualSource | null {
  return listVisualSources(projectId).find((s) => s.kind === kind && s.id === id) ?? null;
}
