import "server-only";
import { and, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb, getSqlite } from "@/lib/db/client";
import { kickJobs } from "./kick";
import { jobs, type JobRow } from "@/lib/db/schema";
import { AppError } from "@/lib/server/errors";
import { newId } from "@/lib/server/ids";
import type { JobDTO, JobStatus, JobType } from "@/lib/types";

export function toJobDTO(row: JobRow): JobDTO {
  return {
    id: row.id,
    type: row.type,
    projectId: row.projectId,
    mediaId: row.mediaId,
    targetId: row.targetId,
    status: row.status,
    provider: row.provider,
    progress: row.progress,
    stage: row.stage,
    error: row.errorCode ? { code: row.errorCode, message: row.errorMessage ?? "", detail: row.errorDetail } : null,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    updatedAt: row.updatedAt,
  };
}

export interface EnqueueInput {
  type: JobType;
  projectId?: string | null;
  mediaId?: string | null;
  targetId?: string | null;
  provider?: string | null;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
  /** 클라이언트(브라우저)가 진행하는 작업은 즉시 processing 으로 시작 */
  startProcessing?: boolean;
  stage?: string | null;
}

export function enqueueJob(input: EnqueueInput): JobRow {
  const now = Date.now();
  const row = {
    id: newId("job"),
    type: input.type,
    projectId: input.projectId ?? null,
    mediaId: input.mediaId ?? null,
    targetId: input.targetId ?? null,
    status: (input.startProcessing ? "processing" : "queued") as JobStatus,
    provider: input.provider ?? null,
    progress: 0,
    stage: input.stage ?? (input.startProcessing ? "처리 중" : "대기 중"),
    payload: input.payload ?? {},
    result: null,
    errorCode: null,
    errorMessage: null,
    errorDetail: null,
    attempts: input.startProcessing ? 1 : 0,
    maxAttempts: input.maxAttempts ?? 1,
    runAfter: 0,
    externalId: null,
    idempotencyKey: newId("idem"),
    heartbeatAt: input.startProcessing ? now : null,
    startedAt: input.startProcessing ? now : null,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
  } satisfies JobRow;
  getDb().insert(jobs).values(row).run();
  kickJobs();
  return row;
}

export function getJob(id: string): JobRow | undefined {
  return getDb().select().from(jobs).where(eq(jobs.id, id)).get();
}

export function requireJob(id: string): JobRow {
  const j = getJob(id);
  if (!j) throw new AppError("NOT_FOUND", "작업을 찾을 수 없어요.", { status: 404 });
  return j;
}

export function latestJobFor(filter: { mediaId?: string; projectId?: string; type: JobType; targetId?: string }): JobRow | undefined {
  const conds = [eq(jobs.type, filter.type)];
  if (filter.mediaId) conds.push(eq(jobs.mediaId, filter.mediaId));
  if (filter.projectId) conds.push(eq(jobs.projectId, filter.projectId));
  if (filter.targetId) conds.push(eq(jobs.targetId, filter.targetId));
  return getDb()
    .select()
    .from(jobs)
    .where(and(...conds))
    .orderBy(desc(jobs.createdAt))
    .limit(1)
    .get();
}

export function listJobs(filter: { projectId?: string; statuses?: JobStatus[]; limit?: number } = {}): JobRow[] {
  const conds = [];
  if (filter.projectId) conds.push(eq(jobs.projectId, filter.projectId));
  if (filter.statuses?.length) conds.push(inArray(jobs.status, filter.statuses));
  return getDb()
    .select()
    .from(jobs)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(jobs.createdAt))
    .limit(filter.limit ?? 100)
    .all();
}

export function hasActiveJob(filter: { mediaId?: string; projectId?: string; type: JobType; targetId?: string }): JobRow | undefined {
  const conds = [eq(jobs.type, filter.type), inArray(jobs.status, ["queued", "processing"] as JobStatus[])];
  if (filter.mediaId) conds.push(eq(jobs.mediaId, filter.mediaId));
  if (filter.projectId) conds.push(eq(jobs.projectId, filter.projectId));
  if (filter.targetId) conds.push(eq(jobs.targetId, filter.targetId));
  return getDb().select().from(jobs).where(and(...conds)).limit(1).get();
}

/** 원자적으로 다음 대기 작업을 집는다 (단일 프로세스·동기 SQLite) */
export function claimNextJob(type: JobType, now = Date.now()): JobRow | undefined {
  const stmt = getSqlite().prepare(
    `UPDATE jobs
        SET status = 'processing', attempts = attempts + 1,
            started_at = COALESCE(started_at, @now), updated_at = @now, heartbeat_at = @now,
            stage = COALESCE(stage, '처리 중')
      WHERE id = (
        SELECT id FROM jobs
         WHERE status = 'queued' AND type = @type AND run_after <= @now
           AND (provider IS NULL OR provider <> 'browser')
         ORDER BY created_at ASC
         LIMIT 1)
      RETURNING id`,
  );
  const r = stmt.get({ type, now }) as { id: string } | undefined;
  return r ? getJob(r.id) : undefined;
}

const lastProgressWrite = new Map<string, number>();
const lastStage = new Map<string, string | null>();

export function updateJobProgress(id: string, progress: number, stage?: string | null, force = false): void {
  const now = Date.now();
  const last = lastProgressWrite.get(id) ?? 0;
  // 진행률만 바뀐 잦은 갱신은 0.5초 간격으로 줄이되, 단계 문구가 바뀌면 항상 기록한다
  const stageChanged = stage !== undefined && lastStage.get(id) !== stage;
  if (!force && !stageChanged && now - last < 500) return;
  lastProgressWrite.set(id, now);
  if (stage !== undefined) lastStage.set(id, stage);
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  getDb()
    .update(jobs)
    .set({ progress: p, ...(stage !== undefined ? { stage } : {}), heartbeatAt: now, updatedAt: now })
    .where(and(eq(jobs.id, id), eq(jobs.status, "processing")))
    .run();
}

export function setJobExternalId(id: string, externalId: string): void {
  getDb().update(jobs).set({ externalId, updatedAt: Date.now() }).where(eq(jobs.id, id)).run();
}

export function completeJob(id: string, result?: Record<string, unknown> | void): void {
  const now = Date.now();
  lastProgressWrite.delete(id);
  lastStage.delete(id);
  getDb()
    .update(jobs)
    .set({ status: "completed", progress: 1, stage: "완료", result: result ?? null, finishedAt: now, updatedAt: now, errorCode: null, errorMessage: null, errorDetail: null })
    .where(eq(jobs.id, id))
    .run();
}

export function failJob(id: string, err: { code: string; message: string; detail?: string | null }): void {
  const now = Date.now();
  lastProgressWrite.delete(id);
  lastStage.delete(id);
  getDb()
    .update(jobs)
    .set({ status: "failed", stage: "실패", errorCode: err.code, errorMessage: err.message, errorDetail: err.detail ?? null, finishedAt: now, updatedAt: now })
    .where(eq(jobs.id, id))
    .run();
}

export function markJobCanceled(id: string): void {
  const now = Date.now();
  lastProgressWrite.delete(id);
  lastStage.delete(id);
  getDb()
    .update(jobs)
    .set({ status: "canceled", stage: "취소됨", errorCode: "CANCELED", errorMessage: "작업을 취소했어요.", finishedAt: now, updatedAt: now })
    .where(eq(jobs.id, id))
    .run();
}

export function requeueJob(id: string, runAfter: number, stage = "재시도를 기다리는 중이에요"): void {
  getDb()
    .update(jobs)
    .set({ status: "queued", runAfter, stage, updatedAt: Date.now() })
    .where(eq(jobs.id, id))
    .run();
}

/** 클라이언트 진행 작업(브라우저 전사)의 생존 신호 */
export function heartbeatJob(id: string): void {
  const now = Date.now();
  getDb().update(jobs).set({ heartbeatAt: now, updatedAt: now }).where(eq(jobs.id, id)).run();
}

/** 서버 시작 시: 처리 중이던 서버 작업을 다시 대기열로 */
export function recoverInterruptedJobs(): number {
  const now = Date.now();
  const r = getSqlite()
    .prepare(
      `UPDATE jobs SET status = 'queued', stage = '서버가 다시 시작돼 이어서 할 차례를 기다리는 중이에요', updated_at = @now, run_after = 0,
              max_attempts = CASE WHEN max_attempts > attempts + 1 THEN max_attempts ELSE attempts + 1 END
        WHERE status = 'processing' AND (provider IS NULL OR provider <> 'browser')`,
    )
    .run({ now });
  return r.changes;
}

/**
 * 서버리스에서 함수가 중간에 끊긴 서버 작업을 다시 대기열로 돌린다.
 * 하트비트가 아직 살아 있으면(다른 인스턴스가 처리 중) 건드리지 않는다.
 */
/**
 * 시간 한도에 잘려 되살릴 수 있는 시도 횟수의 끝 — 처음 1번 + 되살리기 3번.
 * 이보다 많이 잘린 작업은 takeExhaustedStaleServerJobs 로 꺼내 실패 처리한다.
 */
export const JOB_REVIVE_ATTEMPT_LIMIT = 4;

export function reclaimStaleServerJobs(staleBefore: number, now = Date.now(), attemptLimit = JOB_REVIVE_ATTEMPT_LIMIT): number {
  const r = getSqlite()
    .prepare(
      `UPDATE jobs SET status = 'queued', stage = '시간 한도로 멈춰 이어서 할 차례를 기다리는 중이에요', updated_at = ?, run_after = 0,
              max_attempts = CASE WHEN max_attempts > attempts + 1 THEN max_attempts ELSE attempts + 1 END
        WHERE status = 'processing' AND (provider IS NULL OR provider <> 'browser')
          AND (heartbeat_at IS NULL OR heartbeat_at < ?)
          AND attempts < ?`,
    )
    .run(now, staleBefore, attemptLimit);
  return r.changes;
}

/** 하트비트가 끊겼고 되살리기 한도까지 시도한 서버 작업 — 실행기가 실패로 끝낸다 */
export function takeExhaustedStaleServerJobs(staleBefore: number, attemptLimit = JOB_REVIVE_ATTEMPT_LIMIT): JobRow[] {
  return getDb()
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.status, "processing"),
        or(isNull(jobs.provider), ne(jobs.provider, "browser")),
        or(isNull(jobs.heartbeatAt), lt(jobs.heartbeatAt, staleBefore)),
        gte(jobs.attempts, attemptLimit),
      ),
    )
    .all();
}

/** 하트비트가 끊긴 브라우저 작업을 실패 처리 */
export function failAbandonedClientJobs(timeoutMs = 120_000, now = Date.now()): JobRow[] {
  const stale = getDb()
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, "processing"), eq(jobs.provider, "browser"), lt(jobs.heartbeatAt, now - timeoutMs)))
    .all();
  for (const j of stale) {
    failJob(j.id, {
      code: "BROWSER_ABANDONED",
      message: "브라우저 받아쓰기가 멈췄어요. 탭이 닫혔거나 연결이 끊긴 것 같아요.",
    });
  }
  return stale;
}

export function countJobs(): { queued: number; processing: number } {
  const r = getSqlite()
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'queued' THEN 1 ELSE 0 END), 0) AS queued,
              COALESCE(SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END), 0) AS processing
         FROM jobs`,
    )
    .get() as { queued: number | null; processing: number | null };
  return { queued: r.queued ?? 0, processing: r.processing ?? 0 };
}

export const ACTIVE_STATUSES: JobStatus[] = ["queued", "processing"];

export { sql };
