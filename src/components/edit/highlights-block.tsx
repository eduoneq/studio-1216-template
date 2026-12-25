"use client";

/**
 * 숏폼 후보 AI 초안 — 제목 · 구간(시작 ~ 끝, 자막 줄 경계) · 이유 한 줄.
 * 누르면 그 구간만 들어 보고, '숏폼 후보를 확인했습니다'를 체크하면 구간마다 음성·영상을 따로 만든다(무음 빼기와 같은 작업).
 */
import * as React from "react";
import { FileMusic, Film, ImageIcon, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DemoBadge, ErrorNotice } from "@/components/common/status";
import { usePrefersReducedMotion } from "@/lib/client/hooks";
import { formatDateTime } from "@/lib/format";
import { clockTime } from "@/lib/exports/time";
import { lineCutRanges, subtractRanges, totalMs, unionRanges, type EditResponse } from "@/lib/media/edit/model";
import { cutOutputBlockReason, type CutLimits } from "@/lib/media/silence/options";
import type { JobDTO, MediaDTO } from "@/lib/types";
import { cn } from "@/lib/utils";
import { isJobActive } from "@/components/silence/use-silence";
import { ApprovalCheck, EditAiJobLine, toErrorInfo } from "./edit-list";
import { useCreateClip } from "./use-edit";
import { useRangePlayer } from "./use-range-player";

/** 같은 화면(내보내기 탭) 아래 비주얼 섹션으로 — 없으면 주소(?tab=archive#visuals)로 */
export function VisualsLink({ testId }: { testId: string }) {
  const reduced = usePrefersReducedMotion();
  return (
    <Button className="max-sm:h-11" asChild variant="ghost" size="xs">
      <a
        href="?tab=archive#visuals"
        data-testid={testId}
        onClick={(e) => {
          const el = document.getElementById("visuals") ?? document.querySelector<HTMLElement>('[data-testid="visuals-panel"]');
          if (!el) return;
          e.preventDefault();
          el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
        }}
      >
        <ImageIcon aria-hidden /> 비주얼 만들기
      </a>
    </Button>
  );
}

export function HighlightsBlock({
  projectId,
  media,
  data,
  limits,
  cutJob,
}: {
  projectId: string;
  media: MediaDTO;
  data: EditResponse;
  limits: CutLimits | null;
  cutJob: JobDTO | null;
}) {
  const edit = data.edit;
  const highlights = edit.highlights;
  const meta = edit.highlightsMeta;
  const player = useRangePlayer(`/api/media/${media.id}/audio`);
  const clip = useCreateClip(projectId, media.id);
  const approved = Boolean(edit.approvals.highlights);
  const busy = isJobActive(cutJob);
  const longForm = highlights.some((h) => h.endMs >= 3_600_000);
  const target = { kind: media.kind, sizeBytes: media.sizeBytes, width: media.width, height: media.height, transcript: null };
  // 후보 안의 삭제 표시 줄은 숏폼 파일에서도 빠진다(서버와 같은 계산)
  const cutRanges = React.useMemo(() => unionRanges(lineCutRanges(edit.lines, media.durationMs)), [edit.lines, media.durationMs]);

  return (
    <section aria-labelledby={`highlights-${media.id}`} className="grid grid-cols-1 gap-3 border-t pt-5" data-testid="edit-highlights">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`highlights-${media.id}`} className="text-base font-semibold">
          숏폼 후보 AI 초안
        </h3>
        {meta?.isDemo ? <DemoBadge reason="규칙으로 고른 후보예요. 실제 AI 판단이 아니에요." /> : null}
        {highlights.length ? <span className="tabular text-sm text-muted-foreground">{highlights.length}개</span> : null}
      </div>
      <EditAiJobLine kind="highlights" job={data.jobs.highlights} />
      {!highlights.length ? (
        <p className="text-sm text-muted-foreground" data-testid="edit-highlights-empty">
          ‘하이라이트 찾기’를 누르면 숏폼으로 쓰기 좋은 구간을 자막 줄 경계에 맞춰 골라요.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            구간을 눌러 들어 보고, 확인한 뒤 구간마다 따로 만들 수 있어요.
            {meta ? (
              <span className="text-xs">
                {" "}
                · {meta.isDemo ? "데모 규칙" : meta.provider} · <span className="tabular">{formatDateTime(meta.at)}</span>
                {meta.dropped ? ` · 맞지 않는 후보 ${meta.dropped}개는 버렸어요` : null}
              </span>
            ) : null}
          </p>
          <ol className="grid gap-2" data-testid="edit-highlight-list">
            {highlights.map((h, i) => {
              const playing = player.playingId === h.id;
              const keptMs = totalMs(subtractRanges([{ startMs: h.startMs, endMs: h.endMs }], cutRanges));
              const secs = Math.round(keptMs / 1000);
              const droppedSecs = Math.round((h.endMs - h.startMs - keptMs) / 1000);
              const blocks = {
                audio: limits ? cutOutputBlockReason("audio", target, { keptMs }, limits) : null,
                video: limits ? cutOutputBlockReason("video", target, { keptMs }, limits) : null,
              };
              const disabled = !approved || busy || clip.isPending;
              return (
                <li key={h.id} className={cn("grid gap-2 rounded-lg border bg-card px-3 py-3", playing && "border-primary")} data-testid="edit-highlight" data-highlight-id={h.id}>
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="tabular w-5 shrink-0 pt-px text-sm font-medium text-muted-foreground">{i + 1}</span>
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <p className="text-base font-medium [overflow-wrap:anywhere]">{h.title}</p>
                      <p className="tabular text-sm text-muted-foreground" data-testid="edit-highlight-range">
                        {clockTime(h.startMs, longForm)} ~ {clockTime(h.endMs, longForm)} · {secs}초 · 자막 {h.startLine}~{h.endLine}줄
                        {droppedSecs > 0 ? ` · 삭제 표시 줄 ${droppedSecs}초는 빼고 만들어요` : null}
                      </p>
                      <p className="text-sm [overflow-wrap:anywhere]">{h.reason}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-7">
                    <Button className="max-sm:h-11" type="button" variant="outline" size="xs" onClick={() => player.toggle(h.id, h.startMs, h.endMs)} aria-pressed={playing} data-testid="edit-highlight-play">
                      {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
                      {playing ? "멈추기" : "들어 보기"}
                    </Button>
                    <Button className="max-sm:h-11"
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={disabled || Boolean(blocks.audio)}
                      title={blocks.audio?.message}
                      onClick={() => clip.mutate({ highlightId: h.id, output: "audio" })}
                      data-testid="edit-highlight-audio"
                    >
                      <FileMusic aria-hidden /> 음성 만들기
                    </Button>
                    {media.kind === "video" ? (
                      <Button className="max-sm:h-11"
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={disabled || Boolean(blocks.video)}
                        title={blocks.video?.message}
                        onClick={() => clip.mutate({ highlightId: h.id, output: "video" })}
                        data-testid="edit-highlight-video"
                      >
                        <Film aria-hidden /> 영상 만들기
                      </Button>
                    ) : null}
                    <VisualsLink testId="edit-highlight-visuals" />
                  </div>
                </li>
              );
            })}
          </ol>
          {player.error ? <p className="text-sm text-destructive">{player.error}</p> : null}
          <p className="text-xs text-muted-foreground" data-testid="edit-highlights-hint">
            {!approved
              ? "‘숏폼 후보를 확인했습니다’를 체크하면 구간마다 음성·영상을 만들 수 있어요."
              : busy
                ? "이 녹음의 음성·영상을 만드는 중이에요. 끝나면 다음 구간을 만들 수 있어요."
                : "만든 파일은 아래 ‘내보낸 파일’에 들어가요."}
          </p>
          {clip.error ? <ErrorNotice title="숏폼 파일을 만들지 못했어요" error={toErrorInfo(clip.error, "CLIP_FAILED")} /> : null}
          <ApprovalCheck approvalKey="highlights" data={data} projectId={projectId} mediaId={media.id} />
        </>
      )}
    </section>
  );
}
