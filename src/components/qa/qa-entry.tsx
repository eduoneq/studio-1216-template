"use client";

import * as React from "react";
import { AlertTriangle, FileX2, MoreHorizontal, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Tooltip } from "@/components/ui/menu";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import type { QaPresetDTO } from "@/lib/ai/presets";
import { formatRelative, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { JobDTO, QaCitation, QaDTO } from "@/lib/types";

export function citationKey(c: Pick<QaCitation, "mediaId" | "segmentIds">): string {
  return `${c.mediaId}:${c.segmentIds.join(",")}`;
}

/** 근거 녹음이 인터뷰에서 삭제됨 — 다른 녹음의 같은 시각 문장을 근거처럼 보여 주지 않도록 열지 않는다 */
const MISSING_MEDIA_REASON = "녹음이 삭제되어 열 수 없어요";

function citationTime(c: QaCitation): string {
  return c.startMs !== null ? formatTimestamp(c.startMs) : "시간 없음";
}

/** 답 글 안의 근거 번호 — 누르면 그 문장으로 이동 (녹음이 삭제되었으면 막힘) */
function CitationMarker({ n, citation, missing, onOpen }: { n: number; citation: QaCitation; missing: boolean; onOpen: (c: QaCitation) => void }) {
  return (
    <Tooltip content={missing ? MISSING_MEDIA_REASON : `근거 ${citationTime(citation)} · “${citation.citedText}”`}>
      <button
        type="button"
        onClick={() => {
          if (!missing) onOpen(citation);
        }}
        aria-disabled={missing ? true : undefined}
        data-missing={missing ? "true" : undefined}
        aria-label={missing ? `근거 ${n}: ${citation.label} — ${MISSING_MEDIA_REASON}` : `근거 ${n}: ${citation.label} 전사문에서 보기`}
        className={cn(
          "ml-0.5 rounded-sm px-0.5 align-super text-xs font-semibold leading-none text-primary tabular hover:bg-secondary hover:underline focus-visible:outline-2 focus-visible:outline-ring",
          missing && "cursor-not-allowed text-muted-foreground line-through opacity-70 hover:bg-transparent hover:no-underline",
        )}
      >
        {n}
      </button>
    </Tooltip>
  );
}

/**
 * 근거 칩 "근거 00:24" + 그 문장 — 누르면 전사문의 그 문장(여러 문장이면 그 범위)으로 간다.
 * 녹음이 삭제되었으면 막는다.
 */
export function CitationChip({ n, citation, mediaName, showNumber, missing = false, onOpen }: { n: number; citation: QaCitation; mediaName?: string; showNumber: boolean; missing?: boolean; onOpen: (c: QaCitation) => void }) {
  const chip = (
    <button
      type="button"
      onClick={() => {
        if (!missing) onOpen(citation);
      }}
      aria-disabled={missing ? true : undefined}
      data-testid="citation-chip"
      data-media-id={citation.mediaId}
      data-segment-id={citation.segmentIds[0]}
      data-segment-end={citation.segmentIds.length > 1 ? citation.segmentIds.at(-1) : undefined}
      data-missing={missing ? "true" : undefined}
      className={cn(
        "group -mx-1.5 flex min-h-9 w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring",
        missing ? "cursor-not-allowed opacity-60" : "hover:bg-muted",
      )}
    >
      {showNumber ? <span className="w-3 shrink-0 text-xs text-muted-foreground tabular">{n}</span> : null}
      <span className={cn("inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border bg-card px-1.5 text-xs font-medium text-muted-foreground transition-colors", !missing && "group-hover:border-primary/40 group-hover:text-primary")}>
        근거 <span className="tabular">{citationTime(citation)}</span>
      </span>
      {missing ? (
        <span className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <FileX2 className="size-3.5 shrink-0" aria-hidden /> 녹음 삭제됨
        </span>
      ) : (
        <span className="min-w-0 truncate text-muted-foreground">
          {mediaName ? <span className="text-subtle-foreground">{mediaName} · </span> : null}“{citation.citedText}”
        </span>
      )}
    </button>
  );
  return missing ? <Tooltip content={MISSING_MEDIA_REASON}>{chip}</Tooltip> : chip;
}

function AnswerView({ entry, availableMedia, mediaNames, onOpen }: { entry: QaDTO; availableMedia: ReadonlySet<string>; mediaNames: Map<string, string> | null; onOpen: (c: QaCitation) => void }) {
  const index = new Map(entry.citations.map((c, i) => [citationKey(c), i + 1]));
  const blocks = entry.answer?.blocks ?? [{ text: entry.answerText ?? "", citations: [] }];
  const missing = (c: QaCitation) => !availableMedia.has(c.mediaId);
  const many = entry.citations.length > 1;
  return (
    <div className="grid grid-cols-1 gap-2">
      <p className="whitespace-pre-wrap text-base leading-relaxed [word-break:keep-all]" data-testid="qa-answer">
        {blocks.map((b, i) => {
          // 조각 끝의 줄바꿈 앞에 근거 번호를 붙인다(번호가 다음 줄 맨 앞으로 넘어가지 않게)
          const trail = b.citations.length ? (/\s+$/.exec(b.text)?.[0] ?? "") : "";
          return (
            <React.Fragment key={i}>
              {trail ? b.text.slice(0, -trail.length) : b.text}
              {b.citations.map((c) => {
                const n = index.get(citationKey(c));
                return n ? <CitationMarker key={citationKey(c)} n={n} citation={c} missing={missing(c)} onOpen={onOpen} /> : null;
              })}
              {trail}
            </React.Fragment>
          );
        })}
      </p>
      {entry.citations.length ? (
        <ol className="grid grid-cols-1" aria-label="근거">
          {entry.citations.map((c, i) => (
            <li key={citationKey(c)}>
              <CitationChip n={i + 1} citation={c} showNumber={many} mediaName={mediaNames?.get(c.mediaId)} missing={missing(c)} onOpen={onOpen} />
            </li>
          ))}
        </ol>
      ) : (
        <p role="note" className="flex items-start gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3 py-2 text-sm text-warning" data-testid="qa-no-citations">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          근거 문장을 찾지 못했어요. 이 답은 전사문에서 직접 확인한 뒤 써야 해요.
        </p>
      )}
    </div>
  );
}

/** 질문 이후 근거 전사문 상태: 그대로 / 바뀜 / 녹음 삭제됨 */
export type QaSourceState = "current" | "changed" | "deleted";

export function QaEntryCard({
  entry,
  job,
  preset,
  sourceState,
  availableMedia,
  mediaNames,
  highlighted,
  retrying,
  onOpen,
  onRetry,
  onAskAgain,
  onDelete,
}: {
  entry: QaDTO;
  job: JobDTO | undefined;
  preset: QaPresetDTO | undefined;
  sourceState: QaSourceState;
  /** 인터뷰에 남아 있는 녹음 id — 없는 녹음의 근거는 열지 않는다 */
  availableMedia: ReadonlySet<string>;
  /** 녹음이 여럿일 때만 근거에 녹음 이름을 붙인다 */
  mediaNames: Map<string, string> | null;
  highlighted: boolean;
  retrying: boolean;
  onOpen: (c: QaCitation) => void;
  onRetry: () => void;
  onAskAgain: () => void;
  onDelete: () => void;
}) {
  const active = entry.status === "queued" || entry.status === "processing";
  const titleId = `qa-${entry.id}-q`;
  const pct = job && job.status === "processing" && job.progress ? Math.round(job.progress * 100) : null;
  return (
    <article
      id={`qa-${entry.id}`}
      aria-labelledby={titleId}
      data-testid="qa-entry"
      data-status={entry.status}
      className={cn("enter grid scroll-mt-4 grid-cols-1 gap-2.5 border-t pt-4 first:border-t-0 first:pt-0", highlighted && "rounded-sm outline-2 outline-offset-4 outline-primary/30")}
    >
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p id={titleId} className="text-base font-semibold leading-snug [word-break:keep-all]">
            {preset ? preset.label : entry.question}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            {preset ? <span>추천 질문</span> : null}
            {preset ? <span aria-hidden>·</span> : null}
            <span>{formatRelative(entry.createdAt)}</span>
            {entry.isDemo ? <DemoBadge reason="실제 AI 답이 아니에요" /> : null}
            {entry.basedOnDemo ? (
              <span data-testid="qa-demo-basis">
                <DemoBadge label="데모 받아쓰기 기준" reason="데모 받아쓰기(실제 음성 인식이 아님)를 근거로 만든 답이에요" />
              </span>
            ) : null}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="-mr-1.5 size-9 shrink-0 text-muted-foreground lg:size-8" aria-label="질문 메뉴">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {entry.status === "completed" ? (
              <>
                <DropdownMenuItem disabled={retrying} onSelect={onAskAgain}>
                  <RefreshCw /> 지금 전사문으로 다시 묻기
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            ) : null}
            <DropdownMenuItem destructive onSelect={onDelete}>
              <Trash2 /> 삭제
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      {active ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <CapsuleBars live size="sm" className="text-primary" />
          {entry.status === "queued" ? "차례를 기다리는 중이에요" : "답을 만드는 중이에요"}
          {pct ? <span className="tabular">· {pct}%</span> : null}
        </p>
      ) : null}

      {entry.status === "failed" && entry.error ? (
        <ErrorNotice
          title="답을 만들지 못했어요"
          error={entry.error}
          action={
            <Button size="xs" variant="outline" onClick={onRetry} loading={retrying}>
              {retrying ? null : <RotateCcw />} 다시 묻기
            </Button>
          }
        />
      ) : null}

      {entry.status === "completed" ? <AnswerView entry={entry} availableMedia={availableMedia} mediaNames={mediaNames} onOpen={onOpen} /> : null}
      {entry.status === "completed" && sourceState === "changed" ? (
        <p className="text-xs text-warning" data-testid="qa-source-changed">
          이 답을 받은 뒤 전사문이 바뀌었어요. 다시 물으면 바뀐 전사문으로 답해요.
        </p>
      ) : null}
      {entry.status === "completed" && sourceState === "deleted" ? (
        <p className="flex items-start gap-1.5 text-xs text-warning" data-testid="qa-source-deleted">
          <FileX2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          근거 녹음 중 삭제된 녹음이 있어요. 삭제된 녹음의 근거는 열 수 없어요.
        </p>
      ) : null}
    </article>
  );
}
