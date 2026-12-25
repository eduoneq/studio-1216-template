"use client";

import * as React from "react";
import { DEFAULT_BROWSER_MODEL } from "@/lib/stt/options";
import type { MediaDTO } from "@/lib/types";
import { useBrowserRuns } from "./browser-runner";
import { loadChoice } from "./prefs";
import { BrowserBusyError, browserSlotBusy, useStartTranscription } from "./use-transcription";

/**
 * 서버 받아쓰기가 없을 때의 '올리면 바로 받아쓰기' — 브라우저 Whisper 로 이 탭에서 이어서 받아쓴다.
 * 서버는 녹음 준비(분석·오디오 추출)를 응답 뒤에 하므로, 올리기가 끝난 녹음을 여기 적어 두고
 * 녹음 목록에서 '준비 완료'가 되는 순간 받아쓰기를 시작한다. 브라우저 받아쓰기는 한 번에 하나라 차례로 돈다.
 * 감시 훅은 작업공간(어느 탭이든 늘 떠 있는 자리)에 둔다 — 녹음 탭을 떠나도 이어진다.
 */
interface Queued {
  projectId: string;
  language: string;
}

const pending = new Map<string, Queued>();

export function queueBrowserAuto(mediaId: string, opts: Queued): void {
  pending.set(mediaId, opts);
}

/** 이 인터뷰의 자동 받아쓰기 대기열을 비운다 — 스위치를 끄거나, 자동으로 시작한 받아쓰기를 취소했을 때 */
export function clearBrowserAuto(projectId: string): void {
  for (const [mediaId, q] of pending) if (q.projectId === projectId) pending.delete(mediaId);
}

export function useBrowserAutoTranscribe(projectId: string, media: MediaDTO[] | undefined): void {
  const { mutate } = useStartTranscription(projectId);
  const runs = useBrowserRuns();
  React.useEffect(() => {
    if (!media || browserSlotBusy()) return;
    for (const m of media) {
      const queued = pending.get(m.id);
      if (!queued) continue;
      if (m.status === "failed") {
        pending.delete(m.id);
        continue;
      }
      if (m.status !== "ready") continue;
      pending.delete(m.id);
      // 그새 누가 직접 시작했거나 소리가 없는 영상이면 건너뛴다
      if (m.transcription.status !== "none" || !m.hasAudio) continue;
      const last = loadChoice(`project:${projectId}`);
      mutate(
        {
          media: m,
          provider: "browser",
          auto: true,
          language: queued.language,
          model: last?.provider === "browser" && last.model ? last.model : DEFAULT_BROWSER_MODEL,
          // 사용자가 자동으로 시작한 받아쓰기를 취소하면 남은 대기열도 멈춘다 (다음 녹음이 저절로 시작되지 않게)
          onBrowserSettled: (outcome) => {
            if (outcome === "canceled") clearBrowserAuto(projectId);
          },
        },
        {
          // 거의 동시에 다른 받아쓰기가 자리를 잡았으면 작업을 만들지 않았으므로 다시 줄을 세운다
          onError: (err) => {
            if (err instanceof BrowserBusyError) pending.set(m.id, queued);
          },
        },
      );
      break;
    }
  }, [media, runs, mutate, projectId]);
}
