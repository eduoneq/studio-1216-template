import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { draftsHandler } from "@/lib/ai/drafts-job";
import { qaHandler } from "@/lib/ai/qa-job";
import { askQuestion, getDraftDTO, listQaDTOs, startDraftGeneration } from "@/lib/ai/repo";
import { extractJson } from "@/lib/ai/providers/openai-compatible";
import { resetConfigForTests } from "@/lib/server/config";
import { claimNextJob, completeJob, failJob, getJob } from "@/lib/jobs/queue";
import { describeError, type AppError } from "@/lib/server/errors";
import { SAMPLE_SEGMENTS, seedProject } from "./helpers";

/**
 * OpenAI 호환 LLM (Ollama·vLLM 등) — 작은 HTTP 서버로 chat.completions 를 흉내 낸다.
 *  mode ok         json_schema 지원
 *  mode no_schema  json_schema 는 400 → json_object 로 낮춰 재요청(코드 울타리·<think> 포함 응답)
 *  mode garbage    JSON 이 아닌 응답
 *  mode vllm_ctx   vLLM 의 컨텍스트 초과 400 ("This model's maximum context length is 32768 tokens …")
 *  mode truncated  200 이지만 usage.prompt_tokens 4096 (Ollama 처럼 프롬프트를 조용히 잘라 냄)
 *  mode cached     200 + usage.prompt_tokens 120 (프롬프트 캐시로 새로 읽은 토큰만 세는 서버 — 잘림이 아님)
 *  mode length     finish_reason "length" (응답이 길이 한도에서 잘림)
 */
let server: http.Server;
let base = "";
let mode: "ok" | "no_schema" | "garbage" | "vllm_ctx" | "truncated" | "cached" | "length" = "ok";
interface ChatBody {
  model: string;
  max_tokens?: number;
  response_format: { type: string; json_schema?: { strict?: boolean; schema: { additionalProperties?: boolean } } };
  messages: Array<{ role: string; content: string }>;
}
const bodies: ChatBody[] = [];
const headers: http.IncomingHttpHeaders[] = [];

/** 약 1시간 인터뷰 — 700문장 (전사 글자 수는 LLM_MAX_INPUT_CHARS 40000 미만) */
const LONG_SEGMENTS = Array.from({ length: 700 }, (_, i) => ({
  startMs: i * 5000,
  endMs: i * 5000 + 4800,
  speaker: i % 3 === 0 ? "인터뷰어" : "김대표",
  text: `저희가 ${i}번째로 이야기한 부분은 공방 판로와 해외 진출 계획입니다.`,
}));

function draftJson(user: string) {
  const keys = [...user.matchAll(/^\[(M\d+-S\d+) \|/gm)].map((m) => m[1]!);
  return {
    summary: { headline: "로컬 모델 요약", overview: "개요", keyPoints: [{ text: "핵심", refs: [keys[1]] }], topics: ["공방"] },
    keyQuotes: [{ quote: SAMPLE_SEGMENTS[3]!.text, speaker: "", context: "맥락", refs: [keys[3]] }],
    questionnaire: [{ question: "질문", category: "verify", rationale: "의도", refs: [keys[4]] }],
  };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as ChatBody;
      bodies.push(body);
      headers.push(req.headers);
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (req.url !== "/v1/chat/completions") return send(404, { error: { message: "not found" } });
      const rf = body.response_format?.type;
      if (mode === "no_schema" && rf === "json_schema") return send(400, { error: { message: "response_format json_schema is not supported", type: "invalid_request_error" } });
      if (mode === "vllm_ctx") {
        return send(400, {
          object: "error",
          message: "This model's maximum context length is 32768 tokens. However, you requested 41000 tokens (29000 in the messages, 12000 in the completion). Please reduce the length of the messages or completion.",
          type: "BadRequestError",
          param: null,
          code: 400,
        });
      }
      const user = String(body.messages?.[1]?.content ?? "");
      const isQa = user.includes("질문:");
      let content: string;
      if (mode === "garbage") content = "모르겠습니다";
      else if (isQa) {
        const payload = { blocks: [{ text: "인터뷰이는 사람 구하기가 가장 어려웠다고 말했습니다.", segments: ["M1-S4"] }, { text: "현재 입점 공방은 120곳입니다.", segments: ["M1-S5", "M7-S1"] }, { text: "이상입니다.", segments: [] }] };
        content = `<think>생각 중…</think>\n${mode === "no_schema" ? "```json\n" : ""}${JSON.stringify(payload)}${mode === "no_schema" ? "\n```" : ""}`;
      } else content = JSON.stringify(draftJson(user));
      send(200, {
        id: "chatcmpl-1",
        object: "chat.completion",
        created: 1,
        model: body.model,
        choices: [{ index: 0, finish_reason: mode === "length" ? "length" : "stop", message: { role: "assistant", content, refusal: null } }],
        usage: { prompt_tokens: mode === "truncated" ? 4096 : mode === "cached" ? 120 : 100, completion_tokens: 50, total_tokens: 150 },
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
  for (const k of ["LLM_PROVIDER", "LLM_BASE_URL", "LLM_MODEL", "LLM_CONTEXT_TOKENS", "LLM_TRUNCATION_CHECK", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"]) delete process.env[k];
  resetConfigForTests();
});

beforeEach(async () => {
  mode = "ok";
  bodies.length = 0;
  headers.length = 0;
  for (const k of ["LLM_CONTEXT_TOKENS", "LLM_TRUNCATION_CHECK", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"]) delete process.env[k];
  process.env.LLM_PROVIDER = "openai-compatible";
  process.env.LLM_BASE_URL = base;
  process.env.LLM_MODEL = "qwen3:14b";
  resetConfigForTests();
  const { getSqlite } = await import("@/lib/db/client");
  getSqlite().prepare("UPDATE jobs SET status = 'canceled' WHERE status IN ('queued', 'processing')").run();
});

async function run(type: "ai_drafts" | "qa") {
  const handler = type === "ai_drafts" ? draftsHandler : qaHandler;
  const job = claimNextJob(type)!;
  try {
    const result = await handler.run({ job, signal: new AbortController().signal, progress: () => {}, setExternalId: () => {} });
    completeJob(job.id, result ?? undefined);
    return { ok: true as const };
  } catch (err) {
    const d = describeError(err);
    failJob(job.id, d);
    await handler.onFail?.(getJob(job.id)!, d);
    return { ok: false as const, error: d };
  }
}

describe("OpenAI 호환 LLM 제공자", () => {
  it("generates drafts with a strict json_schema response format", async () => {
    const { project, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
    expect(bodies[0]!.response_format.type).toBe("json_schema");
    expect(bodies[0]!.response_format.json_schema!.strict).toBe(true);
    expect(bodies[0]!.response_format.json_schema!.schema.additionalProperties).toBe(false);
    expect(bodies[0]!.model).toBe("qwen3:14b");
    const d = getDraftDTO(project.id)!;
    expect(d).toMatchObject({ status: "ready", provider: "openai-compatible", model: "qwen3:14b", isDemo: false });
    expect(d.content.summary!.keyPoints[0]!.refs[0]!.segmentId).toBe(transcript!.segments[1]!.id);
    expect(d.content.keyQuotes[0]!.speaker).toBe("김대표");
  });

  it("falls back to json_object and maps chosen sentence ids to citations", async () => {
    mode = "no_schema";
    const { project, transcript } = seedProject({ segments: SAMPLE_SEGMENTS });
    askQuestion(project.id, { question: "가장 어려웠던 점은?" });
    expect((await run("qa")).ok).toBe(true);
    expect(bodies.map((b) => b.response_format.type)).toEqual(["json_schema", "json_object"]);
    expect(bodies[1]!.messages[0]!.content).toContain("JSON 스키마");
    const [e] = listQaDTOs(project.id);
    expect(e!.status).toBe("completed");
    expect(e!.citations.map((c) => c.segmentIds)).toEqual([[transcript!.segments[3]!.id], [transcript!.segments[4]!.id]]);
    expect(e!.answerText).toBe("인터뷰이는 사람 구하기가 가장 어려웠다고 말했습니다. 현재 입점 공방은 120곳입니다. 이상입니다.");
  });

  it("reports unparseable output as a retryable failure", async () => {
    mode = "garbage";
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const r = await run("ai_drafts");
    expect(r.ok === false && r.error).toMatchObject({ code: "AI_BAD_OUTPUT", retryable: true });
    expect(getDraftDTO(project.id)!.error!.code).toBe("AI_BAD_OUTPUT");
  });

  it("extracts JSON from think tags and code fences", () => {
    expect(extractJson('<think>x</think>```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('답: {"b":2} 끝')).toEqual({ b: 2 });
    // 화면 문구에는 JSON 같은 기술 단어가 없고, 기술 상세에 남는다
    let bad: unknown;
    try {
      extractJson("없음");
    } catch (e) {
      bad = e;
    }
    expect(bad).toMatchObject({ code: "AI_BAD_OUTPUT", retryable: true });
    expect((bad as AppError).message).not.toContain("JSON");
    expect((bad as AppError).detail).toContain("JSON");
  });

  it("fails fast without LLM_BASE_URL", () => {
    delete process.env.LLM_BASE_URL;
    resetConfigForTests();
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    let missing: unknown;
    try {
      startDraftGeneration(project.id, {});
    } catch (e) {
      missing = e;
    }
    expect(missing).toMatchObject({ code: "AI_NOT_CONFIGURED" });
    expect((missing as AppError).message).not.toContain("LLM_BASE_URL");
    expect((missing as AppError).detail).toContain("LLM_BASE_URL");
  });

  it("does not leak OPENAI_ORG_ID / OPENAI_PROJECT_ID to the LLM server", async () => {
    process.env.OPENAI_ORG_ID = "org-test123";
    process.env.OPENAI_PROJECT_ID = "proj_test456";
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
    expect(headers).toHaveLength(1);
    expect(headers[0]!["openai-organization"]).toBeUndefined();
    expect(headers[0]!["openai-project"]).toBeUndefined();
  });
});

describe("OpenAI 호환 LLM — 컨텍스트 한도", () => {
  it("reports a server context-length 400 as CONTEXT_TOO_LARGE without retrying as json_object", async () => {
    mode = "vllm_ctx";
    const { project } = seedProject({ segments: LONG_SEGMENTS });
    startDraftGeneration(project.id, {});
    const r = await run("ai_drafts");
    expect(r.ok === false && r.error).toMatchObject({ code: "CONTEXT_TOO_LARGE", retryable: false });
    expect(bodies).toHaveLength(1);
    const d = getDraftDTO(project.id)!;
    expect(d.status).toBe("failed");
    expect(d.error!.message).toContain("한 번에 읽을 수 있는 양을 넘었어요");
    expect(d.error!.message).not.toContain("JSON");
    expect(r.ok === false && r.error.detail).toContain("maximum context length is 32768");
    // 서버 설정 안내(컨텍스트 한도·환경 변수)는 화면 문구가 아니라 기술 상세에 있다
    expect(r.ok === false && r.error.detail).toContain("컨텍스트 한도");
    expect(d.error!.message).not.toContain("LLM_CONTEXT_TOKENS");
  });

  it("detects a server that silently truncated the prompt (usage.prompt_tokens) and keeps no result", async () => {
    mode = "truncated";
    const { project } = seedProject({ segments: LONG_SEGMENTS });
    startDraftGeneration(project.id, {});
    const r = await run("ai_drafts");
    expect(r.ok === false && r.error).toMatchObject({ code: "AI_CONTEXT_TRUNCATED", retryable: false });
    const d = getDraftDTO(project.id)!;
    expect(d.status).toBe("failed");
    expect(d.content.summary).toBeNull();
    expect(d.error!.message).toContain("잘라 냈어요");
    expect(d.error!.message).not.toContain("OLLAMA_CONTEXT_LENGTH");
    expect(r.ok === false && r.error.detail).toContain("OLLAMA_CONTEXT_LENGTH");
    expect(r.ok === false && r.error.detail).toContain("usage.prompt_tokens 4096");

    // 근거 질의도 같은 기준
    askQuestion(project.id, { question: "해외 진출 계획은?" });
    const q = await run("qa");
    expect(q.ok === false && q.error).toMatchObject({ code: "AI_CONTEXT_TRUNCATED" });
    expect(listQaDTOs(project.id)[0]!.status).toBe("failed");
  });

  it("does not mistake a prompt-cache hit (small prompt_tokens) or short prompts for truncation", async () => {
    mode = "cached";
    const { project } = seedProject({ segments: LONG_SEGMENTS });
    startDraftGeneration(project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
    mode = "truncated";
    const small = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(small.project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
  });

  it("can turn the truncation check off (LLM_TRUNCATION_CHECK=off)", async () => {
    process.env.LLM_TRUNCATION_CHECK = "off";
    mode = "truncated";
    const { project } = seedProject({ segments: LONG_SEGMENTS });
    startDraftGeneration(project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
  });

  it("sizes max_tokens from LLM_CONTEXT_TOKENS and refuses prompts that cannot fit before calling the server", async () => {
    process.env.LLM_CONTEXT_TOKENS = "32768";
    const small = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(small.project.id, {});
    expect((await run("ai_drafts")).ok).toBe(true);
    expect(bodies[0]!.max_tokens).toBe(Math.floor(32768 * 0.3));

    // 1시간 인터뷰(추정 수만 토큰)는 8K 컨텍스트에 들어가지 않는다 → 보내지 않고 바로 400
    process.env.LLM_CONTEXT_TOKENS = "8192";
    const long = seedProject({ segments: LONG_SEGMENTS });
    let err: unknown;
    try {
      startDraftGeneration(long.project.id, {});
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ code: "CONTEXT_TOO_LARGE", status: 400 });
    expect((err as Error).message).toContain("한 번에 읽을 수 있는 양을 넘었어요");
    expect((err as AppError).detail).toContain("컨텍스트 한도");
    expect(() => askQuestion(long.project.id, { question: "해외 진출 계획은?" })).toThrow(/한 번에 읽을 수 있는 양을 넘었어요/);
    expect(bodies).toHaveLength(1);
  });

  it("explains output truncation differently for drafts and Q&A", async () => {
    mode = "length";
    const { project } = seedProject({ segments: SAMPLE_SEGMENTS });
    startDraftGeneration(project.id, {});
    const d = await run("ai_drafts");
    expect(d.ok === false && d.error).toMatchObject({ code: "AI_TRUNCATED" });
    askQuestion(project.id, { question: "가장 어려웠던 점은?" });
    const q = await run("qa");
    expect(q.ok === false && q.error).toMatchObject({ code: "AI_TRUNCATED" });
    const draftMsg = d.ok === false ? d.error.message : "";
    const qaMsg = q.ok === false ? q.error.message : "";
    expect(draftMsg).toContain("섹션별로 나눠");
    expect(qaMsg).toContain("답이 길이 한도에서 잘렸어요");
    expect(qaMsg).not.toBe(draftMsg);
  });
});
