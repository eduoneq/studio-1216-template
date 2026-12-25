import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { research, type ResearchRow } from "@/lib/db/schema";
import type { JobHandler } from "@/lib/jobs/types";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { getConfig } from "@/lib/server/config";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import type { ResearchContent, ResearchQuestion, ResearchSource, ResearchTarget } from "@/lib/types";
import { RESEARCH_TIME_LIMIT_MS, collectWithClaude, organizeWithClaude, questionsWithClaude, type ResearchUsage } from "./claude";
import { buildDemoQuestions, buildDemoResearch } from "./demo";
import { organizeWithOpenAi, questionsWithOpenAi } from "./openai";
import { mapModelQuestions, mapModelResearch, mergeQuestions, type ModelQuestionsOutput, type ModelResearchOutput, type OrganizeStats } from "./organize";
import { renderReportForPrompt } from "./prompts";
import { RESEARCH_MAX_ATTEMPTS, assertResearchReady, getResearchRowById, markResearchFailed, researchMode, usesWebSearch, type ResearchModeInfo } from "./repo";
import { MAX_SOURCES_TOTAL, emptyContent, emptyResearchInput, hasResearchContent, normalizeSources, remapContent } from "./shared";
import { collectSources, renderSourcesForPrompt } from "./sources";
import { sourceKey } from "./url";

/**
 * jobs.type = "research" 처리기 — 사전 리서치 (targetId = research.id, payload.target = report | questions)
 *  - report: 공개자료(직접 넣은 자료 1..M) + 웹에서 찾기(Claude 연결에서 켰을 때: 수집 → 웹 결과 M+1..)
 *            → 정리(구조화 출력) → 출처 번호 검증·'확인 필요' 이동. 질문지도 함께 새로 만들고, 직접 추가한 질문은 남긴다.
 *  - questions: 웹 없이 지금 리포트·공개자료·신청서로 질문지만 다시. 직접 추가한 질문은 남긴다.
 *  - 데모: AI 없이 자료 문장을 옮기고 질문 틀만. OpenAI 호환 연결: 웹 없이 직접 넣은 자료만.
 *  - 끝나면 그 부분 승인이 풀린다. 최종 실패 시 이전 내용은 그대로 두고 실패 사유를 남긴다(onFail).
 *
 * 서버리스(Vercel)에서는 하트비트가 20초 넘게 끊긴 처리 중 작업을 다른 인스턴스가 다시 가져간다.
 * 웹 검색 한 번이 길게 걸리므로 호출 중에도 HEARTBEAT_MS 마다 같은 단계로 진행을 남겨 중복 실행을 막는다.
 */

export const STAGE_SEARCH = "웹에서 찾는 중이에요";
export const STAGE_ORGANIZE = "자료를 정리하는 중이에요";
export const STAGE_QUESTIONS = "질문지를 만드는 중이에요";
export const STAGE_DEMO = "데모로 만드는 중이에요";
const HEARTBEAT_MS = 8_000;

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) {
    const err = new Error("작업을 취소했어요.");
    err.name = "AbortError";
    throw err;
  }
}

/** 출처가 하나도 없고 검색 오류만 있을 때 — 일시 오류는 다시 시도, 나머지는 사유와 함께 끝낸다 */
function searchFailure(codes: string[]): AppError {
  const detail = `web_search 오류: ${[...new Set(codes)].join(", ")}`;
  if (codes.some((c) => c === "too_many_requests" || c === "unavailable")) {
    return new AppError("RESEARCH_SEARCH_BUSY", "웹 검색이 잠시 붐벼요. 잠시 뒤 자동으로 다시 시도해요.", { retryable: true, retryAfterMs: 20_000, detail });
  }
  return new AppError("RESEARCH_SEARCH_FAILED", "웹 검색이 되지 않아 리포트를 마치지 못했어요. 입력한 내용을 확인한 뒤 다시 만들 수 있어요.", { detail });
}

function providerOf(info: ResearchModeInfo): string {
  return info.mode === "anthropic" ? "anthropic" : info.mode === "openai" ? "openai-compatible" : "demo";
}

/** 직접 넣은 자료만 앞 번호로 다시 매긴다 (지난 웹 결과는 새 결과로 바뀐다) */
function manualFirst(sources: readonly ResearchSource[]): { manual: ResearchSource[]; remap: Map<number, number> } {
  const { sources: manual, remap } = normalizeSources(sources.filter((s) => s.kind === "manual"));
  return { manual, remap };
}

/** 직접 추가한 질문의 근거 번호를 새 공개자료 번호로 (없어진 웹 결과 번호는 버린다) */
function keepManualQuestions(current: ResearchContent, remap: Map<number, number>): ResearchQuestion[] {
  const manualQs = current.questions.filter((q) => q.origin === "manual");
  return remapContent({ report: emptyContent().report, questions: manualQs }, remap).questions;
}

interface Written {
  content: ResearchContent;
  generated: ResearchContent;
  sources: ResearchSource[];
  model: string | null;
  searchCount: number;
  fetchCount: number;
  approvals: { reportApprovedAt?: null; questionsApprovedAt: null };
}

function writeResult(row: ResearchRow, info: ResearchModeInfo, target: ResearchTarget, w: Written): void {
  const latest = getResearchRowById(row.id);
  if (!latest) throw new AppError("NOT_FOUND", "사전 리서치 기록을 찾을 수 없어요. 인터뷰가 지워졌을 수 있어요.");
  const now = Date.now();
  getDb()
    .update(research)
    .set({
      status: "ready",
      content: w.content,
      generatedContent: w.generated,
      sources: w.sources,
      provider: providerOf(info),
      model: w.model,
      isDemo: info.mode === "demo",
      searchCount: w.searchCount,
      fetchCount: w.fetchCount,
      ...w.approvals,
      target,
      errorCode: null,
      errorMessage: null,
      version: latest.version + 1,
      generatedAt: now,
      updatedAt: now,
    })
    .where(eq(research.id, row.id))
    .run();
}

export const researchHandler: JobHandler = {
  type: "research",
  concurrency: 2,
  defaultMaxAttempts: RESEARCH_MAX_ATTEMPTS,
  // 웹 검색 리서치는 최대 240초 — 배수(240초 예산) 시작 40초 안에만 집어 함수 한도 300초 안에 끝낸다
  minBudgetMs: 200_000,

  async run(ctx) {
    const { job, signal } = ctx;
    const row = job.targetId ? getResearchRowById(job.targetId) : undefined;
    if (!row) throw new AppError("NOT_FOUND", "사전 리서치 기록을 찾을 수 없어요. 인터뷰가 지워졌을 수 있어요.");
    const project = requireProject(row.projectId);
    const input = { ...emptyResearchInput(), ...row.input };
    const payloadTarget = (job.payload as { target?: unknown } | null)?.target;
    const target: ResearchTarget = payloadTarget === "questions" ? "questions" : "report";
    const info = researchMode();
    const current = row.content ?? emptyContent();
    assertResearchReady(info, { target, input, sources: row.sources ?? [] });
    const stats: OrganizeStats = { droppedSourceNumbers: 0, movedToUncertain: 0, questionsDropped: 0 };

    // ── 데모: AI 없이 ──
    if (info.mode === "demo") {
      ctx.progress(0.3, STAGE_DEMO);
      if (target === "questions") {
        const fresh = buildDemoQuestions(input, current.report);
        writeResult(row, info, target, {
          content: { report: current.report, questions: mergeQuestions(current.questions, fresh) },
          generated: { report: row.generatedContent?.report ?? current.report, questions: fresh },
          sources: row.sources ?? [],
          model: null,
          searchCount: row.searchCount,
          fetchCount: row.fetchCount,
          approvals: { questionsApprovedAt: null },
        });
        logEvent({ projectId: project.id, type: "research.generated", level: "success", message: `질문지 초안을 만들었어요 · 데모 (${fresh.length}개)` });
        touchProject(project.id);
        return { demo: true, target, questions: fresh.length };
      }
      const { manual, remap } = manualFirst(row.sources ?? []);
      const made = buildDemoResearch(input, manual);
      writeResult(row, info, target, {
        content: { report: made.report, questions: mergeQuestions(keepManualQuestions(current, remap), made.questions) },
        generated: made,
        sources: manual,
        model: null,
        searchCount: 0,
        fetchCount: 0,
        approvals: { reportApprovedAt: null, questionsApprovedAt: null },
      });
      touchProject(project.id);
      logEvent({ projectId: project.id, type: "research.generated", level: "success", message: `리서치 리포트를 만들었어요 · 데모 (공개자료 ${manual.length}개 · 질문 ${made.questions.length}개)` });
      return { demo: true, target, sources: manual.length, questions: made.questions.length };
    }

    const limitMs = Math.min(getConfig().llm.timeoutMs, RESEARCH_TIME_LIMIT_MS);
    const deadline = Date.now() + limitMs;
    const web = target === "report" && usesWebSearch(info, input);
    let beat = { value: 0.1, stage: web ? STAGE_SEARCH : target === "questions" ? STAGE_QUESTIONS : STAGE_ORGANIZE };
    const setStage = (value: number, stage: string) => {
      beat = { value, stage };
      ctx.progress(value, stage);
    };
    const timer = setInterval(() => ctx.progress(beat.value, beat.stage), HEARTBEAT_MS);
    timer.unref?.();
    try {
      // ── 질문지만 다시 ──
      if (target === "questions") {
        setStage(0.2, STAGE_QUESTIONS);
        const sources = row.sources ?? [];
        const args = { input, projectTitle: project.title, reportText: renderReportForPrompt(current.report), sourcesText: renderSourcesForPrompt(sources), signal };
        let out: { output: ModelQuestionsOutput; model: string };
        if (info.mode === "anthropic") out = await questionsWithClaude({ ...args, deadline, limitMs });
        else out = await questionsWithOpenAi(args);
        abortIfNeeded(signal);
        const fresh = mapModelQuestions(out.output.questions, sources.length, input.questionCount, stats);
        writeResult(row, info, target, {
          content: { report: current.report, questions: mergeQuestions(current.questions, fresh) },
          generated: { report: row.generatedContent?.report ?? current.report, questions: fresh },
          sources,
          model: out.model,
          searchCount: row.searchCount,
          fetchCount: row.fetchCount,
          approvals: { questionsApprovedAt: null },
        });
        touchProject(project.id);
        logEvent({ projectId: project.id, type: "research.generated", level: "success", message: `질문지 초안을 만들었어요 (${fresh.length}개)`, data: { stats } });
        return { target, model: out.model, questions: fresh.length, stats };
      }

      // ── 리포트 + 질문지 ──
      const { manual, remap } = manualFirst(row.sources ?? []);
      let sources: ResearchSource[] = manual;
      let notes = "";
      let searchCount = 0;
      let fetchCount = 0;
      let collectInfo: Record<string, unknown> = {};
      // Claude 토큰 사용량(웹 검색 + 정리) — 활동 기록에 남겨 사용료를 확인할 수 있게 한다
      const tokens = { input: 0, output: 0 };
      if (web) {
        setStage(0.1, STAGE_SEARCH);
        const collected = await collectWithClaude({ input, projectTitle: project.title, manual, signal, deadline, limitMs });
        abortIfNeeded(signal);
        const skipKeys = new Set(manual.map((s) => (s.url ? sourceKey(s.url) : null)).filter((k): k is string => Boolean(k)));
        const found = collectSources(collected.blocks, input.urls, { offset: manual.length, limit: MAX_SOURCES_TOTAL - manual.length, skipKeys });
        // 웹 결과가 하나도 없고 검색 오류만 있으면 — 직접 넣은 자료가 있으면 그 자료로 계속, 없으면 실패
        if (!found.sources.length && found.searchErrors.length && !manual.length) throw searchFailure(found.searchErrors);
        sources = [...manual, ...found.sources];
        notes = found.notes;
        searchCount = collected.usage.webSearchRequests || found.searchCalls;
        fetchCount = found.pagesRead;
        tokens.input += collected.usage.inputTokens;
        tokens.output += collected.usage.outputTokens;
        collectInfo = {
          collectModel: collected.model,
          partial: collected.partial,
          resumes: collected.resumes,
          searchErrors: found.searchErrors,
          fetchErrors: found.fetchErrors,
          collectUsage: collected.usage,
        };
      }

      setStage(web ? 0.6 : 0.3, STAGE_ORGANIZE);
      const sourcesText = renderSourcesForPrompt(sources);
      let organized: { output: ModelResearchOutput; model: string; usage?: ResearchUsage };
      if (info.mode === "anthropic") organized = await organizeWithClaude({ input, projectTitle: project.title, notes, sourcesText, signal, deadline, limitMs });
      else organized = await organizeWithOpenAi({ input, projectTitle: project.title, sourcesText, signal });
      if (organized.usage) {
        tokens.input += organized.usage.inputTokens;
        tokens.output += organized.usage.outputTokens;
        collectInfo = { ...collectInfo, organizeUsage: organized.usage };
      }
      const tokenNote = info.mode === "anthropic" && (tokens.input || tokens.output) ? ` · Claude 토큰 입력 ${tokens.input.toLocaleString("en-US")} · 출력 ${tokens.output.toLocaleString("en-US")}` : "";
      abortIfNeeded(signal);
      ctx.progress(0.95, STAGE_ORGANIZE);

      const mapped = mapModelResearch(organized.output, sources.length, input.questionCount);
      writeResult(row, info, target, {
        content: { report: mapped.content.report, questions: mergeQuestions(keepManualQuestions(current, remap), mapped.content.questions) },
        generated: mapped.content,
        sources,
        model: organized.model,
        searchCount,
        fetchCount,
        approvals: { reportApprovedAt: null, questionsApprovedAt: null },
      });
      touchProject(project.id);
      logEvent({
        projectId: project.id,
        type: "research.generated",
        level: "success",
        message: web
          ? `리서치 리포트를 만들었어요 · 웹 검색 ${searchCount}회 · 페이지 ${fetchCount}개 읽음 · 공개자료 ${sources.length}개${tokenNote}`
          : `리서치 리포트를 만들었어요 · 직접 넣은 공개자료 ${sources.length}개${tokenNote}`,
        data: { stats: mapped.stats, ...collectInfo },
      });
      return { target, model: organized.model, web, searchCount, fetchCount, sources: sources.length, manual: manual.length, stats: mapped.stats, ...collectInfo };
    } finally {
      clearInterval(timer);
    }
  },

  onFail(job, error) {
    if (!job.targetId) return;
    const row = getResearchRowById(job.targetId);
    if (!row) return;
    markResearchFailed(row.id, error);
    logEvent({ projectId: row.projectId, type: "research.failed", level: "error", message: `사전 리서치를 마치지 못했어요: ${error.message}` });
  },

  onCancel(job) {
    if (!job.targetId) return;
    const row = getResearchRowById(job.targetId);
    if (!row || row.status !== "generating") return;
    if (hasResearchContent(row.content)) {
      // 이전 결과는 그대로 쓸 수 있다
      getDb().update(research).set({ status: "ready", errorCode: null, errorMessage: null, updatedAt: Date.now() }).where(eq(research.id, row.id)).run();
    } else {
      markResearchFailed(row.id, { code: "CANCELED", message: "만들기를 취소했어요. 필요하면 다시 만들 수 있어요." });
    }
    logEvent({ projectId: row.projectId, type: "research.canceled", level: "warning", message: "사전 리서치 만들기를 취소했어요." });
  },
};
