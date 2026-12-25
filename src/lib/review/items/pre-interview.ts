import "server-only";
import { getNoteRow } from "@/lib/pre-interview/note";
import { renderApprovedNote } from "@/lib/pre-interview/note-export";
import type { ReviewApproval } from "../catalog";
import type { ReviewItem } from "../registry";

/**
 * 사전 인터뷰 노트(요약·핵심 발언·본 촬영 추가 질문) — 녹음 탭 사전 인터뷰의
 * '전사와 인용을 확인했고 노트를 승인합니다'(pre_interview_notes.approved_at)가 승인이다. 노트를 고치면 승인이 풀린다.
 */
function noteApproval(projectId: string): ReviewApproval | null {
  const row = getNoteRow(projectId);
  if (!row?.content) return null;
  const approved = row.status === "ready" && Boolean(row.approvedAt);
  return {
    approved,
    approvedAt: approved ? row.approvedAt : null,
    reason: approved
      ? undefined
      : row.status === "generating"
        ? "노트를 만드는 중이에요. 끝난 뒤 녹음 탭 사전 인터뷰에서 승인해 주세요."
        : "녹음 탭 사전 인터뷰에서 '전사와 인용을 확인했고 노트를 승인합니다'를 켜면 내보낼 수 있어요.",
    note: row.isDemo ? "데모 결과" : undefined,
  };
}

export const preInterviewNotesItem: ReviewItem = {
  id: "preInterview.notes",
  label: "사전 인터뷰 노트",
  format: "md",
  group: "준비",
  order: 400,
  place: { tab: "files", label: "녹음 탭 사전 인터뷰에서 승인하기", anchor: "video-answers" },
  visuals: true,
  getApproval: noteApproval,
  render: async (projectId) => {
    const file = await renderApprovedNote(projectId, "md");
    return { fileName: file.fileName, mime: file.mime, body: file.body, demo: file.row.isDemo };
  },
};
