import "server-only";
import { z } from "zod";
import { assertDemoFallbackAllowed } from "@/lib/ai/demo-guard";
import { getLlmProvider, type LlmProvider } from "@/lib/ai/llm";
import { AppError } from "@/lib/server/errors";
import type { ProjectRow } from "@/lib/db/schema";
import {
  CUT_REASONS,
  CUT_REASON_HINT,
  CUT_REASON_LABEL,
  HIGHLIGHT_MAX_COUNT,
  promptLines,
  type EditAiKind,
  type EditLine,
} from "./model";
import { demoCutPicks, demoHighlightPicks, demoScripts } from "./rules";

/**
 * 촬영본 편집 AI — 불필요 구간 찾기 · 하이라이트 찾기 · 텍스트 원고 만들기.
 *  - 모델에게는 자막 줄 목록("[L12 | 00:04 | 김대표] 문장")만 보낸다. 모델은 줄 번호만 고르고, 서버가 번호를 확인한다(지어낸 줄 막기).
 *  - Claude 는 정리 초안과 같은 send() + 구조화 출력(Zod 스키마), 모델은 설정 그대로.
 *  - 키가 없거나 데모 제공자면 규칙(rules.ts)으로 만들고 '데모'로 표시한다(결과를 꾸며 내지 않는다).
 */

export const EDIT_SYSTEM_PROMPT = [
  "당신은 인터뷰 촬영본을 편집하는 편집자를 돕습니다.",
  "주어진 자막 줄만 근거로 삼고, 줄에 없는 사실(숫자·날짜·이름·상호·제품명)을 지어내지 않습니다.",
  "줄을 가리킬 때는 목록에 있는 줄 번호(L 뒤 숫자)만 씁니다.",
  "요청한 JSON 형식으로만 답합니다.",
].join("\n");

export const CutsOutputSchema = z.object({
  picks: z.array(
    z.object({
      line: z.number().int().describe("뺄 자막 줄 번호 (L12 이면 12)"),
      reason: z.enum(CUT_REASONS).describe(CUT_REASONS.map((r) => `${r}: ${CUT_REASON_LABEL[r]}`).join(", ")),
    }),
  ),
});

export const HighlightsOutputSchema = z.object({
  highlights: z.array(
    z.object({
      title: z.string().describe("구간 내용을 20자 안팎으로"),
      startLine: z.number().int().describe("시작 줄 번호"),
      endLine: z.number().int().describe("끝 줄 번호 (포함)"),
      reason: z.string().describe("숏폼에 맞는 이유 한 문장"),
    }),
  ),
});

export const ScriptsOutputSchema = z.object({
  blog: z.string(),
  newsletter: z.string(),
  thread: z.string(),
  facts: z.array(z.string()).describe("원고에 쓴 고유명사(사람·상호·제품·지역 이름) 전부"),
});

export type CutsOutput = z.infer<typeof CutsOutputSchema>;
export type HighlightsOutput = z.infer<typeof HighlightsOutputSchema>;
export type ScriptsOutput = z.infer<typeof ScriptsOutputSchema>;

export interface EditAiInput {
  project: Pick<ProjectRow, "title" | "interviewee">;
  lines: readonly EditLine[];
  durationMs: number;
  signal: AbortSignal;
}

export interface EditAiRun<T> {
  data: T;
  provider: string;
  model: string | null;
  isDemo: boolean;
}

function context(lines: readonly EditLine[], opts: { keptOnly: boolean }): string {
  // 번호는 전체 목록 기준 그대로 두고, 원고·하이라이트에는 삭제 표시 줄을 빼고 보낸다
  const numbered = lines.map((l, i) => ({ l, n: i + 1 }));
  const shown = opts.keptOnly ? numbered.filter((x) => !x.l.cut) : numbered;
  const text = promptLines(lines).split("\n");
  return `<subtitle_lines>\n${shown.map((x) => text[x.n - 1]).join("\n")}\n</subtitle_lines>`;
}

function who(project: EditAiInput["project"]): string {
  return [`프로젝트: ${project.title}`, project.interviewee ? `인터뷰이: ${project.interviewee}` : null].filter(Boolean).join("\n");
}

export function cutsInstruction(project: EditAiInput["project"]): string {
  return [
    who(project),
    "",
    "위 자막 줄에서 영상에서 빼도 되는 줄을 고르세요.",
    "사유는 다음 중 하나입니다:",
    ...CUT_REASONS.map((r) => `- ${r} (${CUT_REASON_LABEL[r]}): ${CUT_REASON_HINT[r]}`),
    "",
    "- 줄 번호는 목록에 있는 번호만 씁니다.",
    "- 내용이 있는 답변 줄은 고르지 않습니다. 확실한 줄만 고릅니다.",
    "- 뺄 줄이 없으면 빈 목록을 돌려줍니다.",
  ].join("\n");
}

export function highlightsInstruction(project: EditAiInput["project"]): string {
  return [
    who(project),
    "",
    `위 자막 줄에서 숏폼(15~60초) 영상으로 쓰기 좋은 구간을 최대 ${HIGHLIGHT_MAX_COUNT}개 고르세요.`,
    "- 구간은 startLine~endLine(목록의 줄 번호, 포함)으로 적고, 15~60초가 되도록 이어진 줄을 고릅니다.",
    "- 구간끼리 겹치지 않게 고릅니다.",
    "- title: 구간 내용을 20자 안팎으로. 자막 줄에 있는 말로만 씁니다.",
    "- reason: 왜 이 구간이 숏폼에 맞는지 한 문장.",
  ].join("\n");
}

export function scriptsInstruction(project: EditAiInput["project"]): string {
  return [
    who(project),
    "",
    "위 인터뷰 자막 줄로 세 가지 원고를 쓰세요.",
    "- blog: 블로그 글. 마크다운 제목(#) 한 줄과 본문 4~6문단.",
    "- newsletter: 뉴스레터. 핵심 3~5가지를 짧은 문단이나 목록으로.",
    "- thread: 스레드. 게시물 4~6개, 게시물마다 '1/5'처럼 번호로 시작하고 빈 줄로 구분, 게시물마다 140자 이내.",
    "- 숫자·날짜·이름·상호·제품명은 자막 줄에 있는 것만 씁니다. 자막에 없는 숫자나 이름을 만들지 않습니다.",
    "- facts 에는 원고에 쓴 고유명사(사람·상호·제품·지역 이름)를 모두 적습니다.",
    "- 말투는 해요체. 과장(최고·유일·혁신)과 재촉하는 표현은 쓰지 않습니다.",
  ].join("\n");
}

/** 이 제공자로 AI 를 부를 수 있는지 — 아니면 규칙(데모)으로 만든다 */
export function editAiMode(p: LlmProvider = getLlmProvider()): "ai" | "demo" {
  return !p.isDemo && p.configured && typeof p.generateStructured === "function" ? "ai" : "demo";
}

/** 보낼 글이 제공자 한도를 넘는지 (작업을 넣기 전에 확인) */
export function assertEditFits(lines: readonly EditLine[], p: LlmProvider = getLlmProvider()): void {
  if (editAiMode(p) === "demo") return;
  const chars = context(lines, { keptOnly: false }).length;
  if (chars > p.maxInputChars) {
    throw new AppError(
      "CONTEXT_TOO_LARGE",
      `자막 줄이 길어 한 번에 보낼 수 있는 양을 넘었어요(약 ${chars.toLocaleString("ko-KR")}자, 한도 약 ${p.maxInputChars.toLocaleString("ko-KR")}자). 녹음을 나눠 불러와 주세요.`,
      { status: 400 },
    );
  }
}

/** 길이 한도 잘림 문구를 이 기능에 맞게 바꾼다 (정리 초안 문구가 나가지 않게) */
function editError(err: unknown): unknown {
  if (err instanceof AppError && err.code === "AI_TRUNCATED") {
    return new AppError("AI_TRUNCATED", "결과가 길이 한도에서 잘렸어요. 자막 줄이 많으면 녹음을 나눠 불러와 다시 해 주세요.", { detail: err.detail });
  }
  return err;
}

async function call<T>(p: LlmProvider, name: string, schema: z.ZodType<T>, ctxText: string, instruction: string, signal: AbortSignal): Promise<EditAiRun<T>> {
  try {
    const r = await p.generateStructured!({ name, system: EDIT_SYSTEM_PROMPT, context: ctxText, instruction, schema, signal });
    return { data: r.data, provider: p.label, model: r.model ?? p.model, isDemo: false };
  } catch (err) {
    throw editError(err);
  }
}

export const DEMO_PROVIDER_LABEL = "데모 규칙";

export async function runEditAi(kind: "cuts", input: EditAiInput): Promise<EditAiRun<CutsOutput>>;
export async function runEditAi(kind: "highlights", input: EditAiInput): Promise<EditAiRun<HighlightsOutput>>;
export async function runEditAi(kind: "scripts", input: EditAiInput): Promise<EditAiRun<ScriptsOutput>>;
export async function runEditAi(kind: EditAiKind, input: EditAiInput): Promise<EditAiRun<CutsOutput | HighlightsOutput | ScriptsOutput>> {
  const p = getLlmProvider();
  if (editAiMode(p) === "demo") {
    assertDemoFallbackAllowed("촬영본 편집 AI는 AI 연결 후 쓸 수 있어요. 설정 화면에서 AI 연결 상태를 확인해 주세요.");
    const demo = { provider: DEMO_PROVIDER_LABEL, model: null, isDemo: true };
    if (kind === "cuts") return { ...demo, data: { picks: demoCutPicks(input.lines) } };
    if (kind === "highlights") return { ...demo, data: { highlights: demoHighlightPicks(input.lines, input.durationMs) } };
    return { ...demo, data: { ...demoScripts(input.lines, input.project.title), facts: [] } };
  }
  if (kind === "cuts") return call(p, "footage_cuts", CutsOutputSchema, context(input.lines, { keptOnly: false }), cutsInstruction(input.project), input.signal);
  if (kind === "highlights") return call(p, "footage_highlights", HighlightsOutputSchema, context(input.lines, { keptOnly: true }), highlightsInstruction(input.project), input.signal);
  return call(p, "footage_scripts", ScriptsOutputSchema, context(input.lines, { keptOnly: true }), scriptsInstruction(input.project), input.signal);
}
