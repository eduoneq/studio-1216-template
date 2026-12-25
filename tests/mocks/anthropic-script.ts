/**
 * 목 Claude — ④ 원고(촬영 대본·인터뷰 기사 초안) 구조화 출력.
 *
 * 만들기(스키마 속성에 shootingScript·article, changeSummary 없음):
 *   프롬프트의 <questionnaire> "- [단계] 질문", <pre_interview_answers> "답: …", <transcripts> "[M1-S2 | 00:04 | 화자] 문장"으로
 *   단계별 질문·예상 흐름과 기사를 만든다. 제목 인용과 본문 인용은 실제 답변·전사 문장 그대로이고,
 *   지어낸 인용 “목에서 지어낸 인용 문장입니다” 하나를 일부러 넣어 '확인 필요' 경로를 시험한다.
 * 피드백 반영(스키마 속성에 changeSummary):
 *   <current_shooting_script>·<current_article> 을 읽어 [도입] 첫 질문을 '목 피드백' 질문으로 바꾸고,
 *   <human_edits_*> 의 '- 고침:' 줄마다 끝에 " (목 수정)"을 붙여(AI 가 사람이 고친 줄을 건드린 상황) 되돌리기를 시험한다.
 */

export const MOCK_INVENTED_QUOTE = "목에서 지어낸 인용 문장입니다";
export const MOCK_FEEDBACK_QUESTION = "Q. 목 피드백: 요즘 하루는 어떻게 시작하세요?";
export const MOCK_FEEDBACK_SUMMARY = "목 피드백: 도입 질문을 가볍게 바꿈";
export const MOCK_EDIT_SUFFIX = " (목 수정)";

const STAGES = ["도입", "성장", "위기", "현재", "조언"] as const;

function block(text: string, tag: string): string | null {
  const m = text.match(new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`));
  return m ? m[1]! : null;
}

function firstSentence(s: string): string {
  const t = s.trim();
  const m = t.match(/^(.{6,}?[.!?。]|.{6,}?(?:요|다)[.!?]?)(?=\s|$)/);
  return (m ? m[1]! : t).trim();
}

interface Material {
  questions: Array<{ stage: string; question: string }>;
  answers: string[];
  lines: Array<{ speaker: string | null; text: string }>;
  guest: string | null;
}

function readMaterial(text: string): Material {
  const questions = (block(text, "questionnaire") ?? "")
    .split("\n")
    .map((l) => l.match(/^- \[([^\]]+)\] (.+)$/))
    .flatMap((m) => (m ? [{ stage: m[1]!, question: m[2]! }] : []));
  const answers = [...(block(text, "pre_interview_answers") ?? "").matchAll(/^답: (.+)$/gm)].map((m) => m[1]!);
  const lines = [...(block(text, "transcripts") ?? "").matchAll(/^\[M\d+-S\d+ \| [^|\]]+?(?: \| ([^\]]+?))?\] (.+)$/gm)].map((m) => ({ speaker: m[1] ?? null, text: m[2]! }));
  const guest = (block(text, "guest") ?? "").match(/이름: (.+)/)?.[1] ?? null;
  return { questions, answers, lines, guest };
}

function generate(text: string): Record<string, unknown> {
  const m = readMaterial(text);
  const spoken = m.lines.filter((l) => !l.speaker || !/인터뷰어|진행/.test(l.speaker)).map((l) => l.text);
  const pool = [...m.answers, ...spoken].filter((s) => s.trim().length >= 6);
  const quote = (i: number) => (pool.length ? firstSentence(pool[i % pool.length]!) : "");
  const qs = m.questions.length
    ? m.questions
    : (pool.length ? pool : ["처음 시작하게 된 계기를 들려주세요"]).slice(0, 5).map((_, i) => ({ stage: STAGES[i % STAGES.length]!, question: `목 질문 ${i + 1}: 그때 이야기를 조금 더 들려주세요` }));
  const stages = STAGES.map((stage, si) => {
    const own = qs.filter((q, i) => (STAGES as readonly string[]).includes(q.stage) ? q.stage === stage : i % STAGES.length === si);
    return {
      stage,
      questions: own.map((q, i) => ({
        question: q.question,
        expectedFlow: pool.length ? `${quote(si + i)} 라는 답에서 이야기를 이어 가요` : "",
        mustNotMiss: `목 체크 ${stage}: 시기와 숫자를 확인해요`,
      })),
    };
  }).filter((s) => s.questions.length);
  const title = quote(0);
  return {
    shootingScript: {
      opening: `오늘은 ${m.guest ?? "출연자"}님과 이야기를 나눠요. 목 오프닝 멘트예요.`,
      stages,
      closing: "오늘 이야기 고맙습니다. 목 클로징 멘트예요.",
    },
    article: {
      titleQuote: title,
      subtitle: "목 부제: 작은 가게가 단골을 만든 방법",
      sections: [
        { heading: "목 소제목 하나", paragraphs: [pool.length ? `그는 “${quote(1)}”라고 말했다.` : "목 문단이에요."] },
        { heading: "목 소제목 둘", paragraphs: [`그는 “${MOCK_INVENTED_QUOTE}”라고 덧붙였다.`] },
        { heading: "목 소제목 셋", paragraphs: [pool.length > 2 ? `“${quote(2)}”` : "목 마무리 문단이에요."] },
      ],
    },
  };
}

function revise(text: string): Record<string, unknown> {
  let shooting = block(text, "current_shooting_script") ?? "";
  let article = block(text, "current_article") ?? "";
  const humanLines = [
    ...[...(block(text, "human_edits_shooting_script") ?? "").matchAll(/^- 고침: (.+)$/gm)].map((x) => ({ where: "shooting" as const, line: x[1]! })),
    ...[...(block(text, "human_edits_article") ?? "").matchAll(/^- 고침: (.+)$/gm)].map((x) => ({ where: "article" as const, line: x[1]! })),
  ];
  // [도입] 첫 질문을 바꾼다
  const rows = shooting.split("\n");
  const intro = rows.findIndex((l) => l.trim() === "[도입]");
  if (intro >= 0) {
    const q = rows.findIndex((l, i) => i > intro && l.startsWith("Q. "));
    if (q >= 0 && !humanLines.some((h) => h.where === "shooting" && h.line.trim() === rows[q]!.trim())) rows[q] = MOCK_FEEDBACK_QUESTION;
  }
  shooting = rows.join("\n");
  // 사람이 고친 줄을 AI 가 살짝 바꾼다 → 서버가 되돌려야 한다
  for (const h of humanLines) {
    if (h.where === "shooting") shooting = shooting.split("\n").map((l) => (l.trim() === h.line.trim() ? `${l}${MOCK_EDIT_SUFFIX}` : l)).join("\n");
    else article = article.split("\n").map((l) => (l.trim() === h.line.trim() ? `${l}${MOCK_EDIT_SUFFIX}` : l)).join("\n");
  }
  return { shootingScript: shooting, article, changeSummary: MOCK_FEEDBACK_SUMMARY };
}

/** 원고 요청이면 JSON 문자열, 아니면 null */
export function mockScriptJson(properties: Record<string, unknown> | undefined, text: string): string | null {
  const keys = Object.keys(properties ?? {});
  if (!keys.includes("shootingScript") || !keys.includes("article")) return null;
  return JSON.stringify(keys.includes("changeSummary") ? revise(text) : generate(text));
}
