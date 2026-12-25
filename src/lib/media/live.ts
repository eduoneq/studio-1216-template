import "server-only";
import { getMedia } from "./repo";
import { insertLiveMarkers, sanitizeLiveMarkers } from "./live-markers";
import { logEvent } from "@/lib/server/events";

/** 바로 녹음이면 질문 표시를 전사 구간 사이에 넣는다 (서버·브라우저 받아쓰기 모두 — service.ts, transcribe-job.ts) */
export function withLiveMarkers<T extends { startMs: number | null; endMs: number | null; speaker: string | null; text: string }>(mediaId: string, segments: T[]): T[] {
  const media = getMedia(mediaId);
  if (!media || media.source !== "live" || !media.liveMarkers?.length) return segments;
  return insertLiveMarkers(segments, sanitizeLiveMarkers(media.liveMarkers, media.durationMs));
}

/**
 * 바로 녹음의 받아쓰기가 끝나면 정리를 시작한다(녹음 → 받아쓰기 → 정리 한 흐름).
 * 이미 정리가 있으면 덮어쓰지 않는다 — 담당자가 검토한 정리를 지우지 않기 위해. 그때는 정리 탭의 '다시 만들기'로.
 */
export async function continueLivePipeline(mediaId: string): Promise<void> {
  const media = getMedia(mediaId);
  if (!media || media.source !== "live") return;
  try {
    const { getDraftRow, startDraftGeneration } = await import("@/lib/ai/repo");
    if (getDraftRow(media.projectId)) return;
    startDraftGeneration(media.projectId, {});
    logEvent({ projectId: media.projectId, mediaId, type: "draft.auto", level: "info", message: `${media.originalName} 받아쓰기가 끝나 정리를 시작했어요` });
  } catch {
    /* AI 연결 전·전사 분량 문제·이미 생성 중 — 정리 탭에서 직접 만들 수 있다 */
  }
}
