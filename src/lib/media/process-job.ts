import "server-only";
import fsp from "node:fs/promises";
import type { JobHandler } from "@/lib/jobs/types";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { localFile, mediaDir, publishFile, resolveDataPath } from "@/lib/server/storage";
import { computePeaks, extractAudio, probeMedia, UPLOAD_DEMUXERS } from "./ffmpeg";
import { getMedia, markMediaFailed, updateMedia } from "./repo";
import type { SttProviderId } from "@/lib/types";

/**
 * 업로드 직후 처리 (S12-F01):
 *  1) ffprobe 로 형식·길이·오디오 트랙 확인 → 문제 시 사유를 남기고 실패
 *     (허용 디먹서만 — 다른 파일·URL 을 여는 재생 목록·매니페스트는 UNSUPPORTED_FORMAT)
 *  2) 전사용 16kHz mono 오디오 추출
 *  3) 파형 피크 계산
 *  4) (선택) 자동 전사 시작 (S12-F02)
 */
export const mediaProcessHandler: JobHandler = {
  type: "media_process",
  concurrency: 2,
  defaultMaxAttempts: 2,
  async run(ctx) {
    const media = getMedia(ctx.job.mediaId ?? "");
    if (!media) throw new AppError("NOT_FOUND", "녹음이 삭제됐어요.");
    if (!media.storagePath) throw new AppError("NO_FILE", "올린 원본 파일이 없어요. 다시 올려 주세요.");
    const inputAbs = await localFile(media.storagePath);

    ctx.progress(0.02, "녹음을 확인하는 중이에요");
    // 업로드 원본은 음성·영상 디먹서만 허용 — 재생 목록·매니페스트(HLS·DASH·concat)는 다른 파일을 열므로 거절 (SEC-1)
    const probe = await probeMedia(inputAbs, ctx.signal, { formats: UPLOAD_DEMUXERS });
    if (!probe.audio) {
      throw new AppError(
        "NO_AUDIO",
        probe.video ? "영상에 소리가 없어요(오디오 트랙 없음). 소리가 녹음된 영상을 올려 주세요." : "소리를 찾지 못했어요(오디오 트랙 없음). 음성이나 영상 파일인지 확인해 주세요.",
      );
    }
    if (!probe.durationMs || probe.durationMs < 500) {
      throw new AppError("TOO_SHORT", "녹음이 너무 짧거나 길이를 알 수 없어요(0.5초 미만).");
    }
    updateMedia(media.id, {
      kind: probe.video ? "video" : "audio",
      durationMs: probe.durationMs,
      audioCodec: probe.audio.codec,
      sampleRate: probe.audio.sampleRate,
      channels: probe.audio.channels,
      videoCodec: probe.video?.codec ?? null,
      width: probe.video?.width ?? null,
      height: probe.video?.height ?? null,
      frameRate: probe.video?.frameRate ?? null,
    });

    const dir = mediaDir(media.projectId, media.id);
    const audioRel = `${dir}/audio.mp3`;
    ctx.progress(0.08, "받아쓰기용 소리를 꺼내는 중이에요");
    const audioAbs = resolveDataPath(audioRel);
    await extractAudio(inputAbs, audioAbs, {
      durationMs: probe.durationMs,
      signal: ctx.signal,
      onProgress: (r) => ctx.progress(0.08 + r * 0.72, `받아쓰기용 소리를 꺼내는 중이에요 (${Math.round(r * 100)}%)`),
    });

    ctx.progress(0.82, "파형을 그리는 중이에요");
    const peaksRel = `${dir}/peaks.json`;
    try {
      const peaks = await computePeaks(audioAbs, probe.durationMs, { signal: ctx.signal });
      await fsp.writeFile(resolveDataPath(peaksRel), JSON.stringify(peaks));
      await publishFile(peaksRel);
    } catch (err) {
      // 파형은 보조 정보 — 실패해도 전사는 가능
      if ((err as Error).name === "AbortError") throw err;
      console.warn("[media] peaks failed", err);
    }

    await publishFile(audioRel);
    const ready = updateMedia(media.id, {
      audioPath: audioRel,
      peaksPath: (await fsp.stat(resolveDataPath(peaksRel)).then(() => true, () => false)) ? peaksRel : null,
      status: "ready",
      errorCode: null,
      errorMessage: null,
      errorDetail: null,
    });
    logEvent({ projectId: ready.projectId, mediaId: ready.id, type: "media.ready", level: "success", message: `${ready.originalName} 녹음을 올리고 준비를 마쳤어요` });

    const payload = ctx.job.payload as { autoTranscribe?: boolean; provider?: SttProviderId; language?: string };
    if (payload.autoTranscribe && payload.provider !== "browser") {
      try {
        const { startTranscription } = await import("@/lib/stt/service");
        await startTranscription(ready.id, { provider: payload.provider, language: payload.language });
      } catch (err) {
        console.warn("[media] auto transcription could not start", err);
        logEvent({
          projectId: ready.projectId,
          mediaId: ready.id,
          type: "transcribe.autostart_failed",
          level: "warning",
          message: `${ready.originalName}: 자동 받아쓰기를 시작하지 못했어요 — ${(err as Error).message}`,
        });
      }
    }
    return { durationMs: probe.durationMs, kind: ready.kind };
  },
  onFail(job, error) {
    if (job.mediaId) markMediaFailed(job.mediaId, error);
  },
  onCancel(job) {
    if (job.mediaId) markMediaFailed(job.mediaId, { code: "CANCELED", message: "녹음 준비를 취소했어요." });
  },
};
