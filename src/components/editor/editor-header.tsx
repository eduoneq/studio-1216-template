"use client";

import * as React from "react";
import { FileAudio, FileVideo, History, Keyboard, ListCollapse, ListTree, Users } from "lucide-react";
import { Tooltip } from "@/components/ui/menu";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/controls";
import { DemoBadge } from "@/components/common/status";
import { useSystemStatus } from "@/lib/client/queries";
import { transcriptSourceLabel } from "@/lib/exports/labels";
import { formatDuration, formatRelative } from "@/lib/format";
import type { MediaDTO, TranscriptDTO } from "@/lib/types";

/**
 * 전사본 출처 표시 — 파일·전사 탭·내보낸 문서와 같은 이름: "Mock Whisper · whisper-1 · 한국어"
 * (서버 STT 는 설정된 표시 이름 STT_LABEL, 언어는 코드 대신 이름)
 */
function useTranscriptSourceLabel(t: Pick<TranscriptDTO, "provider" | "model" | "language" | "isDemo">): string {
  const { data } = useSystemStatus();
  const serverLabel = data?.stt.providers.find((p) => p.id === "openai")?.label;
  return transcriptSourceLabel(t, serverLabel);
}

function mediaDescription(m: MediaDTO): string {
  const t = m.transcription.transcript;
  if (t) return `v${t.version} · 문장 ${t.segmentCount}개${m.durationMs ? ` · ${formatDuration(m.durationMs)}` : ""}${t.isDemo ? " · 데모" : ""}`;
  switch (m.transcription.status) {
    case "queued":
      return "받아쓰기 대기 중";
    case "processing":
      return "받아쓰는 중";
    case "failed":
      return "받아쓰기 실패";
    case "canceled":
      return "받아쓰기 취소됨";
    default:
      return m.status === "ready" ? "받아쓰기 전" : "준비 중";
  }
}

/** 고칠 녹음 고르기 — 전사문이 있는 녹음만 고를 수 있다 */
export function MediaPicker({ media, options, onSelect }: { media: MediaDTO; options: MediaDTO[]; onSelect: (mediaId: string) => void }) {
  const Icon = media.kind === "video" ? FileVideo : FileAudio;
  if (options.length <= 1) {
    return (
      <h2 className="flex min-w-0 items-center gap-2 text-base font-semibold" data-testid="editor-media-name">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate" title={media.originalName}>
          {media.originalName}
        </span>
      </h2>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <Select
        value={media.id}
        onValueChange={onSelect}
        aria-label="고칠 녹음"
        className="h-8 w-auto min-w-0 max-w-full text-base font-semibold sm:max-w-[26rem]"
        options={options.map((m) => ({ value: m.id, label: m.originalName, description: mediaDescription(m), disabled: !m.transcription.transcript && m.id !== media.id }))}
      />
    </div>
  );
}

export function EditorHeader({
  media,
  options,
  transcript,
  version,
  editedCount,
  segmentCount,
  expandAll,
  onExpandAllChange,
  onSelectMedia,
  onOpenHistory,
  onOpenSpeakers,
  onOpenShortcuts,
}: {
  media: MediaDTO;
  options: MediaDTO[];
  transcript: TranscriptDTO;
  /** 편집 기준 버전 */
  version: number;
  editedCount: number;
  segmentCount: number;
  /** 모든 문장의 시간·화자 칸 펼치기 */
  expandAll: boolean;
  onExpandAllChange: (open: boolean) => void;
  onSelectMedia: (mediaId: string) => void;
  onOpenHistory: () => void;
  onOpenSpeakers: () => void;
  onOpenShortcuts: () => void;
}) {
  const source = useTranscriptSourceLabel(transcript);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2" data-testid="editor-header">
      <div className="grid min-w-0 gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <MediaPicker media={media} options={options} onSelect={onSelectMedia} />
          <Badge variant="outline" className="tabular" data-testid="editor-version" title="저장할 때마다 버전이 올라가요">
            v{version}
          </Badge>
          {transcript.isDemo ? <DemoBadge reason="데모 결과예요. 실제 받아쓰기가 아니에요." /> : null}
        </div>
        <p className="text-sm text-muted-foreground" data-testid="editor-meta">
          {source} · 문장 <span className="tabular">{segmentCount}</span>개 · 고친 문장 <span className="tabular">{editedCount}</span>개 · {formatRelative(transcript.updatedAt)} 저장
        </p>
      </div>
      <div className="flex items-center gap-0.5">
        <Tooltip content={expandAll ? "평소처럼 화자와 글만 보기" : "모든 문장의 시간·화자 칸 펼치기"}>
          <Button variant={expandAll ? "secondary" : "ghost"} size="sm" aria-label="시간 편집" aria-pressed={expandAll} onClick={() => onExpandAllChange(!expandAll)} data-testid="expand-all">
            {expandAll ? <ListCollapse /> : <ListTree />} <span className="hidden md:inline">시간 편집</span>
          </Button>
        </Tooltip>
        <Button variant="ghost" size="sm" aria-label="버전 기록" onClick={onOpenHistory}>
          <History /> <span className="hidden md:inline">버전 기록</span>
        </Button>
        <Button variant="ghost" size="sm" aria-label="화자 이름" onClick={onOpenSpeakers}>
          <Users /> <span className="hidden md:inline">화자 이름</span>
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onOpenShortcuts} aria-label="키보드 단축키" title="키보드 단축키 (?)">
          <Keyboard />
        </Button>
      </div>
    </div>
  );
}
