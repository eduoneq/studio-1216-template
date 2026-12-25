import type { ProjectStats } from "@/lib/types";
import type { WorkspaceTab } from "./workspace-nav";

export type StageTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface ProjectStage {
  /** 상태 칩 문구 (용어집 기준) */
  label: string;
  tone: StageTone;
  /** 지금 실제로 처리 중(받아쓰는 중·정리하는 중) */
  live?: boolean;
  /** 다음에 할 일 — 헤더의 버튼 하나 */
  next?: { tab: WorkspaceTab; label: string };
}

/**
 * 인터뷰 한 건이 어디까지 왔는지 한 마디로 — 녹음 → 받아쓰기 → 전사문 → 정리 → 내보내기.
 * 진행 표시 6단계 대신 헤더의 상태 칩 하나와 다음 행동 버튼 하나로 보여 준다.
 */
export function projectStage(s: ProjectStats): ProjectStage {
  if (s.mediaCount === 0) return { label: "녹음 대기", tone: "neutral" };
  if (s.failedMediaCount > 0 && s.failedMediaCount === s.mediaCount) return { label: "녹음 확인 필요", tone: "danger", next: { tab: "files", label: "녹음 보기" } };
  if (s.transcribedCount === 0) {
    if (s.transcribingCount > 0) return { label: "받아쓰는 중", tone: "info", live: true };
    if (s.processingCount > 0) return { label: "녹음 준비 중", tone: "info", live: true };
    if (s.failedTranscriptionCount > 0) return { label: "받아쓰기 실패", tone: "danger", next: { tab: "files", label: "다시 받아쓰기" } };
    return { label: "받아쓰기 전", tone: "neutral", next: { tab: "files", label: "받아쓰기" } };
  }
  switch (s.draftStatus) {
    case "none":
      return { label: "전사문 검토", tone: "info", next: { tab: "drafts", label: "정리하기" } };
    case "generating":
      return { label: "정리하는 중", tone: "info", live: true };
    case "failed":
      return { label: "정리 실패", tone: "danger", next: { tab: "drafts", label: "정리 다시 만들기" } };
    case "ready":
      return { label: "정리 검토", tone: "warning", next: { tab: "drafts", label: "정리 검토하기" } };
    case "reviewed":
      return s.exportCount > 0
        ? { label: "내보냄", tone: "success", next: { tab: "archive", label: "내보내기" } }
        : { label: "검토 완료", tone: "success", next: { tab: "archive", label: "내보내기" } };
  }
}
