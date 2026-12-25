"use client";

/**
 * S12-F03 전사 수정·저장·시간 정보 — 인터뷰 작업공간 "전사문" 탭 본문.
 *
 * 녹음 선택(?media=) → 파형 플레이어 + 문장별 시간·화자·내용 편집 → 저장(버전 증가·충돌 감지) → 버전 기록·되돌리기.
 * 딥링크 ?tab=editor&media=<id>&seg=<segmentId>[&segEnd=<segmentId>]&t=<ms> 로 들어오면 해당 문장(범위)을 강조하고 그 위치로 이동한다.
 * 딥링크의 녹음이 삭제되었으면 다른 녹음의 같은 시각 문장을 근거처럼 강조하지 않고, "근거가 된 녹음이 삭제됐어요"를 알린다.
 * 전사문이 있는 녹음이 없으면 받아쓰는 중(또는 실패한) 녹음의 상태를 보여 주고, 그것도 없으면 빈 상태 + 녹음 탭으로.
 */
import * as React from "react";
import { ArrowRight, FileX2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/common/empty-state";
import { ErrorNotice } from "@/components/common/status";
import { EMPTY_ART } from "@/lib/brand";
import { errorMessage } from "@/lib/client/api";
import { useMediaList } from "@/lib/client/queries";
import { useWorkspaceNav } from "@/lib/client/workspace-nav";
import type { ProjectDTO } from "@/lib/types";
import { EditorSession, EditorSkeleton } from "./editor-session";

export function TranscriptEditorPanel({ project }: { project: ProjectDTO }) {
  const nav = useWorkspaceNav();
  const { data: media, isLoading, error } = useMediaList(project.id);

  if (isLoading) return <EditorSkeleton />;
  if (error) return <ErrorNotice title="녹음 목록을 불러오지 못했어요" error={{ code: "MEDIA_LOAD_FAILED", message: errorMessage(error) }} />;

  const all = media ?? [];
  const transcribed = all.filter((m) => m.transcription.transcript);
  const requested = nav.media ? all.find((m) => m.id === nav.media) : undefined;
  /** 딥링크가 가리킨 녹음이 이 인터뷰에 없다(삭제됨) — 문장·시각 딥링크는 다른 녹음에 적용하지 않는다 */
  const missingMedia = Boolean(nav.media && !requested);
  // 전사문이 아직 없으면 받아쓰는 중인 녹음(없으면 실패한 녹음)의 상태를 보여 준다
  const pending = all.find((m) => m.transcription.status === "processing" || m.transcription.status === "queued") ?? all.find((m) => m.transcription.status === "failed");
  const selected = requested ?? transcribed[0] ?? pending ?? null;
  const dismissMissing = () => nav.goTo({ media: null, seg: null, segEnd: null, t: null }, { replace: true });

  const missingNotice = missingMedia ? (
    <div role="alert" className="enter flex items-start gap-2.5 rounded-lg border border-warning/35 bg-warning-soft px-3.5 py-2.5 text-sm" data-testid="deeplink-media-missing">
      <FileX2 className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <div className="grid flex-1 gap-0.5">
        <p className="font-medium text-foreground">근거가 된 녹음이 삭제됐어요</p>
        <p className="text-muted-foreground">
          이 근거의 녹음을 인터뷰에서 찾을 수 없어서 원래 문장을 보여 드리지 못해요.{selected ? " 아래는 다른 녹음의 전사문이에요." : ""}
        </p>
      </div>
      <Button variant="ghost" size="icon-xs" aria-label="알림 닫기" onClick={dismissMissing}>
        <X />
      </Button>
    </div>
  ) : null;

  if (!selected) {
    return (
      <div className="grid gap-3">
        {missingNotice}
        <EmptyState
          image={EMPTY_ART.transcript}
          title="아직 전사문이 없어요"
          description={
            all.length
              ? `녹음 ${all.length}개 중 받아쓰기가 끝난 녹음이 아직 없어요. 받아쓰기를 하면 여기서 문장을 듣고 고칠 수 있어요.`
              : "녹음을 올리고 받아쓰기를 하면 여기서 문장을 듣고 고칠 수 있어요."
          }
          action={
            <Button onClick={() => nav.goTo({ tab: "files" })}>
              녹음 탭으로 가기 <ArrowRight />
            </Button>
          }
        />
      </div>
    );
  }

  // 안내를 닫아도 편집기가 다시 마운트되지 않도록 같은 틀 안에 둔다
  return (
    <div className="grid gap-3">
      {missingNotice}
      <EditorSession
        key={selected.id}
        project={project}
        media={selected}
        mediaOptions={all}
        // 삭제된 녹음의 문장 id·시각은 다른 녹음에 적용하지 않는다
        nav={missingMedia ? { seg: null, segEnd: null, t: null, goTo: nav.goTo } : { seg: nav.seg, segEnd: nav.segEnd, t: nav.t, goTo: nav.goTo }}
        onSelectMedia={(id) => nav.goTo({ tab: "editor", media: id, seg: null, segEnd: null, t: null })}
      />
    </div>
  );
}
