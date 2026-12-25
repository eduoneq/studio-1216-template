import type { GuestSummaryDTO, MetricKind, MetricSummaryItem } from "@/lib/types";

/** 도입 전 기준(분). 설정에서 바꾼 값이 없으면 이 값을 쓴다 */
export const METRIC_BASELINE_DEFAULTS = { research: 1200, pre_interview: 90 } as const;
export type BaselineKind = keyof typeof METRIC_BASELINE_DEFAULTS;
export type Baselines = Record<BaselineKind, number>;

export const MAX_METRIC_MINUTES = 100_000;

export interface MetricRecord {
  projectId: string;
  kind: MetricKind;
  minutes: number;
}

function summarizeKind(records: readonly MetricRecord[], kind: BaselineKind, baseline: number): MetricSummaryItem {
  const rows = records.filter((r) => r.kind === kind && r.minutes > 0);
  if (!rows.length) return { count: 0, avgMinutes: null, baselineMinutes: baseline, reductionPct: null };
  const avg = Math.round(rows.reduce((n, r) => n + r.minutes, 0) / rows.length);
  const reductionPct = baseline > 0 ? Math.round(((baseline - avg) / baseline) * 100) : null;
  return { count: rows.length, avgMinutes: avg, baselineMinutes: baseline, reductionPct };
}

/**
 * 성과 기록 요약 — 자료조사·사전 인터뷰 정리의 평균(분)과 기준 대비 단축 비율.
 * 기록이 없으면 avgMinutes·reductionPct 가 null('기록 없음').
 */
export function summarizeMetrics(records: readonly MetricRecord[], baselines: Baselines): GuestSummaryDTO["metrics"] {
  const research = summarizeKind(records, "research", baselines.research);
  const preInterview = summarizeKind(records, "pre_interview", baselines.pre_interview);
  const interviews = new Set(records.filter((r) => (r.kind === "research" || r.kind === "pre_interview") && r.minutes > 0).map((r) => r.projectId)).size;
  return { interviews, research, preInterview };
}

/** 막대 길이(0~1) — 기준을 1로 보고 평균이 얼마나 되는지. 기준보다 길면 1에서 멈춘다 */
export function barRatio(item: MetricSummaryItem): number {
  if (item.avgMinutes === null || item.baselineMinutes <= 0) return 0;
  return Math.max(0, Math.min(1, item.avgMinutes / item.baselineMinutes));
}

/** '1,200' 처럼 천 단위 쉼표 */
export function formatMinutes(n: number): string {
  return n.toLocaleString("ko-KR");
}
