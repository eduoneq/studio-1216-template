"use client";

import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/controls";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorNotice } from "@/components/common/status";
import { api, ApiError, errorMessage } from "@/lib/client/api";
import { qk } from "@/lib/client/queries";
import { formatDateTime, formatRelative, formatTimestamp } from "@/lib/format";
import { buildVersionTimeline, REVISION_REASON_LABEL, sameContent, type VersionEntry } from "@/lib/transcripts/edit-ops";
import { cn } from "@/lib/utils";
import type { RevisionDTO, SegmentDTO, TranscriptDTO } from "@/lib/types";

function reasonLabel(e: VersionEntry): string {
  return e.reason ? REVISION_REASON_LABEL[e.reason] : "저장";
}

type DiffNote = "changed" | "gone" | null;

/**
 * 버전 기록: 버전 목록(시각·사유·문장 수) → 지금 전사문과 비교한 미리보기 → "이 버전으로 되돌리기".
 * 되돌리기는 새 버전으로 저장되고, 되돌리기 직전 내용도 기록에 남는다(다시 되돌릴 수 있음).
 */
export function HistoryDialog({
  open,
  onOpenChange,
  mediaId,
  transcript,
  unsavedCount,
  onRestored,
  onConflict,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mediaId: string;
  transcript: TranscriptDTO;
  /** 저장하지 않은 변경 건수 (되돌리면 사라진다) */
  unsavedCount: number;
  onRestored: (t: TranscriptDTO, fromVersion: number) => void;
  onConflict: () => void;
}) {
  const revisions = useQuery({
    queryKey: qk.revisions(mediaId),
    queryFn: () => api<{ revisions: RevisionDTO[] }>(`/api/media/${mediaId}/transcript/revisions`).then((r) => r.revisions),
    enabled: open,
  });
  const timeline = React.useMemo(
    () => (revisions.data ? buildVersionTimeline(revisions.data, { version: transcript.version, updatedAt: transcript.updatedAt, segmentCount: transcript.segmentCount }) : []),
    [revisions.data, transcript.version, transcript.updatedAt, transcript.segmentCount],
  );
  const [selectedVersion, setSelectedVersion] = React.useState<number | null>(null);
  const [confirmVersion, setConfirmVersion] = React.useState<number | null>(null);
  const selected = timeline.find((e) => e.version === selectedVersion) ?? timeline.find((e) => !e.isCurrent) ?? timeline[0] ?? null;

  const preview = useQuery({
    queryKey: [...qk.revisions(mediaId), selected?.revisionId ?? "none"],
    queryFn: () => api<{ segments: SegmentDTO[] }>(`/api/media/${mediaId}/transcript/revisions/${selected!.revisionId}`).then((r) => r.segments),
    enabled: open && Boolean(selected?.revisionId) && !selected?.isCurrent,
    staleTime: Infinity,
  });
  const previewSegments = selected?.isCurrent ? transcript.segments : preview.data;
  const currentById = React.useMemo(() => new Map(transcript.segments.map((s) => [s.id, s])), [transcript.segments]);
  /** 미리보기 문장마다 지금 전사문과 다른지 — 다른 문장 수는 머리에 한 번 센다 */
  const notes = React.useMemo<DiffNote[]>(() => {
    if (!previewSegments || selected?.isCurrent) return previewSegments?.map(() => null) ?? [];
    return previewSegments.map((s) => {
      const cur = currentById.get(s.id);
      if (!cur) return "gone";
      return sameContent(s, cur) ? null : "changed";
    });
  }, [previewSegments, selected?.isCurrent, currentById]);
  const diffCount = notes.filter(Boolean).length;

  const restore = useMutation({
    mutationFn: (entry: VersionEntry) =>
      api<{ transcript: TranscriptDTO }>(`/api/media/${mediaId}/transcript/revisions/${entry.revisionId}/restore`, { method: "POST", json: { baseVersion: transcript.version } }).then((r) => r.transcript),
    onSuccess: (t, entry) => {
      setConfirmVersion(null);
      onRestored(t, entry.version);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "VERSION_CONFLICT") {
        toast.error("다른 곳에서 먼저 저장해서 되돌리지 못했어요", { description: "최신 내용을 불러온 뒤 다시 해 주세요." });
        onConflict();
      } else toast.error(errorMessage(err));
    },
  });

  const requestRestore = (entry: VersionEntry) => {
    if (unsavedCount > 0 && confirmVersion !== entry.version) {
      setConfirmVersion(entry.version);
      return;
    }
    restore.mutate(entry);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl gap-0 p-0" data-testid="history-dialog">
        <DialogHeader className="px-5 pb-4 pt-5">
          <DialogTitle>버전 기록</DialogTitle>
          <DialogDescription>저장할 때마다 버전이 하나씩 남아요. 지난 버전을 지금 전사문과 비교해 보고 그 내용으로 되돌릴 수 있어요.</DialogDescription>
        </DialogHeader>
        {revisions.error ? (
          <div className="px-5 pb-5">
            <ErrorNotice title="버전 기록을 불러오지 못했어요" error={{ code: "REVISIONS_LOAD_FAILED", message: errorMessage(revisions.error) }} />
          </div>
        ) : (
          <div className="grid min-h-0 border-t md:grid-cols-[16rem_minmax(0,1fr)]">
            <nav aria-label="버전 목록" className="max-h-[30vh] overflow-y-auto border-b p-2 md:max-h-[62vh] md:border-b-0 md:border-r">
              {revisions.isLoading ? (
                <div className="grid gap-1 p-1">
                  <Skeleton className="h-14" />
                  <Skeleton className="h-14" />
                  <Skeleton className="h-14" />
                </div>
              ) : (
                <ul className="enter-stagger grid gap-0.5">
                  {timeline.map((e, i) => {
                    const on = selected?.version === e.version;
                    return (
                      <li key={e.version} style={{ "--i": i } as React.CSSProperties}>
                        <button
                          type="button"
                          aria-pressed={on}
                          data-testid="revision-item"
                          data-version={e.version}
                          onClick={() => {
                            setSelectedVersion(e.version);
                            setConfirmVersion(null);
                          }}
                          className={cn("grid min-h-11 w-full gap-0.5 rounded-lg px-3 py-2 text-left transition-colors", on ? "bg-secondary text-secondary-foreground" : "hover:bg-muted")}
                        >
                          <span className="flex items-center gap-2 text-sm font-medium">
                            <span className="tabular">v{e.version}</span>
                            <span className={cn("font-normal", on ? "text-secondary-foreground" : "text-muted-foreground")}>{reasonLabel(e)}</span>
                            {e.isCurrent ? (
                              <Badge variant="outline" className="ml-auto">
                                지금
                              </Badge>
                            ) : null}
                          </span>
                          <span className={cn("text-xs tabular", on ? "text-secondary-foreground/80" : "text-muted-foreground")} title={e.createdAt ? formatRelative(e.createdAt) : undefined}>
                            {e.createdAt ? formatDateTime(e.createdAt) : "시각 모름"} · 문장 {e.segmentCount}개
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </nav>
            <section aria-label="버전 미리보기" className="grid min-h-0 content-start gap-3 p-4">
              {selected ? (
                <>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <div className="grid min-w-0 gap-0.5">
                      <p className="text-base font-semibold">
                        <span className="tabular">v{selected.version}</span> · {reasonLabel(selected)}
                      </p>
                      <p className="text-xs text-muted-foreground tabular" data-testid="revision-diff-count">
                        {selected.isCurrent
                          ? "지금 고치고 있는 버전이에요"
                          : !previewSegments
                            ? (selected.createdAt ? formatDateTime(selected.createdAt) : "")
                            : diffCount
                              ? `지금과 다른 문장 ${diffCount}개`
                              : "지금 전사문과 내용이 같아요"}
                      </p>
                    </div>
                    {selected.isCurrent ? null : (
                      <Button size="sm" className="ml-auto" onClick={() => requestRestore(selected)} loading={restore.isPending && confirmVersion === null} disabled={!selected.revisionId || restore.isPending}>
                        <RotateCcw /> 이 버전으로 되돌리기
                      </Button>
                    )}
                  </div>
                  {confirmVersion === selected.version && unsavedCount > 0 ? (
                    <div role="alert" className="enter flex flex-wrap items-center gap-2 rounded-lg border border-warning/35 bg-warning-soft px-3 py-2 text-sm">
                      <span className="flex-1 text-foreground">
                        아직 저장하지 않은 고친 내용 <span className="tabular">{unsavedCount}</span>곳이 사라져요. 그래도 되돌릴까요?
                      </span>
                      <div className="flex gap-1.5">
                        <Button size="xs" variant="ghost" onClick={() => setConfirmVersion(null)} disabled={restore.isPending}>
                          취소
                        </Button>
                        <Button size="xs" variant="destructive-outline" onClick={() => restore.mutate(selected)} loading={restore.isPending}>
                          버리고 되돌리기
                        </Button>
                      </div>
                    </div>
                  ) : null}
                  <div className="max-h-[46vh] overflow-y-auto rounded-lg border" data-testid="revision-preview">
                    {!previewSegments ? (
                      preview.error ? (
                        <div className="p-3">
                          <ErrorNotice title="이 버전을 불러오지 못했어요" error={{ code: "REVISION_LOAD_FAILED", message: errorMessage(preview.error) }} />
                        </div>
                      ) : (
                        <div className="grid gap-2 p-3">
                          <Skeleton className="h-10" />
                          <Skeleton className="h-10" />
                          <Skeleton className="h-10" />
                        </div>
                      )
                    ) : (
                      <ol className="divide-y">
                        {previewSegments.map((s, i) => {
                          const note = notes[i] ?? null;
                          const cur = note === "changed" ? currentById.get(s.id) : undefined;
                          return (
                            <li key={`${s.id}-${i}`} className={cn("grid gap-1 px-3 py-2.5", note && "bg-muted/50")} data-diff={note ?? undefined}>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                <span className="tabular">{formatTimestamp(s.startMs)}</span>
                                {s.speaker ? <span className="font-medium text-foreground/80">{s.speaker}</span> : null}
                                {note === "changed" ? <Badge variant="warning">지금과 다름</Badge> : note === "gone" ? <Badge variant="neutral">지금은 없는 문장</Badge> : null}
                              </div>
                              <p className="text-base leading-relaxed">{s.text}</p>
                              {cur ? (
                                <p className="text-sm text-muted-foreground">
                                  <span className="mr-1.5 text-xs font-medium">지금</span>
                                  {cur.speaker && cur.speaker !== s.speaker ? <span className="mr-1">{cur.speaker} ·</span> : null}
                                  {cur.text}
                                </p>
                              ) : null}
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">아직 남은 버전이 없어요</p>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
