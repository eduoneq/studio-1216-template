import "server-only";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaContentBlockParam, BetaMessage, BetaMessageParam, BetaToolUnion } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { fallbackParams, send } from "@/lib/ai/providers/anthropic";
import { getConfig, type LlmConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import type { ResearchInput, ResearchSource } from "@/lib/types";
import { ModelQuestionsSchema, ModelResearchSchema, type ModelQuestionsOutput, type ModelResearchOutput } from "./organize";
import { COLLECT_SYSTEM_PROMPT, ORGANIZE_SYSTEM_PROMPT, QUESTIONS_SYSTEM_PROMPT, buildCollectMessage, buildOrganizeMessage, buildQuestionsMessage } from "./prompts";
import { RESEARCH_MAX_FETCHES, RESEARCH_MAX_SEARCHES } from "./shared";

/**
 * 사전 리서치 — Claude 두 번 호출 (A2).
 *  1) 수집: 서버 도구 web_search(최대 8회)·web_fetch(최대 6회)로 공개 자료를 찾고 읽어 조사 메모를 쓴다.
 *     stop_reason 이 pause_turn 이면 응답을 그대로 assistant 로 붙여 다시 보낸다(최대 4회, container 유지).
 *  2) 정리: 도구 없이 구조화 출력(output_config.format = Zod 스키마)으로 리포트·질문지를 만든다.
 *     웹에서 찾기를 끄면 1) 없이 직접 넣은 공개자료만으로 2) 를 한다. 질문지만 다시 만들 때도 2) 형식(질문 스키마)만 쓴다.
 *     스키마만 보내고 받은 뒤 stop_reason 을 확인한 다음 직접 파싱한다(정리 탭과 같은 방식).
 * 모델·effort 는 운영 설정(getConfig().llm.anthropic) 그대로. thinking·temperature·prefill·강제 tool_choice 는 보내지 않는다.
 * 요청·재시도·대체 모델(fallbacks)·오류 매핑은 정리 탭의 send() 를 그대로 쓴다.
 *
 * 시간 한도: 작업 하나가 min(LLM_TIMEOUT, 240초) 안에 끝나야 한다(Vercel 함수 300초).
 * 수집은 정리에 쓸 시간(ORGANIZE_RESERVE_MS)을 남겨 두고, 이어 보내기 중 시간이 다 되면 모은 데까지로 정리한다.
 */

type ClaudeEffort = LlmConfig["anthropic"]["effort"];

export const RESEARCH_TIME_LIMIT_MS = 240_000;
export const MAX_PAUSE_RESUMES = 4;
/** 수집이 끝난 뒤 정리 호출에 남겨 둘 시간 */
export const ORGANIZE_RESERVE_MS = 60_000;
/** 이보다 남은 시간이 적으면 새 요청을 보내지 않는다 */
const MIN_CALL_MS = 15_000;
/** 페이지 하나를 읽을 때 넣는 본문 양(대략 토큰) */
const FETCH_MAX_CONTENT_TOKENS = 12_000;

export const RESEARCH_MAX_TOKENS: Record<"collect" | "organize", Record<ClaudeEffort, number>> = {
  collect: { low: 16_000, medium: 16_000, high: 32_000, xhigh: 64_000, max: 64_000 },
  organize: { low: 16_000, medium: 16_000, high: 32_000, xhigh: 64_000, max: 64_000 },
};

export function researchTools(): BetaToolUnion[] {
  return [
    {
      type: "web_search_20260318",
      name: "web_search",
      max_uses: RESEARCH_MAX_SEARCHES,
      user_location: { type: "approximate", country: "KR", timezone: "Asia/Seoul" },
    },
    { type: "web_fetch_20260318", name: "web_fetch", max_uses: RESEARCH_MAX_FETCHES, max_content_tokens: FETCH_MAX_CONTENT_TOKENS },
  ];
}

export interface ResearchUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  webSearchRequests: number;
  webFetchRequests: number;
  requests: number;
}

function zeroUsage(): ResearchUsage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, webSearchRequests: 0, webFetchRequests: 0, requests: 0 };
}

function addUsage(acc: ResearchUsage, msg: BetaMessage): void {
  const u = msg.usage;
  acc.requests += 1;
  acc.inputTokens += u?.input_tokens ?? 0;
  acc.outputTokens += u?.output_tokens ?? 0;
  acc.cacheReadTokens += u?.cache_read_input_tokens ?? 0;
  acc.webSearchRequests += u?.server_tool_use?.web_search_requests ?? 0;
  acc.webFetchRequests += u?.server_tool_use?.web_fetch_requests ?? 0;
}

/** 시간 한도 오류 — 다음 시도에서 다시 해 볼 수 있다 */
function timeoutError(phase: "collect" | "organize", limitMs: number): AppError {
  return new AppError(
    "RESEARCH_TIMEOUT",
    phase === "collect" ? "웹에서 찾는 데 시간이 오래 걸려 멈췄어요. 잠시 뒤 자동으로 다시 시도해요." : "자료를 정리하는 데 시간이 오래 걸려 멈췄어요. 잠시 뒤 자동으로 다시 시도해요.",
    { retryable: true, detail: `시간 한도 약 ${Math.round(limitMs / 1000)}초 (min(LLM_TIMEOUT_SEC, 240초))` },
  );
}

/**
 * 작업 취소(signal)와 시간 한도를 함께 거는 실행. 시간 한도로 멈추면 onDeadline 의 오류를 던진다
 * (작업 취소와 구별 — 작업 실행기는 작업 자신의 signal 이 멈췄을 때만 '취소'로 본다).
 */
async function withDeadline<T>(signal: AbortSignal, ms: number, onDeadline: () => AppError, fn: (s: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  let hit = false;
  const timer = setTimeout(() => {
    hit = true;
    ctrl.abort();
  }, Math.max(1, ms));
  const onAbort = () => ctrl.abort();
  if (signal.aborted) ctrl.abort();
  else signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await fn(ctrl.signal);
  } catch (err) {
    if (hit && !signal.aborted) throw onDeadline();
    throw err;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
  }
}

const WEB_TOOL_RE = /web[_ -]?(search|fetch)|server[_ -]?tool|web_search_20260318|web_fetch_20260318/i;

/** 웹 검색이 꺼져 있거나(Console 설정) 이 키·모델이 웹 도구를 받지 않을 때 — 한국어 사유 + 기술 상세 */
export function mapWebToolRejection(err: unknown): unknown {
  if (!(err instanceof AppError)) return err;
  if (!["AI_BAD_REQUEST", "AI_AUTH", "AI_ERROR"].includes(err.code)) return err;
  if (!WEB_TOOL_RE.test(err.detail ?? "")) return err;
  return new AppError(
    "RESEARCH_WEB_DISABLED",
    "이 Claude 연결에서는 웹 검색을 쓸 수 없어요. 웹에서 찾기를 끄고 직접 넣은 공개자료로 만들거나, 관리자가 웹 검색을 켠 뒤 다시 만들 수 있어요.",
    { detail: `${err.detail ?? ""} · 관리자: Claude Console 의 조직 설정에서 웹 검색(web search)·웹 가져오기(web fetch) 사용을 켜고, 이 키의 모델이 web_search_20260318 을 지원하는지 확인`.slice(0, 2000) },
  );
}

function assertStop(msg: BetaMessage, phase: "collect" | "organize", maxTokens: number, effort: string): void {
  if (msg.stop_reason === "refusal") {
    throw new AppError("AI_REFUSED", "Claude가 안전 정책에 따라 이 리서치를 하지 않았어요. 출연자 정보와 공개자료를 확인한 뒤 다시 만들 수 있어요.", {
      detail: [`stop_reason refusal`, `category ${msg.stop_details?.category ?? "없음"}`, msg.stop_details?.explanation ?? null, `model ${msg.model}`, phase].filter(Boolean).join(" · "),
    });
  }
  if (msg.stop_reason === "model_context_window_exceeded") {
    throw new AppError("AI_CONTEXT_EXCEEDED", "모은 자료가 AI가 한 번에 읽을 수 있는 양을 넘었어요. 참고 주소를 줄여 다시 조사할 수 있어요.", {
      detail: `stop_reason model_context_window_exceeded · model ${msg.model} · ${phase}`,
    });
  }
  if (phase === "organize" && msg.stop_reason === "max_tokens") {
    throw new AppError("AI_TRUNCATED", "리포트가 길이 한도에서 잘렸어요. 질문 수를 줄여 다시 만들 수 있어요.", {
      detail: `stop_reason max_tokens · max_tokens ${maxTokens} · effort ${effort} · output_tokens ${msg.usage?.output_tokens ?? "?"} · model ${msg.model} · 관리자: 계속되면 ANTHROPIC_EFFORT 를 낮추기`,
    });
  }
}

export interface CollectResult {
  /** 모든 응답(이어 보내기 포함)의 content 를 순서대로 */
  blocks: unknown[];
  model: string;
  usage: ResearchUsage;
  /** 시간 한도·이어 보내기 한도·길이 한도로 모은 데까지만 썼다 */
  partial: boolean;
  resumes: number;
}

export async function collectWithClaude(args: {
  input: ResearchInput;
  projectTitle: string;
  manual: readonly ResearchSource[];
  signal: AbortSignal;
  deadline: number;
  limitMs: number;
}): Promise<CollectResult> {
  const { model, effort } = getConfig().llm.anthropic;
  const maxTokens = RESEARCH_MAX_TOKENS.collect[effort] ?? RESEARCH_MAX_TOKENS.collect.medium;
  const tools = researchTools();
  const messages: BetaMessageParam[] = [{ role: "user", content: [{ type: "text", text: buildCollectMessage(args.input, args.projectTitle, args.manual) }] }];
  const blocks: unknown[] = [];
  const usage = zeroUsage();
  let container: string | undefined;
  let lastModel = model;
  let partial = false;
  let resumes = 0;

  for (let i = 0; i <= MAX_PAUSE_RESUMES; i++) {
    const remaining = args.deadline - Date.now() - ORGANIZE_RESERVE_MS;
    if (remaining < MIN_CALL_MS) {
      if (i === 0) throw timeoutError("collect", args.limitMs);
      partial = true;
      break;
    }
    let msg: BetaMessage;
    try {
      msg = await withDeadline(args.signal, remaining, () => timeoutError("collect", args.limitMs), (s) =>
        send(
          {
            model,
            max_tokens: maxTokens,
            ...fallbackParams(),
            output_config: { effort },
            system: [{ type: "text", text: COLLECT_SYSTEM_PROMPT }],
            tools,
            messages,
            ...(container ? { container } : {}),
          },
          s,
          // 웹 검색은 쓴 만큼 과금되므로 SDK 자동 재시도는 끈다(작업 재시도가 맡는다)
          { timeoutMs: remaining, maxRetries: 0 },
        ),
      );
    } catch (err) {
      const mapped = mapWebToolRejection(err);
      // 이어 보내기 중 시간 한도·일시 오류 — 이미 모은 자료로 정리한다
      if (i > 0 && mapped instanceof AppError && (mapped.code === "RESEARCH_TIMEOUT" || mapped.code === "AI_TIMEOUT" || mapped.retryable)) {
        partial = true;
        break;
      }
      throw mapped;
    }
    addUsage(usage, msg);
    blocks.push(...msg.content);
    lastModel = msg.model || lastModel;
    if (msg.container?.id) container = msg.container.id;
    if (msg.stop_reason === "pause_turn") {
      if (i === MAX_PAUSE_RESUMES) {
        partial = true;
        break;
      }
      // 응답을 바꾸지 않고 assistant 로 붙여 다시 보내면 서버가 이어서 한다("계속" 같은 user 메시지는 넣지 않는다)
      messages.push({ role: "assistant", content: msg.content as unknown as BetaContentBlockParam[] });
      resumes += 1;
      continue;
    }
    assertStop(msg, "collect", maxTokens, effort);
    // 수집 메모가 길이 한도에서 잘렸으면 모은 데까지로 정리한다
    if (msg.stop_reason === "max_tokens") partial = true;
    break;
  }
  return { blocks, model: lastModel, usage, partial, resumes };
}

export interface OrganizeResult<T> {
  output: T;
  model: string;
  usage: ResearchUsage;
}

/** 구조화 출력 호출 하나 (도구 없음) — 스키마만 보내고 stop_reason 확인 뒤 직접 파싱 */
async function structuredCall<T>(args: {
  schema: Parameters<typeof betaZodOutputFormat>[0];
  system: string;
  message: string;
  signal: AbortSignal;
  deadline: number;
  limitMs: number;
}): Promise<OrganizeResult<T>> {
  const { model, effort } = getConfig().llm.anthropic;
  const maxTokens = RESEARCH_MAX_TOKENS.organize[effort] ?? RESEARCH_MAX_TOKENS.organize.medium;
  const remaining = args.deadline - Date.now();
  if (remaining < MIN_CALL_MS) throw timeoutError("organize", args.limitMs);
  const format = betaZodOutputFormat(args.schema);
  const msg = await withDeadline(args.signal, remaining, () => timeoutError("organize", args.limitMs), (s) =>
    send(
      {
        model,
        max_tokens: maxTokens,
        ...fallbackParams(),
        // 스키마만 보낸다(parse 함수 제외) — 잘린 JSON 을 stop_reason 확인 전에 파싱하다 예외가 나지 않도록
        output_config: { effort, format: { type: "json_schema", schema: format.schema } },
        system: [{ type: "text", text: args.system }],
        messages: [{ role: "user", content: [{ type: "text", text: args.message }] }],
      },
      s,
      { timeoutMs: remaining },
    ),
  );
  const usage = zeroUsage();
  addUsage(usage, msg);
  assertStop(msg, "organize", maxTokens, effort);
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  if (!text.trim()) {
    throw new AppError("AI_EMPTY", "Claude가 빈 응답을 돌려줬어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: `stop_reason ${msg.stop_reason} · model ${msg.model}` });
  }
  let output: T;
  try {
    output = format.parse(text) as T;
  } catch (err) {
    throw new AppError("AI_BAD_OUTPUT", "Claude 응답이 리포트 형식과 맞지 않아요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: `${(err as Error).message}`.slice(0, 1500) });
  }
  return { output, model: msg.model || model, usage };
}

/** 리포트 + 질문지 */
export function organizeWithClaude(args: {
  input: ResearchInput;
  projectTitle: string;
  notes: string;
  sourcesText: string;
  signal: AbortSignal;
  deadline: number;
  limitMs: number;
}): Promise<OrganizeResult<ModelResearchOutput>> {
  return structuredCall<ModelResearchOutput>({
    schema: ModelResearchSchema,
    system: ORGANIZE_SYSTEM_PROMPT,
    message: buildOrganizeMessage(args.input, args.projectTitle, args.notes, args.sourcesText),
    signal: args.signal,
    deadline: args.deadline,
    limitMs: args.limitMs,
  });
}

/** 질문지만 다시 */
export function questionsWithClaude(args: {
  input: ResearchInput;
  projectTitle: string;
  reportText: string;
  sourcesText: string;
  signal: AbortSignal;
  deadline: number;
  limitMs: number;
}): Promise<OrganizeResult<ModelQuestionsOutput>> {
  return structuredCall<ModelQuestionsOutput>({
    schema: ModelQuestionsSchema,
    system: QUESTIONS_SYSTEM_PROMPT,
    message: buildQuestionsMessage(args.input, args.projectTitle, args.reportText, args.sourcesText),
    signal: args.signal,
    deadline: args.deadline,
    limitMs: args.limitMs,
  });
}
