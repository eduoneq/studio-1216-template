import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaMessage, BetaRequestDocumentBlock, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { getConfig, type LlmConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { formatDate } from "@/lib/format";
import { formatCitationBlock } from "../context";
import { buildDraftsPrompt, DRAFTS_SYSTEM_PROMPT, modelDraftSchema } from "../drafts";
import { assertClaudeStop, isFallbacksRejection, mapAnthropicError, type AiTaskKind } from "../errors";
import { QA_SYSTEM_PROMPT, type RawAnswerBlock } from "../qa";
import type { DraftsRequest, DraftsResult, LlmProvider, LlmUsage, QaRequest, QaResult, StructuredRequest, StructuredResult } from "../llm";

/**
 * Claude (Anthropic) 제공자.
 *  - 모델: config.llm.anthropic.model (기본 claude-opus-5-5). 사고(thinking)는 항상 켜져 있으므로 thinking 파라미터를 보내지 않고
 *    output_config.effort 로 깊이를 조절한다. temperature/top_p/top_k·assistant prefill·강제 tool_choice 는 보내지 않는다.
 *  - 길이 한도(max_tokens): 사고 토큰도 포함되므로 effort 에 맞춰 정한다(CLAUDE_MAX_TOKENS). 16K 를 넘으면 스트리밍
 *    (`beta.messages.stream(...).finalMessage()`)으로 받아 긴 응답이 HTTP 시간 제한에 걸리지 않게 한다.
 *  - 초안: 구조화 출력(output_config.format = Zod 스키마)
 *  - 근거 질의: 파일마다 custom content document(문장 1개 = 블록 1개) + citations — 구조화 출력과 함께 쓸 수 없으므로 분리
 *  - 안전 정책 거절 시 서버 측 대체 모델(fallbacks: "default", ANTHROPIC_FALLBACKS=off 로 끔).
 *    API·게이트웨이가 이 기능을 거부(400)하면 한 번 빼고 다시 보내고, 이 프로세스에서는 계속 뺀다.
 *  - 전사(문서)를 앞쪽에 두고 cache_control 을 붙여 같은 전사에 대한 반복 요청이 캐시를 재사용하게 한다.
 */

type ClaudeEffort = LlmConfig["anthropic"]["effort"];

/** effort 별 max_tokens — xhigh·max 는 64K(낮으면 생각하다 잘린다). 근거 질의는 답이 짧아 낮은 effort 에서 더 작게 */
export const CLAUDE_MAX_TOKENS: Record<AiTaskKind, Record<ClaudeEffort, number>> = {
  drafts: { low: 16_000, medium: 16_000, high: 32_000, xhigh: 64_000, max: 64_000 },
  qa: { low: 8_000, medium: 16_000, high: 32_000, xhigh: 64_000, max: 64_000 },
};

/** 이보다 큰 max_tokens 는 스트리밍으로 받는다 */
export const CLAUDE_STREAM_ABOVE_TOKENS = 16_000;

/** 약 60만 자(1M 토큰 컨텍스트 안에서 여유 있게) */
const MAX_INPUT_CHARS = 600_000;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

interface ClientState {
  key: string;
  client: Anthropic;
  /** API·게이트웨이가 서버 측 대체 모델(fallbacks·beta)을 거부함 — 이 클라이언트(설정)로는 더 보내지 않는다 */
  fallbacksRejected: boolean;
}

let cached: ClientState | null = null;

/** ANTHROPIC_BASE_URL 은 SDK 가 환경 변수에서 직접 읽는다(E2E 목 서버가 이를 사용) */
function clientState(): ClientState {
  const { llm } = getConfig();
  const apiKey = env("ANTHROPIC_API_KEY");
  const authToken = apiKey ? undefined : env("ANTHROPIC_AUTH_TOKEN");
  const key = [apiKey ?? "", authToken ?? "", env("ANTHROPIC_BASE_URL") ?? "", llm.timeoutMs].join("\u0000");
  if (cached?.key === key) return cached;
  const client = new Anthropic({
    ...(apiKey ? { apiKey } : {}),
    ...(authToken ? { authToken, apiKey: null } : {}),
    timeout: llm.timeoutMs,
    maxRetries: 1,
  });
  cached = { key, client, fallbacksRejected: false };
  return cached;
}

/** 테스트에서 클라이언트·'fallbacks 거부됨' 기억을 지울 때 */
export function resetClaudeClientForTests(): void {
  cached = null;
}

export function fallbackParams(): Pick<MessageCreateParamsNonStreaming, "betas" | "fallbacks"> {
  return getConfig().llm.anthropic.fallbacks ? { betas: [FALLBACK_BETA], fallbacks: "default" } : {};
}

function withoutFallbacks(params: MessageCreateParamsNonStreaming): MessageCreateParamsNonStreaming {
  const { fallbacks: _fallbacks, betas, ...rest } = params;
  const others = (betas ?? []).filter((b) => b !== FALLBACK_BETA);
  return others.length ? { ...rest, betas: others } : rest;
}

/** 이 effort 에서 쓸 max_tokens */
export function claudeMaxTokens(kind: AiTaskKind, effort: ClaudeEffort): number {
  return CLAUDE_MAX_TOKENS[kind][effort] ?? CLAUDE_MAX_TOKENS[kind].medium;
}

function usageOf(msg: BetaMessage): LlmUsage {
  const u = msg.usage;
  return {
    inputTokens: u?.input_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
    cacheReadTokens: u?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u?.cache_creation_input_tokens ?? 0,
  };
}

/**
 * 한 번 요청 — 큰 max_tokens 는 스트리밍(헤더가 바로 오므로 긴 사고·응답도 HTTP 시간 제한에 걸리지 않는다).
 * finalMessage() 는 create() 와 같은 BetaMessage 를 돌려주고, 오류도 같은 SDK 오류 클래스다
 * (스트림 중 `event: error` 는 상태 코드 없는 APIError, 끊긴 연결은 AnthropicError — mapAnthropicError 가 처리).
 */
/** 요청마다 바꾸는 SDK 옵션 — 사전 리서치처럼 시간 한도가 더 짧은 요청용 (없으면 클라이언트 기본값) */
export interface SendOptions {
  timeoutMs?: number;
  maxRetries?: number;
}

function request(client: Anthropic, params: MessageCreateParamsNonStreaming, signal: AbortSignal, opts: SendOptions = {}): Promise<BetaMessage> {
  const reqOpts = { signal, ...(opts.timeoutMs ? { timeout: opts.timeoutMs } : {}), ...(opts.maxRetries !== undefined ? { maxRetries: opts.maxRetries } : {}) };
  if (params.max_tokens > CLAUDE_STREAM_ABOVE_TOKENS) return client.beta.messages.stream(params, reqOpts).finalMessage();
  return client.beta.messages.create(params, reqOpts);
}

export async function send(params: MessageCreateParamsNonStreaming, signal: AbortSignal, opts: SendOptions = {}): Promise<BetaMessage> {
  const state = clientState();
  const body = state.fallbacksRejected ? withoutFallbacks(params) : params;
  try {
    return await request(state.client, body, signal, opts);
  } catch (err) {
    if (body.fallbacks !== undefined && isFallbacksRejection(err)) {
      // 계정에서 beta 를 쓸 수 없거나 게이트웨이가 beta 헤더·fallbacks 를 막는 경우 — 대체 모델 없이 한 번 더
      state.fallbacksRejected = true;
      console.warn(
        "[ai] Claude API 가 서버 측 대체 모델(fallbacks)을 거부해 이 서버 프로세스에서는 fallbacks 없이 요청합니다. ANTHROPIC_FALLBACKS=off 로 설정하면 이 경고가 사라집니다.",
        err instanceof Anthropic.APIError ? (err.apiMessage ?? err.message) : err,
      );
      try {
        return await request(state.client, withoutFallbacks(body), signal, opts);
      } catch (err2) {
        throw mapAnthropicError(err2, params.model);
      }
    }
    throw mapAnthropicError(err, params.model);
  }
}

export function anthropicProvider(): LlmProvider {
  const { llm } = getConfig();
  const configured = Boolean(llm.anthropic.apiKey);
  return {
    id: "anthropic",
    label: "Claude",
    model: llm.anthropic.model,
    isDemo: false,
    configured,
    notConfiguredReason: configured ? null : "관리자: Claude API 키(ANTHROPIC_API_KEY)가 없어요. 서버 환경 변수에 넣어 주세요.",
    maxInputChars: MAX_INPUT_CHARS,

    async generateDrafts(req: DraftsRequest): Promise<DraftsResult> {
      const { model, effort } = getConfig().llm.anthropic;
      const format = betaZodOutputFormat(modelDraftSchema(req.sections));
      const { transcriptText, instructionText } = buildDraftsPrompt(req.project, req.ctx, req.sections);
      const maxTokens = claudeMaxTokens("drafts", effort);
      // 스키마만 보낸다(parse 함수 제외): SDK 가 잘린 JSON 을 stop_reason 확인 전에 파싱하다 예외를 던지지 않도록
      // (.parse()·스트림 모두 해당) — 받은 뒤 stop_reason 을 확인하고 직접 파싱한다
      const msg = await send(
        {
          model,
          max_tokens: maxTokens,
          ...fallbackParams(),
          output_config: { effort, format: { type: "json_schema", schema: format.schema } },
          system: [{ type: "text", text: DRAFTS_SYSTEM_PROMPT }],
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: transcriptText, cache_control: { type: "ephemeral" } },
                { type: "text", text: instructionText },
              ],
            },
          ],
        },
        req.signal,
      );
      assertClaudeStop(msg, "drafts", { maxTokens, effort });
      const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      if (!text.trim()) {
        throw new AppError("AI_EMPTY", "Claude가 빈 응답을 돌려줬어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: `stop_reason ${msg.stop_reason} · model ${msg.model}` });
      }
      let output;
      try {
        output = format.parse(text);
      } catch (err) {
        throw new AppError("AI_BAD_OUTPUT", "Claude 응답이 정리 형식과 맞지 않아요. 잠시 뒤 자동으로 다시 시도해요.", {
          retryable: true,
          detail: `${(err as Error).message}`.slice(0, 1500),
        });
      }
      return { output, model: msg.model, usage: usageOf(msg) };
    },

    async answerQuestion(req: QaRequest): Promise<QaResult> {
      const { model, effort } = getConfig().llm.anthropic;
      const p = req.project;
      const who = [p.interviewee ? `인터뷰이 ${p.interviewee}` : null, p.interviewDate ? formatDate(p.interviewDate) : null].filter(Boolean).join(" · ");
      const n = req.ctx.docs.length;
      const documents: BetaRequestDocumentBlock[] = req.ctx.docs.map((doc, i) => ({
        type: "document",
        source: { type: "content", content: doc.segments.map((s) => ({ type: "text", text: formatCitationBlock(s) })) },
        title: doc.mediaName,
        context: `인터뷰 전사 · 프로젝트 "${p.title}"${who ? ` · ${who}` : ""} · 파일 ${i + 1}/${n} (이 설명은 인용 대상이 아닙니다)`,
        citations: { enabled: true },
        ...(i === n - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
      }));
      const maxTokens = claudeMaxTokens("qa", effort);
      const msg = await send(
        {
          model,
          max_tokens: maxTokens,
          ...fallbackParams(),
          output_config: { effort },
          system: [{ type: "text", text: QA_SYSTEM_PROMPT }],
          messages: [{ role: "user", content: [...documents, { type: "text", text: `질문: ${req.question}` }] }],
        },
        req.signal,
      );
      assertClaudeStop(msg, "qa", { maxTokens, effort });
      const blocks: RawAnswerBlock[] = [];
      for (const b of msg.content) {
        if (b.type !== "text") continue;
        blocks.push({
          text: b.text,
          citations: (b.citations ?? []).flatMap((c) =>
            c.type === "content_block_location" ? [{ docIndex: c.document_index, start: c.start_block_index, end: c.end_block_index }] : [],
          ),
        });
      }
      if (!blocks.some((b) => b.text.trim())) {
        throw new AppError("AI_EMPTY", "Claude가 빈 답을 돌려줬어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: `stop_reason ${msg.stop_reason} · model ${msg.model}` });
      }
      return { blocks, model: msg.model, usage: usageOf(msg) };
    },

    async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
      const { model, effort } = getConfig().llm.anthropic;
      // 정리 초안과 같은 방식: 스키마만 보내고, stop_reason 을 확인한 뒤 직접 파싱한다
      const format = betaZodOutputFormat(req.schema as Parameters<typeof betaZodOutputFormat>[0]);
      const maxTokens = claudeMaxTokens("drafts", effort);
      const msg = await send(
        {
          model,
          max_tokens: maxTokens,
          ...fallbackParams(),
          output_config: { effort, format: { type: "json_schema", schema: format.schema } },
          system: [{ type: "text", text: req.system }],
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: req.context, cache_control: { type: "ephemeral" } },
                { type: "text", text: req.instruction },
              ],
            },
          ],
        },
        req.signal,
      );
      assertClaudeStop(msg, "drafts", { maxTokens, effort });
      const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      if (!text.trim()) {
        throw new AppError("AI_EMPTY", "Claude가 빈 응답을 돌려줬어요. 잠시 뒤 다시 시도해 주세요.", { retryable: true, detail: `stop_reason ${msg.stop_reason} · model ${msg.model}` });
      }
      let data: T;
      try {
        data = req.schema.parse(JSON.parse(text));
      } catch (err) {
        throw new AppError("AI_BAD_OUTPUT", "Claude 응답이 요청한 형식과 맞지 않아요. 잠시 뒤 다시 시도해 주세요.", { retryable: true, detail: `${(err as Error).message}`.slice(0, 1500) });
      }
      return { data, model: msg.model, usage: usageOf(msg) };
    },
  };
}
