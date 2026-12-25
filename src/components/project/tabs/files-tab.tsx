"use client";

import * as React from "react";
import { Skeleton } from "@/components/ui/controls";
import { SectionTitle } from "@/components/common/page-header";
import { ErrorNotice } from "@/components/common/status";
import { UploadDropzone } from "@/components/media/upload-dropzone";
import { MediaRow } from "@/components/media/media-list";
import { useUploader } from "@/components/media/use-uploader";
import { useUploadPrefs } from "@/components/media/use-upload-prefs";
import { LiveRecorder } from "@/components/live/live-recorder";
import { LiveRecovery } from "@/components/live/live-recovery";
import { openLive, useLiveSession } from "@/components/live/live-session";
import { useLiveUploads } from "@/components/live/use-live-uploads";
import { TranscribeAllButton } from "@/components/stt/transcription-controls";
import { clearBrowserAuto } from "@/components/stt/browser-auto";
import { useMediaList } from "@/lib/client/queries";
import { errorMessage } from "@/lib/client/api";
import type { ProjectDTO } from "@/lib/types";
import { InterviewTab } from "./interview-tab";

/** S12-F01 녹음 올리기 + S12-F02 받아쓰기 상태 — 녹음 목록 아래에 화상 답변 */
export function FilesTab({ project, focusVideoAnswers = false }: { project: ProjectDTO; focusVideoAnswers?: boolean }) {
  const { data: media, isLoading, error } = useMediaList(project.id);
  const uploader = useUploader(project.id);
  const prefs = useUploadPrefs();
  const live = useLiveSession();
  const liveUploads = useLiveUploads(project.id, uploader.upload, prefs);
  // 바로 녹음은 한 번에 하나 — 다른 인터뷰에서 녹음 중이면 여기서는 시작하지 않는다
  const liveHere = live.projectId === project.id && live.phase !== "idle";
  const liveElsewhere = Boolean(live.projectId) && live.projectId !== project.id && live.phase !== "idle";
  const failed = media?.filter((m) => m.status === "failed" || m.transcription.status === "failed").length ?? 0;
  const transcribed = media?.filter((m) => m.transcription.transcript).length ?? 0;
  const empty = !isLoading && !error && (media?.length ?? 0) === 0;
  const videoAnswers = React.useRef<HTMLElement>(null);

  // 예전 ?tab=interview 주소: 화상 답변 자리로 스크롤
  React.useEffect(() => {
    if (focusVideoAnswers) videoAnswers.current?.scrollIntoView({ block: "start" });
  }, [focusVideoAnswers]);

  return (
    <div className="grid gap-8">
      <section className="grid gap-4" aria-label="녹음">
        {isLoading ? (
          <Skeleton className="h-18 rounded-xl" />
        ) : liveHere ? (
          <LiveRecorder projectId={project.id} prefs={prefs} />
        ) : (
          <UploadDropzone
            onFiles={uploader.upload}
            prefs={prefs}
            empty={empty}
            onAutoTranscribeChange={(on) => (on ? undefined : clearBrowserAuto(project.id))}
            onLiveRecord={liveElsewhere ? undefined : () => void openLive(project.id, prefs.language)}
          />
        )}
        {liveElsewhere ? <p className="text-sm text-muted-foreground">다른 인터뷰에서 바로 녹음 중이에요. 그 녹음을 마치면 여기서도 바로 녹음할 수 있어요.</p> : null}
        <LiveRecovery
          items={liveUploads.recoverable}
          busy={liveUploads.busy}
          onUpload={(r) => void liveUploads.reupload(r)}
          onDownload={(r) => void liveUploads.download(r)}
          onDiscard={(r) => void liveUploads.discard(r)}
        />
        {error ? <ErrorNotice error={{ code: "LOAD_FAILED", message: errorMessage(error) }} /> : null}
        {isLoading ? (
          <div className="grid gap-px overflow-hidden rounded-xl border">
            <Skeleton className="h-16 rounded-none" />
            <Skeleton className="h-16 rounded-none" />
          </div>
        ) : media && media.length ? (
          <div className="grid gap-3">
            <SectionTitle
              title={
                <span className="flex flex-wrap items-baseline gap-x-2">
                  녹음
                  <span className="tabular text-sm font-normal text-muted-foreground">
                    {media.length}개 · 받아쓰기 완료 {transcribed}
                    {failed ? <span className="text-destructive"> · 실패 {failed}</span> : null}
                  </span>
                </span>
              }
              actions={<TranscribeAllButton project={project} media={media} />}
            />
            <ul className="enter-stagger divide-y rounded-xl border bg-card" data-testid="media-list">
              {media.map((m, i) => (
                <MediaRow
                  key={m.id}
                  index={i}
                  media={m}
                  project={project}
                  upload={uploader.progress[m.id]}
                  onCancelUpload={uploader.cancel}
                  onReupload={uploader.upload}
                />
              ))}
            </ul>
          </div>
        ) : null}
      </section>
      <section ref={videoAnswers} className="grid scroll-mt-24 gap-3 border-t pt-6" aria-label="화상 답변" id="video-answers" data-focus={focusVideoAnswers ? "true" : undefined}>
        <InterviewTab projectId={project.id} />
      </section>
    </div>
  );
}
