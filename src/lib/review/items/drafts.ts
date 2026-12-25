import "server-only";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { buildDraftSectionDocument } from "@/lib/exports/document";
import { buildExportFileName } from "@/lib/exports/filename";
import { renderMarkdown } from "@/lib/exports/formatters";
import type { ExportDraft } from "@/lib/exports/model";
import { loadExportContext, loadExportDraft } from "@/lib/exports/repo";
import { requireProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import type { DraftSection } from "@/lib/types";
import type { ReviewApproval } from "../catalog";
import type { ReviewItem } from "../registry";

/**
 * 정리(요약·핵심 발언·다음 질문) — 정리 탭의 구역별 '검토 완료'가 승인이다 (ai_drafts.review[section].reviewed).
 */

const PLACE = { tab: "drafts", label: "정리 탭에서 승인하기" };

function sectionHasContent(draft: ExportDraft, section: DraftSection): boolean {
  const c = draft.content;
  if (section === "summary") return Boolean(c.summary && (c.summary.headline || c.summary.overview || c.summary.keyPoints.length));
  if (section === "keyQuotes") return c.keyQuotes.length > 0;
  return c.questionnaire.length > 0;
}

function draftApproval(projectId: string, section: DraftSection): ReviewApproval | null {
  const draft = loadExportDraft(projectId);
  if (!draft || !sectionHasContent(draft, section)) return null;
  const r = draft.review[section];
  const notes = [draft.isDemo ? "데모 결과" : null, draft.stale ? "정리를 만든 뒤 전사문이 바뀌었어요" : null].filter(Boolean);
  return {
    approved: r.reviewed,
    approvedAt: r.reviewed ? r.reviewedAt : null,
    reason: r.reviewed ? undefined : "정리 탭에서 이 구역의 '검토 완료'를 켜면 내보낼 수 있어요.",
    note: notes.length ? notes.join(" · ") : undefined,
  };
}

function draftSectionItem(def: { id: string; section: DraftSection; label: string; fileNote: string; order: number; visuals?: boolean }): ReviewItem {
  return {
    id: def.id,
    label: def.label,
    format: "md",
    group: "정리",
    order: def.order,
    place: PLACE,
    visuals: def.visuals,
    getApproval: (projectId) => draftApproval(projectId, def.section),
    render: (projectId) => {
      const project = requireProject(projectId);
      const ctx = loadExportContext(project, { scope: "drafts", mediaId: null });
      if (!ctx.draft || !sectionHasContent(ctx.draft, def.section)) {
        throw new AppError("REVIEW_ITEM_EMPTY", `'${def.label}' 내용이 아직 없어요.`, { status: 409 });
      }
      const doc = buildDraftSectionDocument(ctx, def.section);
      return {
        fileName: buildExportFileName({ projectTitle: project.title, scope: "drafts", format: "md", note: def.fileNote, demo: doc.containsDemo }),
        mime: EXPORT_FORMAT_INFO.md.mimeType,
        body: renderMarkdown(doc),
        sources: ctx.draft.sources,
        demo: doc.containsDemo,
      };
    },
  };
}

export const draftSummaryItem = draftSectionItem({ id: "drafts.summary", section: "summary", label: "요약", fileNote: "요약", order: 500 });
export const draftKeyQuotesItem = draftSectionItem({ id: "drafts.keyQuotes", section: "keyQuotes", label: "핵심 발언", fileNote: "핵심발언", order: 510, visuals: true });
/**
 * 정리의 '다음 질문'. 질문지 자리(id 'questionnaire')는 사전 리서치의 채택한 질문이 쓴다 (items/research.ts)
 */
export const draftQuestionsItem = draftSectionItem({ id: "drafts.questionnaire", section: "questionnaire", label: "다음 질문", fileNote: "다음질문", order: 520 });
