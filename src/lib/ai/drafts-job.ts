import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { aiDrafts, type DraftRow } from "@/lib/db/schema";
import type { JobHandler } from "@/lib/jobs/types";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { loadProjectTranscripts } from "@/lib/transcripts/repo";
import { buildTranscriptContext } from "./context";
import {
  combineSources,
  isDemoBasis,
  mapModelDraft,
  mergeSections,
  resetReview,
  SectionBasisMapSchema,
  uniformBasis,
  type SectionBasisMap,
} from "./drafts";
import { assertContextSize, assertProviderReady, getLlmProvider } from "./llm";
import { DRAFTS_MAX_ATTEMPTS, getDraftRowById, latestCompletedDraftJob, markDraftFailed, parseDraftPayload } from "./repo";
import { SECTION_LABEL, emptyDraftContent, hasAnyContent, normalizeReview } from "./shared";

/**
 * [S12-F04] jobs.type = "ai_drafts" 처리기 — 요약·핵심 발언·질문지 초안 생성 (targetId = ai_drafts.id)
 *  payload: { mediaIds: string[], sections: DraftSection[] }
 *  - 요청한 섹션만 새로 만들고 나머지 섹션(담당자 수정본)은 그대로 둔다.
 *  - AI 원본(generatedContent)을 따로 보관해 'AI 원본으로 되돌리기'를 지원하고, 다시 만든 섹션의 검토 상태는 초기화한다.
 *  - 섹션별 근거 전사본(버전)을 작업 결과에 기록해 '전사본이 수정됨' 판단이 정확하도록 한다.
 *  - 최종 실패 시 이전 내용은 유지하고 실패 사유를 초안에 남긴다(onFail).
 */

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) {
    const err = new Error("작업을 취소했어요.");
    err.name = "AbortError";
    throw err;
  }
}

/** 직전 완료 작업에 기록된 섹션별 근거. 없으면(시드·이전 버전) 초안 전체 근거를 모든 섹션에 적용 */
function previousBasis(row: DraftRow): SectionBasisMap {
  const job = latestCompletedDraftJob(row.id);
  const parsed = SectionBasisMapSchema.safeParse((job?.result as { basis?: unknown } | null)?.basis);
  if (parsed.success) return parsed.data;
  return uniformBasis({ sources: row.sources ?? [], isDemo: row.isDemo, provider: row.provider, model: row.model });
}

export const draftsHandler: JobHandler = {
  type: "ai_drafts",
  concurrency: 2,
  defaultMaxAttempts: DRAFTS_MAX_ATTEMPTS,

  async run(ctx) {
    const { job, signal } = ctx;
    const draft = job.targetId ? getDraftRowById(job.targetId) : undefined;
    if (!draft) throw new AppError("NOT_FOUND", "정리 기록을 찾을 수 없어요. 인터뷰가 지워졌을 수 있어요.");
    const { mediaIds, sections } = parseDraftPayload(job.payload);
    const project = requireProject(draft.projectId);
    const provider = getLlmProvider();
    assertProviderReady(provider);

    // 진행률 기록은 0.5초 간격으로 묶이므로(queue.updateJobProgress) 오래 걸리는 호출 직전에 한 번만 단계를 남긴다
    const loaded = loadProjectTranscripts(draft.projectId, mediaIds.length ? mediaIds : undefined);
    if (!loaded.length) throw new AppError("NO_TRANSCRIPTS", "정리할 전사문이 없어요. 녹음이나 전사문이 지워졌을 수 있어요.");
    const tctx = buildTranscriptContext(loaded);
    assertContextSize(provider, tctx, "drafts");

    const what = sections.map((s) => SECTION_LABEL[s]).join("·");
    // 단계 문구에는 제공자·모델 이름을 넣지 않는다(작업 화면에 그대로 보인다)
    ctx.progress(0.15, provider.isDemo ? `데모로 정리를 만드는 중이에요 (${what})` : `정리를 쓰는 중이에요 (${what})`);
    const result = await provider.generateDrafts({ project, ctx: tctx, sections, signal });
    abortIfNeeded(signal);

    ctx.progress(0.9, "근거 문장을 잇는 중이에요");
    const mapped = mapModelDraft(tctx, result.output, sections);
    // 그 사이 담당자가 다른 섹션을 저장했을 수 있으므로 최신 행 기준으로 합친다
    const latest = getDraftRowById(draft.id);
    if (!latest) throw new AppError("NOT_FOUND", "정리 기록을 찾을 수 없어요. 인터뷰가 지워졌을 수 있어요.");
    const content = mergeSections(latest.content ?? emptyDraftContent(), mapped.content, sections);
    const generatedContent = mergeSections(latest.generatedContent ?? emptyDraftContent(), mapped.content, sections);
    const review = resetReview(normalizeReview(latest.review), sections);
    const model = result.model ?? provider.model;
    const basis: SectionBasisMap = { ...previousBasis(latest) };
    // tctx.sources 에는 생성 시점의 전사본 데모 여부(isDemo)가 들어 있다
    for (const s of sections) basis[s] = { sources: tctx.sources, isDemo: provider.isDemo, provider: provider.id, model };
    const now = Date.now();
    getDb()
      .update(aiDrafts)
      .set({
        status: "ready",
        content,
        generatedContent,
        review,
        sources: combineSources(basis, content),
        provider: provider.id,
        model,
        isDemo: isDemoBasis(basis, content),
        errorCode: null,
        errorMessage: null,
        version: latest.version + 1,
        generatedAt: now,
        updatedAt: now,
      })
      .where(eq(aiDrafts.id, draft.id))
      .run();
    touchProject(project.id);
    logEvent({
      projectId: project.id,
      type: "draft.generated",
      level: "success",
      message: `정리를 만들었어요 (${what})${provider.isDemo ? " · 데모" : tctx.sources.some((x) => x.isDemo) ? " · 데모 받아쓰기 기준" : ""}`,
      data: { sections, model, stats: mapped.stats },
    });
    return { sections, basis, model, usage: result.usage, stats: mapped.stats };
  },

  onFail(job, error) {
    if (!job.targetId) return;
    const row = getDraftRowById(job.targetId);
    if (!row) return;
    markDraftFailed(row.id, error);
    logEvent({ projectId: row.projectId, type: "draft.failed", level: "error", message: `정리를 만들지 못했어요: ${error.message}` });
  },

  onCancel(job) {
    if (!job.targetId) return;
    const row = getDraftRowById(job.targetId);
    if (!row || row.status !== "generating") return;
    const now = Date.now();
    if (hasAnyContent(row.content)) {
      // 이전 초안은 그대로 사용할 수 있다
      getDb().update(aiDrafts).set({ status: "ready", errorCode: null, errorMessage: null, updatedAt: now }).where(eq(aiDrafts.id, row.id)).run();
    } else {
      markDraftFailed(row.id, { code: "CANCELED", message: "정리 만들기를 취소했어요. 필요하면 다시 만들 수 있어요." });
    }
    logEvent({ projectId: row.projectId, type: "draft.canceled", level: "warning", message: "정리 만들기를 취소했어요." });
  },
};
