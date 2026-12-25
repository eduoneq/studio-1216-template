"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Download, FileAudio, FileQuestion, FileVideo, MoreHorizontal, Pencil, RotateCcw, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/controls";
import { ConfirmDialog, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { Input } from "@/components/ui/input";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { ErrorNotice } from "@/components/common/status";
import {
  TranscriptionAction,
  TranscriptionBody,
  TranscriptionChip,
  TranscriptionDialogHost,
  TranscriptionMenuItems,
  useTranscriptionRow,
} from "@/components/stt/transcription-controls";
import { api, errorMessage } from "@/lib/client/api";
import { invalidateProject, qk } from "@/lib/client/queries";
import { formatBytes, formatDateTime, formatDuration } from "@/lib/format";
import type { MediaDTO, ProjectDTO } from "@/lib/types";
import type { UploadOptions, UploadProgress } from "./use-uploader";

const REPROCESSABLE = new Set(["AUDIO_EXTRACT_FAILED", "FFMPEG_TIMEOUT", "FFMPEG_MISSING", "PEAKS_FAILED", "INTERNAL", "CANCELED"]);

function KindIcon({ kind }: { kind: MediaDTO["kind"] }) {
  const Icon = kind === "video" ? FileVideo : kind === "audio" ? FileAudio : FileQuestion;
  return <Icon className="mt-0.5 size-4 shrink-0 stroke-[1.75] text-muted-foreground" aria-hidden />;
}

/**
 * 녹음 한 줄 (S12-F01·F02) — 이름·길이·크기·상태 칩·주요 행동 1개·더보기 메뉴.
 * 진행 중(올리는 중·준비 중·받아쓰는 중)에는 칩 대신 줄 아래 진행 막대가 상태를 보여 주고,
 * 실패하면 사유와 할 수 있는 일이 줄 아래에 남는다.
 */
export function MediaRow({
  media,
  project,
  upload,
  onCancelUpload,
  onReupload,
  index = 0,
}: {
  media: MediaDTO;
  project: ProjectDTO;
  upload?: UploadProgress;
  onCancelUpload: (mediaId: string) => void;
  onReupload: (files: File[], opts: UploadOptions) => void;
  /** 처음 나타날 때 순서대로 올라오게 (최대 6개까지 지연) */
  index?: number;
}) {
  const qc = useQueryClient();
  const t = useTranscriptionRow(media, project);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [renaming, setRenaming] = React.useState(false);
  const [name, setName] = React.useState(media.originalName);
  const fileInput = React.useRef<HTMLInputElement>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.media(project.id) });
    invalidateProject(qc, project.id);
  };

  const remove = useMutation({
    mutationFn: () => api(`/api/media/${media.id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("녹음을 삭제했어요", { description: media.originalName });
      setConfirmDelete(false);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const retry = useMutation({
    mutationFn: () => api(`/api/media/${media.id}/retry`, { method: "POST" }),
    onSuccess: () => {
      toast.success("녹음을 다시 준비해요", { description: media.originalName });
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const rename = useMutation({
    mutationFn: (n: string) => api(`/api/media/${media.id}`, { method: "PATCH", json: { originalName: n } }),
    onSuccess: () => {
      setRenaming(false);
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const uploading = media.status === "uploading" || media.status === "pending" || upload?.state === "uploading" || upload?.state === "queued";
  const loaded = upload ? upload.loaded : media.uploadedBytes;
  const total = upload ? upload.total : media.sizeBytes;
  const uploadPct = total ? Math.round((loaded / total) * 100) : 0;
  const proc = media.processingJob;
  // 원본은 받았지만 일시적 원인으로 처리에 실패한 경우만 "다시 시도" (형식·내용 문제는 다시 올리기)
  const canReprocess = media.status === "failed" && Boolean(media.error && REPROCESSABLE.has(media.error.code));
  const failedAfterUpload = media.status === "failed" && media.uploadedBytes > 0 && media.uploadedBytes === media.sizeBytes;
  const ready = media.status === "ready";

  const meta = [
    media.durationMs ? formatDuration(media.durationMs) : null,
    formatBytes(media.sizeBytes),
    media.kind === "video" ? "영상" : media.kind === "audio" ? "음성" : null,
    media.source === "live" ? "바로 녹음" : null,
    media.source === "live" && media.markerCount ? `질문 표시 ${media.markerCount}개` : null,
  ].filter(Boolean);

  // 줄 오른쪽 주요 행동 1개
  const action = uploading && upload ? (
    <Button size="sm" variant="outline" onClick={() => onCancelUpload(media.id)}>
      <X /> 취소
    </Button>
  ) : ready ? (
    <TranscriptionAction t={t} />
  ) : null;

  return (
    <li
      className="grid gap-2.5 px-4 py-3"
      style={{ "--i": Math.min(index, 6) } as React.CSSProperties}
      data-testid="media-row"
      data-media-id={media.id}
      data-status={media.status}
      data-transcription={media.transcription.status}
    >
      <div className="flex items-start gap-3">
        <KindIcon kind={media.kind} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 max-w-full truncate text-base font-medium" title={media.originalName} data-testid="media-name">
              {media.originalName}
            </p>
            {media.status === "failed" ? (
              <Badge variant="danger">
                <AlertTriangle /> {failedAfterUpload ? "준비 실패" : "올리기 실패"}
              </Badge>
            ) : ready ? (
              <TranscriptionChip t={t} />
            ) : null}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <span className="tabular">{meta.join(" · ")}</span>
            <span className="hidden sm:inline">
              {" · "}
              <span className="tabular">{formatDateTime(media.createdAt)}</span>
            </span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {action}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="녹음 메뉴" className="text-muted-foreground">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {ready ? <TranscriptionMenuItems t={t} /> : null}
              {media.status === "failed" && canReprocess ? (
                <DropdownMenuItem onSelect={() => fileInput.current?.click()}>
                  <Upload /> 다시 올리기
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => setRenaming(true)}>
                <Pencil /> 이름 바꾸기
              </DropdownMenuItem>
              {ready ? (
                <DropdownMenuItem asChild>
                  <a href={`/api/media/${media.id}/file?download=1`}>
                    <Download /> 원본 내려받기
                  </a>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setConfirmDelete(true)}>
                <Trash2 /> 삭제
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {uploading ? (
        <div className="grid gap-1.5 sm:pl-7">
          <Progress value={uploadPct} indeterminate={!upload && media.status === "pending"} />
          <p className="tabular text-xs text-muted-foreground" role="status">
            {upload?.state === "queued"
              ? "대기 중이에요 · 앞의 녹음을 올린 뒤 시작해요"
              : `올리는 중이에요 · ${formatBytes(loaded)} / ${formatBytes(total)}${total ? ` · ${uploadPct}%` : ""}`}
          </p>
        </div>
      ) : null}

      {media.status === "processing" ? (
        <div className="grid gap-1.5 sm:pl-7">
          <p className="flex items-center gap-2 text-sm font-medium">
            <CapsuleBars live size="xs" className="text-primary" /> 녹음을 준비하는 중이에요
          </p>
          <Progress value={(proc?.progress ?? 0) * 100} indeterminate={!proc || proc.progress === 0} />
          <p className="text-xs text-muted-foreground">{proc?.stage ?? "차례를 기다리는 중이에요"}</p>
        </div>
      ) : null}

      {media.status === "failed" && media.error ? (
        <div className="sm:pl-7">
          <ErrorNotice
            title={failedAfterUpload ? "녹음을 준비하지 못했어요" : "올리지 못했어요"}
            error={media.error}
            action={
              canReprocess ? (
                <Button size="xs" variant="outline" onClick={() => retry.mutate()} loading={retry.isPending}>
                  <RotateCcw /> 다시 시도
                </Button>
              ) : (
                <Button size="xs" variant="outline" onClick={() => fileInput.current?.click()}>
                  <Upload /> 다시 올리기
                </Button>
              )
            }
          />
        </div>
      ) : null}
      {media.status === "failed" ? (
        <input
          ref={fileInput}
          type="file"
          hidden
          accept="audio/*,video/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onReupload([f], { autoTranscribe: false, replaceMediaId: media.id });
            e.target.value = "";
          }}
        />
      ) : null}

      {ready ? (
        <div className="grid gap-2 empty:hidden sm:pl-7" aria-label={`${media.originalName} 받아쓰기`} data-testid="transcription" data-state={t.state}>
          <TranscriptionBody t={t} />
        </div>
      ) : null}

      {ready ? <TranscriptionDialogHost t={t} /> : null}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="녹음을 삭제할까요?"
        description={`"${media.originalName}"과 전사문·버전 기록이 함께 삭제돼요. 되돌릴 수 없어요.`}
        confirmLabel="삭제"
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>이름 바꾸기</DialogTitle>
          </DialogHeader>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) rename.mutate(name.trim());
            }}
          >
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoFocus aria-label="녹음 이름" />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(false)}>
                취소
              </Button>
              <Button type="submit" loading={rename.isPending}>
                저장
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </li>
  );
}
