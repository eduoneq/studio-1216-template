import "server-only";
import { EXPORT_FORMAT_INFO } from "@/lib/exports/catalog";
import { buildExportFileName } from "@/lib/exports/filename";
import { renderMarkdown } from "@/lib/exports/formatters/markdown";
import { approvedScriptDocument } from "@/lib/script/export";
import { getScriptApproval, getScriptRow } from "@/lib/script/repo";
import type { ReviewItem } from "../registry";

/**
 * ④ 원고 — 촬영 대본·기사 초안. 정리 탭 '원고·전달'의 승인 체크('원고를 확인했고 출연자에게 보내도 돼요')가 승인이다
 * (scripts.approved_at). 원고를 고치면 승인이 풀리므로, 내보내는 내용은 늘 승인한 그대로다.
 */
export const scriptDraftItem: ReviewItem = {
  id: "script.draft",
  label: "촬영 대본·기사 초안",
  format: "md",
  group: "준비",
  order: 200,
  place: { tab: "drafts", label: "정리 탭에서 승인하기", anchor: "script-approval" },
  visuals: true,
  getApproval: (projectId) => {
    const row = getScriptRow(projectId);
    if (!row || (!row.shootingScript.trim() && !row.article.trim())) return null;
    const a = getScriptApproval(projectId);
    return {
      approved: a.approved,
      approvedAt: a.approvedAt,
      reason: a.approved ? undefined : "정리 탭 '원고·전달'에서 승인 체크를 켜면 내보낼 수 있어요.",
      note: row.isDemo ? "데모 결과" : undefined,
    };
  },
  render: (projectId) => {
    const { project, row, doc } = approvedScriptDocument(projectId, "both");
    return {
      fileName: buildExportFileName({ projectTitle: project.title, scope: "review", format: "md", note: "원고", demo: row.isDemo }),
      mime: EXPORT_FORMAT_INFO.md.mimeType,
      body: renderMarkdown(doc),
      demo: row.isDemo,
    };
  },
};
