/**
 * 서버 시작 시 백그라운드 작업 실행기를 켠다 (Node.js 런타임에서만).
 * 빌드 단계(next build)에서는 실행하지 않는다.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { ensureWorkerStarted } = await import("@/lib/jobs/worker");
  ensureWorkerStarted();
}
