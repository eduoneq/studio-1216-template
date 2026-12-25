"use client";

import * as React from "react";
import Image from "next/image";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/controls";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { ProcessingVisual } from "@/components/common/processing-visual";
import { EMPTY_ART } from "@/lib/brand";
import { formatDuration, formatTimestamp } from "@/lib/format";
import type { DraftDTO, ErrorInfo, JobDTO, MediaDTO, SystemStatusDTO } from "@/lib/types";
import { useNow } from "./use-now";

type LlmStatus = SystemStatusDTO["llm"]["provider"] | undefined;

const DEMO_TRANSCRIPT_REASON = "데모 받아쓰기(실제 음성 인식이 아님)로 만든 정리는 실제 인터뷰 내용과 달라요";

/** 정리에 쓸 녹음 고르기 — 받아쓰기가 끝난 녹음이 2개 이상일 때만 보인다 (기본: 모두) */
export function FileChecklist({ media, selected, onChange, disabled }: { media: MediaDTO[]; selected: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  return (
    <fieldset className="grid gap-0.5" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">정리에 쓸 녹음</legend>
      {media.map((m) => {
        const t = m.transcription.transcript!;
        const id = `draft-media-${m.id}`;
        const checked = selected.includes(m.id);
        return (
          <label key={m.id} htmlFor={id} className="-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-muted">
            <Checkbox
              id={id}
              checked={checked}
              disabled={disabled}
              onCheckedChange={(v) => onChange(v === true ? [...new Set([...selected, m.id])] : selected.filter((x) => x !== m.id))}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base">{m.originalName}</span>
              <span className="block text-xs text-muted-foreground tabular">
                문장 {t.segmentCount}개{m.durationMs ? ` · ${formatDuration(m.durationMs)}` : ""}
                {t.hasTimestamps ? "" : " · 시간 정보 없음"}
              </span>
            </span>
            {t.isDemo ? <DemoBadge label="데모 받아쓰기" reason={DEMO_TRANSCRIPT_REASON} /> : null}
          </label>
        );
      })}
    </fieldset>
  );
}

/** 지난번 만들기가 실패·취소됐을 때 — 원인 한 줄 */
export function FailureLine({ failure, title }: { failure: ErrorInfo; title?: string }) {
  if (failure.code === "CANCELED") {
    return (
      <p role="status" className="text-sm text-muted-foreground" data-error-code={failure.code}>
        만들기를 취소했어요. 언제든 다시 만들 수 있어요.
      </p>
    );
  }
  return <ErrorNotice title={title} error={failure} />;
}

/** 아직 정리가 없을 때 — 버튼 하나 '정리 만들기' (녹음 고르기는 2개 이상일 때만) */
export function GenerateCard({
  media,
  llm,
  pending,
  error,
  failure,
  onGenerate,
}: {
  media: MediaDTO[];
  llm: LlmStatus;
  pending: boolean;
  error: ErrorInfo | null;
  /** 이전 만들기 실패(취소 포함) 사유 */
  failure: ErrorInfo | null;
  onGenerate: (mediaIds: string[]) => void;
}) {
  const [selected, setSelected] = React.useState<string[] | null>(null);
  const ids = (selected ?? media.map((m) => m.id)).filter((id) => media.some((m) => m.id === id));
  const blocked = Boolean(llm && !llm.configured);
  const only = media.length === 1 ? media[0]! : null;
  const retry = Boolean(failure && failure.code !== "CANCELED");
  return (
    <section className="grid gap-5 rounded-xl border bg-card p-5 sm:p-6" data-testid="draft-generate-card" aria-labelledby="draft-generate-title">
      <div className="flex items-start gap-5">
        <div className="relative hidden h-24 w-36 shrink-0 overflow-hidden rounded-lg bg-muted sm:block">
          <Image src={EMPTY_ART.summary} alt="" fill sizes="144px" className="object-cover" />
        </div>
        <div className="grid gap-1.5">
          <h2 id="draft-generate-title" className="text-lg font-semibold">
            {retry ? "정리를 만들지 못했어요" : "정리를 아직 만들지 않았어요"}
          </h2>
          <p className="max-w-[56ch] text-sm text-muted-foreground">전사문으로 요약·핵심 발언·다음 질문을 만들어요. 모든 항목에 근거 문장이 붙고, 검토하면서 고칠 수 있어요.</p>
        </div>
      </div>
      {failure ? <FailureLine failure={failure} /> : null}
      {media.length > 1 ? <FileChecklist media={media} selected={ids} onChange={setSelected} disabled={pending} /> : null}
      {error ? <ErrorNotice error={error} /> : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button onClick={() => onGenerate(ids)} disabled={!ids.length || blocked} loading={pending} data-testid="draft-generate">
          {retry ? "다시 만들기" : "정리 만들기"}
        </Button>
        {!ids.length ? <span className="text-xs text-muted-foreground">녹음을 하나 이상 골라 주세요</span> : null}
        {only ? (
          <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
            <span className="truncate">{only.originalName} 전사문으로 만들어요</span>
            {only.transcription.transcript?.isDemo ? <DemoBadge label="데모 받아쓰기" reason={DEMO_TRANSCRIPT_REASON} /> : null}
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** 정리 전체 다시 만들기 (녹음이 2개 이상이면 고를 수 있다) */
export function RegenerateDialog({
  open,
  onOpenChange,
  media,
  defaultIds,
  hasEdits,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  media: MediaDTO[];
  defaultIds: string[];
  hasEdits: boolean;
  pending: boolean;
  onConfirm: (mediaIds: string[]) => void;
}) {
  const [selected, setSelected] = React.useState<string[] | null>(null);
  const ids = (selected ?? (defaultIds.length ? defaultIds : media.map((m) => m.id))).filter((id) => media.some((m) => m.id === id));
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setSelected(null);
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>정리 전체 다시 만들기</DialogTitle>
          <DialogDescription>요약·핵심 발언·다음 질문을 모두 새로 만들어요. 지금 내용과 검토 완료 표시는 새 결과로 바뀌어요.</DialogDescription>
        </DialogHeader>
        {hasEdits ? (
          <p className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3 py-2 text-sm text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            고친 내용도 새 결과로 바뀌어요. 한 섹션만 바꾸려면 그 섹션 메뉴의 ‘다시 만들기’를 쓰면 돼요.
          </p>
        ) : null}
        {media.length > 1 ? <FileChecklist media={media} selected={ids} onChange={setSelected} disabled={pending} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button onClick={() => onConfirm(ids)} disabled={!ids.length} loading={pending}>
            다시 만들기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 진행 단계 한 줄 — 서버 작업의 진행률로 고른다(서버 단계 문구에는 모델 이름 같은 기술 정보가 섞여 있다).
 */
function stageText(job: JobDTO | null): string {
  if (!job || job.status === "queued") return job?.stage?.includes("재시도") ? "잠시 뒤 다시 시도해요" : "차례를 기다리는 중이에요";
  const p = job.progress ?? 0;
  if (p < 0.15) return "전사문을 읽는 중이에요";
  if (p < 0.9) return "AI가 정리를 쓰는 중이에요";
  return "근거 문장을 잇는 중이에요";
}

/** 만드는 중 — 캡슐 막대 · '정리하는 중이에요' · 단계 · 지난 시간 */
export function GeneratingCard({ draft, canceling, onCancel }: { draft: DraftDTO; canceling: boolean; onCancel: (jobId: string) => void }) {
  const job = draft.job;
  const now = useNow();
  const elapsed = job?.startedAt && now > job.startedAt ? now - job.startedAt : null;
  const pct = job && job.status === "processing" && job.progress ? Math.round(job.progress * 100) : null;
  return (
    <section className="enter flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:p-5" role="status" data-testid="draft-generating">
      <ProcessingVisual className="h-20 w-full shrink-0 sm:h-16 sm:w-28" label="정리하는 중" />
      <div className="grid min-w-0 flex-1 gap-1">
        <p className="text-base font-semibold">
          정리하는 중이에요{pct ? <span className="tabular"> · {pct}%</span> : null}
        </p>
        <p className="text-sm text-muted-foreground">
          {stageText(job)}
          {elapsed !== null ? <span className="tabular"> · {formatTimestamp(elapsed)} 지남</span> : null}
        </p>
        <p className="text-xs text-subtle-foreground">다른 화면으로 가도 계속돼요</p>
      </div>
      {job && (job.status === "queued" || job.status === "processing") ? (
        <Button variant="outline" size="sm" onClick={() => onCancel(job.id)} loading={canceling} className="self-start sm:self-center">
          {canceling ? null : <X />} 만들기 취소
        </Button>
      ) : null}
    </section>
  );
}
