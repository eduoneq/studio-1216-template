import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { scripts } from "@/lib/db/schema";
import { assertDemoFallbackAllowed } from "@/lib/ai/demo-guard";
import type { JobHandler } from "@/lib/jobs/types";
import { touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import type { ScriptChecks } from "@/lib/types";
import { loadScriptInputs, type ScriptInputs } from "./bridges";
import { generateScriptWithClaude, reviseScriptWithClaude } from "./claude";
import { buildDemoScript } from "./demo";
import { findHumanEdits, preserveHumanEdits } from "./edits";
import { renderArticle, renderShootingScript } from "./format";
import { appendDeliveryLog } from "./logs";
import { buildGenerateInstruction, buildMaterialText, buildReviseInstruction, type ScriptGenerateOutput } from "./prompts";
import { buildQuoteCorpus, verifyQuotesInText, type QuoteCorpus } from "./quotes";
import { SCRIPT_MAX_ATTEMPTS, getScriptRowById, markScriptFailed, scriptEngine } from "./repo";
import { isScriptStage, shootingScriptTitle } from "./shared";

/**
 * jobs.type = "script" 처리기 (targetId = scripts.id)
 *  payload { mode: "generate" }                 촬영 대본·인터뷰 기사 초안 만들기 (Claude 또는 데모 뼈대)
 *  payload { mode: "feedback", feedback }       피드백 반영 — 사람이 고친 줄을 넘기고, 결과에서 바뀌었으면 되돌린다
 * 두 경우 모두 인용은 원문(답변·전사문)과 대조해 맞지 않으면 따옴표를 빼고 '(확인 필요)'를 붙인다.
 * 원고가 바뀌므로 승인은 풀린다. 최종 실패 시 이전 원고는 그대로 두고 사유를 남긴다.
 */

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) {
    const err = new Error("작업을 취소했어요.");
    err.name = "AbortError";
    throw err;
  }
}

function payloadOf(raw: unknown): { mode: "generate" } | { mode: "feedback"; feedback: string } {
  const p = (raw ?? {}) as { mode?: unknown; feedback?: unknown };
  if (p.mode === "feedback" && typeof p.feedback === "string" && p.feedback.trim()) return { mode: "feedback", feedback: p.feedback };
  if (p.mode === "generate" || p.mode === undefined) return { mode: "generate" };
  throw new AppError("BAD_PAYLOAD", "작업 정보가 올바르지 않아요.");
}

export function corpusOf(inputs: ScriptInputs): QuoteCorpus {
  return buildQuoteCorpus({
    answers: inputs.answers.map((a) => a.answer),
    transcriptDocs: inputs.transcripts.map((t) => t.segments.map((s) => s.text)),
  });
}

/** Claude 구조화 출력 → 고칠 수 있는 글 (제목은 채널·출연자 이름으로 코드가 정한다) */
export function renderGenerated(inputs: ScriptInputs, out: ScriptGenerateOutput): { shootingScript: string; article: string } {
  const s = out.shootingScript;
  return {
    shootingScript: renderShootingScript({
      title: shootingScriptTitle(inputs.channel, inputs.guest.name),
      opening: s.opening,
      stages: s.stages.flatMap((st) => (isScriptStage(st.stage) ? [{ stage: st.stage, questions: st.questions }] : [])),
      closing: s.closing,
    }),
    article: renderArticle(out.article),
  };
}

function clip(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export const scriptHandler: JobHandler = {
  type: "script",
  concurrency: 2,
  defaultMaxAttempts: SCRIPT_MAX_ATTEMPTS,

  async run(ctx) {
    const { job, signal } = ctx;
    const row = job.targetId ? getScriptRowById(job.targetId) : undefined;
    if (!row) throw new AppError("NOT_FOUND", "원고 기록을 찾을 수 없어요. 인터뷰가 지워졌을 수 있어요.");
    const payload = payloadOf(job.payload);
    const inputs = loadScriptInputs(row.projectId);
    const corpus = corpusOf(inputs);
    const engine = scriptEngine();
    const basedOnDemo = inputs.transcripts.some((t) => t.transcript.isDemo);

    /** AI(또는 데모)가 쓴 글 — 인용 대조까지 마친 것. 다음 피드백의 '마지막 AI 결과'가 된다 */
    let aiShooting: string;
    let aiArticle: string;
    let model: string | null = null;
    let changeSummary: string | null = null;
    let restoredLines: string[] = [];
    let unrestoredLines: string[] = [];
    let finalShooting: string;
    let finalArticle: string;
    let unverified: string[];

    if (payload.mode === "generate") {
      let raw: { shootingScript: string; article: string };
      if (!engine.claude) assertDemoFallbackAllowed("원고는 AI 연결 후 만들 수 있어요. 설정 화면에서 AI 연결 상태를 확인해 주세요.");
      if (engine.claude) {
        ctx.progress(0.15, "원고를 쓰는 중이에요");
        const res = await generateScriptWithClaude(buildMaterialText(inputs), buildGenerateInstruction(inputs), signal);
        abortIfNeeded(signal);
        model = res.model;
        raw = renderGenerated(inputs, res.output);
      } else {
        ctx.progress(0.5, "데모 뼈대를 만드는 중이에요");
        raw = buildDemoScript(inputs);
      }
      ctx.progress(0.9, "인용을 원문과 맞춰 보는 중이에요");
      const vS = verifyQuotesInText(raw.shootingScript, corpus);
      const vA = verifyQuotesInText(raw.article, corpus);
      aiShooting = finalShooting = vS.text;
      aiArticle = finalArticle = vA.text;
      unverified = [...vS.unverified, ...vA.unverified];
    } else {
      if (!engine.claude) throw new AppError("AI_NOT_CONFIGURED", "피드백 반영은 AI 연결 후 쓸 수 있어요.", { detail: engine.provider.notConfiguredReason });
      const shootingEdits = findHumanEdits(row.generatedShootingScript, row.shootingScript);
      const articleEdits = findHumanEdits(row.generatedArticle, row.article);
      ctx.progress(0.15, "피드백을 반영하는 중이에요");
      const res = await reviseScriptWithClaude(
        buildMaterialText(inputs),
        buildReviseInstruction({ shootingScript: row.shootingScript, article: row.article, feedback: payload.feedback, shootingEdits, articleEdits }),
        signal,
      );
      abortIfNeeded(signal);
      model = res.model;
      changeSummary = clip(res.output.changeSummary || payload.feedback, 120);
      // 인용 대조는 AI 가 쓴 글에만 — 사람이 고친 줄은 아래에서 사람이 쓴 그대로 되돌린다
      const vS = verifyQuotesInText(res.output.shootingScript, corpus);
      const vA = verifyQuotesInText(res.output.article, corpus);
      aiShooting = vS.text;
      aiArticle = vA.text;
      unverified = [...vS.unverified, ...vA.unverified];
      ctx.progress(0.9, "직접 고친 줄을 확인하는 중이에요");
      const pS = preserveHumanEdits(aiShooting, shootingEdits);
      const pA = preserveHumanEdits(aiArticle, articleEdits);
      finalShooting = pS.text;
      finalArticle = pA.text;
      restoredLines = [...pS.restored, ...pA.restored];
      unrestoredLines = [...pS.unrestored, ...pA.unrestored];
    }

    const latest = getScriptRowById(row.id);
    if (!latest) throw new AppError("NOT_FOUND", "원고 기록을 찾을 수 없어요. 인터뷰가 지워졌을 수 있어요.");
    const now = Date.now();
    const demo = !engine.claude;
    const checks: ScriptChecks = {
      unverifiedQuotes: unverified.slice(0, 50),
      restoredLines: restoredLines.slice(0, 50),
      unrestoredLines: unrestoredLines.slice(0, 50),
      basedOnDemo,
      lastMode: payload.mode,
      changeSummary,
    };
    getDb()
      .update(scripts)
      .set({
        status: "ready",
        shootingScript: finalShooting,
        article: finalArticle,
        // 마지막 AI 결과 = 사람이 고친 줄을 되돌리기 전의 AI 글 → 되돌린 줄은 다음 피드백에서도 '사람이 고친 줄'로 지켜진다
        generatedShootingScript: aiShooting,
        generatedArticle: aiArticle,
        checks,
        provider: engine.claude ? engine.provider.id : "demo",
        model: engine.claude ? (model ?? engine.provider.model) : null,
        isDemo: demo,
        errorCode: null,
        errorMessage: null,
        approvedAt: null,
        version: latest.version + 1,
        generatedAt: now,
        updatedAt: now,
      })
      .where(eq(scripts.id, latest.id))
      .run();
    if (latest.approvedAt !== null) appendDeliveryLog(latest.projectId, "unapproved", payload.mode === "feedback" ? "피드백으로 원고가 바뀌었어요" : "원고를 다시 만들었어요");
    if (payload.mode === "feedback") appendDeliveryLog(latest.projectId, "feedback", changeSummary ?? "");
    else appendDeliveryLog(latest.projectId, "generated", [latest.generatedAt ? "다시 만듦" : null, demo ? "데모 뼈대" : null].filter(Boolean).join(" · "));
    touchProject(latest.projectId);
    logEvent({
      projectId: latest.projectId,
      type: payload.mode === "feedback" ? "script.revised" : "script.generated",
      level: "success",
      message:
        payload.mode === "feedback"
          ? `원고에 피드백을 반영했어요${restoredLines.length ? ` · 직접 고친 줄 ${restoredLines.length}개 지킴` : ""}`
          : `원고를 만들었어요${demo ? " · 데모" : ""}`,
      data: { mode: payload.mode, model, unverified: unverified.length, restored: restoredLines.length, unrestored: unrestoredLines.length },
    });
    return { mode: payload.mode, model, unverified: unverified.length, restored: restoredLines.length, unrestored: unrestoredLines.length };
  },

  onFail(job, error) {
    if (!job.targetId) return;
    const row = getScriptRowById(job.targetId);
    if (!row) return;
    markScriptFailed(row.id, error);
    logEvent({ projectId: row.projectId, type: "script.failed", level: "error", message: `원고를 만들지 못했어요: ${error.message}` });
  },

  onCancel(job) {
    if (!job.targetId) return;
    const row = getScriptRowById(job.targetId);
    if (!row || row.status !== "generating") return;
    const now = Date.now();
    if (row.shootingScript.trim() || row.article.trim()) {
      getDb().update(scripts).set({ status: "ready", errorCode: null, errorMessage: null, updatedAt: now }).where(eq(scripts.id, row.id)).run();
    } else {
      markScriptFailed(row.id, { code: "CANCELED", message: "원고 만들기를 취소했어요. 필요하면 다시 만들 수 있어요." });
    }
    logEvent({ projectId: row.projectId, type: "script.canceled", level: "warning", message: "원고 만들기를 취소했어요." });
  },
};
