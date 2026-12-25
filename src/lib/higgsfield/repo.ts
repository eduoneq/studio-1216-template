import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, getSqlite } from "@/lib/db/client";
import { aiDrafts, jobs, transcripts, visuals, type JobRow, type VisualRow } from "@/lib/db/schema";
import { toJobDTO } from "@/lib/jobs/queue";
import { AppError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import type { DraftKeyQuote, ErrorInfo, VisualDTO, VisualKind, VisualStatus } from "@/lib/types";
import type { VisualParams } from "./api-types";

/** 생성 결과 파일 주소 — src/lib/projects/repo.ts 의 coverUrlFor() 와 같은 경로 */
export function visualFileUrl(visualId: string): string {
  return `/api/visuals/${visualId}/file`;
}

export const KIND_LABEL: Record<VisualKind, string> = {
  cover: "커버 이미지",
  quote_card: "핵심 발언 카드 배경",
  motion: "모션 클립",
  shortform_cover: "숏폼 표지 배경",
  quote_card_story: "세로 카드 배경",
  article_hero: "기사 대표 이미지",
  shortform_vertical: "세로 숏폼",
};

/** Higgsfield 를 부르지 않고 이 서버(ffmpeg)에서 만드는 종류 */
export const LOCAL_VISUAL_KINDS: ReadonlySet<VisualKind> = new Set(["shortform_vertical"]);

export function isLocalVisualKind(kind: VisualKind): boolean {
  return LOCAL_VISUAL_KINDS.has(kind);
}

const ACTIVE: ReadonlySet<VisualStatus> = new Set(["queued", "processing"]);

export function isActiveVisualStatus(s: VisualStatus): boolean {
  return ACTIVE.has(s);
}

export function paramsOf(row: Pick<VisualRow, "params">): VisualParams {
  return (row.params ?? {}) as VisualParams;
}

/**
 * DTO 변환. 표시 상태는 최신 작업과 맞춘다:
 *  - 재시도 대기·재시작 후 재개 대기 → 작업 상태(queued)와 단계 문구를 그대로 보여 준다
 *  - 작업은 끝났는데 레코드가 진행 중으로 남은 경우(비정상 종료) → 실패로 보여 무한 대기를 막는다
 */
export function toVisualDTO(row: VisualRow, job?: JobRow | null): VisualDTO {
  const j = job === undefined ? latestVisualJob(row.id) : job;
  let status: VisualStatus = row.status;
  let error: ErrorInfo | null = row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? "", detail: j && j.errorCode === row.errorCode ? j.errorDetail : null } : null;
  if (ACTIVE.has(status)) {
    if (j && (j.status === "queued" || j.status === "processing")) status = j.status;
    else if (j && j.status === "failed") {
      status = "failed";
      error = { code: j.errorCode ?? "VISUAL_FAILED", message: j.errorMessage ?? "만들지 못했어요.", detail: j.errorDetail };
    } else if (j && j.status === "canceled") {
      status = "canceled";
      error = { code: "CANCELED", message: "생성을 취소했어요." };
    } else {
      status = "failed";
      error = { code: "VISUAL_JOB_LOST", message: "생성 작업이 중간에 끊겼어요. 다시 만들어 주세요." };
    }
  }
  return {
    id: row.id,
    projectId: row.projectId,
    kind: row.kind,
    status,
    provider: row.provider,
    model: row.model,
    prompt: row.prompt,
    params: row.params ?? {},
    sourceVisualId: row.sourceVisualId,
    quoteId: row.quoteId,
    sourceKind: row.sourceKind ?? null,
    sourceId: row.sourceId ?? null,
    channel: row.channel ?? null,
    outputUrl: row.status === "completed" && row.outputPath ? visualFileUrl(row.id) : null,
    outputMime: row.outputMime,
    width: row.width,
    height: row.height,
    durationMs: row.durationMs,
    costEstimateUsd: row.costEstimateUsd,
    error: status === "completed" ? null : error,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    job: j ? toJobDTO(j) : null,
  };
}

export function latestVisualJob(visualId: string): JobRow | null {
  return (
    getDb()
      .select()
      .from(jobs)
      .where(and(eq(jobs.type, "visual"), eq(jobs.targetId, visualId)))
      .orderBy(desc(jobs.createdAt))
      .limit(1)
      .get() ?? null
  );
}

export function getVisual(id: string): VisualRow | undefined {
  return getDb().select().from(visuals).where(eq(visuals.id, id)).get();
}

export function requireVisual(id: string): VisualRow {
  const v = getVisual(id);
  if (!v) throw new AppError("NOT_FOUND", "비주얼을 찾을 수 없어요.", { status: 404 });
  return v;
}

export function listVisuals(projectId: string): VisualRow[] {
  return getDb().select().from(visuals).where(eq(visuals.projectId, projectId)).orderBy(desc(visuals.createdAt)).all();
}

/** 목록 DTO — 작업은 한 번에 조회 */
export function listVisualDTOs(projectId: string): VisualDTO[] {
  const rows = listVisuals(projectId);
  if (!rows.length) return [];
  const jobRows = getDb()
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.type, "visual"),
        inArray(
          jobs.targetId,
          rows.map((r) => r.id),
        ),
      ),
    )
    .orderBy(desc(jobs.createdAt))
    .all();
  const latest = new Map<string, JobRow>();
  for (const j of jobRows) if (j.targetId && !latest.has(j.targetId)) latest.set(j.targetId, j);
  return rows.map((r) => toVisualDTO(r, latest.get(r.id) ?? null));
}

/**
 * '아직 생성 중'으로 다시 확인하러 대기열에 돌아가는 시도는 시도 횟수에 넣지 않는다 — 최대 시도 횟수를 하나 늘려
 * (재시작 복구 recoverInterruptedJobs 와 같은 방식) 대기열 가득 참·일시적 오류의 재시도 몫은 그대로 남긴다.
 * 끝없이 늘어나지 않도록 접수 후 최대 대기 시간(visual-job.ts)이 따로 있다.
 */
export function keepVisualJobAttempt(jobId: string): void {
  getSqlite()
    .prepare(`UPDATE jobs SET max_attempts = max_attempts + 1, updated_at = ? WHERE id = ? AND type = 'visual' AND status = 'processing'`)
    .run(Date.now(), jobId);
}

export function countActiveVisuals(projectId: string): number {
  const r = getSqlite().prepare(`SELECT COUNT(*) AS n FROM visuals WHERE project_id = ? AND status IN ('queued','processing')`).get(projectId) as { n: number };
  return r.n;
}

export function insertVisual(input: {
  projectId: string;
  kind: VisualKind;
  model: string;
  prompt: string;
  params: VisualParams;
  sourceVisualId?: string | null;
  quoteId?: string | null;
  costEstimateUsd?: string | null;
  /** 기본 higgsfield · 기본 변환(ffmpeg)은 local */
  provider?: string;
  sourceKind?: VisualRow["sourceKind"];
  sourceId?: string | null;
  channel?: string | null;
}): VisualRow {
  const now = Date.now();
  const row: VisualRow = {
    id: newId("vs"),
    projectId: input.projectId,
    kind: input.kind,
    status: "queued",
    provider: input.provider ?? "higgsfield",
    model: input.model,
    prompt: input.prompt,
    params: input.params as Record<string, unknown>,
    sourceVisualId: input.sourceVisualId ?? null,
    quoteId: input.quoteId ?? null,
    requestId: null,
    outputPath: null,
    outputMime: null,
    width: null,
    height: null,
    durationMs: null,
    costEstimateUsd: input.costEstimateUsd ?? null,
    errorCode: null,
    errorMessage: null,
    sourceKind: input.sourceKind ?? null,
    sourceId: input.sourceId ?? null,
    channel: input.channel ?? null,
    createdAt: now,
    updatedAt: now,
  };
  getDb().insert(visuals).values(row).run();
  return row;
}

export function updateVisual(id: string, patch: Partial<Omit<VisualRow, "id" | "projectId" | "createdAt">>): VisualRow | undefined {
  getDb()
    .update(visuals)
    .set({ ...patch, updatedAt: Date.now() })
    .where(eq(visuals.id, id))
    .run();
  return getVisual(id);
}

/** params 일부만 갱신 (최신 값을 읽어 병합) */
export function mergeVisualParams(id: string, patch: Partial<VisualParams>): VisualParams | null {
  const cur = getVisual(id);
  if (!cur) return null;
  const next = { ...paramsOf(cur), ...patch };
  updateVisual(id, { params: next as Record<string, unknown> });
  return next;
}

export function deleteVisualRow(id: string): void {
  getDb().delete(visuals).where(eq(visuals.id, id)).run();
}

// ───────────────────────── AI 초안 (핵심 발언·주제) ─────────────────────────

export interface DraftContextForVisuals {
  headline: string | null;
  topics: string[];
  keyQuotes: DraftKeyQuote[];
  /** 데모 AI 로 만들었거나 데모 전사를 근거로 만든 초안 — 카드·PNG 에 '데모' 표시 */
  isDemo: boolean;
}

/**
 * 근거 전사본 중 데모가 있는지. 생성할 때 기록한 값(SourceRef.isDemo — 다른 작업에서 추가 중이라 있을 때만 읽는다)을 먼저 쓰고,
 * 기록이 없는 이전 행은 근거 전사본의 현재 is_demo 로 판단한다 (exports/repo.ts 와 같은 기준).
 */
function isBasedOnDemoTranscript(sources: unknown): boolean {
  if (!Array.isArray(sources)) return false;
  const unrecorded: string[] = [];
  for (const s of sources as Array<{ transcriptId?: unknown; isDemo?: unknown } | null>) {
    if (!s || typeof s !== "object") continue;
    if (typeof s.isDemo === "boolean") {
      if (s.isDemo) return true;
    } else if (typeof s.transcriptId === "string") unrecorded.push(s.transcriptId);
  }
  if (!unrecorded.length) return false;
  const demo = getDb()
    .select({ id: transcripts.id })
    .from(transcripts)
    .where(and(inArray(transcripts.id, unrecorded), eq(transcripts.isDemo, true)))
    .limit(1)
    .get();
  return Boolean(demo);
}

/** ai_drafts 를 직접 읽는다 (담당자가 검토·수정한 현재 내용) */
export function getDraftForVisuals(projectId: string): DraftContextForVisuals | null {
  const row = getDb().select({ content: aiDrafts.content, isDemo: aiDrafts.isDemo, sources: aiDrafts.sources }).from(aiDrafts).where(eq(aiDrafts.projectId, projectId)).get();
  if (!row?.content) return null;
  const c = row.content;
  const keyQuotes = Array.isArray(c.keyQuotes) ? c.keyQuotes.filter((q): q is DraftKeyQuote => Boolean(q && typeof q.id === "string" && typeof q.quote === "string" && q.quote.trim())) : [];
  return {
    headline: typeof c.summary?.headline === "string" ? c.summary.headline : null,
    topics: Array.isArray(c.summary?.topics) ? c.summary.topics.filter((t): t is string => typeof t === "string") : [],
    keyQuotes,
    isDemo: Boolean(row.isDemo) || isBasedOnDemoTranscript(row.sources),
  };
}
