import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { qaEntries } from "@/lib/db/schema";
import type { JobHandler } from "@/lib/jobs/types";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { loadProjectTranscripts } from "@/lib/transcripts/repo";
import { buildTranscriptContext } from "./context";
import { assertContextSize, assertProviderReady, getLlmProvider } from "./llm";
import { buildQaAnswer } from "./qa";
import { QA_MAX_ATTEMPTS, getQaRow, markQaFailed, setQaStatus } from "./repo";

/**
 * [S12-F05] jobs.type = "qa" 처리기 — 전사 근거 질의 (targetId = qa_entries.id)
 *  payload: { mediaIds: string[], question: string, presetKey: string | null }
 *  답변 블록마다 출처 구간(문장 id·시간)을 붙여 저장한다. 출처가 하나도 없으면 답은 남기고 화면에서 "근거 구간을 찾지 못했습니다"로 표시한다.
 */

const PayloadSchema = z.object({
  mediaIds: z.array(z.string()).max(500).default([]),
  question: z.string().min(1).max(2000),
  presetKey: z.string().nullable().default(null),
});

function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export const qaHandler: JobHandler = {
  type: "qa",
  concurrency: 3,
  defaultMaxAttempts: QA_MAX_ATTEMPTS,

  async run(ctx) {
    const { job, signal } = ctx;
    const entry = job.targetId ? getQaRow(job.targetId) : undefined;
    if (!entry) throw new AppError("NOT_FOUND", "질문 기록을 찾을 수 없어요. 이미 지웠을 수 있어요.");
    const payload = PayloadSchema.safeParse(job.payload ?? {});
    if (!payload.success) throw new AppError("BAD_PAYLOAD", "작업 정보가 올바르지 않아요.", { detail: payload.error.message });
    const { mediaIds, question, presetKey } = payload.data;
    const project = requireProject(entry.projectId);
    const provider = getLlmProvider();
    assertProviderReady(provider);

    setQaStatus(entry.id, "processing");
    // 진행률 기록은 0.5초 간격으로 묶이므로 오래 걸리는 호출 직전에 한 번만 단계를 남긴다
    const loaded = loadProjectTranscripts(entry.projectId, mediaIds.length ? mediaIds : undefined);
    if (!loaded.length) throw new AppError("NO_TRANSCRIPTS", "질문할 전사문이 없어요. 녹음이나 전사문이 지워졌을 수 있어요.");
    const tctx = buildTranscriptContext(loaded);
    assertContextSize(provider, tctx, "qa");

    // 단계 문구에는 제공자·모델 이름을 넣지 않는다(작업 화면에 그대로 보인다)
    ctx.progress(0.2, provider.isDemo ? "데모로 관련 문장을 찾는 중이에요" : "답과 근거 문장을 찾는 중이에요");
    const result = await provider.answerQuestion({ question, presetKey, project, ctx: tctx, signal });
    if (signal.aborted) {
      const err = new Error("작업을 취소했어요.");
      err.name = "AbortError";
      throw err;
    }

    ctx.progress(0.9, "근거 문장을 잇는 중이에요");
    const built = buildQaAnswer(tctx, result.blocks);
    if (!built.answerText) throw new AppError("AI_EMPTY", "AI가 빈 답을 돌려줬어요. 다시 시도해 주세요.", { retryable: true });
    const saved = getDb()
      .update(qaEntries)
      .set({
        status: "completed",
        answer: built.answer,
        answerText: built.answerText,
        citations: built.citations,
        sources: built.sources,
        provider: provider.id,
        model: result.model ?? provider.model,
        isDemo: provider.isDemo,
        errorCode: null,
        errorMessage: null,
        updatedAt: Date.now(),
      })
      .where(eq(qaEntries.id, entry.id))
      .run();
    // 그 사이 기록이 삭제되었다면 활동 기록을 남기지 않는다
    if (saved.changes === 0) return { deleted: true };
    touchProject(project.id);
    logEvent({
      projectId: project.id,
      type: "qa.answered",
      level: "success",
      message: `질문하기 답을 받았어요: ${clip(question, 40)} (근거 ${built.citations.length}개)${provider.isDemo ? " · 데모" : built.sources.some((x) => x.isDemo) ? " · 데모 받아쓰기 기준" : ""}`,
    });
    return { citations: built.citations.length, droppedCitations: built.droppedCitations, model: result.model, usage: result.usage };
  },

  onFail(job, error) {
    if (!job.targetId) return;
    const entry = getQaRow(job.targetId);
    if (!entry) return;
    markQaFailed(entry.id, error);
    logEvent({ projectId: entry.projectId, type: "qa.failed", level: "error", message: `질문하기 답을 받지 못했어요: ${error.message}` });
  },

  onCancel(job) {
    if (!job.targetId) return;
    const entry = getQaRow(job.targetId);
    if (!entry || entry.status === "completed") return;
    markQaFailed(entry.id, { code: "CANCELED", message: "질문을 취소했어요." });
  },
};
