import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetClaudeClientForTests } from "@/lib/ai/providers/anthropic";
import { exportBlockReason } from "@/lib/exports/catalog";
import { getExportAvailability } from "@/lib/exports/repo";
import { createExport, readExportPreview } from "@/lib/exports/service";
import { claimNextJob, completeJob, failJob, getJob, requeueJob } from "@/lib/jobs/queue";
import { researchHandler } from "@/lib/research/job";
import { deleteResearch, getResearchApproval, getResearchDTO, getResearchState, saveResearchEdits, startResearch } from "@/lib/research/repo";
import { addGuestToProject, updateGuest } from "@/lib/guests/repo";
import { RESEARCH_STORY_MAX, addManualSource, applyGuestFields, emptyResearchInput, newManualQuestion } from "@/lib/research/shared";
import { resetConfigForTests } from "@/lib/server/config";
import { AppError, describeError } from "@/lib/server/errors";
import { resolveDataPath } from "@/lib/server/storage";
import { listRecentEvents } from "@/lib/server/events";
import type { ResearchDTO, ResearchInput, ResearchSource } from "@/lib/types";
import { anthropicMockRequests, resetAnthropicMock, startAnthropicMockServer } from "../mocks/anthropic";
import { mockState } from "../mocks/shared";
import { seedProject } from "./helpers";

/**
 * 사전 리서치 작업·저장소 — tests/mocks/anthropic.ts 목(웹 검색 결과·인용·pause_turn·오류 블록)과
 * 시험 안의 작은 OpenAI 호환 서버로 요청 형태, 공개자료 번호(직접 넣은 자료 → 웹 결과), 연락처 가림,
 * 웹 끔·OpenAI 호환·데모, 질문지만 다시 만들기, 자동 저장(draft 행)·승인(고치면 해제)·버전 충돌, 내보내기를 검증한다.
 */

interface ReqBody {
  model: string;
  max_tokens: number;
  tools?: Array<Record<string, unknown>>;
  thinking?: unknown;
  temperature?: unknown;
  tool_choice?: unknown;
  container?: string;
  output_config: { effort?: string; format?: { type: string; schema: { properties: Record<string, unknown> } } };
  messages: Array<{ role: string; content: Array<{ type: string; text?: string }> }>;
}

interface ChatBody {
  model: string;
  response_format?: { type: string; json_schema?: { name?: string } };
  messages: Array<{ role: string; content: string }>;
}

let mock: { url: string; close: () => Promise<void> };
let chat: http.Server;
let chatBase = "";
const chatBodies: ChatBody[] = [];

/** OpenAI 호환 서버 — 리포트+질문 또는 질문만 JSON (출처 없는 요약 문장 1개 포함) */
function chatAnswer(body: ChatBody): unknown {
  const name = body.response_format?.json_schema?.name;
  const questions = Array.from({ length: 8 }, (_, i) => ({
    stage: ["intro", "intro", "growth", "crisis", "crisis", "present", "present", "advice"][i],
    question: `로컬 질문 ${i + 1}: 그날은 어떤 장면이었나요?`,
    basis: `로컬 근거 ${i + 1}`,
    basisFrom: "source",
    sources: [1],
  }));
  if (name === "interview_questions") return { questions };
  return {
    report: {
      summary: [
        { text: "로컬 요약: 2011년에 문을 열었어요.", sources: [1] },
        { text: "로컬 요약: 출처 없는 문장", sources: [] },
      ],
      timeline: [{ period: "2011", event: "개업", sources: [1] }],
      facts: [{ text: "로컬 사실", sources: [1] }],
      angles: [{ text: "로컬 인터뷰 포인트", sources: [] }],
      toConfirm: [{ text: "얼굴 노출 동의", sources: [] }],
      uncertain: [],
    },
    questions,
  };
}

beforeAll(async () => {
  mock = await startAnthropicMockServer();
  chat = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as ChatBody;
      chatBodies.push(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-r",
          object: "chat.completion",
          created: 1,
          model: body.model,
          choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(chatAnswer(body)), refusal: null } }],
          usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
        }),
      );
    });
  });
  await new Promise<void>((r) => chat.listen(0, "127.0.0.1", r));
  chatBase = `http://127.0.0.1:${(chat.address() as AddressInfo).port}/v1`;
});

afterAll(async () => {
  await mock.close();
  chat.closeAllConnections();
  await new Promise<void>((r) => chat.close(() => r()));
  for (const k of ["LLM_PROVIDER", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "LLM_BASE_URL", "LLM_MODEL"]) delete process.env[k];
  resetConfigForTests();
  resetClaudeClientForTests();
});

beforeEach(async () => {
  process.env.LLM_PROVIDER = "anthropic";
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.ANTHROPIC_BASE_URL = mock.url;
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_MODEL;
  resetConfigForTests();
  resetClaudeClientForTests();
  resetAnthropicMock();
  chatBodies.length = 0;
  const { getSqlite } = await import("@/lib/db/client");
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

const input = (patch: Partial<ResearchInput> = {}): ResearchInput => ({
  ...emptyResearchInput(),
  name: "김민지",
  organization: "동네 빵집",
  field: "빵집 운영",
  topic: "15년 동안 같은 자리를 지킨 이야기",
  story: "퇴사 후 창업",
  ...patch,
});

/** 직접 넣은 자료 — 본문에 연락처가 섞여 있다(AI 에 보내기 전에 가려야 한다) */
const paper = (): ResearchSource[] =>
  addManualSource([], { title: "지역 신문 소개 기사", url: "https://paper.example.com/x", body: "2011년에 지금 자리에서 문을 열었다. 문의 owner@shop.example.com 010-2222-3333." });

function setDemo() {
  process.env.LLM_PROVIDER = "demo";
  delete process.env.ANTHROPIC_API_KEY;
  resetConfigForTests();
}

function setOpenAi() {
  process.env.LLM_PROVIDER = "openai-compatible";
  process.env.LLM_BASE_URL = chatBase;
  process.env.LLM_MODEL = "qwen3:14b";
  delete process.env.ANTHROPIC_API_KEY;
  resetConfigForTests();
}

/** 출연자 정보·공개자료를 자동 저장한 '만들기 전' 행 */
function draft(projectId: string, patch: Partial<ResearchInput> = {}, sources: ResearchSource[] = paper()): ResearchDTO {
  return saveResearchEdits(projectId, { baseVersion: 0, input: input(patch), sources });
}

async function run() {
  const job = claimNextJob("research")!;
  expect(job).toBeTruthy();
  const stages: string[] = [];
  try {
    const result = await researchHandler.run({ job, signal: new AbortController().signal, progress: (_v, s) => void (s && stages.at(-1) !== s && stages.push(s)), setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
    return { ok: true as const, result, stages, job };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await researchHandler.onFail?.(getJob(job.id)!, d);
    return { ok: false as const, error: d, raw: err, stages, job };
  }
}

const bodies = () => anthropicMockRequests().map((r) => r.body as unknown as ReqBody);
const textOf = (b: ReqBody) => b.messages[0]!.content.map((c) => c.text ?? "").join("\n");

function allNumbers(dto: ResearchDTO): number[] {
  const r = dto.content.report;
  return [...r.summary, ...r.timeline, ...r.facts, ...r.angles, ...r.toConfirm, ...dto.content.questions].flatMap((x) => x.sources);
}

describe("리서치 리포트 만들기 (Claude · 웹 검색)", () => {
  it("직접 넣은 자료 [1] 다음에 웹 결과 번호를 이어 매기고, 리포트·질문지를 만든다", async () => {
    const { project } = seedProject();
    const d = draft(project.id);
    expect(d).toMatchObject({ status: "draft", version: 1 });
    const started = startResearch(project.id, input({ urls: ["https://shop.example.com/about"], questionCount: 8 }));
    expect(started).toMatchObject({ status: "generating", target: "report" });
    const r = await run();
    expect(r.ok).toBe(true);
    expect(r.stages).toEqual(expect.arrayContaining(["웹에서 찾는 중이에요", "자료를 정리하는 중이에요"]));

    const dto = getResearchDTO(project.id)!;
    expect(dto).toMatchObject({ status: "ready", isDemo: false, provider: "anthropic", searchCount: 1, fetchCount: 1, approval: { report: null, questions: null } });
    // [1] 직접 넣은 자료 → [2..] 읽은 페이지·검색 결과 (인용의 끝 / 주소는 같은 출처로 합친다)
    expect(dto.sources.map((s) => [s.n, s.kind, s.domain])).toEqual([
      [1, "manual", "paper.example.com"],
      [2, "web", "shop.example.com"],
      [3, "web", "news.example.com"],
      [4, "web", "blog.example.org"],
      [5, "web", "example.net"],
    ]);
    expect(dto.sources[1]!.provided).toBe(true);
    expect(dto.sources[2]!.body).toContain("15년째");

    const rep = dto.content.report;
    expect(allNumbers(dto).every((n) => n >= 1 && n <= dto.sources.length)).toBe(true);
    // 범위 밖 번호 99 는 버리고, 출처 없는 요약 문장·사실은 '확인 필요'로
    expect(rep.summary.map((s) => s.sources)).toEqual([[1], [2]]);
    expect(rep.summary.map((s) => s.text)).not.toContain("목 출처 없는 요약 문장");
    expect(rep.facts.map((h) => h.text)).not.toContain("목 출처 없는 활동");
    expect(rep.uncertain.map((u) => u.text)).toEqual(expect.arrayContaining(["목 출처 없는 요약 문장", "목 출처 없는 활동", "이름이 같은 다른 사람이 있을 수 있어요"]));
    expect(rep.timeline.map((t) => t.period)).toEqual(["2011", "2026.11"]);
    expect(rep.toConfirm.map((t) => t.text)).toEqual(["목: 가게 이름과 얼굴을 영상에 그대로 내보내도 되는지"]);
    const qs = dto.content.questions;
    expect(qs).toHaveLength(8);
    expect(qs.every((q) => q.adopted && q.origin === "ai")).toBe(true);
    expect(qs.map((q) => q.stage)).toEqual(["intro", "intro", "growth", "crisis", "crisis", "present", "present", "advice"]);
    expect(qs.filter((q) => q.basisKind === "application").map((q) => q.basis)).toContain("퇴사 후 창업");
    expect(dto.generatedContent).toEqual(dto.content);
    // 활동 기록에 웹 검색 횟수와 Claude 토큰(수집 + 정리)을 남긴다 — 사용료를 확인할 수 있게
    const generated = listRecentEvents(10, project.id).find((e) => e.type === "research.generated");
    expect(generated?.message).toMatch(/웹 검색 1회 · 페이지 1개 읽음 · 공개자료 5개 · Claude 토큰 입력 [1-9][\d,]* · 출력 [1-9][\d,]*$/);

    // 요청 형태: 수집(웹 도구) → 정리(구조화 출력). 연락처는 어디에도 보내지 않는다
    const [collect, organize] = bodies();
    expect(bodies()).toHaveLength(2);
    expect(collect!.tools).toEqual([
      { type: "web_search_20260318", name: "web_search", max_uses: 8, user_location: { type: "approximate", country: "KR", timezone: "Asia/Seoul" } },
      { type: "web_fetch_20260318", name: "web_fetch", max_uses: 6, max_content_tokens: 12000 },
    ]);
    for (const b of [collect!, organize!]) {
      expect(b.thinking).toBeUndefined();
      expect(b.temperature).toBeUndefined();
      expect(b.tool_choice).toBeUndefined();
      expect(b.output_config.effort).toBe("medium");
      expect(textOf(b)).not.toMatch(/owner@|2222-3333/);
    }
    expect(textOf(collect!)).toContain("https://shop.example.com/about");
    expect(textOf(collect!)).toContain("<provided_materials>");
    expect(organize!.tools).toBeUndefined();
    expect(Object.keys(organize!.output_config.format!.schema.properties)).toEqual(["report", "questions"]);
    const organizeText = textOf(organize!);
    expect(organizeText).toContain("[1] 지역 신문 소개 기사 — https://paper.example.com/x (담당자가 직접 넣은 자료)");
    expect(organizeText).toContain("[3] 김민지, 15년째 같은 자리 — 목 기사 — https://news.example.com/articles/1001 (웹 검색 결과 · 날짜: 2025년 3월 2일)");
    expect(organizeText).toContain("(연락처 가림)");
    expect(organizeText).toContain("질문 8개(questions)");
    expect(organizeText).toMatch(/15년째 같은 자리에서 가게를 운영하고 있다\. \[3\]/);
  });

  it("pause_turn 이면 응답을 그대로 assistant 로 붙여 이어 보낸다", async () => {
    mockState.anthropic = { mode: "research_pause" };
    const { project } = seedProject();
    startResearch(project.id, input());
    const r = await run();
    expect(r.ok).toBe(true);
    const all = bodies();
    expect(all).toHaveLength(3);
    const second = all[1]!;
    expect(second.messages).toHaveLength(2);
    expect(second.messages[1]!.role).toBe("assistant");
    expect(second.messages[1]!.content.map((b) => b.type)).toEqual(["thinking", "server_tool_use", "web_search_tool_result"]);
    // "계속" 같은 user 메시지를 끼워 넣지 않는다
    expect(second.messages.filter((m) => m.role === "user")).toHaveLength(1);
    const dto = getResearchDTO(project.id)!;
    expect(dto.status).toBe("ready");
    expect(dto.sources.length).toBe(3);
    expect(dto.searchCount).toBe(1);
    expect((r.result as { resumes: number }).resumes).toBe(1);
  });

  it("웹 검색 오류만 오면 — 직접 넣은 자료가 없으면 다시 시도할 수 있는 오류로 멈추고, 있으면 그 자료로 만든다", async () => {
    mockState.anthropic = { mode: "web_search_error" };
    const { project } = seedProject();
    startResearch(project.id, input());
    const r = await run();
    expect(r.ok).toBe(false);
    expect(r.error).toMatchObject({ code: "RESEARCH_SEARCH_BUSY", retryable: true });
    expect(r.error!.detail).toContain("unavailable");
    expect(bodies()).toHaveLength(1);

    resetAnthropicMock();
    mockState.anthropic = { mode: "web_search_error" };
    const other = seedProject().project;
    draft(other.id);
    startResearch(other.id, input());
    const ok = await run();
    expect(ok.ok).toBe(true);
    const dto = getResearchDTO(other.id)!;
    expect(dto.sources.map((s) => s.kind)).toEqual(["manual"]);
    expect(dto.content.report.summary[0]!.sources).toEqual([1]);
  });

  it("웹 검색이 꺼진 연결이면 한국어 사유와 관리자용 기술 상세를 남긴다", async () => {
    mockState.anthropic = { mode: "web_disabled" };
    const { project } = seedProject();
    startResearch(project.id, input());
    const r = await run();
    expect(r.ok).toBe(false);
    expect(r.error).toMatchObject({ code: "RESEARCH_WEB_DISABLED", retryable: false });
    expect(r.error!.message).toContain("웹 검색을 쓸 수 없어요");
    expect(r.error!.detail).toContain("web_search");
    expect(getResearchDTO(project.id)).toMatchObject({ status: "failed", error: { code: "RESEARCH_WEB_DISABLED" } });
  });

  it("거절(refusal)은 리서치 문구로 알린다", async () => {
    mockState.anthropic = { mode: "refusal" };
    const { project } = seedProject();
    startResearch(project.id, input());
    const r = await run();
    expect(r.ok).toBe(false);
    expect(r.error).toMatchObject({ code: "AI_REFUSED" });
    expect(r.error!.message).toContain("리서치");
  });

  it("정리 응답이 길이 한도에서 잘리면 질문 수를 줄이라고 안내한다", async () => {
    const { project } = seedProject();
    startResearch(project.id, input());
    const job = claimNextJob("research")!;
    const p = researchHandler.run({
      job,
      signal: new AbortController().signal,
      progress: (_v, s) => {
        if (s === "자료를 정리하는 중이에요") mockState.anthropic = { mode: "max_tokens" };
      },
      setExternalId: () => {},
    });
    await expect(p).rejects.toMatchObject({ code: "AI_TRUNCATED", message: expect.stringContaining("질문 수를 줄여") });
  });
});

describe("웹 검색 없이 — 직접 넣은 자료만", () => {
  it("웹에서 찾기를 끄면 자료가 있어야 하고, 정리 호출 하나로 만든다", async () => {
    const { project } = seedProject();
    expect(() => startResearch(project.id, input({ webSearch: false }))).toThrow(expect.objectContaining({ code: "RESEARCH_NO_MATERIALS", status: 400 }));
    draft(project.id, { webSearch: false });
    startResearch(project.id, input({ webSearch: false }));
    const r = await run();
    expect(r.ok).toBe(true);
    expect(r.stages).toEqual(["자료를 정리하는 중이에요"]);
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]!.tools).toBeUndefined();
    const dto = getResearchDTO(project.id)!;
    expect(dto).toMatchObject({ status: "ready", provider: "anthropic", isDemo: false, searchCount: 0, fetchCount: 0 });
    expect(dto.sources.map((s) => [s.n, s.kind])).toEqual([[1, "manual"]]);
  });

  it("OpenAI 호환 연결: 웹 검색은 Claude 에서만이라 안내하고, 직접 넣은 자료로 리포트·질문지를 만든다", async () => {
    setOpenAi();
    const { project } = seedProject();
    const state = getResearchState(project.id);
    expect(state).toMatchObject({ mode: "openai", research: null });
    expect(state.modeReason).toContain("웹 검색은 Claude 연결에서만");
    expect(() => startResearch(project.id, input())).toThrow(expect.objectContaining({ code: "RESEARCH_NO_MATERIALS", status: 400 }));

    draft(project.id);
    startResearch(project.id, input());
    const r = await run();
    expect(r.ok).toBe(true);
    expect(anthropicMockRequests()).toHaveLength(0);
    expect(chatBodies).toHaveLength(1);
    expect(chatBodies[0]!.response_format?.json_schema?.name).toBe("interview_research");
    expect(JSON.stringify(chatBodies[0]!.messages)).not.toMatch(/owner@|2222-3333/);
    const dto = getResearchDTO(project.id)!;
    expect(dto).toMatchObject({ status: "ready", provider: "openai-compatible", model: "qwen3:14b", isDemo: false, searchCount: 0 });
    expect(dto.content.report.summary.map((s) => s.text)).toEqual(["로컬 요약: 2011년에 문을 열었어요."]);
    expect(dto.content.report.uncertain.map((u) => u.text)).toContain("로컬 요약: 출처 없는 문장");
    expect(dto.content.questions).toHaveLength(8);

    startResearch(project.id, input(), "questions");
    expect((await run()).ok).toBe(true);
    expect(chatBodies[1]!.response_format?.json_schema?.name).toBe("interview_questions");
  });

  it("AI 연결이 없으면 AI_NOT_CONFIGURED", () => {
    delete process.env.ANTHROPIC_API_KEY;
    resetConfigForTests();
    const { project } = seedProject();
    expect(getResearchState(project.id).mode).toBe("not_configured");
    expect(() => startResearch(project.id, input())).toThrow(expect.objectContaining({ code: "AI_NOT_CONFIGURED" }));
  });
});

describe("질문지 초안 만들기 (질문지만)", () => {
  it("리포트·공개자료·리포트 승인은 그대로 두고, AI 질문만 새로 만들며 직접 추가한 질문은 남긴다", async () => {
    const { project } = seedProject();
    draft(project.id);
    startResearch(project.id, input());
    await run();
    const before = getResearchDTO(project.id)!;
    const mine = { ...newManualQuestion("growth"), question: "직접 추가한 질문이에요?" };
    const approved = saveResearchEdits(project.id, {
      baseVersion: before.version,
      content: { ...before.content, questions: [...before.content.questions, mine] },
      approval: { report: true, questions: true },
    });
    expect(approved.approval.report).toEqual(expect.any(Number));
    resetAnthropicMock();

    startResearch(project.id, approved.input, "questions");
    const r = await run();
    expect(r.ok).toBe(true);
    expect(r.stages).toEqual(["질문지를 만드는 중이에요"]);
    const [req] = bodies();
    expect(bodies()).toHaveLength(1);
    expect(req!.tools).toBeUndefined();
    expect(Object.keys(req!.output_config.format!.schema.properties)).toEqual(["questions"]);
    expect(textOf(req!)).toContain("<report>");
    expect(textOf(req!)).toContain("15년째 같은 자리에서 가게를 꾸려 왔어요.");

    const after = getResearchDTO(project.id)!;
    expect(after.content.report).toEqual(approved.content.report);
    expect(after.sources).toEqual(approved.sources);
    expect(after.approval.report).toBe(approved.approval.report);
    expect(after.approval.questions).toBeNull();
    const texts = after.content.questions.map((q) => q.question);
    expect(texts).toContain("직접 추가한 질문이에요?");
    expect(texts.filter((t) => t.startsWith("목 새 질문"))).toHaveLength(8);
    expect(texts.some((t) => t.startsWith("목 질문"))).toBe(false);
  });
});

describe("자동 저장·승인", () => {
  it("행이 없으면 버전 0 으로 '만들기 전' 행을 만들고, 그 뒤 0 으로 다시 보내면 충돌이다", () => {
    const { project } = seedProject();
    expect(getResearchApproval(project.id)).toBeNull();
    const d = draft(project.id);
    expect(d).toMatchObject({ status: "draft", version: 1, approval: { report: null, questions: null } });
    expect(d.sources.map((s) => [s.n, s.title])).toEqual([[1, "지역 신문 소개 기사"]]);
    expect(() => saveResearchEdits(project.id, { baseVersion: 0, input: input() })).toThrow(expect.objectContaining({ code: "VERSION_CONFLICT", status: 409 }));
    expect(getResearchApproval(project.id)).toMatchObject({
      researchId: d.id,
      status: "draft",
      report: { approved: false, approvedAt: null, hasContent: false },
      questions: { approved: false, approvedAt: null, adopted: 0, total: 0 },
    });
    expect(() => saveResearchEdits(project.id, { baseVersion: 1 })).toThrow(expect.objectContaining({ code: "NOTHING_TO_SAVE" }));
  });

  it("승인 시각을 저장하고, 내용을 고치면 그 부분 승인만 풀린다", async () => {
    const { project } = seedProject();
    draft(project.id);
    startResearch(project.id, input());
    await run();
    let dto = getResearchDTO(project.id)!;

    dto = saveResearchEdits(project.id, { baseVersion: dto.version, approval: { report: true, questions: true } });
    const reportAt = dto.approval.report!;
    const questionsAt = dto.approval.questions!;
    expect(reportAt).toEqual(expect.any(Number));
    expect(getResearchApproval(project.id)).toMatchObject({ report: { approved: true, approvedAt: reportAt, hasContent: true }, questions: { approved: true, adopted: 8, total: 8 } });

    // 다시 true 를 보내도 고친 것이 없으면 처음 승인 시각 그대로
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, approval: { report: true, questions: true } });
    expect(dto.approval).toEqual({ report: reportAt, questions: questionsAt });

    // 질문 채택을 바꾸면 질문지 승인만 풀린다
    const questions = dto.content.questions.map((q, i) => (i === 0 ? { ...q, adopted: false } : q));
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, content: { ...dto.content, questions } });
    expect(dto.approval).toEqual({ report: reportAt, questions: null });
    expect(getResearchApproval(project.id)!.questions).toMatchObject({ approved: false, adopted: 7, total: 8 });

    // 공개자료를 더하면 리포트 승인이 풀린다
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, sources: addManualSource(dto.sources, { title: "라디오 출연 요약", url: "", body: "2025년 가을 라디오에 나왔다." }) });
    expect(dto.approval.report).toBeNull();
    expect(dto.sources.at(-1)).toMatchObject({ n: 5, kind: "manual" });

    // 리포트 문장을 고치면서 승인하면 새 시각으로 승인된다
    const facts = dto.content.report.facts.map((f, i) => (i === 0 ? { ...f, text: "담당자가 고친 사실" } : f));
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, content: { ...dto.content, report: { ...dto.content.report, facts } }, approval: { report: true } });
    expect(dto.approval.report).toEqual(expect.any(Number));
    expect(dto.content.report.facts[0]!.text).toBe("담당자가 고친 사실");
    expect(dto.generatedContent!.report.facts[0]!.text).not.toBe("담당자가 고친 사실");

    // 채택한 질문이 없으면 질문지는 승인할 수 없다
    const none = dto.content.questions.map((q) => ({ ...q, adopted: false }));
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, content: { ...dto.content, questions: none }, approval: { questions: true } });
    expect(dto.approval.questions).toBeNull();
  });

  it("만드는 중에는 다시 만들기·저장·지우기를 막고(409), 버전이 다르면 저장을 막는다(409)", async () => {
    const { project } = seedProject();
    startResearch(project.id, input());
    expect(() => startResearch(project.id, input())).toThrow(expect.objectContaining({ code: "RESEARCH_GENERATING", status: 409 }));
    expect(() => saveResearchEdits(project.id, { baseVersion: 1, approval: { report: true } })).toThrow(expect.objectContaining({ status: 409 }));
    expect(() => deleteResearch(project.id)).toThrow(expect.objectContaining({ code: "RESEARCH_GENERATING", status: 409 }));
    await run();

    const dto = getResearchDTO(project.id)!;
    saveResearchEdits(project.id, { baseVersion: dto.version, approval: { report: true } });
    let err: unknown;
    try {
      saveResearchEdits(project.id, { baseVersion: dto.version, approval: { questions: true } });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AppError);
    expect(err).toMatchObject({ code: "VERSION_CONFLICT", status: 409, detail: `base=${dto.version} current=${dto.version + 1}` });

    deleteResearch(project.id);
    expect(getResearchDTO(project.id)).toBeNull();
  });

  it("다시 만들기가 실패하면 이전 결과를 그대로 두고 실패 사유를 남긴다", async () => {
    const { project } = seedProject();
    startResearch(project.id, input());
    await run();
    const before = getResearchDTO(project.id)!;
    mockState.anthropic = { mode: "web_disabled" };
    startResearch(project.id, input({ topic: "다른 주제" }));
    await run();
    const after = getResearchDTO(project.id)!;
    expect(after.status).toBe("failed");
    expect(after.content).toEqual(before.content);
    expect(after.sources).toEqual(before.sources);
    expect(after.input.topic).toBe("다른 주제");
  });

  it("재시도 대기 중인 작업이 있으면 여전히 '만드는 중'으로 보인다", () => {
    const { project } = seedProject();
    startResearch(project.id, input());
    const job = claimNextJob("research")!;
    requeueJob(job.id, Date.now() + 60_000);
    expect(getResearchDTO(project.id)!.status).toBe("generating");
    // 작업이 사라진 채 '만드는 중'이면 실패로 보여 다시 만들 수 있게 한다
    failJob(job.id, { code: "X", message: "멈춤" });
    expect(getResearchDTO(project.id)!.status).toBe("failed");
  });

  it("인터뷰 정보로 출연자 정보를 미리 채운다", () => {
    const { project } = seedProject({ title: "빵집 인터뷰" });
    expect(getResearchState(project.id).prefill).toMatchObject({ name: "김인터뷰", topic: "빵집 인터뷰", story: "", questionCount: 8, urls: [], webSearch: true });
  });
});

describe("출연자 정보가 있는 인터뷰", () => {
  /** 연락처·이메일이 든 출연자 정보 — 리서치에는 이름·주제·하고 싶은 이야기·공개 링크만 간다 */
  function seedGuest() {
    const { project } = seedProject({ title: "빵집 인터뷰" });
    addGuestToProject(project.id, { name: "김하늘" });
    updateGuest(project.id, {
      contact: "010-7777-8888",
      email: "sky-guest@example.com",
      topic: "퇴사 후 동네 빵집을 연 3년",
      story: "회사를 그만두고 빵집을 열기까지",
      links: ["instagram.com/skybakery", "http://192.168.0.10/admin", "https://blog.example.org/sky"],
    });
    return project;
  }

  it("미리 채움은 출연자 정보(이름·주제·하고 싶은 이야기·공개 링크)를 먼저 쓰고, 공개 웹 주소가 아닌 링크는 뺀다", () => {
    const project = seedGuest();
    const prefill = getResearchState(project.id).prefill;
    expect(prefill).toMatchObject({
      name: "김하늘",
      topic: "퇴사 후 동네 빵집을 연 3년",
      story: "회사를 그만두고 빵집을 열기까지",
      urls: ["https://instagram.com/skybakery", "https://blog.example.org/sky"],
      questionCount: 8,
    });
    expect(JSON.stringify(prefill)).not.toMatch(/7777-8888|sky-guest@/);
  });

  it("만들기 시작은 화면이 보낸 4칸 대신 출연자 정보를 다시 덮고, 연락처·이메일은 AI 요청 어디에도 없다", async () => {
    const project = seedGuest();
    // 화면이 옛 값을 보내도(다른 탭에서 출연자 정보를 고친 뒤) 서버는 지금 출연자 정보를 쓴다. 소속·분야는 화면 값 그대로
    const started = startResearch(project.id, input({ name: "옛 이름", topic: "옛 주제", story: "옛 이야기", urls: [] }));
    expect(started.input).toMatchObject({ name: "김하늘", topic: "퇴사 후 동네 빵집을 연 3년", story: "회사를 그만두고 빵집을 열기까지", organization: "동네 빵집", field: "빵집 운영" });
    expect(started.input.urls).toEqual(["https://instagram.com/skybakery", "https://blog.example.org/sky"]);
    const r = await run();
    expect(r.ok).toBe(true);
    const texts = bodies().map(textOf).join("\n");
    expect(texts).toContain("김하늘");
    expect(texts).toContain("https://blog.example.org/sky");
    expect(texts).not.toMatch(/7777-8888|sky-guest@|옛 주제|192\.168/);
  });

  it("applyGuestFields — 공개 링크는 최대 5개, 넘친 것·사설 주소는 건너뛴 수로 세고, 긴 이야기는 앞부분만 쓴다", () => {
    const links = ["https://a.example.com", "a.example.com", "http://localhost:3000", ...["b", "c", "d", "e", "f"].map((x) => `https://${x}.example.com`)];
    const out = applyGuestFields(emptyResearchInput(), { name: "  김  하늘 ", topic: "주제", story: "가".repeat(RESEARCH_STORY_MAX + 20), links });
    expect(out.input.urls).toEqual(["https://a.example.com/", "https://b.example.com/", "https://c.example.com/", "https://d.example.com/", "https://e.example.com/"]);
    // 중복(a.example.com)은 같은 주소로 합치고 세지 않는다. localhost·여섯 번째(f)는 건너뛴다
    expect(out.skippedLinks).toBe(2);
    expect(out.input.name).toBe("김 하늘");
    expect(out.input.story).toHaveLength(RESEARCH_STORY_MAX);
    expect(out.storyCut).toBe(true);
    expect(applyGuestFields(emptyResearchInput(), { name: "a", topic: "b", story: "짧아요", links: [] }).storyCut).toBe(false);
  });
});

describe("데모 모드", () => {
  it("AI·웹 검색 없이 직접 넣은 자료의 문장을 옮기고 질문 틀을 만들며 데모로 표시한다", async () => {
    setDemo();
    const { project } = seedProject();
    expect(getResearchState(project.id).mode).toBe("demo");
    draft(project.id, { questionCount: 15 });
    startResearch(project.id, input({ questionCount: 15 }));
    const r = await run();
    expect(r.ok).toBe(true);
    expect(r.stages).toEqual(["데모로 만드는 중이에요"]);
    const dto = getResearchDTO(project.id)!;
    expect(dto).toMatchObject({ status: "ready", isDemo: true, provider: "demo", model: null, searchCount: 0, fetchCount: 0 });
    expect(dto.content.report.summary.map((s) => [s.text, s.sources])).toEqual([["2011년에 지금 자리에서 문을 열었다.", [1]]]);
    expect(dto.content.questions).toHaveLength(15);
    expect(anthropicMockRequests()).toHaveLength(0);
  });

  it("직접 넣은 자료가 없으면 리포트는 비우고 질문 틀만 만든다", async () => {
    setDemo();
    const { project } = seedProject();
    startResearch(project.id, input());
    await run();
    const dto = getResearchDTO(project.id)!;
    expect(dto.content.report.summary.length + dto.content.report.facts.length + dto.content.report.timeline.length).toBe(0);
    expect(dto.content.questions).toHaveLength(8);
  });
});

describe("내보내기 (범위 research)", () => {
  it("리서치가 없거나 만들기 전이면 내보낼 수 없다고 알려 준다", async () => {
    const { project } = seedProject();
    const available = getExportAvailability(project.id);
    expect(available.research).toBeUndefined();
    expect(exportBlockReason(available, { scope: "research", format: "docx", mediaId: null, includeTranscript: false })).toMatchObject({ code: "NO_RESEARCH", tab: "prep" });
    await expect(createExport({ projectId: project.id, scope: "research", format: "md" })).rejects.toMatchObject({ code: "NO_RESEARCH", status: 400 });
    draft(project.id);
    expect(getExportAvailability(project.id).research).toMatchObject({ status: "draft", hasContent: false });
    await expect(createExport({ projectId: project.id, scope: "research", format: "md" })).rejects.toMatchObject({ code: "NO_RESEARCH", status: 400 });
  });

  it("Markdown·TXT·JSON·DOCX — 리포트·승인 상태·채택한 질문만·공개자료(번호·종류·주소)", async () => {
    const { project } = seedProject({ title: "빵집 인터뷰" });
    draft(project.id);
    startResearch(project.id, input({ questionCount: 8 }));
    await run();
    let dto = getResearchDTO(project.id)!;
    const dropped = dto.content.questions[1]!.question;
    const questions = dto.content.questions.map((q, i) => (i === 1 ? { ...q, adopted: false } : q));
    dto = saveResearchEdits(project.id, { baseVersion: dto.version, content: { ...dto.content, questions }, approval: { report: true } });

    const available = getExportAvailability(project.id);
    expect(available.research).toMatchObject({ status: "ready", hasContent: true, isDemo: false });
    expect(exportBlockReason(available, { scope: "research", format: "docx", mediaId: null, includeTranscript: false })).toBeNull();

    const md = await createExport({ projectId: project.id, scope: "research", format: "md" });
    expect(md.fileName).toBe("빵집 인터뷰_사전리서치.md");
    const text = (await readExportPreview(md.id)).content;
    expect(text).toContain("# 빵집 인터뷰 — 사전 리서치");
    expect(text).toContain("## 리서치 리포트");
    expect(text).toMatch(/승인됨 · .+ \(담당자가 확인함\)/);
    expect(text).toContain("### 요약");
    expect(text).toContain("### 타임라인");
    expect(text).toContain("### 출연자에게 확인할 것");
    expect(text).toContain("### 확인 필요");
    expect(text).toContain("## 질문지 · 채택 7/8");
    expect(text).toContain("승인 전 · AI가 만든 초안이에요. 촬영 전에 질문을 검토해 주세요.");
    expect(text).toContain("근거: 신청서: 퇴사 후 창업");
    expect(text).not.toContain(dropped);
    expect(text).toContain("## 출처");
    expect(text).toContain("공개자료 4개 (직접 넣은 자료 1개 · 웹 3개) · 웹 검색 1회 · 페이지 0개 읽음");
    expect(text).toMatch(/\[1\] 지역 신문 소개 기사 · 직접 넣은 자료 — https:\/\/paper\.example\.com\/x/);
    expect(text).toContain("[2] 김민지, 15년째 같은 자리 — 목 기사 · 웹 검색 · 2025년 3월 2일 — https://news.example.com/articles/1001");
    expect(text).not.toContain("데모");

    const json = await createExport({ projectId: project.id, scope: "research", format: "json" });
    expect(json.fileName).toBe("빵집 인터뷰_사전리서치.json");
    const data = JSON.parse((await readExportPreview(json.id)).content);
    expect(data).toMatchObject({ schema: "studio1216.research/v2", scope: "research", containsDemo: false });
    expect(data.research.sources).toHaveLength(4);
    expect(data.research.questions).toHaveLength(7);
    expect(data.research.approval.report).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(data.research.approval.questions).toBeNull();

    const docx = await createExport({ projectId: project.id, scope: "research", format: "docx" });
    expect(docx.fileName).toBe("빵집 인터뷰_사전리서치.docx");
    expect(docx.sizeBytes).toBeGreaterThan(1000);
    expect(fs.readFileSync(resolveDataPath(`exports/${project.id}/${docx.id}.docx`)).subarray(0, 2).toString()).toBe("PK");
    const txt = await createExport({ projectId: project.id, scope: "research", format: "txt" });
    expect(txt.title).toBe("사전 리서치 · 리포트·질문지");
    const plain = (await readExportPreview(txt.id)).content;
    expect(plain).toContain("■ 출처");
    expect(plain).toContain("[3] 김민지 인터뷰: 처음 시작한 이야기");
    await expect(createExport({ projectId: project.id, scope: "research", format: "srt" })).rejects.toMatchObject({ code: "BAD_FORMAT" });
  });

  it("데모 결과는 파일 이름과 내용에 '데모'가 들어간다", async () => {
    setDemo();
    const { project } = seedProject({ title: "데모 인터뷰" });
    draft(project.id);
    startResearch(project.id, input());
    await run();
    expect(getExportAvailability(project.id).research).toMatchObject({ isDemo: true, hasContent: true });
    const md = await createExport({ projectId: project.id, scope: "research", format: "md" });
    expect(md.fileName).toBe("데모 인터뷰_사전리서치_데모.md");
    expect(md.options.demo).toBe(true);
    const text = (await readExportPreview(md.id)).content;
    expect(text).toContain("# 데모 인터뷰 — 사전 리서치 (데모)");
    expect(text).toContain("데모: AI를 쓰지 않았어요.");
    expect(text).toContain("검수·배포용으로는 쓸 수 없어요");
    expect(text).toContain("데모 — AI·웹 검색 없이 만들었어요 · 직접 넣은 자료 1개");
  });
});
