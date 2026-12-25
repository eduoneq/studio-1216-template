"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProcessingVisual } from "@/components/common/processing-visual";
import { useNow } from "@/components/drafts/use-now";
import { formatTimestamp } from "@/lib/format";
import type { JobDTO, ResearchDTO } from "@/lib/types";

/** 서버 작업이 남기는 단계 문구 (lib/research/job.ts 와 같은 글) */
const STAGES = ["웹에서 찾는 중이에요", "자료를 정리하는 중이에요", "질문지를 만드는 중이에요", "데모로 만드는 중이에요"];

/** 진행 단계 한 줄 — 서버 작업의 단계 문구(정해 둔 문구일 때만)를 보이고, 없으면 대기·진행 중 기본 문구 */
export function researchStageText(job: JobDTO | null, questionsOnly: boolean): string {
  if (!job || job.status === "queued") return job?.stage?.includes("재시도") ? "잠시 뒤 다시 시도해요" : "차례를 기다리는 중이에요";
  if (job.stage && STAGES.includes(job.stage)) return job.stage;
  return questionsOnly ? "질문지를 만드는 중이에요" : "자료를 정리하는 중이에요";
}

/** 만드는 중 — 캡슐 막대 · 무엇을 만드는지 · 단계 · 지난 시간 · 취소 */
export function ResearchProgress({ research, web: webOn, canceling, onCancel }: { research: ResearchDTO; web: boolean; canceling: boolean; onCancel: (jobId: string) => void }) {
  const job = research.job;
  const now = useNow();
  const elapsed = job?.startedAt && now > job.startedAt ? now - job.startedAt : null;
  const questionsOnly = research.target === "questions";
  const web = !questionsOnly && webOn;
  return (
    <section className="enter flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:p-5" role="status" data-testid="research-progress">
      <ProcessingVisual className="h-20 w-full shrink-0 sm:h-16 sm:w-28" label={questionsOnly ? "질문지 만드는 중" : "리포트 만드는 중"} />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="text-base font-semibold">{questionsOnly ? "질문지 초안을 만드는 중이에요" : "리서치 리포트를 만드는 중이에요"}</p>
        <p className="text-sm text-muted-foreground" data-testid="research-stage">
          {researchStageText(job, questionsOnly)}
          {elapsed !== null ? <span className="tabular"> · {formatTimestamp(elapsed)} 지남</span> : null}
        </p>
        <p className="text-xs text-subtle-foreground">{web ? "보통 1~3분 걸려요" : "보통 1분 안팎 걸려요"}. 다른 화면으로 가도 계속돼요</p>
      </div>
      {job && (job.status === "queued" || job.status === "processing") ? (
        <Button variant="outline" size="sm" onClick={() => onCancel(job.id)} loading={canceling} className="self-start sm:self-center" data-testid="research-cancel">
          {canceling ? null : <X />} 만들기 취소
        </Button>
      ) : null}
    </section>
  );
}
