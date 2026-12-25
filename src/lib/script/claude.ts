import "server-only";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { assertClaudeStop } from "@/lib/ai/errors";
import { claudeMaxTokens, fallbackParams, send } from "@/lib/ai/providers/anthropic";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import type { z } from "zod";
import { SCRIPT_SYSTEM_PROMPT, ScriptGenerateSchema, ScriptReviseSchema, type ScriptGenerateOutput, type ScriptReviseOutput } from "./prompts";

/**
 * Claude 로 원고 만들기·피드백 반영 — 정리 초안과 같은 방식(src/lib/ai/providers/anthropic.ts):
 *  - send(): 큰 max_tokens 는 스트리밍, 서버 측 대체 모델(fallbacks), SDK 오류 → AppError 매핑
 *  - 구조화 출력(output_config.format = Zod 스키마의 JSON Schema), 사고(thinking) 파라미터 없이 output_config.effort
 *  - temperature·prefill·강제 tool_choice 를 보내지 않는다. 모델은 설정값 그대로(ANTHROPIC_MODEL).
 *  - 자료(앞쪽)에 cache_control — 같은 자료로 다시 만들거나 피드백을 반영할 때 캐시를 다시 쓴다.
 */

export interface ClaudeScriptResult<T> {
  output: T;
  model: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
}

function usageOf(msg: BetaMessage): ClaudeScriptResult<unknown>["usage"] {
  const u = msg.usage;
  return {
    inputTokens: u?.input_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
    cacheReadTokens: u?.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u?.cache_creation_input_tokens ?? 0,
  };
}

async function structured<S extends z.ZodType>(schema: S, materialText: string, instructionText: string, signal: AbortSignal): Promise<ClaudeScriptResult<z.infer<S>>> {
  const { model, effort } = getConfig().llm.anthropic;
  const format = betaZodOutputFormat(schema);
  const maxTokens = claudeMaxTokens("drafts", effort);
  // 스키마만 보낸다(parse 제외): 잘린 JSON 을 stop_reason 확인 전에 파싱하다 예외가 나지 않도록 받은 뒤 직접 파싱
  const msg = await send(
    {
      model,
      max_tokens: maxTokens,
      ...fallbackParams(),
      output_config: { effort, format: { type: "json_schema", schema: format.schema } },
      system: [{ type: "text", text: SCRIPT_SYSTEM_PROMPT }],
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: materialText, cache_control: { type: "ephemeral" } },
            { type: "text", text: instructionText },
          ],
        },
      ],
    },
    signal,
  );
  try {
    assertClaudeStop(msg, "drafts", { maxTokens, effort });
  } catch (err) {
    // 정리 초안 문구('정리가 잘렸어요') 대신 원고 문구로
    if (err instanceof AppError && err.code === "AI_TRUNCATED") {
      throw new AppError("AI_TRUNCATED", "원고가 길이 한도에서 잘렸어요. 자료가 많으면 질문지를 줄이거나 잠시 뒤 다시 만들 수 있어요.", { detail: err.detail });
    }
    throw err;
  }
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  if (!text.trim()) {
    throw new AppError("AI_EMPTY", "Claude가 빈 응답을 돌려줬어요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: `stop_reason ${msg.stop_reason} · model ${msg.model}` });
  }
  let output: z.infer<S>;
  try {
    output = format.parse(text) as z.infer<S>;
  } catch (err) {
    throw new AppError("AI_BAD_OUTPUT", "Claude 응답이 원고 형식과 맞지 않아요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, detail: `${(err as Error).message}`.slice(0, 1500) });
  }
  return { output, model: msg.model, usage: usageOf(msg) };
}

export function generateScriptWithClaude(materialText: string, instructionText: string, signal: AbortSignal): Promise<ClaudeScriptResult<ScriptGenerateOutput>> {
  return structured(ScriptGenerateSchema, materialText, instructionText, signal);
}

export function reviseScriptWithClaude(materialText: string, instructionText: string, signal: AbortSignal): Promise<ClaudeScriptResult<ScriptReviseOutput>> {
  return structured(ScriptReviseSchema, materialText, instructionText, signal);
}
