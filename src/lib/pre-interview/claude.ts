import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaMessage, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { z } from "zod";
import { assertClaudeStop, isFallbacksRejection, mapAnthropicError } from "@/lib/ai/errors";
import { CLAUDE_STREAM_ABOVE_TOKENS, claudeMaxTokens } from "@/lib/ai/providers/anthropic";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";

/**
 * 사전 인터뷰의 Claude 호출 — 꼬리 질문 한 문장, 노트(요약·핵심 발언·본 촬영 추가 질문).
 * 정리(lib/ai/providers/anthropic.ts)와 같은 방식을 따른다:
 *  - 모델은 설정값(config.llm.anthropic.model). thinking 파라미터를 보내지 않고 output_config.effort 로 깊이를 정한다.
 *    temperature·prefill·강제 tool_choice 는 보내지 않는다.
 *  - 서버 측 대체 모델(fallbacks)을 붙이고, API 가 거부하면 한 번 빼고 다시 보낸 뒤 이 프로세스에서는 계속 뺀다.
 *  - 오류는 mapAnthropicError 로 같은 한국어 안내(AppError)로 바꾼다. ANTHROPIC_BASE_URL 은 SDK 가 읽는다.
 * 연락처·이메일은 이 모듈에 넘기지 않는다(부르는 쪽에서 maskContacts 로 가린 답변 글만 보낸다).
 */

const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Claude 가 연결돼 있을 때만 꼬리 질문·노트를 AI 로 만든다(데모·키 없음이면 만들지 않거나 규칙 기반으로) */
export function preAiReady(): boolean {
  const { llm } = getConfig();
  return llm.provider === "anthropic" && Boolean(llm.anthropic.apiKey);
}

/** 화면에 보일 AI 상태 한 단어 — 켜져 있으면 null */
export function preAiLabel(): "데모" | "연결 필요" | null {
  if (preAiReady()) return null;
  return getConfig().llm.provider === "demo" ? "데모" : "연결 필요";
}

interface ClientState {
  key: string;
  client: Anthropic;
  fallbacksRejected: boolean;
}

let cached: ClientState | null = null;

function env(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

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

function fallbackParams(): Pick<MessageCreateParamsNonStreaming, "betas" | "fallbacks"> {
  return getConfig().llm.anthropic.fallbacks ? { betas: [FALLBACK_BETA], fallbacks: "default" } : {};
}

function withoutFallbacks(params: MessageCreateParamsNonStreaming): MessageCreateParamsNonStreaming {
  const { fallbacks: _fallbacks, betas, ...rest } = params;
  const others = (betas ?? []).filter((b) => b !== FALLBACK_BETA);
  return others.length ? { ...rest, betas: others } : rest;
}

function request(client: Anthropic, params: MessageCreateParamsNonStreaming, signal?: AbortSignal): Promise<BetaMessage> {
  if (params.max_tokens > CLAUDE_STREAM_ABOVE_TOKENS) return client.beta.messages.stream(params, { signal }).finalMessage();
  return client.beta.messages.create(params, { signal });
}

async function send(params: MessageCreateParamsNonStreaming, signal?: AbortSignal): Promise<BetaMessage> {
  const state = clientState();
  const body = state.fallbacksRejected ? withoutFallbacks(params) : params;
  try {
    return await request(state.client, body, signal);
  } catch (err) {
    if (body.fallbacks !== undefined && isFallbacksRejection(err)) {
      state.fallbacksRejected = true;
      try {
        return await request(state.client, withoutFallbacks(body), signal);
      } catch (err2) {
        throw mapAnthropicError(err2, params.model);
      }
    }
    throw mapAnthropicError(err, params.model);
  }
}

function textOf(msg: BetaMessage): string {
  return msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
}

// ───────────────────────── 꼬리 질문 ─────────────────────────

const FOLLOWUP_SYSTEM = [
  "당신은 인터뷰 프로그램의 작가예요. 출연자가 사전 인터뷰 질문에 적은 답을 읽고, 그 답 속 장면이나 마음을 한 걸음 더 들어가는 꼬리 질문을 하나만 만들어요.",
  "규칙: 해요체 한 문장, 50자 안팎, 물음표로 끝내요. 답에 없는 사실을 지어내지 않아요. 연락처·주소는 묻지 않아요. 질문 문장만 출력해요.",
].join("\n");

/** 꼬리 질문 한 문장 — 응답이 비거나 중간에 끊기면 null(꼬리 질문 없이 다음 질문으로 간다) */
export async function makeFollowupQuestion(question: string, answer: string, signal?: AbortSignal): Promise<string | null> {
  if (!preAiReady()) return null;
  const { model } = getConfig().llm.anthropic;
  const msg = await send(
    {
      model,
      max_tokens: 4_000,
      ...fallbackParams(),
      output_config: { effort: "low" },
      system: [{ type: "text", text: FOLLOWUP_SYSTEM }],
      messages: [{ role: "user", content: [{ type: "text", text: `질문: ${question.slice(0, 300)}\n답: ${answer.slice(0, 2_000)}` }] }],
    },
    signal,
  );
  if (msg.stop_reason !== "end_turn") return null;
  const line = textOf(msg)
    .split(/\n+/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return null;
  const clean = line.replace(/^["'“”‘’「『\-\s]+|["'“”‘’」』\s]+$/g, "").trim();
  return clean ? clean.slice(0, 300) : null;
}

// ───────────────────────── 노트 ─────────────────────────

/** 노트 구조화 출력 — 줄 ID(M1-S2)로 근거를 잇는다(정리와 같은 줄 형식) */
export const NoteModelSchema = z.object({
  summary: z.object({ overview: z.string().describe("출연자의 이야기 요약 3~5문장, 해요체. 답변에 없는 사실은 넣지 않는다.") }),
  keyQuotes: z
    .array(
      z.object({
        quote: z.string().describe("답변 줄의 글자를 그대로 옮긴 인용(줄의 일부여도 된다)"),
        context: z.string().describe("쓰임새 한 줄. 예: 오프닝 훅으로 쓰기 좋은 결정적 장면"),
        refs: z.array(z.string()).describe("인용이 나온 줄 ID(M1-S2)"),
      }),
    )
    .describe("핵심 발언 3~5개"),
  questionnaire: z
    .array(
      z.object({
        question: z.string().describe("본 촬영에서 더 물어볼 열린 질문, 해요체 한 문장"),
        rationale: z.string().describe("이 질문의 근거가 된 답변 문장을 그대로 옮긴 것"),
        refs: z.array(z.string()).describe("근거 줄 ID(M1-S2)"),
      }),
    )
    .describe("본 촬영 추가 질문 2~4개"),
});

export type NoteModelOutput = z.infer<typeof NoteModelSchema>;

const NOTE_SYSTEM = [
  "당신은 인터뷰 프로그램의 작가예요. 출연자가 촬영 전에 휴대폰으로 혼자 답한 사전 인터뷰를 읽고, 담당자가 본 촬영을 준비할 노트 초안을 만들어요.",
  "답변은 '[M1-S2 | 질문 1 | 출연자] 문장' 형식의 줄로 주어져요. M 다음 숫자는 질문 칸, S 다음 숫자는 그 칸의 문장 순서예요. refs 에는 이 줄 ID 만 넣어요.",
  "- summary.overview: 출연자의 이야기를 3~5문장으로 요약해요. 답변에 없는 사실을 더하지 않아요.",
  "- keyQuotes: 원고·영상에 쓸 만한 핵심 발언 3~5개. quote 는 답변 줄의 글자를 한 글자도 바꾸지 않고 그대로 옮겨요. context 는 쓰임새 한 줄이에요(예: 오프닝 훅으로 쓰기 좋은 결정적 장면, 실패를 유머로 전하는 숏폼용 문장, 전환점을 한 문장으로 요약, 클로징 조언).",
  "- questionnaire: 본 촬영에서 더 물어볼 질문 2~4개. 장면을 떠올리게 하는 열린 질문, 해요체 한 문장. rationale 에는 근거가 된 답변 문장을 그대로 옮기고 refs 에 그 줄 ID 를 넣어요.",
  "연락처·이메일·주소는 다루지 않아요. 답변이 짧으면 항목 수를 줄여요.",
].join("\n");

export interface NoteRequest {
  projectTitle: string;
  /** 질문 칸 머리(질문 문장) */
  headers: string[];
  /** 답변 문장 줄 '[M1-S2 | 질문 1 | 출연자] 문장' */
  lines: string[];
  signal?: AbortSignal;
}

export async function generateNoteWithClaude(req: NoteRequest): Promise<{ output: NoteModelOutput; model: string }> {
  const { model, effort } = getConfig().llm.anthropic;
  const format = betaZodOutputFormat(NoteModelSchema);
  const maxTokens = claudeMaxTokens("drafts", effort);
  const transcript = [`인터뷰: ${req.projectTitle}`, "", "질문 목록", ...req.headers, "", "답변 줄", ...req.lines].join("\n");
  const msg = await send(
    {
      model,
      max_tokens: maxTokens,
      ...fallbackParams(),
      output_config: { effort, format: { type: "json_schema", schema: format.schema } },
      system: [{ type: "text", text: NOTE_SYSTEM }],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: transcript, cache_control: { type: "ephemeral" } },
            { type: "text", text: "위 사전 인터뷰로 노트 초안을 만들어 주세요." },
          ],
        },
      ],
    },
    req.signal,
  );
  assertClaudeStop(msg, "drafts", { maxTokens, effort });
  const text = textOf(msg);
  if (!text.trim()) throw new AppError("AI_EMPTY", "Claude가 빈 응답을 돌려줬어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true });
  let output: NoteModelOutput;
  try {
    output = NoteModelSchema.parse(JSON.parse(text));
  } catch (err) {
    throw new AppError("AI_BAD_OUTPUT", "Claude 응답이 노트 형식과 맞지 않아요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: `${(err as Error).message}`.slice(0, 1500) });
  }
  return { output, model: msg.model };
}

/** 테스트에서 클라이언트·'fallbacks 거부됨' 기억을 지울 때 */
export function resetPreClaudeForTests(): void {
  cached = null;
}
