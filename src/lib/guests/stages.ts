import type { GuestStage, MetricKind } from "@/lib/types";

/** 출연자 단계 — 순서대로 */
export const GUEST_STAGES: ReadonlyArray<{ id: GuestStage; label: string }> = [
  { id: "pre_interview", label: "사전 인터뷰" },
  { id: "script_shoot", label: "원고·촬영" },
  { id: "done", label: "완료" },
];

export function isGuestStage(value: unknown): value is GuestStage {
  return GUEST_STAGES.some((s) => s.id === value);
}

export function guestStageLabel(stage: GuestStage): string {
  return GUEST_STAGES.find((s) => s.id === stage)?.label ?? stage;
}

/** 성과 기록 종류와 화면 이름 */
export const METRIC_KINDS: ReadonlyArray<{ id: MetricKind; label: string; field: string }> = [
  { id: "research", label: "자료조사", field: "이번 인터뷰 자료조사에 걸린 시간 (분)" },
  { id: "pre_interview", label: "사전 인터뷰 정리", field: "사전 인터뷰 정리에 걸린 시간 (분)" },
  { id: "edit", label: "편집 작업", field: "편집 작업에 걸린 시간 (분)" },
];

export function isMetricKind(value: unknown): value is MetricKind {
  return METRIC_KINDS.some((k) => k.id === value);
}

/** 단계 순서(앞 0 → 뒤 2). 자동 전환은 이 순서로 앞으로만 간다 */
export function guestStageRank(stage: GuestStage): number {
  return GUEST_STAGES.findIndex((s) => s.id === stage);
}
