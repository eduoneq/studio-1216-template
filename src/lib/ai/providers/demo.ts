import "server-only";
import { formatDuration } from "@/lib/format";
import type { CtxSegment, TranscriptContext } from "../context";
import type { ModelDraftOutput } from "../drafts";
import { getPreset } from "../presets";
import type { RawAnswerBlock } from "../qa";
import type { DraftsRequest, DraftsResult, LlmProvider, QaRequest, QaResult } from "../llm";

/**
 * 데모 제공자 — 외부 호출 없이 전사문에서 규칙으로 결과를 만든다(결정적: 같은 입력 → 같은 결과).
 * 구현 원칙에 따라 결과는 isDemo=true 로 저장되어 화면에 '데모'로 표시되며, 본문도 AI 분석인 척하지 않는다.
 *  - 초안: 긴 발언·숫자가 든 발언을 그대로 발췌, 자주 나온 낱말을 주제어로, 질문은 정해진 틀로 만든다.
 *  - 근거 질의: 질문(버튼형이면 단서 낱말 포함)과 겹치는 낱말이 많은 문장을 찾아 그 문장을 출처로 단다.
 */

const PARTICLE_RE = /(으로부터|에서부터|이라도|이라고|에게서|에서|에게|께서|부터|까지|처럼|보다|으로|라고|이나|하고|로|은|는|이|가|을|를|에|의|와|과|도|만|요)$/;
const PREDICATE_RE = /(습니다|합니다|입니다|니다|어요|아요|해요|예요|이에요|었다|았다|했다|한다|하다|이다|된다|있다|없다|는데|지만|어서|아서|하는|하고|하며|하면|있는|없는|되는|된|한|할|던|다|죠|네요|군요|었어|았어|했어|어|아|게|지)$|었|았|겠/;
const STOPWORDS = new Set(
  "그리고 그래서 그런데 하지만 그러나 그러면 정말 진짜 저희 우리 제가 저는 저도 그게 이게 그거 이거 그런 이런 저런 그냥 너무 많이 조금 지금 오늘 먼저 말씀 무엇 어떻게 어떤 무슨 얼마나 대해 관련 정도 부분 경우 이제 다시 계속 가장 모든 이번 그때 당시 사실 아마 혹시 일단 결국 감사 감사합니다 네 예 아니 그렇죠 그렇게 이렇게 어떻게요 거죠 것은 것이 것을 거예요 겁니다 있어서 위해서 통해서 같습니다 같아요 생각 생각합니다 인터뷰 인터뷰이 인터뷰어 함께 알려 모두 찾아 정리 골라 말한 말했 무엇인지 어떤지 각각 언급된 언급되었다면".split(" "),
);
const INTERVIEWER_RE = /인터뷰어|진행자|사회자|기자|PD|피디|질문자|interviewer|host/i;
const NUMBER_RE = /\d[\d,.]*\s*(?:퍼센트|%|곳|명|개|원|만\s?원|억|조|년|개월|배|건|위|시간|분|초|살|세)?/;
const HEDGE_RE = /아마|정도|것 같|쯤|대략|거의|글쎄|어쩌면/;

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** 받침 유무로 조사 고르기 (한글로 끝나지 않으면 "은(는)" 형태) */
export function particle(word: string, withBatchim: string, without: string): string {
  const code = word.trim().slice(-1).charCodeAt(0);
  if (!(code >= 0xac00 && code <= 0xd7a3)) return `${withBatchim}(${without})`;
  return (code - 0xac00) % 28 !== 0 ? withBatchim : without;
}

function josa(word: string, withBatchim: string, without: string): string {
  return `${word}${particle(word, withBatchim, without)}`;
}

/** 낱말 단서: 서술어(…요/…까/…다)·숫자·불용어를 빼고 조사·복수 접미사(들)를 떼어 낸다 */
export function demoTokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[^0-9A-Za-z가-힣%]+/)) {
    if (!raw || /(요|까|다|죠|니까|세요)$/.test(raw)) continue;
    const t = raw.replace(PARTICLE_RE, "").replace(/(?<=..)들$/, "");
    if (t.length < 2 || STOPWORDS.has(t) || /\d/.test(t)) continue;
    out.push(t);
  }
  return out;
}

function isQuestionLike(s: CtxSegment): boolean {
  return /[?？]\s*$/.test(s.text) || (s.speaker !== null && INTERVIEWER_RE.test(s.speaker));
}

/** 발언량이 가장 많은 화자(인터뷰어로 보이는 화자 제외) */
function mainSpeaker(segs: CtxSegment[]): string | null {
  const total = new Map<string, number>();
  for (const s of segs) if (s.speaker && !INTERVIEWER_RE.test(s.speaker)) total.set(s.speaker, (total.get(s.speaker) ?? 0) + s.text.length);
  let best: string | null = null;
  let max = 0;
  for (const [k, v] of total) if (v > max) [best, max] = [k, v];
  return best;
}

const byPosition = (a: CtxSegment, b: CtxSegment) => a.docIndex - b.docIndex || a.segIndex - b.segIndex;

function answerPool(all: CtxSegment[]): CtxSegment[] {
  const main = mainSpeaker(all);
  const pool = all.filter((s) => !isQuestionLike(s) && (main === null || s.speaker === main || s.speaker === null));
  return pool.length ? pool : all;
}

export function demoTopics(segs: CtxSegment[], limit = 5): string[] {
  const counts = new Map<string, { n: number; first: number }>();
  segs.forEach((s, i) => {
    for (const t of demoTokens(s.text)) {
      if (PREDICATE_RE.test(t) || t.length > 12) continue;
      const c = counts.get(t);
      if (c) c.n += 1;
      else counts.set(t, { n: 1, first: i });
    }
  });
  return [...counts.entries()]
    .sort((a, b) => b[1].n - a[1].n || b[0].length - a[0].length || a[1].first - b[1].first)
    .slice(0, limit)
    .map(([t]) => t);
}

function demoDrafts(req: DraftsRequest): ModelDraftOutput {
  const { ctx, project, sections } = req;
  const all = ctx.docs.flatMap((d) => d.segments);
  const pool = answerPool(all);
  const main = mainSpeaker(all);
  const longest = [...pool].sort((a, b) => b.text.length - a.text.length || byPosition(a, b)).slice(0, 4).sort(byPosition);
  const topics = demoTopics(pool);
  const speakers = [...new Set(all.map((s) => s.speaker).filter((s): s is string => Boolean(s)))];
  const totalMs = ctx.docs.reduce((sum, d) => sum + (d.durationMs ?? d.segments[d.segments.length - 1]?.endMs ?? 0), 0);
  const out: ModelDraftOutput = {};

  if (sections.includes("summary")) {
    out.summary = {
      headline: `데모 요약 — ${clip(project.title, 40)}`,
      overview: [
        "데모 결과예요. 실제 AI 정리가 아니라 전사문에서 문장을 골라 만든 정리예요.",
        `파일 ${ctx.docs.length}개, 문장 ${ctx.segmentCount}개${totalMs > 0 ? `, 약 ${formatDuration(totalMs)}` : ""} 분량이며 화자는 ${speakers.length ? speakers.join(", ") : "표기 없음"}입니다.`,
        `아래 핵심 내용은 ${main ? `${main}의 ` : ""}발언 가운데 가장 긴 문장 ${longest.length}개를 그대로 옮긴 것입니다.`,
      ].join(" "),
      keyPoints: longest.map((s) => ({ text: clip(s.text, 160), refs: [s.key] })),
      topics,
    };
  }

  const withNumber = pool.filter((s) => NUMBER_RE.test(s.text));
  if (sections.includes("keyQuotes")) {
    const picked: CtxSegment[] = [];
    for (const s of [...withNumber, ...[...pool].sort((a, b) => b.text.length - a.text.length || byPosition(a, b))]) {
      if (picked.includes(s)) continue;
      picked.push(s);
      if (picked.length >= 3) break;
    }
    out.keyQuotes = picked.sort(byPosition).map((s) => ({
      quote: s.text,
      speaker: s.speaker ?? "",
      context: NUMBER_RE.test(s.text) ? "데모: 숫자·구체적 표현이 들어 있어 골랐어요." : "데모: 길게 설명한 발언이라 골랐어요.",
      refs: [s.key],
    }));
  }

  if (sections.includes("questionnaire")) {
    const qs: NonNullable<ModelDraftOutput["questionnaire"]> = [];
    for (const s of longest.slice(0, 2)) {
      qs.push({
        question: `“${clip(s.text, 28)}” — 이 부분을 구체적인 사례와 함께 더 들려주실 수 있을까요?`,
        category: "deepen",
        rationale: "데모: 길게 답한 발언을 골라 더 깊이 묻는 질문을 만들었어요.",
        refs: [s.key],
      });
    }
    for (const s of withNumber.slice(0, 2)) {
      const phrase = NUMBER_RE.exec(s.text)?.[0]?.trim() || "수치";
      qs.push({
        question: `말씀하신 ‘${phrase}’${particle(phrase, "은", "는")} 언제 기준의 수치이고, 어떻게 집계하셨나요?`,
        category: "verify",
        rationale: "데모: 숫자가 들어간 발언이라 사실 확인 질문을 만들었어요.",
        refs: [s.key],
      });
    }
    const hedge = pool.find((s) => HEDGE_RE.test(s.text));
    if (hedge) {
      qs.push({
        question: `“${clip(hedge.text, 28)}” 부분을 조금 더 분명하게 설명해 주실 수 있을까요?`,
        category: "clarify",
        rationale: "데모: ‘정도·아마’ 같은 모호한 표현이 있는 발언이에요.",
        refs: [hedge.key],
      });
    }
    if (topics[0]) {
      qs.push({
        question: `${josa(topics[0], "과", "와")} 관련해 아직 이야기하지 않은 계획이나 고민이 있다면 들려주세요.`,
        category: "new",
        rationale: "데모: 자주 나온 낱말로 새 주제 질문을 만들었어요.",
        refs: [],
      });
    }
    out.questionnaire = qs.slice(0, 6);
  }
  return out;
}

/** 질문과 겹치는 낱말 수로 문장 점수를 매긴다. 인터뷰어 질문이 맞으면 바로 다음 답변 문장에 점수를 넘긴다 */
export function demoRetrieve(ctx: TranscriptContext, question: string, presetKey: string | null, limit = 3): CtxSegment[] {
  const preset = getPreset(presetKey);
  const stems = [...new Set([...demoTokens(question), ...(preset?.demoKeywords ?? [])])];
  if (!stems.length) return [];
  const score = new Map<CtxSegment, number>();
  for (const doc of ctx.docs) {
    doc.segments.forEach((s, i) => {
      let n = 0;
      for (const st of stems) if (s.text.includes(st)) n += 1;
      if (preset?.key === "numbers" && NUMBER_RE.test(s.text)) n += 2;
      if (n === 0) return;
      if (isQuestionLike(s)) {
        const next = doc.segments[i + 1];
        if (next && !isQuestionLike(next)) score.set(next, (score.get(next) ?? 0) + n);
        return;
      }
      score.set(s, (score.get(s) ?? 0) + n);
    });
  }
  return [...score.entries()]
    .sort((a, b) => b[1] - a[1] || byPosition(a[0], b[0]))
    .slice(0, limit)
    .map(([s]) => s)
    .sort(byPosition);
}

function demoAnswer(req: QaRequest): RawAnswerBlock[] {
  const hits = demoRetrieve(req.ctx, req.question, req.presetKey);
  if (!hits.length) {
    return [{ text: "데모: 질문과 겹치는 낱말이 있는 문장을 찾지 못했어요. AI를 연결하면 문맥으로 근거를 찾아요.", citations: [] }];
  }
  return [
    { text: `데모: 실제 AI 답이 아니라, 질문과 겹치는 낱말이 있는 문장 ${hits.length}개를 그대로 보여 줘요.`, citations: [] },
    ...hits.map((s) => ({
      text: `\n- ${s.speaker ? `${s.speaker}: ` : ""}“${clip(s.text, 140)}”`,
      citations: [{ docIndex: s.docIndex, start: s.segIndex, end: s.segIndex + 1 }],
    })),
  ];
}

export function demoProvider(): LlmProvider {
  return {
    id: "demo",
    label: "데모",
    model: null,
    isDemo: true,
    configured: true,
    notConfiguredReason: null,
    maxInputChars: Number.MAX_SAFE_INTEGER,
    async generateDrafts(req: DraftsRequest): Promise<DraftsResult> {
      return { output: demoDrafts(req), model: null, usage: null };
    },
    async answerQuestion(req: QaRequest): Promise<QaResult> {
      return { blocks: demoAnswer(req), model: null, usage: null };
    },
  };
}
