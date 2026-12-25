import "server-only";
import OpenAI from "openai";
import { z } from "zod";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import type { ChatCompletion, ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { renderTranscriptsForPrompt, type TranscriptContext } from "../context";
import { buildDraftsPrompt, DRAFTS_SYSTEM_PROMPT, modelDraftSchema } from "../drafts";
import { mapOpenAiError, truncatedError, type AiTaskKind } from "../errors";
import { keysToRawCitations, QA_JSON_SYSTEM_PROMPT } from "../qa";
import type { DraftsRequest, DraftsResult, LlmProvider, LlmUsage, QaRequest, QaResult, StructuredRequest, StructuredResult } from "../llm";

/**
 * OpenAI 호환 LLM (Ollama·vLLM·LM Studio 등) — chat.completions.
 * response_format json_schema(strict) 를 먼저 쓰고, 서버가 거부하면 json_object + 프롬프트 안 스키마로 낮춘다.
 * 인용 기능이 없으므로 근거 질의는 모델이 고른 문장 ID(M1-S3)를 출처 구간으로 바꾼다. 모든 출력은 Zod 로 검증한다.
 *
 * 컨텍스트 한도 (로컬 모델은 작다 — Ollama 기본 수천 토큰, vLLM max_model_len):
 *  - LLM_CONTEXT_TOKENS 를 주면 응답 길이(max_tokens)를 그 30%(1024~12000)로 잡고, 보내기 전에 프롬프트 토큰을 넉넉히 추정해
 *    넘으면 보내지 않고 CONTEXT_TOO_LARGE 로 안내한다.
 *  - 서버가 컨텍스트 초과를 오류로 알리면(vLLM "maximum context length …") json_object 로 다시 보내지 않고 CONTEXT_TOO_LARGE.
 *  - 서버가 조용히 일부를 잘라 낸 경우(Ollama): 응답의 usage.prompt_tokens 가 보낸 프롬프트로는 나올 수 없을 만큼 적으면
 *    결과를 저장하지 않고 AI_CONTEXT_TRUNCATED 로 실패한다(LLM_TRUNCATION_CHECK=off 로 끔).
 */

const DEFAULT_MAX_INPUT_CHARS = 40_000;
const MAX_TOKENS = 12_000;
/** LLM_CONTEXT_TOKENS 를 줬을 때 응답에 남겨 둘 몫 */
const OUTPUT_SHARE = 0.3;
const MIN_OUTPUT_TOKENS = 1_024;
/** 잘림 감지는 서버가 이만큼 이상 읽었다고 할 때만 (프롬프트 캐시로 새로 읽은 토큰만 세는 서버의 작은 값은 무시) */
const TRUNCATION_MIN_REPORTED = 1_024;
/** 메시지 하나당 채팅 형식(역할 표시 등) 몫 */
const PER_MESSAGE_TOKENS = 8;

/** 서버 측 컨텍스트 초과 오류 — vLLM "maximum context length", llama.cpp "exceeds the available context size", Ollama "input too long" 등 */
const CONTEXT_RE = /maximum context length|context (?:length|size|window)|max_model_len|too many tokens|prompt is too long|input (?:is )?too long|exceeds? (?:the )?(?:available |maximum )?context/i;

/** 화면 문구 — 원인과 할 일만. 서버 설정 안내는 상세(CONTEXT_ADMIN)로 */
const CONTEXT_MESSAGE = "전사문이 AI가 한 번에 읽을 수 있는 양을 넘었어요. 녹음을 나눠서 골라야 해요.";

const CONTEXT_ADMIN =
  "컨텍스트 한도 초과 · 관리자: LLM 서버의 컨텍스트 길이(Ollama OLLAMA_CONTEXT_LENGTH·num_ctx, vLLM --max-model-len)와 LLM_CONTEXT_TOKENS 를 늘릴 수 있음";

const QaJsonSchema = z.object({
  blocks: z
    .array(
      z.object({
        text: z.string().describe("답변 조각(한두 문장)"),
        segments: z.array(z.string()).describe("근거 문장 ID 목록 (예: M1-S3). 없으면 빈 배열"),
      }),
    )
    .describe("답변 조각 목록"),
});

function maxInputChars(): number {
  const v = Number.parseInt(process.env.LLM_MAX_INPUT_CHARS ?? "", 10);
  return Number.isFinite(v) && v > 1000 ? v : DEFAULT_MAX_INPUT_CHARS;
}

/** 모델 컨텍스트 길이(토큰) — LLM_CONTEXT_TOKENS (Ollama num_ctx · vLLM --max-model-len 과 같은 값). 없으면 모름 */
export function llmContextTokens(): number | null {
  const v = Number.parseInt(process.env.LLM_CONTEXT_TOKENS ?? "", 10);
  return Number.isFinite(v) && v >= 2_048 ? v : null;
}

/** 응답 길이 한도 — 컨텍스트를 알면 그 30% (1024~12000), 모르면 12000 */
export function llmOutputTokens(contextTokens: number | null): number {
  if (!contextTokens) return MAX_TOKENS;
  return Math.max(MIN_OUTPUT_TOKENS, Math.min(MAX_TOKENS, Math.floor(contextTokens * OUTPUT_SHARE)));
}

function truncationCheckEnabled(): boolean {
  return (process.env.LLM_TRUNCATION_CHECK ?? "").trim().toLowerCase() !== "off";
}

function charCounts(texts: readonly string[]): { ascii: number; other: number } {
  let ascii = 0;
  let other = 0;
  for (const t of texts) {
    for (let i = 0; i < t.length; i++) {
      if (t.charCodeAt(i) < 128) ascii += 1;
      else other += 1;
    }
  }
  return { ascii, other };
}

/** 프롬프트 토큰 넉넉한 추정(보내기 전 확인용): 한글 등 비ASCII 1자 ≈ 1토큰, ASCII 1자 ≈ 0.3토큰 */
export function estimatePromptTokens(texts: readonly string[]): number {
  const { ascii, other } = charCounts(texts);
  return Math.ceil(other + ascii * 0.3 + texts.length * PER_MESSAGE_TOKENS);
}

/**
 * 프롬프트 토큰의 최솟값 추정(잘림 감지용): 어휘가 큰 토크나이저도 한글 1자를 0.35토큰, ASCII 1자를 0.2토큰보다 적게 쓰지는 않는다.
 * 서버가 이보다 적게 읽었다고 하면 일부가 잘린 것이다.
 */
export function minPromptTokens(texts: readonly string[]): number {
  const { ascii, other } = charCounts(texts);
  return Math.floor(other * 0.35 + ascii * 0.2);
}

/** 보내기 전 확인 — LLM_CONTEXT_TOKENS 를 알 때만 */
function assertFitsContext(promptTokens: number, outputTokens: number, contextTokens: number | null): void {
  if (!contextTokens || promptTokens + outputTokens <= contextTokens) return;
  throw new AppError("CONTEXT_TOO_LARGE", CONTEXT_MESSAGE, {
    status: 400,
    detail: `추정 입력 약 ${promptTokens}토큰 + 응답 ${outputTokens}토큰 > LLM_CONTEXT_TOKENS ${contextTokens} · ${CONTEXT_ADMIN}`,
  });
}

function isContextLengthError(err: unknown): err is InstanceType<typeof OpenAI.APIError> {
  return err instanceof OpenAI.APIError && err.status !== undefined && CONTEXT_RE.test(err.message ?? "");
}

function contextLengthError(err: InstanceType<typeof OpenAI.APIError>, model: string, baseUrl: string | undefined): AppError {
  const detail = [`HTTP ${err.status ?? "?"}`, err.message, `model ${model}`, baseUrl ? `endpoint ${baseUrl}` : null, CONTEXT_ADMIN].filter(Boolean).join(" · ").slice(0, 2000);
  return new AppError("CONTEXT_TOO_LARGE", CONTEXT_MESSAGE, { status: 400, detail });
}

function client(): OpenAI {
  const { llm } = getConfig();
  return new OpenAI({
    baseURL: llm.openaiCompatible.baseUrl,
    // 로컬 서버는 키가 필요 없지만 SDK 는 값을 요구한다
    apiKey: llm.openaiCompatible.apiKey ?? "not-needed",
    timeout: llm.timeoutMs,
    maxRetries: 1,
    // 환경의 OPENAI_ORG_ID·OPENAI_PROJECT_ID(STT 용 OpenAI 설정 등)가 다른 LLM 서버로 새어 나가지 않도록 (STT 클라이언트와 같음)
    organization: null,
    project: null,
    logLevel: "off",
  });
}

function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  return transformJSONSchema(z.toJSONSchema(schema, { reused: "ref" }) as Record<string, unknown>);
}

/** 생각 태그(<think>)·코드 울타리를 걷어내고 첫 JSON 객체를 읽는다 */
export function extractJson(text: string): unknown {
  const t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  const body = (fence ? fence[1]! : t).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(body.slice(start, end + 1));
      } catch {
        /* 아래에서 오류 */
      }
    }
  }
  throw new AppError("AI_BAD_OUTPUT", "AI 응답을 읽지 못했어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: `응답에서 JSON 을 찾지 못함 · ${text.slice(0, 1500)}` });
}

function usageOf(res: ChatCompletion): LlmUsage {
  return {
    inputTokens: res.usage?.prompt_tokens ?? 0,
    outputTokens: res.usage?.completion_tokens ?? 0,
    cacheReadTokens: res.usage?.prompt_tokens_details?.cached_tokens ?? 0,
    cacheWriteTokens: 0,
  };
}

function contentsOf(messages: ChatCompletionMessageParam[]): string[] {
  return messages.map((m) => (typeof m.content === "string" ? m.content : ""));
}

/** 서버가 프롬프트 일부를 조용히 잘라 냈는지 (usage.prompt_tokens 가 보낸 프롬프트의 최솟값 추정보다 적음) */
function assertNotTruncated(res: ChatCompletion, sent: ChatCompletionMessageParam[], model: string, contextTokens: number | null): void {
  if (!truncationCheckEnabled()) return;
  const reported = res.usage?.prompt_tokens;
  if (typeof reported !== "number" || !Number.isFinite(reported) || reported < TRUNCATION_MIN_REPORTED) return;
  const floor = minPromptTokens(contentsOf(sent));
  if (reported >= floor) return;
  throw new AppError(
    "AI_CONTEXT_TRUNCATED",
    "AI 서버가 전사문을 끝까지 읽지 못하고 일부를 잘라 냈어요. 일부만 보고 만든 결과라 저장하지 않았어요. 녹음을 나눠서 골라야 해요.",
    {
      detail: [
        `usage.prompt_tokens ${reported} < 보낸 프롬프트 최소 추정 ${floor}토큰`,
        contextTokens ? `LLM_CONTEXT_TOKENS ${contextTokens}` : "LLM_CONTEXT_TOKENS 미설정",
        `model ${res.model || model}`,
        "컨텍스트 한도 초과 · 관리자: Ollama 는 OLLAMA_CONTEXT_LENGTH 또는 Modelfile 의 PARAMETER num_ctx 를 늘리고 LLM_CONTEXT_TOKENS 를 같은 값으로 설정",
      ].join(" · "),
    },
  );
}

/** JSON 스키마 응답 한 번 (사전 리서치가 웹 검색 없이 직접 넣은 자료를 정리할 때도 쓴다) */
export async function chatJson<T>(opts: {
  kind: AiTaskKind;
  name: string;
  schema: z.ZodType<T>;
  system: string;
  user: string;
  signal: AbortSignal;
}): Promise<{ data: T; model: string; usage: LlmUsage }> {
  const { llm } = getConfig();
  const model = llm.openaiCompatible.model;
  const baseUrl = llm.openaiCompatible.baseUrl;
  const contextTokens = llmContextTokens();
  const maxTokens = llmOutputTokens(contextTokens);
  const jsonSchema = jsonSchemaOf(opts.schema);
  const c = client();
  const strict: ChatCompletionMessageParam[] = [
    { role: "system", content: opts.system },
    { role: "user", content: opts.user },
  ];
  assertFitsContext(estimatePromptTokens(contentsOf(strict)), maxTokens, contextTokens);
  let sent = strict;
  let res: ChatCompletion;
  try {
    res = await c.chat.completions.create(
      { model, messages: strict, max_tokens: maxTokens, response_format: { type: "json_schema", json_schema: { name: opts.name, schema: jsonSchema, strict: true } } },
      { signal: opts.signal },
    );
  } catch (err) {
    // 컨텍스트 초과는 형식을 바꿔 다시 보내도 같다 — JSON 지원 문제로 잘못 안내하지 않는다
    if (isContextLengthError(err)) throw contextLengthError(err, model, baseUrl);
    if (!(err instanceof OpenAI.BadRequestError || err instanceof OpenAI.UnprocessableEntityError)) throw mapOpenAiError(err, model, baseUrl);
    // json_schema 를 지원하지 않는 서버 → json_object 로 낮추고 스키마를 프롬프트로 안내
    const loose: ChatCompletionMessageParam[] = [
      { role: "system", content: `${opts.system}\n\n다음 JSON 스키마를 따르는 JSON 객체 하나만 출력하세요(설명·코드 울타리 없이):\n${JSON.stringify(jsonSchema)}` },
      { role: "user", content: opts.user },
    ];
    assertFitsContext(estimatePromptTokens(contentsOf(loose)), maxTokens, contextTokens);
    sent = loose;
    try {
      res = await c.chat.completions.create({ model, max_tokens: maxTokens, messages: loose, response_format: { type: "json_object" } }, { signal: opts.signal });
    } catch (err2) {
      if (isContextLengthError(err2)) throw contextLengthError(err2, model, baseUrl);
      throw mapOpenAiError(err2, model, baseUrl);
    }
  }
  const choice = res.choices?.[0];
  if (!choice) throw new AppError("AI_EMPTY", "AI가 빈 응답을 돌려줬어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true });
  // 입력이 잘렸으면 출력이 그럴듯해도 저장하지 않는다(일부 전사만 본 결과)
  assertNotTruncated(res, sent, model, contextTokens);
  if (choice.finish_reason === "length") {
    throw truncatedError(
      opts.kind,
      `finish_reason length · max_tokens ${maxTokens} · model ${res.model || model}`,
      "계속되면 LLM 서버의 컨텍스트 길이와 LLM_CONTEXT_TOKENS 를 늘리기",
    );
  }
  if (choice.finish_reason === "content_filter" || choice.message.refusal) {
    throw new AppError("AI_REFUSED", "AI가 콘텐츠 정책에 따라 이 요청에 답하지 않았어요. 전사문 내용을 확인한 뒤 다시 시도할 수 있어요.", { detail: choice.message.refusal ?? "finish_reason content_filter" });
  }
  const parsed = opts.schema.safeParse(extractJson(choice.message.content ?? ""));
  if (!parsed.success) {
    throw new AppError("AI_BAD_OUTPUT", "AI 응답이 요청한 형식과 맞지 않아요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: parsed.error.message.slice(0, 1500) });
  }
  return { data: parsed.data, model: res.model || model, usage: usageOf(res) };
}

/** 작업을 대기열에 넣기 전 확인(assertContextSize) — 프로젝트 정보·지시문·질문 몫은 600토큰으로 어림한다 */
function assertTranscriptFits(ctx: TranscriptContext, kind: AiTaskKind): void {
  const contextTokens = llmContextTokens();
  if (!contextTokens) return;
  const system = kind === "qa" ? QA_JSON_SYSTEM_PROMPT : DRAFTS_SYSTEM_PROMPT;
  assertFitsContext(estimatePromptTokens([system, renderTranscriptsForPrompt(ctx)]) + 600, llmOutputTokens(contextTokens), contextTokens);
}

export function openAiCompatibleProvider(): LlmProvider {
  const { llm } = getConfig();
  const configured = Boolean(llm.openaiCompatible.baseUrl);
  return {
    id: "openai-compatible",
    label: "OpenAI 호환 LLM",
    model: llm.openaiCompatible.model,
    isDemo: false,
    configured,
    notConfiguredReason: configured ? null : "관리자: LLM 서버 주소(LLM_BASE_URL)가 없어요. 예: http://localhost:11434/v1 (Ollama)",
    maxInputChars: maxInputChars(),
    assertFits: assertTranscriptFits,

    async generateDrafts(req: DraftsRequest): Promise<DraftsResult> {
      const { transcriptText, instructionText } = buildDraftsPrompt(req.project, req.ctx, req.sections);
      const r = await chatJson({
        kind: "drafts",
        name: "interview_draft",
        schema: modelDraftSchema(req.sections),
        system: DRAFTS_SYSTEM_PROMPT,
        user: `${transcriptText}\n\n${instructionText}`,
        signal: req.signal,
      });
      return { output: r.data, model: r.model, usage: r.usage };
    },

    async answerQuestion(req: QaRequest): Promise<QaResult> {
      const r = await chatJson({
        kind: "qa",
        name: "grounded_answer",
        schema: QaJsonSchema,
        system: QA_JSON_SYSTEM_PROMPT,
        user: `<transcripts>\n${renderTranscriptsForPrompt(req.ctx)}\n</transcripts>\n\n질문: ${req.question}`,
        signal: req.signal,
      });
      const blocks = r.data.blocks.map((b) => ({ text: b.text, citations: keysToRawCitations(req.ctx, b.segments) }));
      // 조각 사이 띄어쓰기 (모델이 문장 끝 공백을 빼먹는 경우)
      for (let i = 0; i < blocks.length - 1; i++) {
        const cur = blocks[i]!;
        if (cur.text && !/\s$/.test(cur.text)) cur.text += " ";
      }
      if (!blocks.some((b) => b.text.trim())) throw new AppError("AI_EMPTY", "AI가 빈 답을 돌려줬어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true });
      return { blocks, model: r.model, usage: r.usage };
    },

    async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
      const r = await chatJson({ kind: "drafts", name: req.name, schema: req.schema, system: req.system, user: `${req.context}\n\n${req.instruction}`, signal: req.signal });
      return { data: r.data, model: r.model, usage: r.usage };
    },
  };
}
