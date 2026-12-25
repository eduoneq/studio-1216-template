"use client";

import * as React from "react";
import { Download, FileType } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { ApiError, errorMessage } from "@/lib/client/api";
import { EXPORT_FORMAT_INFO, isPlayableFormat } from "@/lib/exports/catalog";
import { STT_QUALITY_LABEL, formatClock, formatSpan } from "@/lib/media/silence/options";
import { formatBytes, formatDateTime } from "@/lib/format";
import type { ExportDTO } from "@/lib/types";
import { MarkdownView } from "./markdown-view";
import { useExportPreview } from "./use-exports";

/** 내보낸 파일 다시 열기 — Markdown 은 안전하게 렌더링, 텍스트 계열은 고정폭 원문, DOCX 는 내려받기 안내 */
export function DocumentViewer({ doc, onOpenChange }: { doc: ExportDTO | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={Boolean(doc)} onOpenChange={onOpenChange}>
      {doc ? (
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-4xl flex-col gap-0 overflow-hidden p-0" data-testid="document-viewer">
          <DialogHeader className="border-b px-5 py-4 pr-12">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-lg">
              <span className="min-w-0 break-all">{doc.title}</span>
              <Badge variant="outline">{EXPORT_FORMAT_INFO[doc.format].label}</Badge>
              {doc.options.demo === true ? <DemoBadge /> : null}
            </DialogTitle>
            <DialogDescription className="break-all text-sm">
              {doc.fileName} · <span className="tabular">{formatBytes(doc.sizeBytes)} · {formatDateTime(doc.createdAt)}</span>
            </DialogDescription>
          </DialogHeader>
          <ViewerBody doc={doc} />
          <div className="flex flex-col-reverse gap-2 border-t px-5 py-3 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              닫기
            </Button>
            <Button asChild>
              <a href={doc.downloadUrl} download={doc.fileName}>
                <Download aria-hidden /> 내려받기
              </a>
            </Button>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function ViewerBody({ doc }: { doc: ExportDTO }) {
  const preview = useExportPreview(doc);

  // 무음 뺀 음성·영상(M4A·MP4)은 앱 안에서 바로 재생한다 (내려받기 주소가 Range 를 지원)
  if (isPlayableFormat(doc.format)) {
    const summary = cutSummary(doc);
    return (
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto overscroll-contain px-5 py-4" data-testid="viewer-media">
        {doc.format === "mp4" ? (
          <video controls playsInline preload="metadata" src={doc.downloadUrl} className="max-h-[60dvh] w-full rounded-lg bg-navy-950" data-testid="viewer-video" />
        ) : (
          <audio controls preload="metadata" src={doc.downloadUrl} className="w-full" data-testid="viewer-audio" />
        )}
        {summary ? <p className="text-sm text-muted-foreground">{summary}</p> : null}
      </div>
    );
  }

  if (!doc.previewable) {
    return (
      <div className="grid flex-1 place-items-center gap-3 px-6 py-12 text-center" data-testid="viewer-docx-note">
        <span className="flex size-12 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <FileType className="size-6 stroke-[1.75]" aria-hidden />
        </span>
        <div className="grid gap-1">
          <p className="text-md font-semibold">DOCX 문서는 워드·한글에서 열어 주세요</p>
          <p className="mx-auto max-w-md text-sm text-muted-foreground">
            서식이 있는 문서라 앱 안에서는 미리 볼 수 없어요. 아래 ‘내려받기’로 받으면 Microsoft Word, 한컴오피스 한글, Google 문서에서 바로 열 수 있어요.
          </p>
        </div>
      </div>
    );
  }

  if (preview.isLoading) {
    return (
      <div className="grid gap-2 p-5" aria-busy="true" aria-label="파일을 불러오는 중">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    );
  }

  if (preview.error || !preview.data) {
    const e = preview.error;
    return (
      <div className="p-5">
        <ErrorNotice
          title="파일을 열지 못했어요"
          error={e instanceof ApiError ? { code: e.code, message: e.message, detail: e.detail } : { code: "PREVIEW_FAILED", message: errorMessage(e) }}
          action={
            <Button size="xs" variant="outline" onClick={() => void preview.refetch()}>
              다시 시도
            </Button>
          }
        />
      </div>
    );
  }

  const { content, truncated } = preview.data;
  const raw = (
    <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed" data-testid="viewer-content">
      {content}
    </pre>
  );
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 scrollbar-thin">
      {doc.scope === "cut" && cutSummary(doc) ? <p className="mb-3 text-sm text-muted-foreground">{cutSummary(doc)}</p> : null}
      {truncated ? <p className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">파일이 커서 앞부분(2MB)만 보여 줘요. 전체 내용은 내려받아 확인해 주세요.</p> : null}
      {doc.format === "md" ? (
        <Tabs defaultValue="rendered" className="grid gap-3">
          <TabsList className="w-fit">
            <TabsTrigger value="rendered">미리보기</TabsTrigger>
            <TabsTrigger value="source">원문</TabsTrigger>
          </TabsList>
          <TabsContent value="rendered" data-testid="viewer-markdown">
            <MarkdownView content={content} />
          </TabsContent>
          <TabsContent value="source">{raw}</TabsContent>
        </Tabs>
      ) : (
        raw
      )}
    </div>
  );
}

/** 촬영본 편집 결과 한 줄 — 'm4a·mp4·컷 목록·컷 리스트' 공통 (options 에 남긴 값) */
function cutSummary(doc: ExportDTO): string | null {
  if (doc.scope !== "cut") return null;
  const o = doc.options as { cutCount?: unknown; removedMs?: unknown; keptMs?: unknown; quality?: unknown; mode?: unknown; variant?: unknown; startMs?: unknown; endMs?: unknown };
  if (o.variant === "clip" && typeof o.startMs === "number" && typeof o.endMs === "number") {
    return [`숏폼 후보 구간 ${formatClock(o.startMs)} ~ ${formatClock(o.endMs)}`, `길이 ${formatClock(o.endMs - o.startMs)}`, o.quality === "transcription" ? STT_QUALITY_LABEL : null].filter(Boolean).join(" · ");
  }
  if (typeof o.cutCount !== "number" || typeof o.removedMs !== "number" || typeof o.keptMs !== "number") return null;
  const noun = o.mode === "lines" ? "삭제 줄" : o.mode === "both" ? "무음·삭제 줄" : "무음";
  const parts = [`${noun} ${o.cutCount}곳 · ${formatSpan(o.removedMs)} 뺐어요`, `길이 ${formatClock(o.keptMs)}`];
  if (o.quality === "transcription") parts.push(STT_QUALITY_LABEL);
  return parts.join(" · ");
}
