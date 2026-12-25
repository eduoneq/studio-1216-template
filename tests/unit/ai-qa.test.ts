import { beforeEach, describe, expect, it } from "vitest";
import { qaHandler } from "@/lib/ai/qa-job";
import { askQuestion, deleteQaEntry, getQaRow, listQaDTOs } from "@/lib/ai/repo";
import { QA_PRESETS, getPreset } from "@/lib/ai/presets";
import { resetConfigForTests } from "@/lib/server/config";
import { claimNextJob, completeJob, failJob, getJob, latestJobFor } from "@/lib/jobs/queue";
import { AppError, describeError } from "@/lib/server/errors";
import { saveTranscriptEdits } from "@/lib/transcripts/repo";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

const SEGMENTS = [
  ...SAMPLE_SEGMENTS,
  { startMs: 33000, endMs: 40500, speaker: "인터뷰어", text: "앞으로 3년 동안의 목표는 무엇인가요?" },
  { startMs: 40500, endMs: 49000, speaker: "김대표", text: "해외 판매를 시작하는 것입니다. 일본과 대만의 소규모 편집숍과 이미 이야기를 나누고 있습니다." },
];

async function runQaJob() {
  const job = claimNextJob("qa");
  if (!job) throw new Error("no queued qa job");
  try {
    const result = await qaHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
    return { ok: true as const };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await qaHandler.onFail?.(getJob(job.id)!, d);
    return { ok: false as const, error: d };
  }
}

function expectAppError(fn: () => unknown, code: string, status = 400) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
    expect((err as AppError).status).toBe(status);
    return;
  }
  throw new Error(`expected AppError ${code}`);
}

beforeEach(async () => {
  delete process.env.LLM_PROVIDER;
  delete process.env.QA_FREEFORM_ENABLED;
  resetConfigForTests();
  const { getSqlite } = await import("@/lib/db/client");
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

describe("근거 질의 (S12-F05, 데모 제공자)", () => {
  it("offers button-type presets", () => {
    expect(QA_PRESETS.map((p) => p.label)).toEqual(["핵심 주장과 근거", "언급된 숫자·지표", "앞으로의 계획·목표", "어려움·문제점", "다시 확인할 발언", "인상적인 일화"]);
    expect(getPreset("plans")?.question).toContain("계획");
    expect(getPreset("nope")).toBeUndefined();
  });

  it("answers a preset with citations that point at transcript segments", async () => {
    const { project, media, transcript } = seedProject({ segments: SEGMENTS });
    const { entry, reused } = askQuestion(project.id, { presetKey: "plans" });
    expect(reused).toBe(false);
    expect(entry.status).toBe("queued");
    expect(entry.presetKey).toBe("plans");
    expect(entry.question).toBe(getPreset("plans")!.question);

    expect((await runQaJob()).ok).toBe(true);
    const [done] = listQaDTOs(project.id);
    expect(done!.status).toBe("completed");
    expect(done!.isDemo).toBe(true);
    expect(done!.answerText).toContain("데모");
    const target = transcript!.segments[6]!;
    const c = done!.citations.find((x) => x.segmentIds.includes(target.id))!;
    expect(c).toBeTruthy();
    expect(c.mediaId).toBe(media.id);
    expect(c.startMs).toBe(40500);
    expect(c.label).toBe("interview-1.m4a · 00:40–00:49");
    expect(done!.answer!.blocks.some((b) => b.citations.length > 0)).toBe(true);
    expect(done!.sources).toEqual([{ mediaId: media.id, transcriptId: transcript!.id, version: 1, isDemo: false }]);
    expect(done!.basedOnDemo).toBe(false);
  });

  it("reuses an answer for the same preset and transcript version, unless forced or the transcript changed", async () => {
    const { project, media, transcript } = seedProject({ segments: SEGMENTS });
    const first = askQuestion(project.id, { presetKey: "numbers" });
    // 진행 중인 같은 질문 → 같은 기록
    const dup = askQuestion(project.id, { presetKey: "numbers" });
    expect(dup.reused).toBe(true);
    expect(dup.entry.id).toBe(first.entry.id);
    await runQaJob();
    const cached = askQuestion(project.id, { presetKey: "numbers" });
    expect(cached).toMatchObject({ reused: true, entry: { id: first.entry.id, status: "completed" } });
    const forced = askQuestion(project.id, { presetKey: "numbers", force: true });
    expect(forced.reused).toBe(false);
    await runQaJob();

    const segs = transcript!.segments.map((s) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text }));
    segs[4]!.text = "지금은 입점 공방이 130곳이고, 재구매율이 45퍼센트 정도 됩니다.";
    saveTranscriptEdits(media.id, { baseVersion: 1, segments: segs });
    const afterEdit = askQuestion(project.id, { presetKey: "numbers" });
    expect(afterEdit.reused).toBe(false);
    expect(afterEdit.entry.sources[0]!.version).toBe(2);
    expect(listQaDTOs(project.id).map((e) => e.id)[0]).toBe(afterEdit.entry.id);
  });

  it("validates questions and respects QA_FREEFORM_ENABLED", () => {
    const { project } = seedProject({ segments: SEGMENTS });
    expectAppError(() => askQuestion(project.id, { presetKey: "nope" }), "UNKNOWN_PRESET");
    expectAppError(() => askQuestion(project.id, { question: " a " }), "QUESTION_TOO_SHORT");
    expectAppError(() => askQuestion(project.id, { question: "가".repeat(501) }), "QUESTION_TOO_LONG");
    expect(askQuestion(project.id, { question: "  창업   계기는? " }).entry.question).toBe("창업 계기는?");
    process.env.QA_FREEFORM_ENABLED = "false";
    resetConfigForTests();
    expectAppError(() => askQuestion(project.id, { question: "창업 계기는 무엇인가요?" }), "QA_FREEFORM_DISABLED");
    // 버튼형은 계속 가능
    expect(askQuestion(project.id, { presetKey: "claims" }).reused).toBe(false);
  });

  it("rejects projects without transcripts", () => {
    const { project } = seedProject();
    expectAppError(() => askQuestion(project.id, { presetKey: "claims" }), "NO_TRANSCRIPTS");
  });

  it("keeps the failure reason, retries in place, and deletes (canceling active jobs)", async () => {
    const { project } = seedProject({ segments: SEGMENTS });
    const { entry } = askQuestion(project.id, { question: "창업 계기는 무엇인가요?" });
    // 작업 대상 파일이 사라진 상황
    const { getDb } = await import("@/lib/db/client");
    const { jobs } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const job = latestJobFor({ type: "qa", targetId: entry.id })!;
    getDb().update(jobs).set({ payload: { mediaIds: ["md_doesnotexist0000"], question: entry.question, presetKey: null } }).where(eq(jobs.id, job.id)).run();
    expect((await runQaJob()).ok).toBe(false);
    const [failed] = listQaDTOs(project.id);
    expect(failed).toMatchObject({ id: entry.id, status: "failed", error: { code: "NO_TRANSCRIPTS" } });

    const retry = askQuestion(project.id, { question: entry.question, force: true, retryOf: entry.id });
    expect(getQaRow(entry.id)).toBeUndefined();
    expect(listQaDTOs(project.id).map((e) => e.id)).toEqual([retry.entry.id]);

    // 진행 중 삭제 → 작업 취소
    await deleteQaEntry(retry.entry.id);
    expect(getQaRow(retry.entry.id)).toBeUndefined();
    expect(latestJobFor({ type: "qa", targetId: retry.entry.id })!.status).toBe("canceled");
  });

  it("keeps an answer without citations (no matching sentences)", async () => {
    const { project } = seedProject({ segments: SEGMENTS });
    askQuestion(project.id, { question: "양자역학 연구 성과는?" });
    await runQaJob();
    const [e] = listQaDTOs(project.id);
    expect(e!.status).toBe("completed");
    expect(e!.citations).toEqual([]);
    expect(e!.answerText).toContain("찾지 못했어요");
  });
});
