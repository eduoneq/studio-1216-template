import type { JobDTO, JobType } from "@/lib/types";
import type { WorkspaceTab } from "@/lib/client/workspace-nav";

/** 작업 종류 → 진행 상황이 보이는 작업공간 탭 (대시보드 '진행 중 작업' 링크) */
export const JOB_TAB: Record<JobType, WorkspaceTab> = {
  media_process: "files",
  transcribe: "files",
  ai_drafts: "drafts",
  qa: "qa",
  visual: "visuals",
  research: "prep",
  media_cut: "archive",
  pre_interview_note: "files",
  script: "drafts",
  edit_ai: "archive",
};

/** 진행 중 작업 카드의 이동 주소 — 작업의 진행 상황을 보여 주는 탭으로 연다 */
export function jobHref(job: Pick<JobDTO, "type" | "projectId">): string {
  if (!job.projectId) return "/projects";
  return `/projects/${job.projectId}?tab=${JOB_TAB[job.type] ?? "files"}`;
}
