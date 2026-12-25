"use client";

import * as React from "react";
import { ArrowRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress, Skeleton } from "@/components/ui/controls";
import { CapsuleBars } from "@/components/common/capsule-bars";
import { ErrorNotice } from "@/components/common/status";
import { errorMessage } from "@/lib/client/api";
import { useTranscript } from "@/lib/client/queries";
import type { MediaDTO, ProjectDTO } from "@/lib/types";
import { MediaPicker } from "./editor-header";
import { EditorWorkbench, type EditorNav } from "./editor-workbench";

export function EditorSkeleton() {
  return (
    <div className="grid gap-3" aria-busy="true" aria-label="전사문 불러오는 중">
      <Skeleton className="h-12 rounded-xl" />
      <Skeleton className="h-32 rounded-xl" />
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-20 rounded-lg" />
      ))}
    </div>
  );
}

/** 아직 전사문이 없는 녹음: 받아쓰는 중이면 진행률, 실패면 원인 한 줄, 아니면 녹음 탭으로 */
function NoTranscript({ media, mediaOptions, onSelectMedia, onGoFiles }: { media: MediaDTO; mediaOptions: MediaDTO[]; onSelectMedia: (id: string) => void; onGoFiles: () => void }) {
  const st = media.transcription;
  const job = st.job;
  const queued = st.status === "queued";
  const busy = queued || st.status === "processing";
  const percent = busy && job ? Math.round(Math.max(0, Math.min(1, job.progress)) * 100) : 0;
  const inBrowser = job?.provider === "browser";
  const goFiles = (
    <Button variant="outline" size="sm" onClick={onGoFiles}>
      녹음 탭으로 가기 <ArrowRight />
    </Button>
  );
  return (
    <section className="enter grid gap-4 rounded-xl border bg-card p-5" data-testid="editor-no-transcript" data-status={st.status} aria-label="전사문 준비 상태">
      <MediaPicker media={media} options={mediaOptions} onSelect={onSelectMedia} />
      {busy ? (
        <div className="grid gap-2.5" role="status" data-testid="editor-transcribing">
          <p className="flex items-center gap-2 text-base font-medium">
            <CapsuleBars live size="sm" className="text-primary" />
            <span className="tabular">{queued ? "받아쓰기 차례를 기다리고 있어요" : `받아쓰는 중이에요${percent > 0 ? ` · ${percent}%` : ""}`}</span>
          </p>
          <Progress value={percent} indeterminate={queued || percent === 0} />
          <p className="text-sm text-muted-foreground">
            {inBrowser ? "다른 화면으로 가도 계속돼요. 이 브라우저 탭은 닫지 말아 주세요." : "다른 화면으로 가도 계속돼요. 끝나면 여기서 바로 문장을 고칠 수 있어요."}
          </p>
        </div>
      ) : st.status === "failed" ? (
        <ErrorNotice
          title="받아쓰지 못했어요"
          error={job?.error ?? { code: "TRANSCRIBE_FAILED", message: "녹음 탭에서 다시 시도할 수 있어요." }}
          action={
            <Button variant="outline" size="xs" onClick={onGoFiles}>
              녹음 탭으로 가기
            </Button>
          }
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-base text-muted-foreground">{st.status === "canceled" ? "받아쓰기를 취소한 녹음이에요. 녹음 탭에서 다시 시작할 수 있어요." : "이 녹음은 아직 받아쓰지 않았어요. 녹음 탭에서 받아쓰기를 시작해 주세요."}</p>
          {goFiles}
        </div>
      )}
    </section>
  );
}

/** 녹음 하나의 전사문을 불러와 편집기를 연다 */
export function EditorSession({
  project,
  media,
  mediaOptions,
  nav,
  onSelectMedia,
}: {
  project: ProjectDTO;
  media: MediaDTO;
  mediaOptions: MediaDTO[];
  nav: EditorNav;
  onSelectMedia: (mediaId: string) => void;
}) {
  const q = useTranscript(media.id);
  // 전사(재전사)가 끝나 파일 목록의 전사 버전이 바뀌면 전사본을 다시 읽는다
  const summaryVersion = media.transcription.transcript?.version ?? null;
  const refetchIfStale = React.useEffectEvent(() => {
    if (summaryVersion !== null && summaryVersion !== q.data?.version && !q.isFetching) void q.refetch();
  });
  React.useEffect(() => {
    refetchIfStale();
  }, [summaryVersion]);

  if (q.isLoading) return <EditorSkeleton />;
  if (q.error) {
    return (
      <ErrorNotice
        title="전사문을 불러오지 못했어요"
        error={{ code: "TRANSCRIPT_LOAD_FAILED", message: errorMessage(q.error) }}
        action={
          <Button size="xs" variant="outline" onClick={() => void q.refetch()}>
            <RefreshCw /> 다시 시도
          </Button>
        }
      />
    );
  }
  if (!q.data) {
    return <NoTranscript media={media} mediaOptions={mediaOptions} onSelectMedia={onSelectMedia} onGoFiles={() => nav.goTo({ tab: "files" })} />;
  }
  return <EditorWorkbench key={q.data.id} project={project} media={media} mediaOptions={mediaOptions} transcript={q.data} nav={nav} onSelectMedia={onSelectMedia} />;
}
