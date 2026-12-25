import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, getSqlite } from "@/lib/db/client";
import { aiDrafts, jobs, qaEntries, type DraftRow, type JobRow, type QaRow } from "@/lib/db/schema";
import { enqueueJob, hasActiveJob, latestJobFor, toJobDTO } from "@/lib/jobs/queue";
import { requireProject, touchProject } from "@/lib/projects/repo";
import { AppError } from "@/lib/server/errors";
import { logEvent } from "@/lib/server/events";
import { newId } from "@/lib/server/ids";
import { getConfig } from "@/lib/server/config";
import { areSourcesStale, demoTranscriptIds, loadProjectTranscripts } from "@/lib/transcripts/repo";
import type { DraftContent, DraftDTO, DraftSection, ErrorInfo, QaDTO, SourceRef } from "@/lib/types";
import { buildTranscriptContext } from "./context";
import { normalizeSections } from "./drafts";
import { assertContextSize, assertProviderReady, getLlmProvider } from "./llm";
import { getPreset } from "./presets";
import { sameSources } from "./qa";
import {
  DRAFT_SECTIONS,
  SECTION_LABEL,
  basedOnDemoSources,
  emptyDraftContent,
  emptyReview,
  normalizeDraftContent,
  normalizeReview,
} from "./shared";

/**
 * AI 초안(ai_drafts, 프로젝트당 1개)·근거 질의(qa_entries) 저장소.
 */

export const DRAFTS_MAX_ATTEMPTS = 2;
export const QA_MAX_ATTEMPTS = 2;

const ACTIVE = new Set(["queued", "processing"]);

// ───────────────────────── S12-F04 AI 초안 ─────────────────────────

export function getDraftRow(projectId: string): DraftRow | undefined {
  return getDb().select().from(aiDrafts).where(eq(aiDrafts.projectId, projectId)).get();
}

export function getDraftRowById(id: string): DraftRow | undefined {
  return getDb().select().from(aiDrafts).where(eq(aiDrafts.id, id)).get();
}

export function requireDraftRow(id: string): DraftRow {
  const row = getDraftRowById(id);
  if (!row) throw new AppError("NOT_FOUND", "정리를 찾을 수 없어요.", { status: 404 });
  return row;
}

function latestDraftJob(row: Pick<DraftRow, "id" | "projectId">): JobRow | undefined {
  return latestJobFor({ type: "ai_drafts", projectId: row.projectId, targetId: row.id });
}

/** 현재 데모 전사본 판단 — 근거 기록에 isDemo 가 없는 예전 행이 있을 때만 한 번 읽는다 */
type CurrentDemo = (transcriptId: string) => boolean;

function currentDemoLookup(projectId: string): CurrentDemo {
  let ids: Set<string> | null = null;
  return (transcriptId) => (ids ??= demoTranscriptIds(projectId)).has(transcriptId);
}

/** 근거 전사 중 데모 전사가 있는지 (생성 시점 기록 우선, 예전 행만 현재 전사본으로 판단 — 그때만 DB 를 읽는다) */
function basedOnDemo(projectId: string, sources: SourceRef[], current?: CurrentDemo): boolean {
  return basedOnDemoSources(sources, current ?? currentDemoLookup(projectId));
}

export function toDraftDTO(row: DraftRow): DraftDTO {
  const job = latestDraftJob(row);
  let status = row.status;
  let error: ErrorInfo | null = row.errorCode
    ? { code: row.errorCode, message: row.errorMessage ?? "", detail: job && job.errorCode === row.errorCode ? job.errorDetail : null }
    : null;
  // '생성 중'으로 남았는데 작업이 없거나 끝났다면(비정상 종료) 실패로 보여 다시 생성할 수 있게 한다
  if (status === "generating" && (!job || !ACTIVE.has(job.status))) {
    status = "failed";
    error = job?.errorCode
      ? { code: job.errorCode, message: job.errorMessage ?? "", detail: job.errorDetail }
      : { code: "GENERATION_INTERRUPTED", message: "정리 만들기가 중간에 멈췄어요. 다시 만들어 주세요." };
  }
  return {
    id: row.id,
    projectId: row.projectId,
    status,
    content: row.content ?? emptyDraftContent(),
    generatedContent: row.generatedContent ?? null,
    review: normalizeReview(row.review),
    sources: row.sources ?? [],
    stale: areSourcesStale(row.sources ?? []),
    provider: row.provider,
    model: row.model,
    isDemo: row.isDemo,
    basedOnDemo: basedOnDemo(row.projectId, row.sources ?? []),
    error,
    version: row.version,
    generatedAt: row.generatedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    job: job ? toJobDTO(job) : null,
  };
}

export function getDraftDTO(projectId: string): DraftDTO | null {
  const row = getDraftRow(projectId);
  return row ? toDraftDTO(row) : null;
}

const DraftPayloadSchema = z.object({
  mediaIds: z.array(z.string()).max(500).default([]),
  sections: z.array(z.string()).max(10).default([]),
});

export function parseDraftPayload(payload: unknown): { mediaIds: string[]; sections: DraftSection[] } {
  const p = DraftPayloadSchema.safeParse(payload ?? {});
  if (!p.success) throw new AppError("BAD_PAYLOAD", "작업 정보가 올바르지 않아요.", { detail: p.error.message });
  return { mediaIds: p.data.mediaIds, sections: normalizeSections(p.data.sections) };
}

/** 마지막 생성 요청(섹션·파일) — 실패 후 '다시 시도' 에 사용 */
export function lastDraftRequest(row: Pick<DraftRow, "id" | "projectId">): { sections: DraftSection[]; mediaIds: string[] } | null {
  const job = latestDraftJob(row);
  if (!job) return null;
  try {
    return parseDraftPayload(job.payload);
  } catch {
    return null;
  }
}

/**
 * AI 초안 생성 시작 (POST). 전사본이 없으면 400, 이미 생성 중이면 409.
 * 기존 초안이 있으면 내용은 그대로 둔 채 상태만 '생성 중'으로 바꾸고(섹션별 다시 생성 시 다른 섹션 유지), 작업을 대기열에 넣는다.
 */
export function startDraftGeneration(projectId: string, input: { mediaIds?: string[]; sections?: DraftSection[] }): DraftDTO {
  requireProject(projectId);
  const provider = getLlmProvider();
  assertProviderReady(provider);
  const sections = normalizeSections(input.sections);
  const requested = input.mediaIds?.length ? input.mediaIds : undefined;
  const loaded = loadProjectTranscripts(projectId, requested);
  if (!loaded.length) {
    throw new AppError(
      "NO_TRANSCRIPTS",
      requested ? "고른 녹음에 전사문이 없어요. 받아쓰기가 끝난 녹음을 골라 주세요." : "받아쓰기가 끝난 녹음이 없어요. ‘녹음’ 탭에서 받아쓰기를 먼저 해 주세요.",
      { status: 400 },
    );
  }
  assertContextSize(provider, buildTranscriptContext(loaded), "drafts");

  const db = getDb();
  const now = Date.now();
  let draftId = "";
  getSqlite().transaction(() => {
    const existing = getDraftRow(projectId);
    if (existing) {
      if (hasActiveJob({ type: "ai_drafts", targetId: existing.id })) {
        throw new AppError("DRAFT_GENERATING", "정리를 만드는 중이에요. 끝난 뒤 다시 시도해 주세요.", { status: 409 });
      }
      db.update(aiDrafts).set({ status: "generating", errorCode: null, errorMessage: null, updatedAt: now }).where(eq(aiDrafts.id, existing.id)).run();
      draftId = existing.id;
    } else {
      draftId = newId("df");
      db.insert(aiDrafts)
        .values({
          id: draftId,
          projectId,
          status: "generating",
          content: emptyDraftContent(),
          generatedContent: null,
          review: emptyReview(),
          sources: [],
          provider: provider.id,
          model: provider.model,
          isDemo: provider.isDemo,
          errorCode: null,
          errorMessage: null,
          version: 1,
          generatedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }
    enqueueJob({
      type: "ai_drafts",
      projectId,
      targetId: draftId,
      provider: provider.id,
      payload: { mediaIds: loaded.map((l) => l.media.id), sections },
      maxAttempts: DRAFTS_MAX_ATTEMPTS,
    });
  })();
  touchProject(projectId);
  return toDraftDTO(requireDraftRow(draftId));
}

export interface SaveDraftInput {
  baseVersion: number;
  content?: DraftContent;
  review?: Partial<Record<DraftSection, { reviewed: boolean }>>;
}

/**
 * 담당자 수정·검토 저장 (PATCH). baseVersion 이 현재 버전과 다르면 409(다른 곳에서 먼저 저장됨).
 * 생성 중에는 저장할 수 없다(새 AI 결과와 섞이지 않도록).
 */
export function saveDraftEdits(draftId: string, input: SaveDraftInput): DraftDTO {
  const row = requireDraftRow(draftId);
  if (row.status === "generating" && hasActiveJob({ type: "ai_drafts", targetId: row.id })) {
    throw new AppError("DRAFT_GENERATING", "정리를 만드는 중에는 저장할 수 없어요. 다 만든 뒤 다시 저장해 주세요.", { status: 409 });
  }
  if (input.baseVersion !== row.version) {
    throw new AppError("VERSION_CONFLICT", "다른 곳에서 먼저 저장한 내용이 있어요. 새로고침한 뒤 다시 고쳐 주세요.", {
      status: 409,
      detail: `base=${input.baseVersion} current=${row.version}`,
    });
  }
  if (!input.content && !input.review) throw new AppError("NOTHING_TO_SAVE", "저장할 내용이 없어요.", { status: 400 });

  const now = Date.now();
  const content = input.content ? normalizeDraftContent(input.content) : row.content;
  const review = normalizeReview(row.review);
  const changedReview: string[] = [];
  for (const s of DRAFT_SECTIONS) {
    const r = input.review?.[s];
    if (!r) continue;
    if (r.reviewed !== review[s].reviewed) changedReview.push(`${SECTION_LABEL[s]} ${r.reviewed ? "검토 완료" : "검토 해제"}`);
    review[s] = r.reviewed ? { reviewed: true, reviewedAt: review[s].reviewed ? (review[s].reviewedAt ?? now) : now } : { reviewed: false, reviewedAt: null };
  }
  const res = getDb()
    .update(aiDrafts)
    .set({ content, review, version: row.version + 1, updatedAt: now })
    .where(and(eq(aiDrafts.id, draftId), eq(aiDrafts.version, input.baseVersion)))
    .run();
  if (res.changes === 0) {
    throw new AppError("VERSION_CONFLICT", "다른 곳에서 먼저 저장한 내용이 있어요. 새로고침한 뒤 다시 고쳐 주세요.", { status: 409 });
  }
  touchProject(row.projectId);
  logEvent({
    projectId: row.projectId,
    type: "draft.saved",
    level: "success",
    message: `정리를 저장했어요${changedReview.length ? ` · ${changedReview.join(", ")}` : ""}`,
  });
  return toDraftDTO(requireDraftRow(draftId));
}

/** 작업 실패 시: 이전 내용은 그대로 두고 실패 사유를 남긴다 */
export function markDraftFailed(draftId: string, err: { code: string; message: string }): void {
  getDb().update(aiDrafts).set({ status: "failed", errorCode: err.code, errorMessage: err.message, updatedAt: Date.now() }).where(eq(aiDrafts.id, draftId)).run();
}

/** 완료된 ai_drafts 작업 중 가장 최근 것(섹션별 근거 기록용) */
export function latestCompletedDraftJob(draftId: string): JobRow | undefined {
  return getDb()
    .select()
    .from(jobs)
    .where(and(eq(jobs.type, "ai_drafts"), eq(jobs.targetId, draftId), eq(jobs.status, "completed")))
    .orderBy(desc(jobs.createdAt))
    .limit(1)
    .get();
}

// ───────────────────────── S12-F05 근거 질의 ─────────────────────────

export function getQaRow(id: string): QaRow | undefined {
  return getDb().select().from(qaEntries).where(eq(qaEntries.id, id)).get();
}

export function requireQaRow(id: string): QaRow {
  const row = getQaRow(id);
  if (!row) throw new AppError("NOT_FOUND", "질문 기록을 찾을 수 없어요.", { status: 404 });
  return row;
}

export function toQaDTO(row: QaRow, current?: CurrentDemo): QaDTO {
  const sources = row.sources ?? [];
  return {
    id: row.id,
    projectId: row.projectId,
    question: row.question,
    presetKey: row.presetKey,
    status: row.status,
    answer: row.answer ?? null,
    answerText: row.answerText,
    citations: row.citations ?? [],
    sources,
    provider: row.provider,
    model: row.model,
    isDemo: row.isDemo,
    basedOnDemo: basedOnDemo(row.projectId, sources, current),
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? "" } : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function recentQaRows(projectId: string, limit = 200): QaRow[] {
  return getDb().select().from(qaEntries).where(eq(qaEntries.projectId, projectId)).orderBy(desc(qaEntries.createdAt)).limit(limit).all();
}

/** 최신순 질의 기록 (실패 사유 포함) */
export function listQaDTOs(projectId: string, limit = 100): QaDTO[] {
  const rows = recentQaRows(projectId, limit);
  // 예전 기록(근거에 데모 여부 없음)이 있어도 현재 데모 전사본은 한 번만 읽는다
  const current = currentDemoLookup(projectId);
  // 실패한 질의는 작업 오류 상세를 함께 보여 준다
  return rows.map((r) => {
    const dto = toQaDTO(r, current);
    if (dto.error) {
      const job = latestJobFor({ type: "qa", projectId, targetId: r.id });
      if (job?.errorCode === dto.error.code) dto.error.detail = job.errorDetail;
    }
    return dto;
  });
}

export interface AskInput {
  question?: string;
  presetKey?: string;
  mediaIds?: string[];
  /** 같은 전사본 기준의 이전 답변이 있어도 새로 묻는다 */
  force?: boolean;
  /** 실패한 질의를 다시 물을 때 — 새 질의가 등록되면 이전 실패 기록을 지운다 */
  retryOf?: string;
}

/**
 * 질의 등록 (POST). 버튼형(presetKey) 또는 자유 질문(question).
 * 같은 질문이 진행 중이거나, 같은 전사본(버전까지)·같은 제공자로 이미 답한 기록이 있으면 새로 호출하지 않고 그 기록을 돌려준다(비용 절감).
 */
export function askQuestion(projectId: string, input: AskInput): { entry: QaDTO; reused: boolean } {
  requireProject(projectId);
  const cfg = getConfig();
  let question: string;
  let presetKey: string | null = null;
  if (input.presetKey) {
    const preset = getPreset(input.presetKey);
    if (!preset) throw new AppError("UNKNOWN_PRESET", "알 수 없는 추천 질문이에요.", { status: 400 });
    question = preset.question;
    presetKey = preset.key;
  } else {
    if (!cfg.llm.qaFreeformEnabled) {
      throw new AppError("QA_FREEFORM_DISABLED", "직접 쓰는 질문은 꺼져 있어요. 추천 질문으로 물어볼 수 있어요.", { status: 400, detail: "관리자: 비용 절감 설정 QA_FREEFORM_ENABLED" });
    }
    question = (input.question ?? "").replace(/\s+/g, " ").trim();
    if (question.length < 2) throw new AppError("QUESTION_TOO_SHORT", "질문을 두 글자 이상 적어 주세요.", { status: 400 });
    if (question.length > 500) throw new AppError("QUESTION_TOO_LONG", "질문은 500자까지 적을 수 있어요.", { status: 400 });
  }

  const provider = getLlmProvider();
  assertProviderReady(provider);
  const requested = input.mediaIds?.length ? input.mediaIds : undefined;
  const loaded = loadProjectTranscripts(projectId, requested);
  if (!loaded.length) {
    throw new AppError(
      "NO_TRANSCRIPTS",
      requested ? "고른 녹음에 전사문이 없어요. 받아쓰기가 끝난 녹음을 골라 주세요." : "받아쓰기가 끝난 녹음이 없어요. ‘녹음’ 탭에서 받아쓰기를 먼저 해 주세요.",
      { status: 400 },
    );
  }
  const ctx = buildTranscriptContext(loaded);
  assertContextSize(provider, ctx, "qa");

  const recent = recentQaRows(projectId);
  const active = recent.find((r) => ACTIVE.has(r.status) && r.question === question && sameSources(r.sources ?? [], ctx.sources));
  if (active) return { entry: toQaDTO(active), reused: true };
  if (!input.force) {
    const cached = recent.find(
      (r) => r.status === "completed" && r.question === question && r.provider === provider.id && r.isDemo === provider.isDemo && sameSources(r.sources ?? [], ctx.sources),
    );
    if (cached) return { entry: toQaDTO(cached), reused: true };
  }

  const db = getDb();
  const now = Date.now();
  const id = newId("qa");
  getSqlite().transaction(() => {
    db.insert(qaEntries)
      .values({
        id,
        projectId,
        question,
        presetKey,
        status: "queued",
        answer: null,
        answerText: null,
        citations: [],
        sources: ctx.sources,
        provider: provider.id,
        model: provider.model,
        isDemo: provider.isDemo,
        errorCode: null,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    enqueueJob({
      type: "qa",
      projectId,
      targetId: id,
      provider: provider.id,
      payload: { mediaIds: loaded.map((l) => l.media.id), question, presetKey },
      maxAttempts: QA_MAX_ATTEMPTS,
    });
    if (input.retryOf && input.retryOf !== id) {
      db.delete(qaEntries)
        .where(and(eq(qaEntries.id, input.retryOf), eq(qaEntries.projectId, projectId), eq(qaEntries.status, "failed")))
        .run();
    }
  })();
  touchProject(projectId);
  return { entry: toQaDTO(requireQaRow(id)), reused: false };
}

export function setQaStatus(id: string, status: QaRow["status"]): void {
  getDb().update(qaEntries).set({ status, updatedAt: Date.now() }).where(eq(qaEntries.id, id)).run();
}

export function markQaFailed(id: string, err: { code: string; message: string }): void {
  getDb().update(qaEntries).set({ status: "failed", errorCode: err.code, errorMessage: err.message, updatedAt: Date.now() }).where(eq(qaEntries.id, id)).run();
}

/** 질의 기록 삭제 — 진행 중이면 작업을 먼저 취소한다 */
export async function deleteQaEntry(id: string): Promise<{ projectId: string }> {
  const row = requireQaRow(id);
  const job = latestJobFor({ type: "qa", projectId: row.projectId, targetId: id });
  if (job && ACTIVE.has(job.status)) {
    const { cancelJob } = await import("@/lib/jobs/cancel");
    try {
      await cancelJob(job.id);
    } catch {
      // 그 사이 끝난 작업이면 무시
    }
  }
  getDb().delete(qaEntries).where(eq(qaEntries.id, id)).run();
  return { projectId: row.projectId };
}
