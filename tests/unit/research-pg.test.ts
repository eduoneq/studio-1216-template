import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => undefined }));

/**
 * 사전 리서치를 실제 Postgres 에서 확인한다 — drizzle-pg/0004_research.sql(표·고유 인덱스), JSON 열(input·content·sources),
 * 자동 저장(버전)·데모 만들기·승인 시각(bigint)·고치면 해제, 검수 항목(research.report) 저장.
 * 로컬 Postgres 가 STUDIO_PG_URL 로 열려 있을 때만 실행한다(`npm test` 는 건너뜀).
 */
const url = process.env.STUDIO_PG_URL;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-pg-research-"));

describe.skipIf(!url)("Postgres — 사전 리서치", () => {
  afterAll(async () => {
    const { closeDbForTests } = await import("@/lib/db/client");
    closeDbForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("표가 만들어지고, 자동 저장·데모 리포트·승인·해제·검수 저장이 Postgres 에서 그대로 돈다", async () => {
    process.env.DATABASE_URL = url;
    process.env.DATA_DIR = dir;
    process.env.JOB_WORKER_ENABLED = "false";
    process.env.LLM_PROVIDER = "demo";
    delete process.env.ANTHROPIC_API_KEY;
    const { resetConfigForTests } = await import("@/lib/server/config");
    resetConfigForTests();
    const { closeDbForTests, getSqlite } = await import("@/lib/db/client");
    closeDbForTests();
    getSqlite().exec("TRUNCATE projects CASCADE");

    const { createProject } = await import("@/lib/projects/repo");
    const { claimNextJob, completeJob } = await import("@/lib/jobs/queue");
    const { researchHandler } = await import("@/lib/research/job");
    const { getResearchApproval, getResearchDTO, saveResearchEdits, startResearch, deleteResearch } = await import("@/lib/research/repo");
    const { addManualSource, emptyResearchInput } = await import("@/lib/research/shared");
    const { AppError } = await import("@/lib/server/errors");
    const review = await import("@/lib/review");

    const project = createProject({ title: "PG 리서치" });
    expect(getResearchApproval(project.id)).toBeNull();
    const input = { ...emptyResearchInput(), name: "김민지", topic: "같은 자리 15년", questionCount: 8 };
    const sources = addManualSource([], { title: "지역 신문", url: "https://paper.example.com/x", body: "2011년에 지금 자리에서 문을 열었다." });

    // 자동 저장: 행이 없으면 버전 0 으로 만들고, 같은 버전으로 다시 보내면 충돌
    let dto = saveResearchEdits(project.id, { baseVersion: 0, input, sources });
    expect(dto).toMatchObject({ status: "draft", version: 1 });
    expect(dto.sources[0]).toMatchObject({ n: 1, kind: "manual", title: "지역 신문" });
    expect(() => saveResearchEdits(project.id, { baseVersion: 0, input })).toThrow(AppError);

    startResearch(project.id, input);
    const job = claimNextJob("research")!;
    completeJob(job.id, (await researchHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} })) ?? undefined);
    dto = getResearchDTO(project.id)!;
    expect(dto).toMatchObject({ status: "ready", isDemo: true });
    expect(dto.content.report.summary[0]).toMatchObject({ text: "2011년에 지금 자리에서 문을 열었다.", sources: [1] });
    expect(dto.content.questions).toHaveLength(8);

    // 승인 시각(13자리 ms)이 bigint 열에 그대로 남고, 질문을 고치면 질문지 승인만 풀린다
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, approval: { report: true, questions: true } });
    const at = dto.approval.report!;
    expect(at).toBeGreaterThan(1_700_000_000_000);
    expect(getResearchApproval(project.id)).toMatchObject({ report: { approved: true, approvedAt: at }, questions: { approved: true, adopted: 8, total: 8 } });
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, content: { ...dto.content, questions: dto.content.questions.map((q, i) => (i === 0 ? { ...q, adopted: false } : q)) } });
    expect(dto.approval).toEqual({ report: at, questions: null });

    // 검수 항목: 리포트는 저장되고 질문지는 409
    const saved = await review.saveReviewItem(project.id, "research.report");
    expect(saved).toMatchObject({ scope: "review", format: "md", fileName: "PG 리서치_사전리서치_리서치리포트_데모.md" });
    await expect(review.saveReviewItem(project.id, "questionnaire")).rejects.toMatchObject({ code: "NOT_APPROVED" });

    deleteResearch(project.id);
    expect(getResearchDTO(project.id)).toBeNull();

    // 출연자 정보가 있으면 미리 채움·만들기 시작이 그 값을 쓰고, 연락처·이메일은 넘기지 않는다
    const { addGuestToProject, updateGuest } = await import("@/lib/guests/repo");
    const { getResearchState } = await import("@/lib/research/repo");
    const withGuest = createProject({ title: "PG 출연자 리서치" });
    addGuestToProject(withGuest.id, { name: "박목화" });
    updateGuest(withGuest.id, { contact: "010-4444-5555", email: "mokhwa@example.com", topic: "천연 발효빵 10년", links: ["mokhwa.example.com"] });
    const prefill = getResearchState(withGuest.id).prefill;
    expect(prefill).toMatchObject({ name: "박목화", topic: "천연 발효빵 10년", urls: ["https://mokhwa.example.com/"] });
    expect(JSON.stringify(prefill)).not.toMatch(/4444-5555|mokhwa@/);
    expect(startResearch(withGuest.id, { ...input, name: "옛 이름" }).input).toMatchObject({ name: "박목화", topic: "천연 발효빵 10년" });
  });
});
