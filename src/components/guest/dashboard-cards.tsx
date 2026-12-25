"use client";

import * as React from "react";
import Link from "next/link";
import { Progress as ProgressBar, Skeleton } from "@/components/ui/controls";
import { ErrorNotice } from "@/components/common/status";
import { errorMessage } from "@/lib/client/api";
import { barRatio, formatMinutes } from "@/lib/guests/metrics";
import type { GuestSummaryDTO, MetricSummaryItem } from "@/lib/types";
import { useGuestSummary } from "./queries";

/** 진행 현황 — 신청 검토 · 사전 인터뷰 · 원고·촬영 · 완료 (홈의 요약과 같은 조용한 표) */
function Progress({ progress }: { progress: GuestSummaryDTO["progress"] }) {
  const rows: Array<{ id: string; label: string; value: number; href: string }> = [
    { id: "review", label: "신청 검토", value: progress.review, href: "/intake" },
    { id: "pre_interview", label: "사전 인터뷰", value: progress.preInterview, href: "/intake" },
    { id: "script_shoot", label: "원고·촬영", value: progress.scriptShoot, href: "/intake" },
    { id: "done", label: "완료", value: progress.done, href: "/intake" },
  ];
  return (
    <section aria-labelledby="progress-title" className="grid gap-3">
      <h2 id="progress-title" className="text-base font-semibold">
        진행 현황
      </h2>
      <ul className="divide-y overflow-hidden rounded-xl border bg-card" data-testid="guest-progress">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={r.href} className="flex min-h-11 items-center gap-3 px-4 py-2 transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" data-testid={`progress-${r.id}`}>
              <span className="flex-1 text-sm text-muted-foreground">{r.label}</span>
              <span className="tabular w-10 text-right text-lg font-semibold" data-value={r.value}>
                {r.value}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 성과 한 줄 — 평균 분 · % 단축, 기준 막대(옅은 선) 위에 평균 막대. 짧을수록 빨라진 것 */
function MetricRow({ id, label, item }: { id: string; label: string; item: MetricSummaryItem }) {
  const ratio = barRatio(item);
  const pct = item.reductionPct;
  return (
    <li className="grid gap-2 px-4 py-3" data-testid={`metric-${id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-sm font-medium">{label}</span>
        {item.avgMinutes === null ? (
          <span className="text-sm text-muted-foreground" data-testid={`metric-${id}-value`}>
            기록 없음
          </span>
        ) : (
          <span className="tabular text-sm" data-testid={`metric-${id}-value`}>
            평균 {formatMinutes(item.avgMinutes)}분
            {pct !== null ? <span className="text-muted-foreground"> · {pct >= 0 ? `${pct}% 단축` : `${-pct}% 더 걸림`}</span> : null}
          </span>
        )}
      </div>
      <div className="grid gap-1" aria-hidden>
        <ProgressBar value={ratio * 100} />
        <ProgressBar value={100} indicatorClassName="bg-wave" />
      </div>
    </li>
  );
}

function Metrics({ metrics }: { metrics: GuestSummaryDTO["metrics"] }) {
  return (
    <section aria-labelledby="metrics-title" className="grid gap-3">
      <h2 id="metrics-title" className="text-base font-semibold">
        성과 기록
      </h2>
      <div className="overflow-hidden rounded-xl border bg-card" data-testid="guest-metrics">
        <ul className="divide-y">
          <MetricRow id="research" label="자료조사" item={metrics.research} />
          <MetricRow id="pre_interview" label="사전 인터뷰 정리" item={metrics.preInterview} />
        </ul>
        <p className="border-t px-4 py-3 text-xs text-muted-foreground" data-testid="metrics-note">
          인터뷰 <span className="tabular">{metrics.interviews}</span>건 · 위 막대가 평균, 아래 막대가 기준이에요. 막대가 짧을수록 빨라진 것이에요. 기준(도입 전): 자료조사 <span className="tabular">{formatMinutes(metrics.research.baselineMinutes)}</span>분, 사전 인터뷰 정리{" "}
          <span className="tabular">{formatMinutes(metrics.preInterview.baselineMinutes)}</span>분.
        </p>
      </div>
    </section>
  );
}

/** 홈 오른쪽 열 — 진행 현황과 성과 기록 */
export function GuestDashboardCards() {
  const { data, error, isLoading } = useGuestSummary();
  if (isLoading) return <Skeleton className="h-64 rounded-xl" />;
  if (error || !data) return <ErrorNotice title="진행 현황을 불러오지 못했어요" error={{ code: "SUMMARY_LOAD_FAILED", message: errorMessage(error) }} />;
  return (
    <>
      <Progress progress={data.progress} />
      <Metrics metrics={data.metrics} />
    </>
  );
}
