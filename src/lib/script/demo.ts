import "server-only";
import type { ScriptStage } from "@/lib/types";
import type { ScriptAnswer, ScriptInputs, ScriptQuestion } from "./bridges";
import { lineSimilarity, normLine } from "./edits";
import { renderArticle, renderShootingScript, type ArticleParts, type ShootingScriptParts } from "./format";
import { SCRIPT_STAGES, shootingScriptTitle } from "./shared";

/**
 * 데모(규칙 기반 뼈대) — AI 키가 없을 때. 외부 호출 없이 질문지로 촬영 대본 틀만 만든다.
 * 꾸며 낸 문장을 넣지 않는다:
 *  - 진행 멘트·놓치지 말 것은 빈 자리 안내로 둔다.
 *  - 예상 흐름에는 같은 질문의 실제 답(앞부분)만 옮긴다.
 *  - 기사 초안의 인용은 실제 답변 문장을 글자 그대로만 쓴다(없으면 인용 없이 빈 자리 안내).
 */

const PLACEHOLDER = {
  opening: "(진행 멘트 — 데모 뼈대라 비워 뒀어요. 출연자 소개와 오늘 나눌 이야기를 적어 주세요.)",
  closing: "(진행 멘트 — 데모 뼈대라 비워 뒀어요. 마무리 인사를 적어 주세요.)",
  mustNotMiss: "(담당자가 채워 주세요)",
  noAnswer: "사전 인터뷰 답이 아직 없어요.",
} as const;

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** 첫 문장 (마침표·물음표·느낌표 뒤에서 자른다) */
export function firstSentence(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  const m = /^(.+?[.!?])(?:\s|$)/.exec(t);
  return (m?.[1] ?? t).trim();
}

/** 단계 꼬리표가 없는 질문은 순서대로 다섯 단계에 고르게 나눈다 */
export function assignStages(questions: ScriptQuestion[]): Array<{ stage: ScriptStage; question: string }> {
  const n = questions.length;
  return questions.map((q, i) => ({ stage: q.stage ?? SCRIPT_STAGES[Math.min(SCRIPT_STAGES.length - 1, Math.floor((i * SCRIPT_STAGES.length) / Math.max(1, n)))]!, question: q.question }));
}

/** 같은 질문의 답 (문구가 같거나 아주 비슷하면) */
function answerFor(question: string, answers: ScriptAnswer[]): ScriptAnswer | null {
  const q = normLine(question);
  let best: ScriptAnswer | null = null;
  let bestScore = 0;
  for (const a of answers) {
    const score = normLine(a.question) === q ? 1 : lineSimilarity(a.question, question);
    if (score > bestScore) {
      bestScore = score;
      best = a;
    }
  }
  return bestScore >= 0.6 ? best : null;
}

export interface DemoScript {
  shootingScript: string;
  article: string;
}

export function buildDemoScript(inputs: ScriptInputs): DemoScript {
  // 질문지가 없으면 받은 답변의 질문으로 틀을 잡는다
  const baseQuestions: ScriptQuestion[] = inputs.questionnaire.length ? inputs.questionnaire : inputs.answers.map((a) => ({ stage: null, question: a.question }));
  const staged = assignStages(baseQuestions);

  const shooting: ShootingScriptParts = {
    title: shootingScriptTitle(inputs.channel, inputs.guest.name),
    opening: PLACEHOLDER.opening,
    stages: SCRIPT_STAGES.map((stage) => ({
      stage,
      questions: staged
        .filter((q) => q.stage === stage)
        .map((q) => {
          const a = answerFor(q.question, inputs.answers);
          return { question: q.question, expectedFlow: a ? `(답 앞부분) ${clip(a.answer, 90)}` : PLACEHOLDER.noAnswer, mustNotMiss: PLACEHOLDER.mustNotMiss };
        }),
    })),
    closing: PLACEHOLDER.closing,
  };

  // 기사 초안: 실제 답변의 첫 문장만 직접 인용으로
  const quoted = staged
    .map((q) => ({ ...q, answer: answerFor(q.question, inputs.answers) }))
    .filter((q): q is typeof q & { answer: ScriptAnswer } => Boolean(q.answer));
  const titleSource = quoted[0]?.answer ?? inputs.answers[0] ?? null;
  const titleQuote = titleSource ? firstSentence(titleSource.answer) : "";
  const sectionsByStage = SCRIPT_STAGES.map((stage) => ({ stage, items: quoted.filter((q) => q.stage === stage) })).filter((s) => s.items.length);
  const article: ArticleParts = {
    titleQuote: titleQuote && titleQuote.length <= 80 ? titleQuote : "",
    subtitle: "데모 뼈대예요. 실제 AI 원고가 아니에요. 부제와 본문은 담당자가 채워 주세요.",
    sections: sectionsByStage.length
      ? sectionsByStage.slice(0, 4).map((s) => ({
          heading: s.stage,
          paragraphs: s.items.slice(0, 2).flatMap((q) => [`질문: ${q.question}`, `“${firstSentence(q.answer.answer)}”`]),
        }))
      : [{ heading: "본문", paragraphs: ["(사전 인터뷰 답이 들어오면 여기에 출연자의 말을 그대로 옮겨요. 데모에서는 인용을 지어내지 않아요.)"] }],
  };
  let articleText = renderArticle(article);
  // 제목으로 쓸 실제 인용이 없으면 따옴표 없는 빈 자리
  if (!article.titleQuote) articleText = articleText.replace(/^제목/, "(제목 — 출연자의 말 한 줄을 그대로 옮겨 적어 주세요)");
  return { shootingScript: renderShootingScript(shooting), article: articleText };
}
