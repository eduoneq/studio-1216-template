import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { eq } from "drizzle-orm";
import { GET as listRoute } from "@/app/api/projects/[projectId]/review/route";
import { POST as exportRoute } from "@/app/api/projects/[projectId]/review/export/route";
import { POST as zipRoute } from "@/app/api/projects/[projectId]/review/zip/route";
import { getDb } from "@/lib/db/client";
import { exportsTable } from "@/lib/db/schema";
import { claimNextJob, completeJob } from "@/lib/jobs/queue";
import { researchHandler } from "@/lib/research/job";
import { getResearchDTO, saveResearchEdits, startResearch } from "@/lib/research/repo";
import { addManualSource, emptyResearchInput } from "@/lib/research/shared";
import type { ReviewCopyResponse, ReviewListResponse, ReviewZipResponse } from "@/lib/review/catalog";
import { resetConfigForTests } from "@/lib/server/config";
import { resolveDataPath } from "@/lib/server/storage";
import type { ExportDTO, ResearchInput } from "@/lib/types";
import { seedProject } from "./helpers";

vi.mock("next/server", () => ({ connection: async () => undefined }));

/**
 * 검수·내보내기 등록부의 사전 리서치 항목 — research.report(리서치 리포트) · questionnaire(질문지, 채택한 질문).
 * 승인은 준비 탭의 체크 2개(research.report_approved_at · questions_approved_at)이고, 서버가 승인 전 저장·복사·묶음을 409 로 막는다.
 * AI 없이 돌도록 데모 연결로 리포트를 만든다(직접 넣은 자료의 문장을 옮김).
 */

const p = (projectId: string) => ({ params: Promise.resolve({ projectId }) });
const post = (body?: unknown) =>
  new Request("http://127.0.0.1/api/review", { method: "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

async function call<T>(res: Promise<Response>): Promise<{ status: number; json: T & { error?: { code: string; message: string } } }> {
  const r = await res;
  return { status: r.status, json: (await r.json()) as T & { error?: { code: string; message: string } } };
}

const list = (projectId: string) => call<ReviewListResponse>(listRoute(new Request("http://127.0.0.1/api/review"), p(projectId)));
const save = (projectId: string, itemId: string) => call<{ export: ExportDTO }>(exportRoute(post({ itemId }), p(projectId)));
const copy = (projectId: string, itemId: string) => call<ReviewCopyResponse>(exportRoute(post({ itemId, mode: "copy" }), p(projectId)));
const zip = (projectId: string) => call<ReviewZipResponse>(zipRoute(post(), p(projectId)));

const input = (): ResearchInput => ({ ...emptyResearchInput(), name: "김민지", topic: "15년 동안 같은 자리를 지킨 이야기", questionCount: 8 });

const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  saved.LLM_PROVIDER = process.env.LLM_PROVIDER;
  saved.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  process.env.LLM_PROVIDER = "demo";
  delete process.env.ANTHROPIC_API_KEY;
  resetConfigForTests();
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigForTests();
});

/** 직접 넣은 자료 1개로 데모 리포트·질문지 8개를 만든다 */
async function makeResearch(projectId: string) {
  const sources = addManualSource([], { title: "지역 신문 소개 기사", url: "https://paper.example.com/x", body: "2011년에 지금 자리에서 문을 열었다. 동네 행사에서 시식회를 열었다." });
  saveResearchEdits(projectId, { baseVersion: 0, input: input(), sources });
  startResearch(projectId, input());
  const job = claimNextJob("research")!;
  const result = await researchHandler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
  completeJob(job.id, result ?? undefined);
  return getResearchDTO(projectId)!;
}

describe("검수·내보내기 — 사전 리서치 항목", () => {
  it("리서치가 없으면 준비 항목은 '아직 없음', 문서 순서표대로 맨 위(100 · 200 원고 · 300)에 '준비' 묶음으로 보인다", async () => {
    const { project } = seedProject({ title: "리서치 없음" });
    const res = await list(project.id);
    expect(res.status).toBe(200);
    const ids = res.json.items.map((i) => i.id);
    expect(ids.slice(0, 3)).toEqual(["research.report", "script.draft", "questionnaire"]);
    for (const i of res.json.items.slice(0, 3)) expect(i).toMatchObject({ group: "준비", format: "md", state: "missing", exportable: false });
    expect((await save(project.id, "research.report")).status).toBe(409);
  });

  it("승인 전: '승인 전'·사유·준비 탭 링크, 저장·복사는 409 · 승인 후: 그 부분과 출처만 담은 Markdown", async () => {
    const { project } = seedProject({ title: "빵집 인터뷰" });
    let dto = await makeResearch(project.id);
    // 질문 하나만 채택 취소 → 채택 7/8
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, content: { ...dto.content, questions: dto.content.questions.map((q, i) => (i === 0 ? { ...q, adopted: false } : q)) } });

    let byId = Object.fromEntries((await list(project.id)).json.items.map((i) => [i.id, i]));
    expect(byId["research.report"]).toMatchObject({ state: "pending", label: "리서치 리포트", place: { tab: "prep", label: "준비 탭에서 승인하기" }, note: "데모 결과" });
    expect(byId["research.report"]!.reason).toContain("출처와 대조했고 리포트를 승인합니다");
    expect(byId["questionnaire"]).toMatchObject({ state: "pending", label: "질문지 (채택한 질문)", note: "데모 결과 · 채택 7/8" });
    expect(byId["questionnaire"]!.reason).toContain("질문지를 검토했고 승인합니다");
    const blocked = await save(project.id, "research.report");
    expect(blocked.status).toBe(409);
    expect(blocked.json.error!.code).toBe("NOT_APPROVED");
    expect((await copy(project.id, "questionnaire")).status).toBe(409);

    // 준비 탭에서 둘 다 승인
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, approval: { report: true, questions: true } });
    byId = Object.fromEntries((await list(project.id)).json.items.map((i) => [i.id, i]));
    expect(byId["research.report"]).toMatchObject({ state: "approved", exportable: true, approvedAt: dto.approval.report });
    expect(byId["questionnaire"]).toMatchObject({ state: "approved", exportable: true, approvedAt: dto.approval.questions });

    const report = await copy(project.id, "research.report");
    expect(report.status).toBe(200);
    expect(report.json.fileName).toBe("빵집 인터뷰_사전리서치_리서치리포트_데모.md");
    expect(report.json.text).toContain("리서치 리포트");
    expect(report.json.text).toContain("2011년에 지금 자리에서 문을 열었다.");
    expect(report.json.text).toContain("## 출처");
    expect(report.json.text).not.toMatch(/^## 질문지/m);

    const questions = await copy(project.id, "questionnaire");
    expect(questions.json.fileName).toBe("빵집 인터뷰_사전리서치_질문지_데모.md");
    expect(questions.json.text).toContain("채택 7/8");
    expect(questions.json.text).not.toContain(dto.content.questions[0]!.question);
    expect(questions.json.text).toContain(dto.content.questions[1]!.question);
    expect(questions.json.text).not.toMatch(/^## 리서치 리포트/m);
    expect(questions.json.text).toContain("## 출처");

    const file = await save(project.id, "research.report");
    expect(file.status).toBe(201);
    expect(file.json.export).toMatchObject({ scope: "review", format: "md" });
  });

  it("고치면 승인이 풀려 다시 막히고, 전체 묶음에는 승인한 리서치 항목만 들어간다", async () => {
    const { project } = seedProject({ title: "묶음 시험" });
    let dto = await makeResearch(project.id);
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, approval: { report: true, questions: true } });
    // 질문을 고치면 질문지 승인만 풀린다
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, content: { ...dto.content, questions: dto.content.questions.map((q, i) => (i === 0 ? { ...q, question: "고친 질문이에요?" } : q)) } });
    expect(dto.approval.questions).toBeNull();
    expect((await save(project.id, "questionnaire")).status).toBe(409);

    const r = await zip(project.id);
    expect(r.status).toBe(201);
    expect(r.json.itemIds).toEqual(["research.report"]);
    const row = getDb().select().from(exportsTable).where(eq(exportsTable.id, r.json.export.id)).get()!;
    const files = unzipSync(new Uint8Array(fs.readFileSync(resolveDataPath(row.storagePath))));
    const names = Object.keys(files);
    expect(names).toEqual(["묶음 시험_사전리서치_리서치리포트_데모.md"]);
    expect(strFromU8(files[names[0]!]!)).toContain("리서치 리포트");
  });
});
