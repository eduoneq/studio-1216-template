"use client";

import * as React from "react";
import { AlertTriangle, Ban, CheckCircle2, ChevronDown, CircleDashed, Clock3, FlaskConical, UploadCloud } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import type { ErrorInfo, JobStatus, MediaStatus, TranscriptionStatus } from "@/lib/types";
import { CapsuleBars } from "./capsule-bars";

/**
 * 상태 칩 — 대기·진행 중·완료·실패·취소를 화면마다 같은 색과 말로 보인다.
 * 진행 중일 때만 로고의 캡슐 막대가 움직인다.
 */
export function JobStatusBadge({ status, progress, className }: { status: JobStatus | TranscriptionStatus; progress?: number; className?: string }) {
  switch (status) {
    case "queued":
      return (
        <Badge variant="neutral" className={className}>
          <Clock3 /> 대기 중
        </Badge>
      );
    case "processing":
      return (
        <Badge variant="info" className={cn("tabular", className)}>
          <CapsuleBars live size="xs" /> 처리 중{typeof progress === "number" && progress > 0 ? ` ${Math.round(progress * 100)}%` : ""}
        </Badge>
      );
    case "completed":
      return (
        <Badge variant="success" className={className}>
          <CheckCircle2 /> 완료
        </Badge>
      );
    case "failed":
      return (
        <Badge variant="danger" className={className}>
          <AlertTriangle /> 실패
        </Badge>
      );
    case "canceled":
      return (
        <Badge variant="neutral" className={className}>
          <Ban /> 취소됨
        </Badge>
      );
    default:
      return (
        <Badge variant="outline" className={className}>
          <CircleDashed /> 받아쓰기 전
        </Badge>
      );
  }
}

export function MediaStatusBadge({ status, className, failedStage = "upload" }: { status: MediaStatus; className?: string; failedStage?: "upload" | "processing" }) {
  switch (status) {
    case "pending":
      return (
        <Badge variant="neutral" className={className}>
          <Clock3 /> 업로드 대기
        </Badge>
      );
    case "uploading":
      return (
        <Badge variant="info" className={className}>
          <UploadCloud /> 업로드 중
        </Badge>
      );
    case "processing":
      return (
        <Badge variant="info" className={className}>
          <CapsuleBars live size="xs" /> 분석 중
        </Badge>
      );
    case "ready":
      return (
        <Badge variant="success" className={className}>
          <CheckCircle2 /> 업로드 완료
        </Badge>
      );
    case "failed":
      return (
        <Badge variant="danger" className={className}>
          <AlertTriangle /> {failedStage === "processing" ? "분석 실패" : "업로드 실패"}
        </Badge>
      );
  }
}

/**
 * "데모" 표시 — 실제 결과가 아닌 것은 화면에 데모라고 표시한다(지우지 않는다).
 */
export function DemoBadge({ className, label = "데모", reason }: { className?: string; label?: string; reason?: string }) {
  const badge = (
    <Badge variant="demo" className={className} data-demo="true">
      <FlaskConical /> {label}
    </Badge>
  );
  return reason ? <Tooltip content={reason}>{badge}</Tooltip> : badge;
}

/**
 * 실패 사유 — 원인 한 줄과 할 수 있는 일(버튼). 오류 코드와 기술 상세는 접어 둔다.
 */
export function ErrorNotice({ error, title, className, action }: { error: ErrorInfo; title?: string; className?: string; action?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div role="alert" className={cn("rounded-lg border border-destructive/25 bg-destructive-soft px-3.5 py-3 text-sm", className)} data-error-code={error.code}>
      <div className="flex flex-wrap items-start gap-x-2.5 gap-y-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 flex-1 basis-56">
          {title ? <p className="font-semibold text-destructive">{title}</p> : null}
          <p className="text-foreground">{error.message}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="tabular">{error.code}</span>
            {error.detail ? (
              <button type="button" className="inline-flex items-center gap-0.5 underline-offset-2 hover:text-foreground hover:underline" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
                {open ? "상세 숨기기" : "기술 상세 보기"}
                <ChevronDown className={cn("size-3 transition-transform", open && "rotate-180")} aria-hidden />
              </button>
            ) : null}
          </div>
          {open && error.detail ? <pre className="enter mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-card p-2 font-mono text-xs text-muted-foreground">{error.detail}</pre> : null}
        </div>
        {action ? <div className="ml-6.5 shrink-0 sm:ml-0">{action}</div> : null}
      </div>
    </div>
  );
}
