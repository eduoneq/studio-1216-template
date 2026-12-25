"use client";

import * as React from "react";
import type { TimeRange } from "@/lib/media/silence/plan";
import { formatClock } from "@/lib/media/silence/options";
import { cn } from "@/lib/utils";

/**
 * 구간 막대 — 녹음 전체를 한 줄로 놓고 뺄 부분을 진한 회색으로 칠한다(남길 부분은 파형 색).
 * 들어 보는 중이면 지금 위치를 세로선으로 보여 준다. 색 정보는 위 요약 문장에도 글로 있다.
 */
export function SilenceBar({
  durationMs,
  removed,
  positionMs,
  className,
}: {
  durationMs: number;
  removed: readonly TimeRange[];
  positionMs?: number | null;
  className?: string;
}) {
  const pct = (ms: number) => `${Math.max(0, Math.min(100, (ms / Math.max(1, durationMs)) * 100))}%`;
  return (
    <div className={cn("grid gap-1.5", className)}>
      <div
        role="img"
        aria-label={`전체 ${formatClock(durationMs)} 중 뺄 부분 ${removed.length}곳`}
        className="relative h-7 w-full overflow-hidden rounded-md bg-wave"
        data-testid="silence-bar"
      >
        {removed.map((r) => (
          <span
            key={`${r.startMs}-${r.endMs}`}
            className="absolute inset-y-0 bg-subtle-foreground"
            style={{ left: pct(r.startMs), width: `max(1px, ${pct(r.endMs - r.startMs)})` }}
            data-silence-cut=""
          />
        ))}
        {positionMs !== null && positionMs !== undefined ? (
          <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary" style={{ left: pct(positionMs) }} aria-hidden />
        ) : null}
      </div>
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span className="tabular">0:00</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-wave" aria-hidden /> 남길 부분
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-subtle-foreground" aria-hidden /> 뺄 부분
          </span>
        </span>
        <span className="tabular">{formatClock(durationMs)}</span>
      </div>
    </div>
  );
}
