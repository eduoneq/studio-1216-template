/**
 * 정리 호출 — 구조화 출력 스키마와 결과 정리 (순수 모듈).
 *  - 출처 번호는 공개자료 범위(1..N) 밖이면 버린다(번호는 실제 출처에만).
 *  - 출처가 하나도 남지 않은 문장(요약·타임라인·확인된 사실)은 '확인 필요'로 옮긴다.
 *  - 질문은 요청한 수까지만 쓰고(모델이 쓴 순서 기준), 단계 순서(도입→조언)로 늘어놓는다. 모두 채택 상태로 시작한다.
 */
import { z } from "zod";
import type { ResearchContent, ResearchFact, ResearchQuestion, ResearchReport, ResearchStage, ResearchUncertainItem } from "@/lib/types";
import { RESEARCH_STAGES, cleanSourceNums, emptyReport, newResearchItemId, questionsInStageOrder } from "./shared";

const Nums = z.array(z.number().int()).describe("근거 출처 번호 목록 (예: [1, 4]). <sources> 의 번호만");

const ModelReport = z.object({
  summary: z.array(z.object({ text: z.string().describe("요약 문단의 한 문장"), sources: Nums })).describe("요약 문단 — 3~5문장, 문장마다 그 문장의 출처 번호"),
  timeline: z
    .array(z.object({ period: z.string().describe("시기 (예: 2023, 2025.4, 2025 가을, ~2022)"), event: z.string().describe("그때 있었던 일 한 줄"), sources: Nums }))
    .describe("타임라인 — 시간 순서"),
  facts: z.array(z.object({ text: z.string(), sources: Nums })).describe("확인된 사실 3~8개"),
  angles: z.array(z.object({ text: z.string(), sources: Nums })).describe("인터뷰 포인트 3~5개 — 이번 인터뷰에서 파고들 이야기"),
  toConfirm: z.array(z.object({ text: z.string(), sources: Nums })).describe("출연자에게 확인할 것 2~5개 — 공개 범위·노출 동의처럼 촬영 전에 물어볼 것"),
  uncertain: z.array(z.object({ text: z.string(), reason: z.string().describe("확인이 필요한 이유") })).describe("확인 필요 — 출처가 없거나 출처끼리 다르거나 동명이인일 수 있는 내용"),
});

const STAGE_DESC = "intro 도입 · growth 성장 · crisis 위기 · present 현재 · advice 조언";

const ModelQuestion = z.object({
  stage: z.enum(RESEARCH_STAGES as [ResearchStage, ...ResearchStage[]]).describe(STAGE_DESC),
  question: z.string().describe("장면을 떠올리게 하는 열린 질문 한 문장 (해요체)"),
  basis: z.string().describe("근거 한 줄 (12~30자, 출처 번호는 쓰지 않음)"),
  basisFrom: z.enum(["source", "application"]).describe("source: 공개자료에서 온 근거 · application: 신청서(출연자 정보)에서 온 근거"),
  sources: Nums,
});

export const ModelResearchSchema = z.object({
  report: ModelReport,
  questions: z.array(ModelQuestion).describe("질문지 초안 (요청한 질문 수만큼)"),
});

export const ModelQuestionsSchema = z.object({
  questions: z.array(ModelQuestion).describe("질문지 초안 (요청한 질문 수만큼)"),
});

export type ModelResearchOutput = z.infer<typeof ModelResearchSchema>;
export type ModelQuestionsOutput = z.infer<typeof ModelQuestionsSchema>;
type ModelQuestionItem = z.infer<typeof ModelQuestion>;

export interface OrganizeStats {
  droppedSourceNumbers: number;
  movedToUncertain: number;
  questionsDropped: number;
}

function line(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

function counter(sourceCount: number, stats: OrganizeStats) {
  return (raw: readonly number[] | undefined) => {
    const kept = cleanSourceNums(raw, sourceCount);
    stats.droppedSourceNumbers += new Set(raw ?? []).size - kept.length;
    return kept;
  };
}

/** 모델 리포트 → 저장할 리포트. sourceCount: 공개자료 개수(번호 1..sourceCount 만 유효) */
export function mapModelReport(r: ModelResearchOutput["report"], sourceCount: number, stats: OrganizeStats): ResearchReport {
  const nums = counter(sourceCount, stats);
  const report = emptyReport();
  const moved: ResearchUncertainItem[] = [];
  const moveUncertain = (text: string) => {
    if (!text) return;
    stats.movedToUncertain += 1;
    moved.push({ id: newResearchItemId("rf"), text, reason: "출처를 찾지 못했어요" });
  };
  const sourced = (items: Array<{ text: string; sources: number[] }> | undefined, into: ResearchFact[]) => {
    for (const f of items ?? []) {
      const text = line(f.text);
      if (!text) continue;
      const sources = nums(f.sources);
      if (sources.length) into.push({ id: newResearchItemId("rf"), text, sources });
      else moveUncertain(text);
    }
  };
  sourced(r.summary, report.summary);
  for (const t of r.timeline ?? []) {
    const event = line(t.event);
    if (!event) continue;
    const period = line(t.period);
    const sources = nums(t.sources);
    if (sources.length) report.timeline.push({ id: newResearchItemId("rf"), period, event, sources });
    else moveUncertain(period ? `${period} ${event}` : event);
  }
  sourced(r.facts, report.facts);
  // 인터뷰 포인트·출연자에게 확인할 것은 제안이라 출처가 없어도 남긴다(범위 밖 번호만 버린다)
  for (const f of r.angles ?? []) {
    const text = line(f.text);
    if (text) report.angles.push({ id: newResearchItemId("rf"), text, sources: nums(f.sources) });
  }
  for (const f of r.toConfirm ?? []) {
    const text = line(f.text);
    if (text) report.toConfirm.push({ id: newResearchItemId("rf"), text, sources: nums(f.sources) });
  }
  for (const u of r.uncertain ?? []) {
    const text = line(u.text);
    if (text) report.uncertain.push({ id: newResearchItemId("rf"), text, reason: line(u.reason) || "확인이 필요해요" });
  }
  report.uncertain.push(...moved);
  return report;
}

/** 모델 질문 → 저장할 질문 (모두 채택, origin ai). 요청한 수까지, 단계 순서로 */
export function mapModelQuestions(items: ModelQuestionItem[] | undefined, sourceCount: number, questionCount: number, stats: OrganizeStats): ResearchQuestion[] {
  const nums = counter(sourceCount, stats);
  const questions: ResearchQuestion[] = [];
  for (const q of items ?? []) {
    const text = line(q.question);
    if (!text) continue;
    const stage: ResearchStage = (RESEARCH_STAGES as string[]).includes(q.stage) ? q.stage : "present";
    const basis = line(q.basis).replace(/\s*\[\d+\]/g, "").trim();
    let sources: number[] = [];
    let basisKind: ResearchQuestion["basisKind"] = "none";
    if (q.basisFrom === "application") {
      basisKind = "application";
      nums(q.sources); // 신청서 근거에는 번호를 붙이지 않는다(셈만 한다)
    } else {
      sources = nums(q.sources);
      basisKind = sources.length ? "source" : "none";
    }
    questions.push({ id: newResearchItemId("rq"), stage, question: text, basis, basisKind, sources, adopted: true, origin: "ai" });
  }
  stats.questionsDropped += Math.max(0, questions.length - questionCount);
  return questionsInStageOrder(questions.slice(0, questionCount));
}

/** 리포트 + 질문지 */
export function mapModelResearch(out: ModelResearchOutput, sourceCount: number, questionCount: number): { content: ResearchContent; stats: OrganizeStats } {
  const stats: OrganizeStats = { droppedSourceNumbers: 0, movedToUncertain: 0, questionsDropped: 0 };
  const report = mapModelReport(out.report, sourceCount, stats);
  const questions = mapModelQuestions(out.questions, sourceCount, questionCount, stats);
  return { content: { report, questions }, stats };
}

/**
 * 새 질문 초안과 지금 질문지를 합친다 — 직접 추가한 질문(origin manual)은 남기고 AI 질문만 바꾼다.
 * 직접 추가한 질문의 근거 번호는 새 공개자료 번호표(remap)로 맞춘다.
 */
export function mergeQuestions(current: readonly ResearchQuestion[], fresh: readonly ResearchQuestion[], keepManual: (q: ResearchQuestion) => ResearchQuestion = (q) => q): ResearchQuestion[] {
  const manual = current.filter((q) => q.origin === "manual" && q.question.trim()).map(keepManual);
  return questionsInStageOrder([...fresh, ...manual]);
}
