/**
 * 데모 AI 모드의 사전 리서치 — AI·웹 검색 없이 규칙으로 만든다(화면·문서에 '데모' 표시).
 *  - 리포트: 담당자가 직접 넣은 공개자료의 문장을 그대로 옮기고 그 자료 번호를 붙인다(새 사실을 지어내지 않는다).
 *    연도가 든 문장은 타임라인으로, 각 자료의 첫 문장은 요약으로, 나머지는 확인된 사실로.
 *    직접 넣은 자료가 없으면 리포트는 비워 둔다(A4: 입력값으로 질문 틀만).
 *  - 질문지: 단계(도입·성장·위기·현재·조언)별 질문 틀. 타임라인이 있으면 그 시기로 묻는 질문을 넣는다.
 */
import type { ResearchContent, ResearchFact, ResearchInput, ResearchQuestion, ResearchReport, ResearchSource, ResearchStage, ResearchTimelineItem } from "@/lib/types";
import { RESEARCH_STAGES, emptyReport, manualSources, newResearchItemId, questionsInStageOrder } from "./shared";

/** 질문 수별 단계 배분 (합 = 질문 수) */
const STAGE_PLAN: Record<number, Record<ResearchStage, number>> = {
  8: { intro: 2, growth: 1, crisis: 2, present: 2, advice: 1 },
  12: { intro: 2, growth: 3, crisis: 3, present: 2, advice: 2 },
  15: { intro: 3, growth: 3, crisis: 4, present: 3, advice: 2 },
};

const MAX_SUMMARY = 4;
const MAX_TIMELINE = 8;
const MAX_FACTS = 6;

function clip(s: string, max: number): string {
  const chars = Array.from(s.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

/** 본문 → 문장 (줄바꿈·마침표 기준, 너무 짧은 조각은 뺀다) */
export function splitSentences(body: string): string[] {
  return body
    .split(/\n+|(?<=[.!?。])\s+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => Array.from(s).length >= 8);
}

const YEAR_RE = /(~\s?)?((?:19|20)\d{2})\s?년?(?:\s?(\d{1,2})\s?월|\.(\d{1,2})\b|\s(봄|여름|가을|겨울))?/;

/** 문장 안의 시기 표기 → 타임라인 시기 ('2025년 4월' → '2025.4', '2025년 가을' → '2025 가을') */
export function periodOf(sentence: string): { period: string; year: number } | null {
  const m = YEAR_RE.exec(sentence);
  if (!m) return null;
  const year = Number(m[2]);
  const month = m[3] ?? m[4];
  const season = m[5];
  const period = `${m[1] ? "~" : ""}${year}${month ? `.${Number(month)}` : season ? ` ${season}` : ""}`;
  return { period, year };
}

function demoReport(input: ResearchInput, sources: readonly ResearchSource[]): ResearchReport {
  const manual = manualSources(sources);
  const report = emptyReport();
  if (!manual.length) return report;
  const used = new Set<string>();
  const fact = (text: string, n: number): ResearchFact => ({ id: newResearchItemId("rf"), text: clip(text, 160), sources: [n] });

  // 요약: 자료마다 첫 문장
  for (const s of manual.slice(0, MAX_SUMMARY)) {
    const first = splitSentences(s.body)[0];
    if (!first) continue;
    used.add(first);
    report.summary.push(fact(first, s.n));
  }
  // 타임라인: 연도가 든 문장 (연도 순, 같은 해는 나온 순서)
  const dated: Array<ResearchTimelineItem & { year: number; order: number }> = [];
  let order = 0;
  for (const s of manual) {
    for (const sentence of splitSentences(s.body)) {
      const p = periodOf(sentence);
      order += 1;
      if (!p) continue;
      dated.push({ id: newResearchItemId("rf"), period: p.period, event: clip(sentence, 100), sources: [s.n], year: p.year, order });
    }
  }
  dated.sort((a, b) => a.year - b.year || a.order - b.order);
  for (const t of dated.slice(0, MAX_TIMELINE)) {
    report.timeline.push({ id: t.id, period: t.period, event: t.event, sources: t.sources });
  }
  // 확인된 사실: 요약에 쓰지 않은 문장
  for (const s of manual) {
    for (const sentence of splitSentences(s.body)) {
      if (report.facts.length >= MAX_FACTS) break;
      if (used.has(sentence)) continue;
      used.add(sentence);
      report.facts.push(fact(sentence, s.n));
    }
  }
  // 인터뷰 포인트: 신청서 주제·하고 싶은 이야기·타임라인 첫 장면
  const topic = clip(input.topic, 40);
  if (topic) report.angles.push({ id: newResearchItemId("rf"), text: `'${topic}' 이야기에서 가장 기억에 남는 장면`, sources: [] });
  if (input.story) report.angles.push({ id: newResearchItemId("rf"), text: `하고 싶은 이야기: ${clip(input.story, 50)}`, sources: [] });
  const firstEvent = report.timeline[0];
  if (firstEvent) report.angles.push({ id: newResearchItemId("rf"), text: `${firstEvent.period}에 있었던 일의 앞뒤 이야기`, sources: firstEvent.sources });
  // 출연자에게 확인할 것: 촬영 전에 늘 묻는 공개 범위·노출 동의
  report.toConfirm.push(
    { id: newResearchItemId("rf"), text: "자료에 나온 숫자(매출·비용 등)를 영상에서 밝혀도 되는지", sources: [] },
    { id: newResearchItemId("rf"), text: "가게·회사 이름과 얼굴을 영상에 노출해도 되는지", sources: [] },
    { id: newResearchItemId("rf"), text: "자료에 나온 다른 사람(가족·손님·동료) 이야기를 써도 되는지", sources: [] },
  );
  return report;
}

interface Template {
  question: string;
  basis?: string;
  basisKind?: ResearchQuestion["basisKind"];
  sources?: number[];
}

function templates(input: ResearchInput, report: ResearchReport): Record<ResearchStage, Template[]> {
  const topic = clip(input.topic.split("\n")[0] ?? "", 24);
  const story = clip(input.story, 24);
  const curious = clip(input.curious, 30);
  const moment = report.timeline.find((t) => t.period && !t.period.startsWith("~")) ?? report.timeline[0];
  const growth: Template[] = [];
  if (moment) growth.push({ question: `${moment.period}, 그때를 떠올리면 가장 먼저 생각나는 장면은 무엇인가요?`, basis: clip(moment.event, 24), basisKind: "source", sources: moment.sources });
  growth.push(
    { question: "처음 문을 열던 날, 가장 기억에 남는 장면은 무엇인가요?" },
    { question: "처음으로 '이 길이 맞다'고 느낀 순간은 언제였나요?" },
    { question: "손님이나 동료에게 들은 말 가운데 지금도 기억나는 한마디는 무엇인가요?" },
  );
  const present: Template[] = [{ question: "요즘 하루를 시작할 때, 가장 먼저 떠오르는 얼굴은 누구인가요?" }];
  if (story) present.push({ question: "신청서에 적어 주신 이야기 가운데, 오늘 꼭 들려주고 싶은 장면은 무엇인가요?", basis: story, basisKind: "application" });
  if (curious) present.push({ question: `'${curious}' 이야기를 꺼낸다면, 어떤 장면부터 들려주고 싶으세요?`, basis: "더 알고 싶은 점", basisKind: "none" });
  present.push(
    { question: "지금도 쉽지 않은 순간이 있다면, 그때 스스로에게 어떤 말을 해 주세요?" },
    { question: "요즘 가장 공을 들이는 순간은 하루 중 언제인가요?" },
  );
  return {
    intro: [
      { question: "처음 이 일을 떠올린 날, 어디에서 무엇을 하고 계셨나요?", basis: topic || "주제", basisKind: "application" },
      { question: "지금의 일을 시작하기 전, 가장 오래 머물던 자리는 어디였나요?" },
      { question: "이 일을 처음 마음먹은 그날은 어떤 하루였나요?" },
    ],
    growth,
    crisis: [
      { question: "가장 힘들었을 때, 나를 다시 일으켜 세운 건 무엇이었나요?" },
      { question: "모든 걸 바꾸기로 한 날, 가장 두려웠던 건 무엇이었나요?" },
      { question: "그만둘까 고민하던 밤, 마음을 붙잡아 준 건 무엇이었나요?" },
      { question: "계획대로 되지 않았던 날, 가장 먼저 한 일은 무엇이었나요?" },
    ],
    present,
    advice: [
      { question: "처음 시작하던 나에게 한마디 해 줄 수 있다면요?", basis: topic || "주제", basisKind: "application" },
      { question: "같은 길을 고민하는 분께 꼭 해 주고 싶은 말은 무엇인가요?" },
    ],
  };
}

/** 데모 질문 틀 (모두 채택, origin ai) */
export function buildDemoQuestions(input: ResearchInput, report: ResearchReport): ResearchQuestion[] {
  const plan = STAGE_PLAN[input.questionCount] ?? STAGE_PLAN[8]!;
  const bank = templates(input, report);
  const questions: ResearchQuestion[] = [];
  for (const stage of RESEARCH_STAGES) {
    for (const t of bank[stage].slice(0, plan[stage])) {
      const basisKind = t.basisKind ?? "none";
      questions.push({
        id: newResearchItemId("rq"),
        stage,
        question: t.question,
        basis: t.basis ?? "",
        basisKind,
        sources: basisKind === "source" ? (t.sources ?? []) : [],
        adopted: true,
        origin: "ai",
      });
    }
  }
  return questionsInStageOrder(questions);
}

/** 데모 리서치 — 리포트(직접 넣은 자료 문장) + 질문 틀 */
export function buildDemoResearch(input: ResearchInput, sources: readonly ResearchSource[] = []): ResearchContent {
  const report = demoReport(input, sources);
  return { report, questions: buildDemoQuestions(input, report) };
}
