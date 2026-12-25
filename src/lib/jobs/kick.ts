import "server-only";
import { after } from "next/server";

/**
 * 작업을 대기열에 넣은 뒤 실행기를 깨운다.
 * - 상시 프로세스: 0.75초 주기 실행기
 * - Vercel: 응답을 보낸 뒤 `after()` 로 예산 시간 동안 이어서 처리 (cron 이 백업)
 * `after()` 는 요청이 진행 중일 때 바로 호출해야 하므로 정적 import 를 쓴다.
 * 실행기 모듈은 순환 참조를 피하려고 그때 불러온다.
 */
export function kickJobs(): void {
  if (process.env.JOB_WORKER_ENABLED === "false") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.VERCEL) {
    try {
      after(async () => {
        const { drainForBudget } = await import("./worker");
        const budget = Number(process.env.JOB_BUDGET_MS ?? 240_000);
        await drainForBudget(Number.isFinite(budget) && budget > 0 ? budget : 240_000);
      });
    } catch (err) {
      console.warn("[jobs] 이 요청 안에서는 작업을 이어서 실행하지 못했습니다.", err);
    }
    return;
  }
  void import("./worker").then((m) => m.ensureWorkerStarted());
}
