import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { draftsHandler } from "@/lib/ai/drafts-job";
import { qaHandler } from "@/lib/ai/qa-job";
import { askQuestion, getDraftDTO, listQaDTOs, startDraftGeneration } from "@/lib/ai/repo";
import { assertClaudeStop, isFallbacksRejection, mapAnthropicError } from "@/lib/ai/errors";
import { DRAFTS_SYSTEM_PROMPT } from "@/lib/ai/drafts";
import { QA_SYSTEM_PROMPT } from "@/lib/ai/qa";
import { CLAUDE_MAX_TOKENS, resetClaudeClientForTests } from "@/lib/ai/providers/anthropic";
import { getConfig, resetConfigForTests } from "@/lib/server/config";
import { claimNextJob, completeJob, failJob, getJob } from "@/lib/jobs/queue";
import { AppError, describeError } from "@/lib/server/errors";
import { mockState } from "../mocks/shared";
import { anthropicMockRequests, resetAnthropicMock, startAnthropicMockServer } from "../mocks/anthropic";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

/**
 * Claude 제공자 — tests/mocks/anthropic.ts 목 서버(실제 API 처럼 잘못된 요청 형태는 400)로 요청 형태·응답 매핑·오류 사유를 검증한다.
 */

/** 기록된 요청 본문(JSON)을 읽기 위한 형식 */
interface ReqBlock {
  type: string;
  text?: string;
  title?: string;
  context?: string;
  cache_control?: unknown;
  citations?: unknown;
  source?: { type: string; content: Array<{ type: string; text: string }> };
}
interface ReqBody {
  model: string;
  max_tokens: number;
  stream?: boolean;
  fallbacks?: unknown;
  system: unknown;
  output_config: { effort?: string; format?: { type: string; schema: { properties: Record<string, unknown> } } };
  messages: Array<{ role: string; content: ReqBlock[] }>;
}

let mock: { url: string; close: () => Promise<void> };

beforeAll(async () => {
  mock = await startAnthropicMockServer();
});

afterAll(async () => {
  await mock.close();
  for (const k of ["LLM_PROVIDER", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_FALLBACKS", "ANTHROPIC_EFFORT"]) delete process.env[k];
  resetConfigForTests();
  resetClaudeClientForTests();
});

beforeEach(async () => {
  process.env.LLM_PROVIDER = "anthropic";
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.ANTHROPIC_BASE_URL = mock.url;
  delete process.env.ANTHROPIC_FALLBACKS;
  delete process.env.ANTHROPIC_EFFORT;
  resetConfigForTests();
  resetClaudeClientForTests();
  resetAnthropicMock();
  const { getSqlite } = await import("@/lib/db/client");
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

async function run(type: "ai_drafts" | "qa") {
  const handler = type === "ai_drafts" ? draftsHandler : qaHandler;
  const job = claimNextJob(type)!;
  expect(job).toBeTruthy();
  try {
    const result = await handler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
    return { ok: true as const, result };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await handler.onFail?.(getJob(job.id)!, d);
    return { ok: false as const, error: d, raw: err };
  }
}

function lastBody(): ReqBody {
  const reqs = anthropicMockRequests();
  expect(reqs.length).toBeGreaterThan(0);
  return reqs[reqs.length - 1]!.body as unknown as ReqBody;
}

describe("Claude 초안 생성 (구조화 출력)", () => {
  it("sends an Opus 5.5-valid structured-output request and maps the ids back", async () => {
    expect(getConfig().llm.anthropic.model).toBe("claude-opus-5-5");
    const { project, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const r = await run("ai_drafts");
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const req = anthropicMockRequests().at(-1)!;
    expect(req.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(req.headers.hasApiKey || req.headers.hasAuthToken).toBe(true);
    const body = req.body as unknown as ReqBody;
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.max_tokens).toBe(16000);
    expect(body.fallbacks).toBe("default");
    expect(body.output_config.effort).toBe("medium");
    expect(body.output_config.format!.type).toBe("json_schema");
    expect(Object.keys(body.output_config.format!.schema.properties)).toEqual(["summary", "keyQuotes", "questionnaire"]);
    // 사고(thinking)·샘플링 파라미터는 보내지 않는다
    for (const k of ["thinking", "temperature", "top_p", "top_k", "tool_choice"]) expect(body).not.toHaveProperty(k);
    expect(body.system).toEqual([{ type: "text", text: DRAFTS_SYSTEM_PROMPT }]);
    const content = body.messages[0]!.content;
    expect(body.messages).toHaveLength(1);
    expect(content[0]!.cache_control).toEqual({ type: "ephemeral" });
    expect(content[0]!.text).toContain("[M1-S2 | 00:04 | 김대표]");
    expect(content[1]!.text).toContain("요약(summary)");

    const d = getDraftDTO(project.id)!;
    expect(d.status).toBe("ready");
    expect(d.isDemo).toBe(false);
    expect(d.provider).toBe("anthropic");
    expect(d.model).toBe("claude-opus-5-5");
    expect(d.content.summary!.headline).toBe("목 요약: 인터뷰 핵심 정리");
    // 목은 첫 핵심 내용에 없는 ID(M9-S99)를 섞어 보낸다 → 버려진다
    expect(d.content.summary!.keyPoints[0]!.refs).toEqual([{ mediaId: transcript!.mediaId, segmentId: transcript!.segments[1]!.id, startMs: 4200, endMs: 11800 }]);
    expect(d.content.keyQuotes[0]).toMatchObject({ quote: SAMPLE_SEGMENTS[1]!.text, speaker: "김대표" });
    expect(d.content.questionnaire.map((q) => q.category)).toEqual(["deepen", "verify", "new"]);
    expect(r.ok && (r.result as { usage: unknown }).usage).toMatchObject({ inputTokens: expect.any(Number) });
  });

  it("requests only the regenerated section and omits fallbacks when disabled", async () => {
    process.env.ANTHROPIC_FALLBACKS = "off";
    resetConfigForTests();
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    await run("ai_drafts");
    startDraftGeneration(project.id, { sections: ["questionnaire"] });
    expect((await run("ai_drafts")).ok).toBe(true);
    const body = lastBody();
    expect(Object.keys(body.output_config.format!.schema.properties)).toEqual(["questionnaire"]);
    expect(body).not.toHaveProperty("fallbacks");
    expect(anthropicMockRequests().at(-1)!.headers["anthropic-beta"]).toBeNull();
    expect(getDraftDTO(project.id)!.content.summary!.headline).toBe("목 요약: 인터뷰 핵심 정리");
  });

  it.each([
    ["auth_error", "AI_AUTH", "연결 키"],
    ["permission_error", "AI_AUTH", "권한"],
    ["refusal", "AI_REFUSED", "안전 정책"],
    ["max_tokens", "AI_TRUNCATED", "잘렸어요"],
  ] as const)("persists a Korean failure reason (%s → %s)", async (mode, code, text) => {
    mockState.anthropic = { mode };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const r = await run("ai_drafts");
    expect(r.ok).toBe(false);
    const d = getDraftDTO(project.id)!;
    expect(d.status).toBe("failed");
    expect(d.error!.code).toBe(code);
    expect(d.error!.message).toContain(text);
    expect(d.error!.detail ?? "").not.toContain("test-anthropic-key");
    if (mode === "refusal") expect(d.error!.detail).toContain("category cyber");
    if (mode === "auth_error") expect(d.error!.detail).toContain("request-id req_mock_");
  });

  it("marks bad JSON as retryable", async () => {
    mockState.anthropic = { mode: "bad_json" };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const r = await run("ai_drafts");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toMatchObject({ code: "AI_BAD_OUTPUT", retryable: true });
  });
});

describe("Claude 근거 질의 (인용 citations)", () => {
  it("sends one cited content document per file and maps content_block_location to segments", async () => {
    const { project, media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    askQuestion(project.id, { presetKey: "plans" });
    const r = await run("qa");
    expect(r.ok, JSON.stringify(r)).toBe(true);

    const body = lastBody();
    expect(body.output_config).toEqual({ effort: "medium" });
    expect(body).not.toHaveProperty("thinking");
    expect(body).not.toHaveProperty("temperature");
    expect(body.fallbacks).toBe("default");
    expect(body.system).toEqual([{ type: "text", text: QA_SYSTEM_PROMPT }]);
    const content = body.messages[0]!.content;
    const doc = content[0]!;
    expect(doc.type).toBe("document");
    expect(doc.citations).toEqual({ enabled: true });
    expect(doc.title).toBe("interview-1.m4a");
    expect(doc.context).toContain("인용 대상이 아닙니다");
    expect(doc.cache_control).toEqual({ type: "ephemeral" });
    expect(doc.source!.type).toBe("content");
    expect(doc.source!.content).toHaveLength(SAMPLE_SEGMENTS.length);
    expect(doc.source!.content[1]).toEqual({ type: "text", text: `[00:04] 김대표: ${SAMPLE_SEGMENTS[1]!.text}` });
    expect(content.at(-1)).toEqual({ type: "text", text: expect.stringMatching(/^질문: .*계획/) });

    const [e] = listQaDTOs(project.id);
    expect(e!.status).toBe("completed");
    expect(e!.isDemo).toBe(false);
    expect(e!.model).toBe("claude-opus-5-5");
    // 목: 문서 0 블록 [1,3) (끝 미포함) → 문장 1·2
    expect(e!.citations[0]).toMatchObject({
      mediaId: media.id,
      segmentIds: [transcript!.segments[1]!.id, transcript!.segments[2]!.id],
      startMs: 4200,
      endMs: 17500,
      label: "interview-1.m4a · 00:04–00:17",
    });
    expect(e!.citations[1]!.segmentIds).toEqual([transcript!.segments[3]!.id]);
    expect(e!.answerText).toContain("관련 내용을 이렇게 설명했습니다");
    expect(e!.answer!.blocks.filter((b) => b.citations.length)).toHaveLength(2);
  });

  it("puts cache_control only on the last of several documents", async () => {
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    const { createMediaSlot, updateMedia } = await import("@/lib/media/repo");
    const { writeTranscriptFromStt } = await import("@/lib/transcripts/repo");
    const slot = createMediaSlot({ projectId: project.id, originalName: "interview-2.m4a", sizeBytes: 10, mimeType: "audio/mp4" });
    updateMedia(slot.id, { status: "ready", durationMs: 9000, kind: "audio" });
    writeTranscriptFromStt({ projectId: project.id, mediaId: slot.id, source: "stt", provider: "t", model: null, language: "ko", isDemo: false, durationMs: 9000, segments: [{ startMs: 0, endMs: 4000, speaker: "김대표", text: "두 번째 파일입니다." }] });
    askQuestion(project.id, { question: "두 파일의 공통점은?" });
    await run("qa");
    const docs = lastBody().messages[0]!.content.filter((b) => b.type === "document");
    expect(docs).toHaveLength(2);
    expect(docs[0]!.cache_control).toBeUndefined();
    expect(docs[1]!.cache_control).toEqual({ type: "ephemeral" });
    const [e] = listQaDTOs(project.id);
    expect(e!.citations.some((c) => c.mediaId === slot.id && c.label.startsWith("interview-2.m4a"))).toBe(true);
  });

  it("keeps an answer that has no citations", async () => {
    mockState.anthropic = { mode: "no_citations" };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    askQuestion(project.id, { presetKey: "claims" });
    expect((await run("qa")).ok).toBe(true);
    const [e] = listQaDTOs(project.id);
    expect(e).toMatchObject({ status: "completed", citations: [] });
    expect(e!.answerText).toContain("찾지 못했습니다");
  });

  it("retries transient errors: 429 is retryable with Retry-After, then succeeds", async () => {
    mockState.anthropic = { mode: "rate_limit", failTimes: 2 };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    askQuestion(project.id, { presetKey: "claims" });
    // SDK 가 1번 재시도(maxRetries 1) → 두 번 모두 429 → 작업 대기열이 다시 시도할 수 있는 오류
    const r = await run("qa");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toMatchObject({ code: "AI_RATE_LIMIT", retryable: true, retryAfterMs: 1000 });
    expect(anthropicMockRequests()).toHaveLength(2);
  }, 30_000);

  it("maps overload (529) to a retryable error", async () => {
    mockState.anthropic = { mode: "overloaded" };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    askQuestion(project.id, { presetKey: "claims" });
    const r = await run("qa");
    expect(r.ok === false && r.error).toMatchObject({ code: "AI_OVERLOADED", retryable: true });
    // 최종 실패 시 기록에 사유가 남는다
    const [e] = listQaDTOs(project.id);
    expect(e!.status).toBe("failed");
    expect(e!.error!.message).toContain("과부하");
  }, 30_000);

  it("fails fast when the API key is missing", () => {
    delete process.env.ANTHROPIC_API_KEY;
    resetConfigForTests();
    process.env.LLM_PROVIDER = "anthropic";
    resetConfigForTests();
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    // 화면 문구는 '연결 후 쓸 수 있어요' 한 줄, 환경 변수 이름은 기술 상세에
    let missing: unknown;
    try {
      askQuestion(project.id, { presetKey: "claims" });
    } catch (e) {
      missing = e;
    }
    expect(missing).toMatchObject({ code: "AI_NOT_CONFIGURED" });
    expect((missing as AppError).message).toContain("연결 후 쓸 수 있어요");
    expect((missing as AppError).message).not.toContain("ANTHROPIC_API_KEY");
    expect((missing as AppError).detail).toContain("ANTHROPIC_API_KEY");
    expect(() => startDraftGeneration(project.id, {})).toThrow(AppError);
  });
});

describe("오류 매핑", () => {
  const h = (init: Record<string, string> = {}) => new Headers({ "request-id": "req_1", ...init });
  it("maps SDK error classes to Korean AppErrors", () => {
    const auth = mapAnthropicError(new Anthropic.AuthenticationError(401, { error: { type: "authentication_error", message: "bad key sk-ant-abcdefghijk" } }, undefined, h()), "m") as AppError;
    expect(auth).toMatchObject({ code: "AI_AUTH", retryable: false });
    expect(auth.detail).not.toContain("abcdefghijk");
    const rl = mapAnthropicError(new Anthropic.RateLimitError(429, {}, undefined, h({ "retry-after": "7" })), "m") as AppError;
    expect(rl).toMatchObject({ code: "AI_RATE_LIMIT", retryable: true, retryAfterMs: 7000 });
    expect((mapAnthropicError(new Anthropic.InternalServerError(500, {}, undefined, h()), "m") as AppError).retryable).toBe(true);
    expect((mapAnthropicError(new Anthropic.APIConnectionError({ message: "ECONNREFUSED" }), "m") as AppError).code).toBe("AI_UNAVAILABLE");
    expect((mapAnthropicError(new Anthropic.APIConnectionTimeoutError(), "m") as AppError).code).toBe("AI_TIMEOUT");
    const bad = mapAnthropicError(new Anthropic.BadRequestError(400, { error: { type: "invalid_request_error", message: "max_tokens: too large" } }, undefined, h()), "m") as AppError;
    expect(bad.code).toBe("AI_BAD_REQUEST");
    expect(bad.detail).toContain("max_tokens: too large");
    // 모델 이름은 화면 문구가 아니라 기술 상세에 남는다
    const notFound = mapAnthropicError(new Anthropic.NotFoundError(404, {}, undefined, h()), "claude-x") as AppError;
    expect(notFound.message).not.toContain("claude-x");
    expect(notFound.detail).toContain("claude-x");
    const abort = new Anthropic.APIUserAbortError();
    expect(mapAnthropicError(abort, "m")).toBe(abort);
  });

  it("checks stop_reason before reading content", () => {
    expect(() => assertClaudeStop({ stop_reason: "end_turn", model: "m" }, "drafts")).not.toThrow();
    expect(() => assertClaudeStop({ stop_reason: "refusal", stop_details: { category: null, explanation: null }, model: "m" }, "qa")).toThrow(/안전 정책/);
    expect(() => assertClaudeStop({ stop_reason: "max_tokens", model: "m" }, "drafts")).toThrow(/잘렸어요/);
    expect(() => assertClaudeStop({ stop_reason: "model_context_window_exceeded", model: "m" }, "drafts")).toThrow(/녹음을 나눠/);
  });

  it("gives Q&A its own truncation advice (no sections to split)", () => {
    const err = (kind: "drafts" | "qa") => {
      try {
        assertClaudeStop({ stop_reason: "max_tokens", model: "m", usage: { output_tokens: 64000, output_tokens_details: { thinking_tokens: 60000 } } }, kind, { maxTokens: 64000, effort: "max" });
      } catch (e) {
        return e as AppError;
      }
      throw new Error("expected AI_TRUNCATED");
    };
    const drafts = err("drafts");
    const qa = err("qa");
    expect(drafts.code).toBe("AI_TRUNCATED");
    expect(qa.code).toBe("AI_TRUNCATED");
    expect(qa.message).not.toBe(drafts.message);
    expect(drafts.message).toContain("섹션별로 나눠");
    expect(qa.message).toContain("답이 길이 한도에서 잘렸어요");
    expect(qa.message).toContain("질문할 녹음");
    expect(qa.message).not.toContain("섹션");
    for (const e of [drafts, qa]) {
      // 관리자 조치(환경 변수 이름)는 화면 문구가 아니라 접힌 기술 상세에 남는다
      expect(e.message).not.toContain("ANTHROPIC_EFFORT");
      expect(e.detail).toContain("ANTHROPIC_EFFORT");
      expect(e.detail).toContain("max_tokens 64000");
      expect(e.detail).toContain("effort max");
      expect(e.detail).toContain("thinking_tokens 60000");
    }
  });

  it("maps billing, spend-limit, prompt-too-long and fallbacks errors to actionable reasons", () => {
    const gen = (status: number, type: string, message: string, details?: Record<string, unknown>) =>
      Anthropic.APIError.generate(status, { type: "error", error: { type, message, ...(details ? { details } : {}) } }, undefined, h());
    const credit = "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.";

    const billing = mapAnthropicError(gen(402, "billing_error", credit), "claude-opus-5-5") as AppError;
    expect(billing).toMatchObject({ code: "AI_BILLING", retryable: false });
    expect(billing.message).toContain("크레딧");
    expect(billing.message).not.toContain("Plans & Billing");
    expect(billing.detail).toContain("Plans & Billing");
    expect(billing.detail).toContain("HTTP 402");
    // 크레딧 부족이 400 으로 와도 결제 문제로 안내한다 (요청 형식 문제가 아님)
    expect((mapAnthropicError(gen(400, "invalid_request_error", credit), "m") as AppError).code).toBe("AI_BILLING");

    const spend = mapAnthropicError(gen(429, "rate_limit_error", "monthly usage limit", { error_code: "enforced_spend_limit_reached" }), "m") as AppError;
    expect(spend).toMatchObject({ code: "AI_SPEND_LIMIT", retryable: false });
    expect(spend.detail).toContain("enforced_spend_limit_reached");
    // 보통의 429 는 그대로 재시도
    expect((mapAnthropicError(gen(429, "rate_limit_error", "slow down"), "m") as AppError)).toMatchObject({ code: "AI_RATE_LIMIT", retryable: true });

    for (const text of ["prompt is too long: 1043210 tokens > 1000000 maximum", "input length and `max_tokens` exceed context limit: 997000 + 64000 > 1000000, decrease input length or `max_tokens` and try again"]) {
      const long = mapAnthropicError(gen(400, "invalid_request_error", text), "m") as AppError;
      expect(long.code).toBe("AI_CONTEXT_EXCEEDED");
      expect(long.message).toContain("녹음을 나눠");
    }

    const fb = gen(400, "invalid_request_error", "Unexpected value(s) `server-side-fallback-2026-07-01` for the `anthropic-beta` header.");
    expect(isFallbacksRejection(fb)).toBe(true);
    const fbErr = mapAnthropicError(fb, "m") as AppError;
    expect(fbErr.code).toBe("AI_FALLBACKS_UNSUPPORTED");
    expect(fbErr.message).not.toContain("ANTHROPIC_FALLBACKS");
    expect(fbErr.detail).toContain("ANTHROPIC_FALLBACKS=off");
    expect(isFallbacksRejection(gen(400, "invalid_request_error", "fallbacks: Extra inputs are not permitted"))).toBe(true);
    expect(isFallbacksRejection(gen(400, "invalid_request_error", "max_tokens: too large"))).toBe(false);
  });

  it("classifies mid-stream SSE errors (no HTTP status) by error type", () => {
    // SDK 는 스트림 중 `event: error` 를 상태 코드 없는 APIError 로 던진다
    const mid = (type: string) => new Anthropic.APIError(undefined, { type: "error", error: { type, message: type } }, undefined, new Headers(), type as never);
    expect(mapAnthropicError(mid("overloaded_error"), "m")).toMatchObject({ code: "AI_OVERLOADED", retryable: true });
    expect(mapAnthropicError(mid("api_error"), "m")).toMatchObject({ code: "AI_UNAVAILABLE", retryable: true });
    expect(mapAnthropicError(mid("rate_limit_error"), "m")).toMatchObject({ code: "AI_RATE_LIMIT", retryable: true });
    expect(mapAnthropicError(mid("billing_error"), "m")).toMatchObject({ code: "AI_BILLING", retryable: false });
  });
});

describe("effort 별 max_tokens · 스트리밍 (긴 사고·응답)", () => {
  it.each([
    ["low", false],
    ["medium", false],
    ["high", true],
    ["xhigh", true],
    ["max", true],
  ] as const)("ANTHROPIC_EFFORT=%s → sized max_tokens (stream: %s) for drafts and Q&A", async (effort, streams) => {
    process.env.ANTHROPIC_EFFORT = effort;
    resetConfigForTests();
    const { project, media, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });

    startDraftGeneration(project.id, {});
    const d = await run("ai_drafts");
    expect(d.ok, JSON.stringify(d)).toBe(true);
    const draftBody = lastBody();
    expect(draftBody.max_tokens).toBe(CLAUDE_MAX_TOKENS.drafts[effort]);
    expect(draftBody.output_config.effort).toBe(effort);
    expect(Boolean(draftBody.stream)).toBe(streams);
    // 구조화 출력·대체 모델은 스트리밍에서도 그대로
    expect(draftBody.output_config.format!.type).toBe("json_schema");
    expect(draftBody.fallbacks).toBe("default");
    expect(anthropicMockRequests().at(-1)!.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    const draft = getDraftDTO(project.id)!;
    expect(draft.status).toBe("ready");
    expect(draft.content.summary!.headline).toBe("목 요약: 인터뷰 핵심 정리");

    askQuestion(project.id, { presetKey: "plans" });
    const q = await run("qa");
    expect(q.ok, JSON.stringify(q)).toBe(true);
    const qaBody = lastBody();
    expect(qaBody.max_tokens).toBe(CLAUDE_MAX_TOKENS.qa[effort]);
    expect(Boolean(qaBody.stream)).toBe(streams);
    const [e] = listQaDTOs(project.id);
    expect(e!.status).toBe("completed");
    // 스트림의 citations_delta 도 같은 출처 구간이 된다
    expect(e!.citations[0]).toMatchObject({ mediaId: media.id, segmentIds: [transcript!.segments[1]!.id, transcript!.segments[2]!.id], label: "interview-1.m4a · 00:04–00:17" });
    expect(e!.answerText).toContain("관련 내용을 이렇게 설명했습니다");
  });

  it("high/xhigh/max budgets leave room for thinking (≥ 64K at xhigh/max)", () => {
    for (const kind of ["drafts", "qa"] as const) {
      expect(CLAUDE_MAX_TOKENS[kind].xhigh).toBeGreaterThanOrEqual(64_000);
      expect(CLAUDE_MAX_TOKENS[kind].max).toBeGreaterThanOrEqual(64_000);
      expect(CLAUDE_MAX_TOKENS[kind].high).toBeGreaterThan(CLAUDE_MAX_TOKENS[kind].medium);
    }
    expect(CLAUDE_MAX_TOKENS.qa.medium).toBeGreaterThan(8_000);
  });

  it("streams at max effort and still reports truncation (not a JSON parse error), with a Q&A-specific message", async () => {
    process.env.ANTHROPIC_EFFORT = "max";
    resetConfigForTests();
    mockState.anthropic = { mode: "max_tokens" };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const d = await run("ai_drafts");
    expect(d.ok).toBe(false);
    expect(lastBody().stream).toBe(true);
    expect(d.ok === false && d.error).toMatchObject({ code: "AI_TRUNCATED", retryable: false });
    const draftMessage = getDraftDTO(project.id)!.error!.message;
    expect(draftMessage).toContain("섹션별로 나눠");

    askQuestion(project.id, { presetKey: "claims" });
    const q = await run("qa");
    expect(q.ok === false && q.error).toMatchObject({ code: "AI_TRUNCATED" });
    const [e] = listQaDTOs(project.id);
    expect(e!.error!.message).toContain("답이 길이 한도에서 잘렸어요");
    expect(e!.error!.message).not.toBe(draftMessage);
    expect(q.ok === false && q.error.detail).toContain("max_tokens 64000");
  });

  it("cancels a streaming request when the job is aborted (abort 는 실패 사유로 바꾸지 않는다)", async () => {
    process.env.ANTHROPIC_EFFORT = "max";
    resetConfigForTests();
    mockState.anthropic = { mode: "ok", delayMs: 5_000 };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const job = claimNextJob("ai_drafts")!;
    const ac = new AbortController();
    const pending = draftsHandler.run({ job, signal: ac.signal, progress: () => {}, setExternalId: () => {} });
    setTimeout(() => ac.abort(), 200);
    const err = await pending.then(
      () => null,
      (e: unknown) => e as Error,
    );
    // 작업 실행기는 signal.aborted 로 '취소'를 판단한다 — 오류를 AppError(실패 사유)로 감싸지 않고 abort 그대로 던져야 한다
    expect(err).toBeTruthy();
    expect(err).not.toBeInstanceOf(AppError);
    expect(err!.name).toMatch(/Abort/);
    expect(ac.signal.aborted).toBe(true);
  });

  it("streams refusals and mid-stream errors into Korean reasons", async () => {
    process.env.ANTHROPIC_EFFORT = "xhigh";
    resetConfigForTests();
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });

    mockState.anthropic = { mode: "refusal" };
    startDraftGeneration(project.id, {});
    const refused = await run("ai_drafts");
    expect(refused.ok === false && refused.error).toMatchObject({ code: "AI_REFUSED" });
    expect(refused.ok === false && refused.error.detail).toContain("category cyber");

    // 스트림 중 오류 이벤트(overloaded_error) → 재시도할 수 있는 과부하
    mockState.anthropic = { mode: "stream_overloaded" };
    startDraftGeneration(project.id, {});
    const overloaded = await run("ai_drafts");
    expect(overloaded.ok === false && overloaded.error).toMatchObject({ code: "AI_OVERLOADED", retryable: true });

    // 받는 도중 연결이 끊김 → 재시도할 수 있는 오류 (예기치 못한 오류가 아님)
    mockState.anthropic = { mode: "stream_drop" };
    startDraftGeneration(project.id, {});
    const dropped = await run("ai_drafts");
    expect(dropped.ok === false && dropped.error).toMatchObject({ retryable: true });
    expect(dropped.ok === false && dropped.error.code).toBe("AI_UNAVAILABLE");
    expect(dropped.ok === false && dropped.error.message).toContain("연결이 끊어졌어요");
  }, 30_000);
});

describe("결제·컨텍스트·대체 모델 오류 (실제 작업)", () => {
  it.each([
    ["billing", "AI_BILLING", "크레딧"],
    ["credit_low", "AI_BILLING", "크레딧"],
    ["prompt_too_long", "AI_CONTEXT_EXCEEDED", "녹음을 나눠"],
  ] as const)("persists an actionable reason (%s → %s)", async (mode, code, text) => {
    mockState.anthropic = { mode };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    askQuestion(project.id, { presetKey: "claims" });
    const r = await run("qa");
    expect(r.ok === false && r.error).toMatchObject({ code, retryable: false });
    const [e] = listQaDTOs(project.id);
    expect(e!.status).toBe("failed");
    expect(e!.error!.code).toBe(code);
    expect(e!.error!.message).toContain(text);
    expect(e!.error!.message).not.toContain("요청 형식");
  });

  it("stops retrying when the monthly spend limit is reached", async () => {
    mockState.anthropic = { mode: "spend_limit" };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const r = await run("ai_drafts");
    expect(r.ok === false && r.error).toMatchObject({ code: "AI_SPEND_LIMIT", retryable: false });
    expect(getDraftDTO(project.id)!.error!.message).toContain("사용 한도");
  }, 30_000);

  it("retries once without fallbacks when the API or a gateway rejects them, then remembers it", async () => {
    mockState.anthropic = { mode: "reject_fallbacks" };
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const r = await run("ai_drafts");
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const reqs = anthropicMockRequests();
    expect(reqs).toHaveLength(2);
    expect(reqs[0]!.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect((reqs[0]!.body as unknown as ReqBody).fallbacks).toBe("default");
    expect(reqs[1]!.headers["anthropic-beta"]).toBeNull();
    expect(reqs[1]!.body).not.toHaveProperty("fallbacks");
    expect(getDraftDTO(project.id)!.status).toBe("ready");

    // 같은 서버 프로세스에서는 다시 보내지 않는다 (요청 1번)
    askQuestion(project.id, { presetKey: "claims" });
    expect((await run("qa")).ok).toBe(true);
    expect(anthropicMockRequests()).toHaveLength(3);
    expect(lastBody()).not.toHaveProperty("fallbacks");
  });
});

describe("데모 전사를 근거로 만든 결과 (basedOnDemo)", () => {
  const DEMO_SEGMENTS = SAMPLE_SEGMENTS.map((s, i) => (i === 0 ? { ...s, text: `※ 데모 결과예요 — 실제 받아쓰기가 아니에요. ${s.text}` } : s));

  async function seedDemoTranscript() {
    const { project, media } = seedProject();
    const { writeTranscriptFromStt } = await import("@/lib/transcripts/repo");
    writeTranscriptFromStt({ projectId: project.id, mediaId: media.id, source: "demo", provider: "demo", model: "demo", language: "ko", isDemo: true, durationMs: 120_000, segments: DEMO_SEGMENTS });
    const retranscribeForReal = () =>
      writeTranscriptFromStt({ projectId: project.id, mediaId: media.id, source: "stt", provider: "openai", model: "whisper-1", language: "ko", isDemo: false, durationMs: 120_000, segments: SAMPLE_SEGMENTS });
    return { project, media, retranscribeForReal };
  }

  it("labels a real-AI draft and answer built from a demo transcript, and keeps the label after a real re-transcription", async () => {
    const { project, media, retranscribeForReal } = await seedDemoTranscript();
    startDraftGeneration(project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
    askQuestion(project.id, { presetKey: "plans" });
    expect((await run("qa")).ok).toBe(true);

    let d = getDraftDTO(project.id)!;
    let [e] = listQaDTOs(project.id);
    // 실제 AI(Claude) 결과라 isDemo 는 false 지만, 근거가 데모 전사이므로 화면에 '데모'를 표시해야 한다
    expect(d).toMatchObject({ isDemo: false, basedOnDemo: true, provider: "anthropic" });
    expect(d.sources).toEqual([expect.objectContaining({ mediaId: media.id, isDemo: true })]);
    expect(e).toMatchObject({ isDemo: false, basedOnDemo: true });

    // 실제 STT 로 다시 전사해도(전사본 id 는 그대로, is_demo 만 바뀜) 이미 만든 결과는 데모 근거로 남는다
    retranscribeForReal();
    d = getDraftDTO(project.id)!;
    [e] = listQaDTOs(project.id);
    expect(d.basedOnDemo).toBe(true);
    expect(d.stale).toBe(true);
    expect(e!.basedOnDemo).toBe(true);

    // 실제 전사로 다시 만들면 풀린다
    startDraftGeneration(project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
    expect(getDraftDTO(project.id)).toMatchObject({ basedOnDemo: false, stale: false });
    askQuestion(project.id, { presetKey: "plans" });
    expect((await run("qa")).ok).toBe(true);
    expect(listQaDTOs(project.id)[0]).toMatchObject({ basedOnDemo: false });
  });

  it("keeps the demo label for sections that were not regenerated", async () => {
    const { project, retranscribeForReal } = await seedDemoTranscript();
    startDraftGeneration(project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
    retranscribeForReal();
    // 질문지만 실제 전사로 다시 생성 → 요약·핵심 발언은 여전히 데모 전사 근거
    startDraftGeneration(project.id, { sections: ["questionnaire"] });
    expect((await run("ai_drafts")).ok).toBe(true);
    const d = getDraftDTO(project.id)!;
    expect(d.basedOnDemo).toBe(true);
    expect(d.sources[0]).toMatchObject({ version: 1, isDemo: true });
  });

  it("judges legacy results (no recorded flag) by the current transcript", async () => {
    const { getDb } = await import("@/lib/db/client");
    const { aiDrafts, qaEntries } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const { project, retranscribeForReal } = await seedDemoTranscript();
    startDraftGeneration(project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
    askQuestion(project.id, { presetKey: "plans" });
    expect((await run("qa")).ok).toBe(true);
    // 예전 형식처럼 근거에서 isDemo 를 지운다
    const d0 = getDraftDTO(project.id)!;
    const legacy = d0.sources.map(({ mediaId, transcriptId, version }) => ({ mediaId, transcriptId, version }));
    getDb().update(aiDrafts).set({ sources: legacy }).where(eq(aiDrafts.id, d0.id)).run();
    getDb().update(qaEntries).set({ sources: legacy }).where(eq(qaEntries.projectId, project.id)).run();
    expect(getDraftDTO(project.id)!.basedOnDemo).toBe(true);
    expect(listQaDTOs(project.id)[0]!.basedOnDemo).toBe(true);
    retranscribeForReal();
    expect(getDraftDTO(project.id)!.basedOnDemo).toBe(false);
    expect(listQaDTOs(project.id)[0]!.basedOnDemo).toBe(false);
  });
});
