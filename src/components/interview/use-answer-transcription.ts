"use client";

import * as React from "react";
import { useMediaList, useSystemStatus } from "@/lib/client/queries";
import { isRunActive, runProgress, useBrowserRuns } from "@/components/stt/browser-runner";
import { BrowserBusyError, browserSlotBusy, useStartTranscription } from "@/components/stt/use-transcription";

/**
 * 화상 답변 받아쓰기 — 서버 받아쓰기(STT)가 없는 배포에서 담당자 브라우저가 이어서 받아쓴다.
 * 서버는 답변 녹화를 준비(분석·오디오 추출)만 하고 데모 전사를 붙이지 않는다(lib/interview/live.ts autoSttProvider).
 * 이 화면이 열려 있는 동안 받아쓰기 전 답변을 한 번에 하나씩 브라우저 Whisper 로 받아쓰고,
 * 한 응답자의 답변이 모두 받아써지면 서버가 정리를 시작한다(lib/stt/service.ts importBrowserTranscript).
 * 자동으로 한 번 시도한 답변은 다시 자동으로 시작하지 않는다 — 실패하면 녹음 목록에서 다시 받아쓸 수 있다.
 */
const tried = new Set<string>();

/**
 * 답변 녹화용 모델 — Whisper Small. 답변은 한 질문에 1~2분이라 Small 도 금방 끝나고,
 * 기본(Base)은 짧은 한국어 조각을 "구독 부탁드립니다" 같은 문장으로 지어내는 일이 있었다(2026-12-03 실측).
 * 처음 한 번 약 250MB 를 내려받아 이 브라우저에 저장한다. 긴 녹음 올리기는 속도 때문에 Base 를 그대로 쓴다.
 */
export const ANSWER_MODEL = "onnx-community/whisper-small";

/** 답변 녹화(mediaId)별로 받아쓰기 전 자리에 대신 보일 한 줄. 해당 없으면 키가 없다. */
export function useAnswerTranscription(projectId: string, answerMediaIds: string[], onSettled: () => void): Record<string, string> {
  const { data: status } = useSystemStatus();
  const { data: media } = useMediaList(projectId);
  const runs = useBrowserRuns();
  const { mutate } = useStartTranscription(projectId);

  const enabled = Boolean(
    status &&
      status.stt.defaultProvider === "browser" &&
      status.stt.providers.some((p) => p.id === "browser" && p.configured) &&
      !status.stt.providers.some((p) => p.runsIn === "server" && p.configured && !p.demo),
  );
  const ids = React.useMemo(() => new Set(answerMediaIds), [answerMediaIds]);
  const answers = React.useMemo(() => (media ?? []).filter((m) => ids.has(m.id)), [media, ids]);
  const next = answers.find((m) => m.status === "ready" && m.hasAudio && m.transcription.status === "none" && !tried.has(m.id)) ?? null;
  const language = status?.stt.language || "ko";

  React.useEffect(() => {
    if (!enabled || !next || browserSlotBusy()) return;
    tried.add(next.id);
    mutate(
      {
        media: next,
        provider: "browser",
        auto: true,
        language,
        model: ANSWER_MODEL,
        onBrowserSettled: () => onSettled(),
      },
      {
        // 거의 동시에 다른 받아쓰기가 자리를 잡았으면 작업을 만들지 않았으므로 다음에 다시 시도한다
        onError: (err) => {
          if (err instanceof BrowserBusyError) tried.delete(next.id);
        },
      },
    );
  }, [enabled, next, runs, mutate, projectId, language, onSettled]);

  const labels: Record<string, string> = {};
  for (const m of answers) {
    const run = runs[m.id];
    if (run && isRunActive(run)) labels[m.id] = `받아쓰는 중 ${Math.round(runProgress(run) * 100)}%`;
    else if (m.transcription.status === "processing" || m.transcription.status === "queued") labels[m.id] = "받아쓰는 중";
    else if (m.transcription.status === "failed") labels[m.id] = "받아쓰기 실패 · 녹음 목록에서 다시 받아쓸 수 있어요";
    else if (m.status !== "ready" && m.status !== "failed") labels[m.id] = "녹화 준비 중";
    else if (enabled && m.status === "ready" && m.transcription.status === "none") labels[m.id] = "받아쓰기 차례를 기다리는 중";
  }
  return labels;
}
