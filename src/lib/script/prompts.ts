import "server-only";
import { z } from "zod";
import { buildTranscriptContext, renderTranscriptsForPrompt } from "@/lib/ai/context";
import type { HumanEdits } from "./edits";
import type { ScriptInputs } from "./bridges";
import { SCRIPT_STAGES, redactContacts } from "./shared";

/**
 * 원고 만들기·피드백 반영 프롬프트와 구조화 출력 스키마.
 * 자료(출연자·질문지·답변·노트·전사문)는 캐시 대상인 앞쪽에, 이번 요청의 지시는 뒤쪽에 둔다.
 * 모든 자유 글은 redactContacts 로 연락처·이메일을 지운 뒤 보낸다.
 */

// ───────────────────────── 스키마 ─────────────────────────

const StageEnum = z.enum(SCRIPT_STAGES as unknown as [string, ...string[]]);

export const ScriptGenerateSchema = z.object({
  shootingScript: z.object({
    opening: z.string().describe("[오프닝] 진행자가 읽을 멘트 2~4문장, 해요체. 출연자 이름·주제를 자연스럽게 소개"),
    stages: z
      .array(
        z.object({
          stage: StageEnum.describe("단계 꼬리표: 도입 · 성장 · 위기 · 현재 · 조언"),
          questions: z.array(
            z.object({
              question: z.string().describe("본 촬영 질문 한 문장, 해요체. 장면을 떠올리게 하는 열린 질문"),
              expectedFlow: z.string().describe("사전 인터뷰 답·전사문에서 예상되는 답의 흐름 한두 문장. 자료가 없으면 빈 문자열"),
              mustNotMiss: z.string().describe("촬영에서 꼭 짚을 것 한 줄 (확인할 사실·장면·숫자)"),
            }),
          ),
        }),
      )
      .describe("단계별 질문. 질문지에 단계 꼬리표가 있으면 그대로 따르고, 없으면 흐름에 맞춰 나눔"),
    closing: z.string().describe("[클로징] 진행자가 읽을 마무리 멘트 2~3문장, 해요체"),
  }),
  article: z.object({
    titleQuote: z.string().describe("기사 제목으로 쓸 출연자의 직접 인용 — 답변·전사문 문장을 글자 그대로 (따옴표 없이)"),
    subtitle: z.string().describe("부제 한 줄"),
    sections: z
      .array(
        z.object({
          heading: z.string().describe("소제목"),
          paragraphs: z.array(z.string()).describe("문단 1~3개. 직접 인용은 큰따옴표 “…” 안에 답변·전사문 문장을 글자 그대로"),
        }),
      )
      .describe("소제목 3~4개"),
  }),
});

export type ScriptGenerateOutput = z.infer<typeof ScriptGenerateSchema>;

export const ScriptReviseSchema = z.object({
  shootingScript: z.string().describe("피드백을 반영한 촬영 대본 전체 (지금 글과 같은 모양)"),
  article: z.string().describe("피드백을 반영한 인터뷰 기사 초안 전체 (지금 글과 같은 모양)"),
  changeSummary: z.string().describe("무엇을 바꿨는지 한 줄 (40자 안팎, 해요체 아님 — 예: 도입 질문을 가볍게, 실패 이야기를 앞으로)"),
});

export type ScriptReviseOutput = z.infer<typeof ScriptReviseSchema>;

// ───────────────────────── 시스템 프롬프트 ─────────────────────────

/** 요청마다 바뀌는 값(시각 등)을 넣지 않는다(프롬프트 캐시 유지) */
export const SCRIPT_SYSTEM_PROMPT = `당신은 인터뷰 콘텐츠 편집팀의 보조 작가입니다. 사전 인터뷰 자료로 촬영 대본과 인터뷰 기사 초안을 씁니다. 담당자가 고쳐서 출연자에게 보낼 초안입니다.

지켜야 할 원칙
- 한국어로 씁니다. 질문과 진행 멘트는 해요체로, 한 문장씩 씁니다.
- 자료에 있는 내용만 씁니다. 자료에 없는 사실·숫자·이름·경력·평가를 더하지 않습니다. 애매하면 쓰지 않습니다.
- 직접 인용(큰따옴표 “…”)은 답변이나 전사문에 있는 문장을 글자 그대로 옮깁니다. 다듬거나 이어 붙이거나 지어내지 않습니다. 그대로 옮길 문장이 없으면 따옴표 없이 풀어 씁니다.
- 과장(최고·유일·혁신 같은 말), 불안을 부추기는 말, 명령하듯 재촉하는 말, 번역투를 쓰지 않습니다.
- 자료의 [이메일]·[연락처] 표시는 지운 개인정보입니다. 원고에 쓰지 않습니다.

촬영 대본
- 오프닝 진행 멘트 → 단계별 질문(도입 · 성장 · 위기 · 현재 · 조언) → 클로징 진행 멘트.
- 질문은 장면을 떠올리게 하는 열린 질문으로 씁니다. 예: "회사에 다니던 시절, 처음으로 ‘내 가게’를 떠올린 날은 어떤 날이었나요?"
- expectedFlow 에는 사전 인터뷰 답에서 예상되는 흐름을, mustNotMiss 에는 촬영에서 꼭 짚을 것을 씁니다.

인터뷰 기사 초안
- 인용 제목(출연자의 말 그대로) + 부제, 소제목 3~4개, 직접 인용 위주로 씁니다.`;

// ───────────────────────── 자료 블록 ─────────────────────────

function r(s: string | null | undefined): string {
  return redactContacts((s ?? "").trim());
}

/** AI 에 보내는 자료 (캐시 대상). 연락처·이메일은 넣지 않는다 */
export function buildMaterialText(inputs: ScriptInputs): string {
  const g = inputs.guest;
  const guest = [g.name ? `이름: ${r(g.name)}` : null, g.topic ? `인터뷰 주제: ${r(g.topic)}` : null, g.story ? `하고 싶은 이야기: ${r(g.story)}` : null].filter(Boolean).join("\n");
  const blocks: string[] = [];
  blocks.push(`<interview>\n인터뷰 이름: ${r(inputs.projectTitle)}${inputs.channel ? `\n채널: ${r(inputs.channel)}` : ""}\n</interview>`);
  blocks.push(`<guest>\n${guest || "(출연자 정보 없음)"}\n</guest>`);
  if (inputs.questionnaire.length) {
    blocks.push(`<questionnaire>\n${inputs.questionnaire.map((q) => `- [${q.stage ?? "단계 없음"}] ${r(q.question)}`).join("\n")}\n</questionnaire>`);
  }
  if (inputs.answers.length) {
    blocks.push(
      `<pre_interview_answers>\n${inputs.answers
        .map((a, i) => `질문 ${i + 1}${a.source === "video" ? " (화상 답변)" : ""}: ${r(a.question)}\n답: ${r(a.answer)}`)
        .join("\n\n")}\n</pre_interview_answers>`,
    );
  }
  if (inputs.notes) {
    const quotes = inputs.notes.keyQuotes.map((q) => `- “${r(q.quote)}”${q.use ? ` (${r(q.use)})` : ""}`).join("\n");
    blocks.push(`<pre_interview_notes>\n요약: ${r(inputs.notes.summary)}${quotes ? `\n핵심 발언:\n${quotes}` : ""}\n</pre_interview_notes>`);
  }
  if (inputs.draft) {
    const d = inputs.draft;
    const lines = [d.headline ? `한 줄 요약: ${r(d.headline)}` : null, d.overview ? `개요: ${r(d.overview)}` : null, ...d.keyQuotes.map((q) => `핵심 발언: “${r(q)}”`)].filter(Boolean);
    if (lines.length) blocks.push(`<transcript_summary>\n${lines.join("\n")}\n</transcript_summary>`);
  }
  if (inputs.transcripts.length) {
    const redacted = inputs.transcripts.map((l) => ({ ...l, segments: l.segments.map((s) => ({ ...s, text: r(s.text) })) }));
    blocks.push(`<transcripts>\n${renderTranscriptsForPrompt(buildTranscriptContext(redacted))}\n</transcripts>`);
  }
  return blocks.join("\n\n");
}

export function buildGenerateInstruction(inputs: ScriptInputs): string {
  const staged = inputs.questionnaire.some((q) => q.stage);
  return [
    "위 자료로 촬영 대본(shootingScript)과 인터뷰 기사 초안(article)을 쓰세요.",
    inputs.questionnaire.length
      ? staged
        ? "질문지의 질문을 단계 꼬리표대로 넣고, 흐름에 필요하면 다듬어 씁니다."
        : "질문지에는 단계 꼬리표가 없습니다. 질문을 흐름에 맞춰 도입 · 성장 · 위기 · 현재 · 조언으로 나눕니다."
      : "질문지가 없습니다. 답변·전사문에서 장면이 있는 이야기를 골라 단계별 질문을 씁니다.",
    inputs.answers.length || inputs.transcripts.length ? null : "답변·전사문이 없으므로 직접 인용을 쓰지 않습니다. titleQuote 는 빈 문자열로 둡니다.",
    "직접 인용은 자료의 답변·전사문 문장을 글자 그대로만 씁니다.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** 피드백 반영 지시 — 지금 글·사람이 고친 줄·피드백 (캐시 대상 아님) */
export function buildReviseInstruction(input: {
  shootingScript: string;
  article: string;
  feedback: string;
  shootingEdits: HumanEdits;
  articleEdits: HumanEdits;
}): string {
  const editList = (e: HumanEdits) =>
    [...e.added.map((x) => `- 고침: ${r(x.line)}`), ...e.removed.map((x) => `- 지움: ${r(x)}`)].join("\n") || "- (없음)";
  return [
    "아래는 담당자가 검토 중인 지금 원고입니다. 담당자의 피드백을 두 원고에 반영해 전체를 다시 쓰세요.",
    "",
    "중요: 담당자가 직접 고친 줄은 글자 하나 바꾸지 말고 그대로 두세요. 담당자가 지운 줄은 다시 넣지 마세요.",
    "피드백이 고친 줄과 부딪히면 고친 줄을 그대로 두고 다른 곳을 바꿉니다.",
    "글 모양(촬영 대본의 [단계]·Q.·- 예상 흐름·- 놓치지 말 것, 기사 초안의 제목·부제·■ 소제목)은 지금과 같게 유지합니다.",
    "",
    `<feedback>\n${r(input.feedback)}\n</feedback>`,
    "",
    `<human_edits_shooting_script>\n${editList(input.shootingEdits)}\n</human_edits_shooting_script>`,
    `<human_edits_article>\n${editList(input.articleEdits)}\n</human_edits_article>`,
    "",
    `<current_shooting_script>\n${r(input.shootingScript)}\n</current_shooting_script>`,
    "",
    `<current_article>\n${r(input.article)}\n</current_article>`,
  ].join("\n");
}
