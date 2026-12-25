import "server-only";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { buildExportFileName } from "@/lib/exports/filename";
import { renderMarkdown } from "@/lib/exports/formatters";
import { loadExportContext } from "@/lib/exports/repo";
import { requireProject } from "@/lib/projects/repo";
import { buildResearchDocument } from "@/lib/research/export";
import { getResearchApproval } from "@/lib/research/repo";
import { AppError } from "@/lib/server/errors";
import type { ResearchApprovalPart } from "@/lib/types";
import type { ReviewApproval } from "../catalog";
import type { ReviewItem } from "../registry";

/**
 * 사전 리서치(준비 탭) — 리서치 리포트 · 질문지(채택한 질문).
 * 승인은 준비 탭의 체크 2개('출처와 대조했고 리포트를 승인합니다' · '질문지를 검토했고 승인합니다')다 (research.report_approved_at · questions_approved_at).
 * 파일은 그 부분과 출처 목록만 담은 Markdown 이다 (src/lib/research/export.ts buildResearchDocument).
 */

const PLACE = { tab: "prep", label: "준비 탭에서 승인하기" };

const REASON: Record<ResearchApprovalPart, string> = {
  report: "준비 탭에서 '출처와 대조했고 리포트를 승인합니다'를 켜면 내보낼 수 있어요.",
  questions: "준비 탭에서 '질문지를 검토했고 승인합니다'를 켜면 내보낼 수 있어요.",
};

function researchApproval(projectId: string, part: ResearchApprovalPart): ReviewApproval | null {
  const a = getResearchApproval(projectId);
  if (!a) return null;
  if (part === "report" && !a.report.hasContent) return null;
  if (part === "questions" && a.questions.total === 0) return null;
  const state = part === "report" ? a.report : a.questions;
  const notes = [
    a.isDemo ? "데모 결과" : null,
    part === "questions" ? `채택 ${a.questions.adopted}/${a.questions.total}` : null,
    a.status === "generating" ? "다시 만드는 중" : null,
  ].filter(Boolean);
  let reason: string | undefined;
  if (!state.approved) reason = part === "questions" && a.questions.adopted === 0 ? "준비 탭에서 질문을 채택하고 질문지를 승인하면 내보낼 수 있어요." : REASON[part];
  return { approved: state.approved, approvedAt: state.approved ? state.approvedAt : null, reason, note: notes.length ? notes.join(" · ") : undefined };
}

function researchItem(def: { id: string; part: ResearchApprovalPart; label: string; fileNote: string; order: number }): ReviewItem {
  return {
    id: def.id,
    label: def.label,
    format: "md",
    group: "준비",
    order: def.order,
    place: PLACE,
    getApproval: (projectId) => researchApproval(projectId, def.part),
    render: (projectId) => {
      const project = requireProject(projectId);
      const ctx = loadExportContext(project, { scope: "research", mediaId: null });
      if (!ctx.research) throw new AppError("REVIEW_ITEM_EMPTY", `'${def.label}' 내용이 아직 없어요.`, { status: 409 });
      const doc = buildResearchDocument(ctx, def.part);
      return {
        fileName: buildExportFileName({ projectTitle: project.title, scope: "research", format: "md", note: def.fileNote, demo: doc.containsDemo }),
        mime: EXPORT_FORMAT_INFO.md.mimeType,
        body: renderMarkdown(doc),
        demo: doc.containsDemo,
      };
    },
  };
}

export const researchReportItem = researchItem({ id: "research.report", part: "report", label: "리서치 리포트", fileNote: "리서치리포트", order: 100 });
/** 질문지 자리(id 'questionnaire') — 사전 리서치의 채택한 질문. 정리의 '다음 질문'은 drafts.questionnaire 로 옮겼다 */
export const researchQuestionsItem = researchItem({ id: "questionnaire", part: "questions", label: "질문지 (채택한 질문)", fileNote: "질문지", order: 300 });
