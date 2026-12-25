import "server-only";
import type { z } from "zod";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import type { DraftSection } from "@/lib/types";
import type { TranscriptContext } from "./context";
import type { DraftProjectInfo, ModelDraftOutput } from "./drafts";
import type { AiTaskKind } from "./errors";
import type { RawAnswerBlock } from "./qa";
import { anthropicProvider } from "./providers/anthropic";
import { openAiCompatibleProvider } from "./providers/openai-compatible";
import { demoProvider } from "./providers/demo";

/**
 * AI 제공자 계층 (S12-F04·F05) — config.llm.provider 로 선택.
 *  - anthropic          Claude (구조화 출력 + 인용 citations)
 *  - openai-compatible  Ollama·vLLM 등 OpenAI 호환 chat.completions (JSON 스키마 → json_object 로 낮춤)
 *  - demo               외부 호출 없는 규칙 기반 결과 (isDemo=true → 화면에 '데모' 표시)
 */

export type LlmProviderId = "anthropic" | "openai-compatible" | "demo";

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface DraftsRequest {
  project: DraftProjectInfo;
  ctx: TranscriptContext;
  sections: DraftSection[];
  signal: AbortSignal;
}

export interface DraftsResult {
  output: ModelDraftOutput;
  /** 실제로 응답한 모델 (서버 측 대체 모델이 응답했다면 그 이름) */
  model: string | null;
  usage: LlmUsage | null;
}

export interface QaRequest {
  question: string;
  presetKey: string | null;
  project: DraftProjectInfo;
  ctx: TranscriptContext;
  signal: AbortSignal;
}

export interface QaResult {
  blocks: RawAnswerBlock[];
  model: string | null;
  usage: LlmUsage | null;
}

/** 구조화 출력 한 번 (촬영본 편집 등) — 긴 글(context)을 앞에 두고 지시(instruction)를 뒤에 둔다 */
export interface StructuredRequest<T> {
  /** 스키마 이름 (OpenAI 호환 json_schema name) */
  name: string;
  system: string;
  /** 앞에 두고 캐시하는 긴 글 (전사 줄) */
  context: string;
  instruction: string;
  schema: z.ZodType<T>;
  signal: AbortSignal;
}

export interface StructuredResult<T> {
  data: T;
  model: string | null;
  usage: LlmUsage | null;
}

export interface LlmProvider {
  id: LlmProviderId;
  label: string;
  model: string | null;
  isDemo: boolean;
  configured: boolean;
  /** 설정이 빠졌을 때 사용자에게 보여 줄 사유 */
  notConfiguredReason: string | null;
  /** 한 번에 보낼 수 있는 전사 글자 수(넘으면 잘라 보내지 않고 실패 사유를 안내) */
  maxInputChars: number;
  /** (선택) 모델 컨텍스트 한도 확인 — 넘으면 AppError(CONTEXT_TOO_LARGE). 작업을 대기열에 넣기 전에도 부른다 */
  assertFits?(ctx: TranscriptContext, kind: AiTaskKind): void;
  generateDrafts(req: DraftsRequest): Promise<DraftsResult>;
  answerQuestion(req: QaRequest): Promise<QaResult>;
  /** (선택) 구조화 출력 — 없으면 이 제공자로는 촬영본 편집 AI 를 쓸 수 없다 */
  generateStructured?<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
}

export function getLlmProvider(): LlmProvider {
  switch (getConfig().llm.provider) {
    case "anthropic":
      return anthropicProvider();
    case "openai-compatible":
      return openAiCompatibleProvider();
    default:
      return demoProvider();
  }
}

/** 화면 표시용 제공자 요약 */
export function describeProvider(p: LlmProvider = getLlmProvider()) {
  return { id: p.id, label: p.label, model: p.model, isDemo: p.isDemo, configured: p.configured, notConfiguredReason: p.notConfiguredReason };
}

export function assertProviderReady(p: LlmProvider): void {
  if (!p.configured) {
    throw new AppError("AI_NOT_CONFIGURED", "AI 정리와 질문하기는 연결 후 쓸 수 있어요.", { status: 400, detail: p.notConfiguredReason ?? "관리자: AI 제공자 설정이 없어요." });
  }
}

export function assertContextSize(p: LlmProvider, ctx: TranscriptContext, kind: AiTaskKind): void {
  if (ctx.totalChars > p.maxInputChars) {
    throw new AppError(
      "CONTEXT_TOO_LARGE",
      `전사문이 길어 한 번에 보낼 수 있는 양을 넘었어요(약 ${ctx.totalChars.toLocaleString("ko-KR")}자, 한도 약 ${p.maxInputChars.toLocaleString("ko-KR")}자). 녹음을 나눠서 골라야 해요.`,
      { status: 400 },
    );
  }
  p.assertFits?.(ctx, kind);
}

export function zeroUsage(): LlmUsage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}
