import { beforeEach, describe, expect, it } from "vitest";
import { draftsHandler } from "@/lib/ai/drafts-job";
import { getDraftDTO, saveDraftEdits, startDraftGeneration, getDraftRowById, lastDraftRequest } from "@/lib/ai/repo";
import { getConfig, resetConfigForTests } from "@/lib/server/config";
import { claimNextJob, completeJob, failJob, getJob, latestJobFor } from "@/lib/jobs/queue";
import { describeError, AppError } from "@/lib/server/errors";
import { saveTranscriptEdits } from "@/lib/transcripts/repo";
import { createMediaSlot, updateMedia } from "@/lib/media/repo";
import { writeTranscriptFromStt } from "@/lib/transcripts/repo";
import { toProjectDTO, getProject } from "@/lib/projects/repo";
import type { DraftContent } from "@/lib/types";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

/** 작업 실행기 대신 처리기를 직접 실행 (setup.ts: 실행기 꺼짐) */
async function runDraftJob() {
  const job = claimNextJob("ai_drafts");
  if (!job) throw new Error("no queued ai_drafts job");
  try {
    const result = await draftsHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
    return { ok: true as const, job: getJob(job.id)! };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await draftsHandler.onFail?.(getJob(job.id)!, d);
    return { ok: false as const, error: d, job: getJob(job.id)! };
  }
}

function expectAppError(fn: () => unknown, code: string, status?: number) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
    if (status) expect((err as AppError).status).toBe(status);
    return;
  }
  throw new Error(`expected AppError ${code}`);
}

beforeEach(async () => {
  delete process.env.LLM_PROVIDER;
  resetConfigForTests();
  // 앞선 테스트가 남긴 대기 작업이 다음 테스트에서 집히지 않도록 정리
  const { getSqlite } = await import("@/lib/db/client");
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

describe("AI 초안 생성·저장 (S12-F04, 데모 제공자)", () => {
  it("uses the demo provider when no AI key is configured", () => {
    expect(getConfig().llm.provider).toBe("demo");
  });

  it("rejects generation without transcripts (400)", () => {
    const { project } = seedProject();
    expectAppError(() => startDraftGeneration(project.id, {}), "NO_TRANSCRIPTS", 400);
    expect(getDraftDTO(project.id)).toBeNull();
  });

  it("generates all three sections, then saves edits and review with optimistic versions", async () => {
    const { project, media } = seedProject({ segments: SAMPLE_SEGMENTS });
    const started = startDraftGeneration(project.id, {});
    expect(started.status).toBe("generating");
    expect(started.job?.status).toBe("queued");
    expect(toProjectDTO(getProject(project.id)!).stats.draftStatus).toBe("generating");
    // 생성 중 중복 요청 → 409
    expectAppError(() => startDraftGeneration(project.id, {}), "DRAFT_GENERATING", 409);
    // 생성 중 저장 → 409
    expectAppError(() => saveDraftEdits(started.id, { baseVersion: started.version, review: { summary: { reviewed: true } } }), "DRAFT_GENERATING", 409);

    const r = await runDraftJob();
    expect(r.ok).toBe(true);
    const draft = getDraftDTO(project.id)!;
    expect(draft.status).toBe("ready");
    expect(draft.isDemo).toBe(true);
    expect(draft.provider).toBe("demo");
    expect(draft.version).toBe(2);
    expect(draft.content.summary?.headline).toContain("데모");
    expect(draft.content.keyQuotes.length).toBeGreaterThan(0);
    expect(draft.content.questionnaire.length).toBeGreaterThan(0);
    expect(draft.generatedContent).toEqual(draft.content);
    expect(draft.sources).toEqual([{ mediaId: media.id, transcriptId: expect.any(String), version: 1, isDemo: false }]);
    expect(draft.basedOnDemo).toBe(false);
    expect(draft.stale).toBe(false);
    expect(draft.job?.status).toBe("completed");
    expect(lastDraftRequest(draft)).toEqual({ sections: ["summary", "keyQuotes", "questionnaire"], mediaIds: [media.id] });

    // 담당자 수정 + 검토 완료 저장
    const edited: DraftContent = structuredClone(draft.content);
    edited.summary!.headline = "담당자가 고친 한 줄 요약";
    edited.keyQuotes[0]!.quote = "담당자가 다듬은 인용";
    edited.questionnaire[0]!.question = "담당자가 고친 질문";
    edited.questionnaire[0]!.category = "clarify";
    const saved = saveDraftEdits(draft.id, { baseVersion: draft.version, content: edited, review: { summary: { reviewed: true } } });
    expect(saved.version).toBe(3);
    expect(saved.review.summary.reviewed).toBe(true);
    expect(saved.review.summary.reviewedAt).toEqual(expect.any(Number));
    expect(saved.review.keyQuotes.reviewed).toBe(false);

    // 다시 열기 = 다시 읽기
    const reopened = getDraftDTO(project.id)!;
    expect(reopened.content.summary!.headline).toBe("담당자가 고친 한 줄 요약");
    expect(reopened.content.keyQuotes[0]!.quote).toBe("담당자가 다듬은 인용");
    expect(reopened.content.questionnaire[0]).toMatchObject({ question: "담당자가 고친 질문", category: "clarify" });
    // AI 원본은 그대로 남아 되돌릴 수 있다
    expect(reopened.generatedContent!.summary!.headline).toBe(draft.content.summary!.headline);

    // 낡은 버전으로 저장 → 409
    expectAppError(() => saveDraftEdits(draft.id, { baseVersion: draft.version, content: edited }), "VERSION_CONFLICT", 409);
    // 검토 해제
    const unreviewed = saveDraftEdits(draft.id, { baseVersion: 3, review: { summary: { reviewed: false } } });
    expect(unreviewed.review.summary).toEqual({ reviewed: false, reviewedAt: null });
    expect(toProjectDTO(getProject(project.id)!).stats.draftStatus).toBe("ready");
    const allReviewed = saveDraftEdits(draft.id, { baseVersion: 4, review: { summary: { reviewed: true }, keyQuotes: { reviewed: true }, questionnaire: { reviewed: true } } });
    expect(allReviewed.version).toBe(5);
    expect(toProjectDTO(getProject(project.id)!).stats.draftStatus).toBe("reviewed");
  });

  it("regenerates one section and leaves the others (and their review) untouched", async () => {
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    await runDraftJob();
    const d1 = getDraftDTO(project.id)!;
    const edited = structuredClone(d1.content);
    edited.summary!.headline = "고친 요약";
    edited.questionnaire = [];
    const saved = saveDraftEdits(d1.id, { baseVersion: d1.version, content: edited, review: { summary: { reviewed: true }, questionnaire: { reviewed: true } } });

    const again = startDraftGeneration(project.id, { sections: ["questionnaire"] });
    expect(again.status).toBe("generating");
    expect(again.content.summary!.headline).toBe("고친 요약");
    await runDraftJob();
    const d2 = getDraftDTO(project.id)!;
    expect(d2.version).toBe(saved.version + 1);
    expect(d2.content.summary!.headline).toBe("고친 요약");
    expect(d2.content.keyQuotes).toEqual(saved.content.keyQuotes);
    expect(d2.content.questionnaire.length).toBeGreaterThan(0);
    expect(d2.review.summary.reviewed).toBe(true);
    expect(d2.review.questionnaire.reviewed).toBe(false);
    expect(d2.generatedContent!.questionnaire).toEqual(d2.content.questionnaire);
  });

  it("flags stale sources after the transcript changes, per regenerated section", async () => {
    const { project, media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    await runDraftJob();
    expect(getDraftDTO(project.id)!.stale).toBe(false);

    const segs = transcript!.segments.map((s) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text }));
    segs[1]!.text = "대학 시절부터 지역 공방들이 판로가 없어 문을 닫는 것을 보고 플랫폼을 만들고 싶었습니다.";
    saveTranscriptEdits(media.id, { baseVersion: 1, segments: segs });
    const stale = getDraftDTO(project.id)!;
    expect(stale.stale).toBe(true);

    // 한 섹션만 다시 만들면 나머지 섹션은 여전히 예전 전사 기준 → 계속 '다시 생성 권장'
    startDraftGeneration(project.id, { sections: ["summary"] });
    await runDraftJob();
    expect(getDraftDTO(project.id)!.stale).toBe(true);
    startDraftGeneration(project.id, { sections: ["keyQuotes", "questionnaire"] });
    await runDraftJob();
    const fresh = getDraftDTO(project.id)!;
    expect(fresh.stale).toBe(false);
    expect(fresh.sources[0]!.version).toBe(2);
  });

  it("keeps previous content and records the reason when generation fails", async () => {
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    await runDraftJob();
    const ok = getDraftDTO(project.id)!;

    const again = startDraftGeneration(project.id, {});
    // 생성 도중 전사본이 사라진 경우를 흉내: 작업 payload 의 파일을 없는 것으로 바꾼다
    const job = latestJobFor({ type: "ai_drafts", targetId: again.id })!;
    const { getDb } = await import("@/lib/db/client");
    const { jobs } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    getDb().update(jobs).set({ payload: { mediaIds: ["md_doesnotexist0000"], sections: [] } }).where(eq(jobs.id, job.id)).run();
    const r = await runDraftJob();
    expect(r.ok).toBe(false);
    const failed = getDraftDTO(project.id)!;
    expect(failed.status).toBe("failed");
    expect(failed.error).toMatchObject({ code: "NO_TRANSCRIPTS" });
    expect(failed.error!.message).toContain("전사문");
    expect(failed.content).toEqual(ok.content);
    expect(failed.version).toBe(ok.version);
    // 실패해도 이전 내용은 저장할 수 있다
    expect(saveDraftEdits(failed.id, { baseVersion: failed.version, review: { keyQuotes: { reviewed: true } } }).review.keyQuotes.reviewed).toBe(true);
    expect(toProjectDTO(getProject(project.id)!).stats.draftStatus).toBe("failed");
  });

  it("restores the draft when the job is canceled, and treats an orphaned 'generating' row as failed", async () => {
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    const started = startDraftGeneration(project.id, {});
    const { cancelJob } = await import("@/lib/jobs/cancel");
    await cancelJob(started.job!.id);
    const canceled = getDraftDTO(project.id)!;
    expect(canceled.status).toBe("failed");
    expect(canceled.error?.code).toBe("CANCELED");
    // 다시 생성 가능
    startDraftGeneration(project.id, {});
    await runDraftJob();
    expect(getDraftDTO(project.id)!.status).toBe("ready");

    // 내용이 있는 초안의 재생성을 취소하면 이전 초안이 그대로 '준비됨'
    const again = startDraftGeneration(project.id, { sections: ["summary"] });
    await cancelJob(again.job!.id);
    expect(getDraftDTO(project.id)!.status).toBe("ready");

    // 비정상: 행은 생성 중인데 작업이 끝나 있음 → 실패로 보여 다시 생성 가능
    const row = getDraftRowById(again.id)!;
    const { getDb } = await import("@/lib/db/client");
    const { aiDrafts } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    getDb().update(aiDrafts).set({ status: "generating" }).where(eq(aiDrafts.id, row.id)).run();
    const orphan = getDraftDTO(project.id)!;
    expect(orphan.status).toBe("failed");
    expect(() => startDraftGeneration(project.id, {})).not.toThrow();
  });

  it("generates across multiple files and validates the requested media", async () => {
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    const slot = createMediaSlot({ projectId: project.id, originalName: "interview-2.m4a", sizeBytes: 10, mimeType: "audio/mp4" });
    const m2 = updateMedia(slot.id, { status: "ready", durationMs: 20_000, kind: "audio" });
    expectAppError(() => startDraftGeneration(project.id, { mediaIds: [m2.id] }), "NO_TRANSCRIPTS", 400);
    writeTranscriptFromStt({
      projectId: project.id,
      mediaId: m2.id,
      source: "stt",
      provider: "test",
      model: null,
      language: "ko",
      isDemo: false,
      durationMs: 20_000,
      segments: [{ startMs: 0, endMs: 5000, speaker: "김대표", text: "두 번째 인터뷰에서는 해외 진출 계획을 이야기했습니다." }],
    });
    startDraftGeneration(project.id, {});
    await runDraftJob();
    const d = getDraftDTO(project.id)!;
    expect(d.sources).toHaveLength(2);
    expect(d.sources.map((s) => s.mediaId)).toContain(m2.id);
  });
});
