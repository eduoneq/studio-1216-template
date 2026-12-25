import "server-only";
import { getAnswerByMedia, latestAnswers } from "./repo";
import { getTranscriptRowByMedia } from "@/lib/transcripts/repo";
import { advanceGuestStage } from "@/lib/guests/auto-stage";

/** 질문 문장을 전사 첫 구간으로 붙여, 편집기에서 질문 구간이 보이게 한다. */
export function withQuestionSegment<T extends { startMs: number | null; endMs: number | null; speaker: string | null; text: string }>(
  mediaId: string,
  segments: T[],
): T[] {
  const answer = getAnswerByMedia(mediaId);
  if (!answer) return segments;
  const first = segments[0];
  const end = first?.startMs && first.startMs > 0 ? first.startMs : 400;
  const question = { ...(first ?? {}), startMs: 0, endMs: end, speaker: "질문", text: answer.prompt, confidence: null } as T;
  return [question, ...segments];
}

/** 한 응답자의 질문 녹화가 모두 전사되면 기존 초안 생성을 시작한다. */
export async function continueInterviewPipeline(mediaId: string): Promise<void> {
  const answer = getAnswerByMedia(mediaId);
  if (!answer) return;
  const { getRun } = await import("./repo");
  const run = getRun(answer.runId);
  if (!run) return;
  advanceGuestStage(run.projectId, "script_shoot", "화상 답변(사전 인터뷰) 받아쓰기가 끝났어요");
  const answers = latestAnswers(run.id).filter((a) => a.mediaId);
  if (!answers.length || answers.some((a) => !getTranscriptRowByMedia(a.mediaId!))) return;
  try {
    const { startDraftGeneration } = await import("@/lib/ai/repo");
    startDraftGeneration(run.projectId, { mediaIds: answers.map((a) => a.mediaId!) });
  } catch {
    /* 이미 생성 중이거나 전사 분량 문제. 초안 탭에서 다시 만들 수 있다. */
  }
}
