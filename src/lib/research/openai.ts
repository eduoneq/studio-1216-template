import "server-only";
import { chatJson } from "@/lib/ai/providers/openai-compatible";
import type { ResearchInput } from "@/lib/types";
import { ModelQuestionsSchema, ModelResearchSchema, type ModelQuestionsOutput, type ModelResearchOutput } from "./organize";
import { ORGANIZE_SYSTEM_PROMPT, QUESTIONS_SYSTEM_PROMPT, buildOrganizeMessage, buildQuestionsMessage } from "./prompts";

/**
 * OpenAI 호환 연결(Ollama·vLLM 등)의 사전 리서치 — 웹 검색 도구가 없으므로 직접 넣은 공개자료만으로 정리한다.
 * 요청·JSON 형식 낮추기·잘림 확인·오류 매핑은 정리 탭의 chatJson 을 그대로 쓴다.
 */

export async function organizeWithOpenAi(args: { input: ResearchInput; projectTitle: string; sourcesText: string; signal: AbortSignal }): Promise<{ output: ModelResearchOutput; model: string }> {
  const r = await chatJson({
    kind: "drafts",
    name: "interview_research",
    schema: ModelResearchSchema,
    system: ORGANIZE_SYSTEM_PROMPT,
    user: buildOrganizeMessage(args.input, args.projectTitle, "", args.sourcesText),
    signal: args.signal,
  });
  return { output: r.data, model: r.model };
}

export async function questionsWithOpenAi(args: {
  input: ResearchInput;
  projectTitle: string;
  reportText: string;
  sourcesText: string;
  signal: AbortSignal;
}): Promise<{ output: ModelQuestionsOutput; model: string }> {
  const r = await chatJson({
    kind: "drafts",
    name: "interview_questions",
    schema: ModelQuestionsSchema,
    system: QUESTIONS_SYSTEM_PROMPT,
    user: buildQuestionsMessage(args.input, args.projectTitle, args.reportText, args.sourcesText),
    signal: args.signal,
  });
  return { output: r.data, model: r.model };
}
