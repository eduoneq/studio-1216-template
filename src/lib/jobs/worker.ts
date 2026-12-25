import "server-only";
import { getConfig } from "@/lib/server/config";
import { describeError } from "@/lib/server/errors";
import type { JobRow } from "@/lib/db/schema";
import {
  claimNextJob,
  completeJob,
  countJobs,
  failAbandonedClientJobs,
  failJob,
  getJob,
  markJobCanceled,
  reclaimStaleServerJobs,
  recoverInterruptedJobs,
  takeExhaustedStaleServerJobs,
  requeueJob,
  setJobExternalId,
  updateJobProgress,
} from "./queue";
import type { JobContext, JobHandler } from "./types";

/**
 * 프로세스 내 백그라운드 작업 실행기.
 * - instrumentation.ts 의 register() 와 첫 API 호출에서 시작된다(단일 인스턴스 보장: globalThis).
 * - 작업 상태는 SQLite 에 있으므로 서버가 재시작돼도 대기열이 보존된다.
 */

interface WorkerState {
  running: boolean;
  timer: ReturnType<typeof setInterval> | null;
  ticking: boolean;
  active: Map<string, { controller: AbortController; type: string }>;
  handlers: Map<string, JobHandler> | null;
  lastMaintenance: number;
}

const g = globalThis as unknown as { __studioWorker?: WorkerState };
const TICK_MS = 750;

function state(): WorkerState {
  if (!g.__studioWorker) {
    g.__studioWorker = { running: false, timer: null, ticking: false, active: new Map(), handlers: null, lastMaintenance: 0 };
  }
  return g.__studioWorker;
}

async function loadHandlers(): Promise<Map<string, JobHandler>> {
  const s = state();
  if (s.handlers) return s.handlers;
  const { jobHandlers } = await import("./handlers");
  s.handlers = new Map(jobHandlers.map((h) => [h.type, h]));
  return s.handlers;
}

export function isWorkerRunning(): boolean {
  return state().running;
}

export function ensureWorkerStarted(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.VERCEL) return;
  if (!getConfig().workerEnabled) return;
  const s = state();
  if (s.running) return;
  s.running = true;
  try {
    const n = recoverInterruptedJobs();
    if (n > 0) console.info(`[worker] ${n}개 작업을 재개 대기열로 복구했습니다.`);
  } catch (err) {
    console.error("[worker] recovery failed", err);
  }
  s.timer = setInterval(() => void tick(), TICK_MS);
  // 프로세스 종료를 막지 않도록
  s.timer.unref?.();
  void tick();
}

export function stopWorkerForTests(): void {
  const s = state();
  if (s.timer) clearInterval(s.timer);
  s.timer = null;
  s.running = false;
  for (const { controller } of s.active.values()) controller.abort();
  s.active.clear();
}

/** 실행 중인 작업 취소(같은 프로세스에서 실행 중일 때) */
export function abortRunningJob(jobId: string): boolean {
  const entry = state().active.get(jobId);
  if (!entry) return false;
  entry.controller.abort();
  return true;
}

async function maintenance(now: number): Promise<void> {
  const s = state();
  if (now - s.lastMaintenance < 15_000) return;
  s.lastMaintenance = now;
  try {
    const abandoned = failAbandonedClientJobs();
    if (abandoned.length) {
      const handlers = await loadHandlers();
      for (const j of abandoned) {
        const fresh = getJob(j.id);
        if (fresh) await handlers.get(j.type)?.onFail?.(fresh, { code: fresh.errorCode ?? "BROWSER_ABANDONED", message: fresh.errorMessage ?? "", detail: null });
      }
    }
    const { failStalePendingUploads } = await import("@/lib/media/repo");
    failStalePendingUploads();
  } catch (err) {
    console.error("[worker] maintenance failed", err);
  }
}

/**
 * 대기열로 돌아갈 때 보여 줄 단계 문구.
 * '아직 생성 중'(Higgsfield 가 계속 처리 중 — 실패가 아니고 시도 횟수도 쓰지 않음)은 재시도처럼 보이지 않게 메시지만 쓴다.
 */
export function requeueStage(d: { code: string; message: string }, job: { attempts: number; maxAttempts: number }): string {
  if (d.code === "HF_STILL_PROCESSING") return d.message;
  return `재시도를 기다리는 중이에요 (${job.attempts}/${job.maxAttempts}) — ${d.message}`;
}

/**
 * 주의: 라우트 핸들러에서 직접 호출하지 말 것 — 라우트 번들의 모듈 사본으로 처리기가 실행된다.
 * (대기열 반영은 0.75초 주기 실행기가 맡는다)
 */
export async function tick(): Promise<void> {
  const s = state();
  if (s.ticking) return;
  s.ticking = true;
  try {
    const now = Date.now();
    await maintenance(now);
    const handlers = await loadHandlers();
    for (const handler of handlers.values()) {
      let active = [...s.active.values()].filter((a) => a.type === handler.type).length;
      while (active < handler.concurrency) {
        const job = claimNextJob(handler.type);
        if (!job) break;
        active += 1;
        void runJob(job, handler);
      }
    }
  } catch (err) {
    console.error("[worker] tick failed", err);
  } finally {
    s.ticking = false;
  }
}

function backoffMs(attempt: number): number {
  return Math.min(5 * 60_000, 2_000 * 2 ** Math.max(0, attempt - 1)) + Math.floor(Math.random() * 500);
}

async function runJob(job: JobRow, handler: JobHandler): Promise<void> {
  const s = state();
  const controller = new AbortController();
  s.active.set(job.id, { controller, type: job.type });
  const ctx: JobContext = {
    job,
    signal: controller.signal,
    progress: (value, stage) => updateJobProgress(job.id, value, stage),
    setExternalId: (id) => {
      setJobExternalId(job.id, id);
      // 메모리의 작업 사본에도 남긴다 — 프로젝트 삭제로 작업 행이 함께 지워져도 onCancel 이 외부 요청(Higgsfield request_id)을 취소할 수 있게
      job.externalId = id;
    },
  };
  try {
    const result = await handler.run(ctx);
    const latest = getJob(job.id);
    if (latest?.status === "canceled") return;
    completeJob(job.id, result ?? undefined);
  } catch (err) {
    const latest = getJob(job.id) ?? job;
    if (controller.signal.aborted || latest.status === "canceled") {
      if (latest.status !== "canceled") markJobCanceled(job.id);
      try {
        await handler.onCancel?.(getJob(job.id) ?? latest);
      } catch (e) {
        console.error("[worker] onCancel failed", e);
      }
      return;
    }
    const d = describeError(err);
    if (d.code === "INTERNAL") console.error(`[worker] ${job.type} ${job.id} failed`, err);
    if (d.retryable && latest.attempts < latest.maxAttempts) {
      requeueJob(job.id, Date.now() + (d.retryAfterMs ?? backoffMs(latest.attempts)), requeueStage(d, latest));
      return;
    }
    failJob(job.id, d);
    try {
      await handler.onFail?.(getJob(job.id) ?? latest, d);
    } catch (e) {
      console.error("[worker] onFail failed", e);
    }
  } finally {
    s.active.delete(job.id);
    // 다음 작업을 바로 집도록
    setTimeout(() => void tick(), 10).unref?.();
  }
}

const gDrain = globalThis as unknown as { __studioDrain?: Promise<void> | null };

/**
 * 배수 중 이 종류의 작업을 새로 집어도 되는지 — 오래 걸리는 작업(minBudgetMs)은 남은 예산이 넉넉할 때만.
 * 배수 예산이 minBudgetMs 보다 작아도 배수를 막 시작했을 때(5초 안)는 집는다(그래야 언젠가는 돈다).
 */
export function canClaimWithinBudget(handler: Pick<JobHandler, "minBudgetMs">, budgetMs: number, elapsedMs: number): boolean {
  if (!handler.minBudgetMs) return true;
  const need = Math.min(handler.minBudgetMs, budgetMs - 5_000);
  return budgetMs - elapsedMs >= need;
}

/**
 * 서버리스에서 대기 작업을 예산 시간 안에 순서대로 끝낸다.
 * 하트비트가 끊긴 처리 중 작업은 다시 대기열로 올려 다음 호출이 이어 가게 한다.
 */
export function drainForBudget(budgetMs: number): Promise<void> {
  if (gDrain.__studioDrain) return gDrain.__studioDrain;
  gDrain.__studioDrain = runDrain(budgetMs).finally(() => {
    gDrain.__studioDrain = null;
  });
  return gDrain.__studioDrain;
}

async function runDrain(budgetMs: number): Promise<void> {
  const start = Date.now();
  const handlers = await loadHandlers();
  try {
    // 여러 번 시간 한도에 잘린 작업은 더 되살리지 않고 실패로 끝낸다(같은 비용을 끝없이 다시 쓰지 않게)
    for (const job of takeExhaustedStaleServerJobs(start - 20_000)) {
      const d = { code: "TIME_LIMIT", message: "작업이 시간 한도에 여러 번 걸려 멈췄어요. 다시 시도해 주세요.", detail: `attempts=${job.attempts}` };
      failJob(job.id, d);
      try {
        await handlers.get(job.type)?.onFail?.(getJob(job.id) ?? job, d);
      } catch (e) {
        console.error("[worker] onFail failed", e);
      }
    }
    const n = reclaimStaleServerJobs(start - 20_000, start);
    if (n > 0) console.info(`[worker] 끊긴 작업 ${n}개를 다시 대기열에 넣었습니다.`);
  } catch (err) {
    console.error("[worker] reclaim failed", err);
  }
  while (Date.now() - start < budgetMs) {
    let ran = false;
    for (const handler of handlers.values()) {
      const elapsed = Date.now() - start;
      if (elapsed >= budgetMs) break;
      if (!canClaimWithinBudget(handler, budgetMs, elapsed)) continue;
      const job = claimNextJob(handler.type);
      if (!job) continue;
      ran = true;
      await runJob(job, handler);
    }
    if (!ran) break;
  }
}

export function workerStats(): { running: boolean; queued: number; processing: number } {
  try {
    const c = countJobs();
    return { running: state().running || Boolean(process.env.VERCEL), ...c };
  } catch {
    return { running: false, queued: 0, processing: 0 };
  }
}
