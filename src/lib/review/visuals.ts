import "server-only";
import { loadExportDraft } from "@/lib/exports/repo";
import type { SegmentRef } from "@/lib/types";

/**
 * 비주얼(Higgsfield)로 이어질 데이터 — 승인한 핵심 발언만 (정리 탭에서 '핵심 발언'의 검토 완료가 켜졌을 때).
 * 비주얼 쪽(src/lib/higgsfield, src/components/visuals)이 읽어 카드를 만든다. 여기서 Higgsfield 를 부르지 않는다.
 */
export interface ApprovedQuoteForVisuals {
  id: string;
  quote: string;
  speaker: string | null;
  context: string | null;
  refs: SegmentRef[];
  approvedAt: number | null;
  isDemo: boolean;
}

export function listApprovedQuotesForVisuals(projectId: string): ApprovedQuoteForVisuals[] {
  const draft = loadExportDraft(projectId);
  if (!draft || !draft.review.keyQuotes.reviewed) return [];
  return draft.content.keyQuotes.map((q) => ({
    id: q.id,
    quote: q.quote,
    speaker: q.speaker ?? null,
    context: q.context ?? null,
    refs: q.refs,
    approvedAt: draft.review.keyQuotes.reviewedAt,
    isDemo: draft.isDemo,
  }));
}
